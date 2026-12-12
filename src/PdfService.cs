using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Runtime.Serialization;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace WebView2FastTemplate
{
    // =====================================================================
    // 通用 HTML → PDF 服务（WebView2 PrintToPdfAsync，Chromium 矢量 PDF）
    //
    // 前端把任意 HTML（推荐内联 SVG）分段写入宿主临时文件，再由宿主在一个
    // 不可见的 WebView2 中加载并调用 CoreWebView2.PrintToPdfAsync 输出 PDF。
    // 文字、路径、SVG 保持矢量（文字可选中、字体子集嵌入），位图按原样嵌入。
    //
    //   pdf.begin()                         -> { jobId }
    //   pdf.append({ jobId, chunk })        -> { bytes }
    //   pdf.finish({ jobId, pageWidthMm, pageHeightMm, path?, suggestedName?, open? })
    //                                       -> { cancelled, path, bytes }
    //   pdf.abort({ jobId })
    //   pdf.pickPath({ suggestedName, title }) -> { cancelled, path }
    //
    // 就绪约定：页面 load 完成 + document.fonts 就绪后才打印；页面也可以先设
    // window.__pdfReady = false，待自身准备好后再置为 true。
    // =====================================================================

#pragma warning disable 0649
    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract] internal sealed class PdfJobRequest
    {
        [DataMember(Name = "jobId")] public string jobId;
        [DataMember(Name = "chunk")] public string chunk;
        [DataMember(Name = "path")] public string path;
        [DataMember(Name = "suggestedName")] public string suggestedName;
        [DataMember(Name = "title")] public string title;
        [DataMember(Name = "pageWidthMm")] public double pageWidthMm;
        [DataMember(Name = "pageHeightMm")] public double pageHeightMm;
        [DataMember(Name = "marginTopMm")] public double marginTopMm;
        [DataMember(Name = "marginRightMm")] public double marginRightMm;
        [DataMember(Name = "marginBottomMm")] public double marginBottomMm;
        [DataMember(Name = "marginLeftMm")] public double marginLeftMm;
        [DataMember(Name = "landscape")] public bool landscape;
        [DataMember(Name = "printBackgrounds")] public bool? printBackgrounds;   // 缺省 true
        [DataMember(Name = "scale")] public double scale;
        [DataMember(Name = "open")] public bool open;
        [DataMember(Name = "timeoutMs")] public int timeoutMs;
    }
#pragma warning restore 0649

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract] internal sealed class PdfJobResult
    {
        [DataMember(Name = "ok")] public bool ok = true;
        [DataMember(Name = "cancelled")] public bool cancelled;
        [DataMember(Name = "jobId", EmitDefaultValue = false)] public string jobId;
        [DataMember(Name = "path", EmitDefaultValue = false)] public string path;
        [DataMember(Name = "bytes")] public long bytes;
    }

    internal static class PdfService
    {
        private const string VirtualHost = "lt-pdf.local";
        private static CoreWebView2Environment _environment;
        private static readonly Dictionary<string, PdfJob> Jobs = new Dictionary<string, PdfJob>(StringComparer.Ordinal);
        private static readonly object Gate = new object();

        private sealed class PdfJob
        {
            public string Id;
            public string Dir;
            public StreamWriter Writer;
            public long Chars;
            public DateTime Created;
        }

        internal static void SetEnvironment(CoreWebView2Environment env) { _environment = env; }
        internal static bool Available { get { return _environment != null; } }

        private static string TempRoot
        {
            get { return Path.Combine(Path.GetTempPath(), "NovaLabel-pdf"); }
        }

        internal static PdfJobResult Begin()
        {
            CleanupStale();
            var job = new PdfJob { Id = Guid.NewGuid().ToString("N"), Created = DateTime.UtcNow };
            job.Dir = Path.Combine(TempRoot, job.Id);
            Directory.CreateDirectory(job.Dir);
            job.Writer = new StreamWriter(new FileStream(Path.Combine(job.Dir, "index.html"), FileMode.Create, FileAccess.Write, FileShare.Read, 1 << 16), new UTF8Encoding(false));
            lock (Gate) Jobs[job.Id] = job;
            return new PdfJobResult { jobId = job.Id };
        }

        internal static PdfJobResult Append(PdfJobRequest req)
        {
            PdfJob job = Get(req);
            if (!string.IsNullOrEmpty(req.chunk))
            {
                lock (job) { job.Writer.Write(req.chunk); job.Chars += req.chunk.Length; }
            }
            return new PdfJobResult { jobId = job.Id, bytes = job.Chars };
        }

        internal static PdfJobResult Abort(PdfJobRequest req)
        {
            PdfJob job = null;
            lock (Gate)
            {
                if (req != null && req.jobId != null && Jobs.TryGetValue(req.jobId, out job)) Jobs.Remove(req.jobId);
            }
            if (job != null) DisposeJob(job);
            return new PdfJobResult { cancelled = true };
        }

        // 在 UI 线程调用（需要窗口句柄来承载隐藏的 WebView2 控制器）
        internal static async Task<PdfJobResult> FinishAsync(Form owner, PdfJobRequest req, string resolvedPath)
        {
            if (_environment == null) throw new InvalidOperationException("WebView2 环境尚未就绪，无法生成 PDF");
            PdfJob job = Get(req);
            lock (Gate) Jobs.Remove(job.Id);
            CoreWebView2Controller controller = null;
            string tempPdf = Path.Combine(job.Dir, "output.pdf");
            try
            {
                lock (job) { job.Writer.Flush(); job.Writer.Dispose(); job.Writer = null; }
                if (req.pageWidthMm <= 0 || req.pageHeightMm <= 0) throw new ArgumentException("页面尺寸无效");

                controller = await _environment.CreateCoreWebView2ControllerAsync(owner.Handle);
                controller.IsVisible = false;
                controller.Bounds = new Rectangle(0, 0, 800, 600);
                CoreWebView2 core = controller.CoreWebView2;
                var s = core.Settings;
                s.AreDevToolsEnabled = false;
                s.AreDefaultContextMenusEnabled = false;
                s.AreHostObjectsAllowed = false;
                s.IsWebMessageEnabled = false;
                s.IsStatusBarEnabled = false;
                s.IsScriptEnabled = true;
                core.NewWindowRequested += (o, e) => { e.Handled = true; };
                core.NavigationStarting += (o, e) =>
                {
                    Uri u;
                    if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out u) || !string.Equals(u.Host, VirtualHost, StringComparison.OrdinalIgnoreCase)) e.Cancel = true;
                };
                core.SetVirtualHostNameToFolderMapping(VirtualHost, job.Dir, CoreWebView2HostResourceAccessKind.Deny);

                int timeout = req.timeoutMs > 0 ? req.timeoutMs : 180000;
                var nav = new TaskCompletionSource<bool>();
                core.NavigationCompleted += (o, e) => nav.TrySetResult(e.IsSuccess);
                core.Navigate("https://" + VirtualHost + "/index.html");
                if (await Task.WhenAny(nav.Task, Task.Delay(timeout)) != nav.Task) throw new TimeoutException("PDF 页面加载超时");
                if (!nav.Task.Result) throw new InvalidOperationException("PDF 页面加载失败");

                // 等待：文档完整加载 + 字体就绪 + 页面自定义就绪标志
                DateTime deadline = DateTime.UtcNow.AddMilliseconds(timeout);
                const string probe = "(function(){try{return document.readyState==='complete'&&(!document.fonts||document.fonts.status==='loaded')&&window.__pdfReady!==false;}catch(e){return true;}})()";
                while (true)
                {
                    string r = await core.ExecuteScriptAsync(probe);
                    if (r == "true") break;
                    if (DateTime.UtcNow > deadline) throw new TimeoutException("PDF 页面资源加载超时");
                    await Task.Delay(60);
                }

                CoreWebView2PrintSettings ps = _environment.CreatePrintSettings();
                ps.Orientation = req.landscape ? CoreWebView2PrintOrientation.Landscape : CoreWebView2PrintOrientation.Portrait;
                ps.PageWidth = req.pageWidthMm / 25.4;
                ps.PageHeight = req.pageHeightMm / 25.4;
                ps.MarginTop = Math.Max(0, req.marginTopMm) / 25.4;
                ps.MarginBottom = Math.Max(0, req.marginBottomMm) / 25.4;
                ps.MarginLeft = Math.Max(0, req.marginLeftMm) / 25.4;
                ps.MarginRight = Math.Max(0, req.marginRightMm) / 25.4;
                ps.ShouldPrintBackgrounds = req.printBackgrounds ?? true;
                ps.ShouldPrintHeaderAndFooter = false;
                ps.ShouldPrintSelectionOnly = false;
                ps.ScaleFactor = req.scale > 0 ? Math.Max(0.1, Math.Min(2.0, req.scale)) : 1.0;

                bool ok = await core.PrintToPdfAsync(tempPdf, ps);
                if (!ok || !File.Exists(tempPdf)) throw new InvalidOperationException("WebView2 生成 PDF 失败");

                string dir = Path.GetDirectoryName(resolvedPath);
                if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
                File.Copy(tempPdf, resolvedPath, true);
                long len = new FileInfo(resolvedPath).Length;

                if (req.open)
                {
                    try { System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(resolvedPath) { UseShellExecute = true }); } catch { }
                }
                return new PdfJobResult { path = resolvedPath, bytes = len };
            }
            finally
            {
                if (controller != null) { try { controller.Close(); } catch { } }
                DisposeJob(job);
            }
        }

        private static PdfJob Get(PdfJobRequest req)
        {
            PdfJob job;
            lock (Gate)
            {
                if (req == null || string.IsNullOrEmpty(req.jobId) || !Jobs.TryGetValue(req.jobId, out job))
                    throw new InvalidOperationException("PDF 任务不存在或已结束");
            }
            return job;
        }

        private static void DisposeJob(PdfJob job)
        {
            try { if (job.Writer != null) job.Writer.Dispose(); } catch { }
            job.Writer = null;
            string dir = job.Dir;
            // WebView2 可能短暂占用文件，延迟删除
            Task.Run(async () =>
            {
                for (int i = 0; i < 10; i++)
                {
                    try { if (Directory.Exists(dir)) Directory.Delete(dir, true); return; }
                    catch { await Task.Delay(1000); }
                }
            });
        }

        private static void CleanupStale()
        {
            var stale = new List<PdfJob>();
            lock (Gate)
            {
                foreach (var kv in Jobs) if ((DateTime.UtcNow - kv.Value.Created).TotalMinutes > 30) stale.Add(kv.Value);
                foreach (var j in stale) Jobs.Remove(j.Id);
            }
            foreach (var j in stale) DisposeJob(j);
            // 上次异常退出遗留的临时目录
            try
            {
                if (!Directory.Exists(TempRoot)) return;
                foreach (var d in Directory.GetDirectories(TempRoot))
                {
                    bool active;
                    lock (Gate) active = Jobs.ContainsKey(Path.GetFileName(d));
                    if (!active && (DateTime.UtcNow - Directory.GetLastWriteTimeUtc(d)).TotalHours > 2)
                    {
                        try { Directory.Delete(d, true); } catch { }
                    }
                }
            }
            catch { }
        }
    }
}
