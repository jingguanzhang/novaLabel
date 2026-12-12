using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace WebView2FastTemplate
{
    // Application-neutral asynchronous services, shared by main and child windows.
    // Modal dialogs run AFTER WebMessageReceived returns, never inside that callback.
    internal sealed class HostServices
    {
        private readonly Form owner;
        private readonly Action<string> post;
        private readonly Func<string> source;
        private readonly IHostBridge bridge;
        private int epoch;
        private bool dialogOpen;

        internal HostServices(Form owner, Action<string> post, Func<string> source, IHostBridge bridge)
        { this.owner=owner;this.post=post;this.source=source;this.bridge=bridge; }

        internal void Attach(CoreWebView2 core)
        { core.NavigationStarting += (s,e) => epoch++; }

        internal bool Handle(CoreWebView2WebMessageReceivedEventArgs e, string raw)
        {
            if(HostJson.Action(raw)!="host_request")return false;
            if(!HostSecurity.IsTrusted(e.Source))return true;
            int generation=epoch;
            try { owner.BeginInvoke(new Action(()=>{
                if(!owner.IsDisposed && generation==epoch && HostSecurity.IsTrusted(source()))Execute(raw,generation);
            })); } catch(ObjectDisposedException) {} catch(InvalidOperationException) {}
            return true;
        }

        private async void Execute(string raw,int generation)
        {
            HostRequest request=null;
            var reply=new HostReply();
            string rawResult=null; // 已是 JSON 的大结果：原样嵌入回复，前端只解析一次
            try
            {
                // Fast O(1) header extraction avoids deserializing multi-MB payloads on the UI thread
                string op = HostJson.HeaderField(raw, "op", 1024);
                reply.requestId = HostJson.HeaderField(raw, "requestId", 1024);
                if (string.IsNullOrEmpty(op))
                {
                    request = BridgeJson.Deserialize<HostRequest>(raw);
                    op = request != null ? request.op : "";
                    if (string.IsNullOrEmpty(reply.requestId) && request != null) reply.requestId = request.requestId;
                }
                switch(op)
                {
                    case HostOperations.ClipboardReadText:
                        reply.resultJson=BridgeJson.Serialize(Clipboard.ContainsText()?Clipboard.GetText():"");break;
                    case HostOperations.ClipboardWriteText:
                        request=request??BridgeJson.Deserialize<HostRequest>(raw);
                        if(string.IsNullOrEmpty(request.text))Clipboard.Clear();else Clipboard.SetText(request.text);
                        reply.resultJson="null";break;
                    case HostOperations.Message:
                    case HostOperations.Confirm:
                        request=request??BridgeJson.Deserialize<HostRequest>(raw);
                        if(dialogOpen)throw new InvalidOperationException("已有原生确认对话框，请先处理。");
                        dialogOpen=true;
                        try
                        {
                            bool confirm=op==HostOperations.Confirm;
                            var result=MessageBox.Show(owner,request.text??"",request.title??GeneratedAppManifest.WindowTitle,
                                confirm?MessageBoxButtons.YesNo:MessageBoxButtons.OK,
                                confirm?MessageBoxIcon.Question:MessageBoxIcon.Information,
                                confirm?MessageBoxDefaultButton.Button2:MessageBoxDefaultButton.Button1);
                            reply.resultJson=confirm?(result==DialogResult.Yes?"true":"false"):"null";
                        }
                        finally { dialogOpen=false; }
                        break;
                    case HostOperations.OpenExternal:
                        request=request??BridgeJson.Deserialize<HostRequest>(raw);
                        Uri uri;
                        if(!Uri.TryCreate(request.url,UriKind.Absolute,out uri) ||
                            (uri.Scheme!="https" && uri.Scheme!="http") || !string.IsNullOrEmpty(uri.UserInfo))
                            throw new ArgumentException("仅允许打开有效的 HTTP / HTTPS 链接。");
                        Process.Start(new ProcessStartInfo(uri.AbsoluteUri){UseShellExecute=true});
                        reply.resultJson="null";break;
                    case HostOperations.UpdatesCheck:
                        {
                            var checkRes = await HostUpdateService.CheckManualAsync(
                                GeneratedAppManifest.UpdateApiUrl, GeneratedAppManifest.PackageName,
                                GeneratedAppManifest.AppVersion, System.Threading.CancellationToken.None);
                            reply.resultJson = BridgeJson.Serialize(checkRes);
                        }
                        break;
                    case HostOperations.ExternalGetDirs:
                        reply.resultJson=await Task.Run(()=>BridgeJson.Serialize(ExternalAssetHost.GetDirs()));break;
                    case HostOperations.ExternalListFiles:
                        request=request??BridgeJson.Deserialize<HostRequest>(raw);
                        reply.resultJson=await Task.Run(()=>BridgeJson.Serialize(
                            ExternalAssetHost.ListFiles(request.dir,request.recursive ?? true,request.extensions)));break;
                    case HostOperations.ExternalExists:
                        request=request??BridgeJson.Deserialize<HostRequest>(raw);
                        reply.resultJson=await Task.Run(()=>ExternalAssetHost.Exists(request.dir,request.path)?"true":"false");break;
                    case HostOperations.GetVoices:
                        reply.resultJson=await Task.Run(()=>bridge.GetVoices());break;
                    case HostOperations.RefreshVoices:
                        reply.resultJson=await Task.Run(()=>bridge.RefreshVoices());break;
                    case HostOperations.Synthesize:
                        reply.resultJson=await Task.Run(()=>bridge.SynthesizeSpeech(raw));break;
                    case HostOperations.Preview:
                        request=request??BridgeJson.Deserialize<HostRequest>(raw);
                        reply.resultJson=await Task.Run(()=>bridge.PreviewVoice(request.voice,request.speed,request.text));break;
                    case HostOperations.PrinterList:
                        reply.resultJson=await Task.Run(()=>BridgeJson.Serialize(PrinterService.ListPrinters()));break;
                    case HostOperations.PrinterLanguages:
                        reply.resultJson=await Task.Run(()=>BridgeJson.Serialize(PrinterService.GetSupportedLanguages()));break;
                    case HostOperations.PrinterPrint:
                        {
                            string pickedOutputPath = null;
                            bool isPrintToFile = HostJson.HeaderBool(raw, "printToFile", false, 4096);
                            string existingOutPath = isPrintToFile ? HostJson.HeaderField(raw, "outputFilePath", 4096) : null;
                            if (isPrintToFile && string.IsNullOrWhiteSpace(existingOutPath))
                            {
                                string jobName = HostJson.HeaderField(raw, "jobName", 4096);
                                string printerName = HostJson.HeaderField(raw, "printerName", 4096);
                                pickedOutputPath = PickPrnOutputPath(jobName, printerName);
                                if (string.IsNullOrEmpty(pickedOutputPath))
                                {
                                    reply.resultJson = BridgeJson.Serialize(new PrintJobResult
                                    {
                                        ok = true,
                                        cancelled = true,
                                        printerName = printerName ?? "",
                                        message = "已取消输出 PRN 文件"
                                    });
                                    break;
                                }
                            }
                            string payload = raw;
                            raw = null; // allow prompt GC of large IPC payload on 32-bit x86
                            reply.resultJson = await Task.Run(() =>
                            {
                                var printReq = BridgeJson.Deserialize<PrintJobRequest>(payload);
                                payload = null;
                                if (printReq != null && !string.IsNullOrEmpty(pickedOutputPath))
                                {
                                    printReq.outputFilePath = pickedOutputPath;
                                }
                                return BridgeJson.Serialize(PrinterService.ExecutePrintJob(printReq));
                            });
                        }
                        break;
                    case HostOperations.PrinterPrintRaw:
                        reply.resultJson=await Task.Run(()=>BridgeJson.Serialize(
                            PrinterService.PrintRaw(BridgeJson.Deserialize<PrintRawRequest>(raw))));break;
                    case HostOperations.PrinterTestPage:
                        {
                            var testReq = BridgeJson.Deserialize<PrintTestRequest>(raw);
                            if (testReq != null && testReq.printToFile && string.IsNullOrWhiteSpace(testReq.outputFilePath))
                            {
                                string picked = PickPrnOutputPath("NovaLabel_TestPage", testReq.printerName);
                                if (string.IsNullOrEmpty(picked))
                                {
                                    reply.resultJson = BridgeJson.Serialize(new PrintJobResult
                                    {
                                        ok = true,
                                        cancelled = true,
                                        printerName = testReq.printerName ?? "",
                                        message = "已取消输出 PRN 文件"
                                    });
                                    break;
                                }
                                testReq.outputFilePath = picked;
                            }
                            reply.resultJson = await Task.Run(() => BridgeJson.Serialize(PrinterService.PrintTestPage(testReq)));
                        }
                        break;
                    case HostOperations.PrinterPreview:
                        reply.resultJson = await Task.Run(() => BridgeJson.Serialize(
                            PrinterService.RenderDriverPreview(BridgeJson.Deserialize<PrintPreviewRequest>(raw))));
                        break;
                    case HostOperations.PrinterShowProperties:
                        {
                            if (dialogOpen) throw new InvalidOperationException("已有原生对话框正在打开，请先处理。");
                            dialogOpen = true;
                            try
                            {
                                var propReq = BridgeJson.Deserialize<PrinterPropertiesRequest>(raw);
                                var propRes = PrinterService.ShowPrinterProperties(owner.Handle, propReq);
                                reply.resultJson = BridgeJson.Serialize(propRes);
                            }
                            finally { dialogOpen = false; }
                        }
                        break;
                    case HostOperations.FontsList:
                        {
                            var fontListReq = BridgeJson.Deserialize<FontListRequest>(raw);
                            bool forceRefresh = fontListReq != null && fontListReq.refresh;
                            reply.resultJson = await Task.Run(() => BridgeJson.Serialize(FontService.ListFonts(forceRefresh)));
                        }
                        break;
                    case HostOperations.FontsGetData:
                        reply.resultJson = await Task.Run(() => BridgeJson.Serialize(
                            FontService.GetFontData(BridgeJson.Deserialize<FontDataRequest>(raw))));
                        break;
                    case HostOperations.MediaPickFile:
                        reply.resultJson = BridgeJson.Serialize(PickMediaFile(BridgeJson.Deserialize<MediaPickFileRequest>(raw)));
                        break;
                    case HostOperations.MediaPickFolder:
                        reply.resultJson = BridgeJson.Serialize(PickMediaFolder(BridgeJson.Deserialize<MediaPickFolderRequest>(raw)));
                        break;
                    case HostOperations.MediaResolve:
                        reply.resultJson = await Task.Run(() => BridgeJson.Serialize(
                            MediaAssetService.Resolve(BridgeJson.Deserialize<MediaResolveItemRequest>(raw))));
                        break;
                    case HostOperations.MediaResolveBatch:
                        reply.resultJson = await Task.Run(() => BridgeJson.Serialize(
                            MediaAssetService.ResolveBatch(BridgeJson.Deserialize<MediaResolveBatchRequest>(raw))));
                        break;
                    case HostOperations.MediaClearCache:
                        MediaAssetService.ClearCache();
                        reply.resultJson = "true";
                        break;
                    case HostOperations.TableRead:
                        rawResult = await Task.Run(() => TableJson.Serialize(
                            TableService.Read(BridgeJson.Deserialize<TableReadRequest>(raw))));
                        break;
                    case HostOperations.TablePick:
                        {
                            var pickReq = BridgeJson.Deserialize<TablePickRequest>(raw) ?? new TablePickRequest();
                            string picked = PickTableFile(pickReq);
                            if (picked == null) { reply.resultJson = BridgeJson.Serialize(new TableReadResult { cancelled = true }); break; }
                            rawResult = await Task.Run(() => TableJson.Serialize(TableService.Read(
                                new TableReadRequest { path = picked, encoding = pickReq.encoding, maxRows = pickReq.maxRows })));
                        }
                        break;
                    case HostOperations.TableWrite:
                        {
                            var writeReq = BridgeJson.Deserialize<TableWriteRequest>(raw);
                            string target = writeReq == null ? null : writeReq.path;
                            if (writeReq != null && (writeReq.saveAs || string.IsNullOrWhiteSpace(target)))
                            {
                                string ext = string.Equals(writeReq.format, "csv", StringComparison.OrdinalIgnoreCase) ? "csv" : "xlsx";
                                target = PickSavePath(writeReq.title ?? "导出表格", TableService.WriteFilter(ext), ext,
                                    string.IsNullOrWhiteSpace(writeReq.suggestedName) ? (string.IsNullOrWhiteSpace(target) ? "数据." + ext : System.IO.Path.GetFileName(target)) : writeReq.suggestedName);
                                if (target == null) { reply.resultJson = BridgeJson.Serialize(new TableWriteResult { cancelled = true }); break; }
                            }
                            reply.resultJson = await Task.Run(() => BridgeJson.Serialize(TableService.Write(writeReq, target)));
                        }
                        break;
                    case HostOperations.TableStat:
                        reply.resultJson = await Task.Run(() => BridgeJson.Serialize(
                            TableService.Stat(BridgeJson.Deserialize<TableStatRequest>(raw))));
                        break;
                    case HostOperations.PdfBegin:
                        reply.resultJson = BridgeJson.Serialize(PdfService.Begin());
                        break;
                    case HostOperations.PdfAppend:
                        reply.resultJson = await Task.Run(() => BridgeJson.Serialize(PdfService.Append(BridgeJson.Deserialize<PdfJobRequest>(raw))));
                        break;
                    case HostOperations.PdfAbort:
                        reply.resultJson = BridgeJson.Serialize(PdfService.Abort(BridgeJson.Deserialize<PdfJobRequest>(raw)));
                        break;
                    case HostOperations.PdfPickPath:
                        {
                            var pr = BridgeJson.Deserialize<PdfJobRequest>(raw) ?? new PdfJobRequest();
                            string picked = PickSavePath(pr.title ?? "导出 PDF", "PDF 文件 (*.pdf)|*.pdf", "pdf",
                                string.IsNullOrWhiteSpace(pr.suggestedName) ? "document.pdf" : pr.suggestedName);
                            reply.resultJson = BridgeJson.Serialize(picked == null ? new PdfJobResult { cancelled = true } : new PdfJobResult { path = picked });
                        }
                        break;
                    case HostOperations.PdfFinish:
                        {
                            var fr = BridgeJson.Deserialize<PdfJobRequest>(raw);
                            string target = fr == null ? null : fr.path;
                            if (fr != null && string.IsNullOrWhiteSpace(target))
                            {
                                target = PickSavePath(fr.title ?? "导出 PDF", "PDF 文件 (*.pdf)|*.pdf", "pdf",
                                    string.IsNullOrWhiteSpace(fr.suggestedName) ? "document.pdf" : fr.suggestedName);
                                if (target == null)
                                {
                                    PdfService.Abort(fr);
                                    reply.resultJson = BridgeJson.Serialize(new PdfJobResult { cancelled = true });
                                    break;
                                }
                            }
                            reply.resultJson = BridgeJson.Serialize(await PdfService.FinishAsync(owner, fr, System.IO.Path.GetFullPath(target)));
                        }
                        break;
                    default:throw new MissingMethodException("未知宿主操作："+op);
                }
            }
            catch(Exception ex) { reply.ok=false;reply.error=ex.Message;rawResult=null; }
            // A response from the previous document must not enter the next page.
            if(owner.IsDisposed || generation!=epoch || !HostSecurity.IsTrusted(source()))return;
            string message;
            if(rawResult!=null)
            {
                var sb=new System.Text.StringBuilder(rawResult.Length+96);
                sb.Append("{\"type\":\"host_response\",\"requestId\":");
                TableJson.Str(sb,reply.requestId??"");
                sb.Append(",\"ok\":true,\"result\":").Append(rawResult).Append('}');
                message=sb.ToString();
            }
            else message=BridgeJson.Serialize(reply);
            try { post(message); } catch(ObjectDisposedException) {} catch(InvalidOperationException) {}
        }

        private MediaPickFileResult PickMediaFile(MediaPickFileRequest req)
        {
            if (dialogOpen) throw new InvalidOperationException("已有原生对话框正在打开，请先处理。");
            dialogOpen = true;
            try
            {
                using (var dlg = new OpenFileDialog
                {
                    Title = (req != null && !string.IsNullOrWhiteSpace(req.title)) ? req.title : "选择图片文件",
                    Filter = (req != null && !string.IsNullOrWhiteSpace(req.filter))
                        ? req.filter
                        : "图片文件 (*.png;*.jpg;*.jpeg;*.webp;*.bmp;*.gif;*.svg)|*.png;*.jpg;*.jpeg;*.webp;*.bmp;*.gif;*.svg|所有文件 (*.*)|*.*",
                    Multiselect = false,
                    CheckFileExists = true,
                    RestoreDirectory = true
                })
                {
                    if (req != null && !string.IsNullOrWhiteSpace(req.initialDir) && System.IO.Directory.Exists(req.initialDir))
                    {
                        dlg.InitialDirectory = req.initialDir;
                    }
                    if (dlg.ShowDialog(owner) != DialogResult.OK)
                    {
                        return new MediaPickFileResult { cancelled = true };
                    }
                    string full = System.IO.Path.GetFullPath(dlg.FileName);
                    return new MediaPickFileResult
                    {
                        cancelled = false,
                        path = full,
                        name = System.IO.Path.GetFileName(full),
                        dir = System.IO.Path.GetDirectoryName(full) ?? ""
                    };
                }
            }
            finally { dialogOpen = false; }
        }

        private MediaPickFolderResult PickMediaFolder(MediaPickFolderRequest req)
        {
            if (dialogOpen) throw new InvalidOperationException("已有原生对话框正在打开，请先处理。");
            dialogOpen = true;
            try
            {
                string title = (req != null && !string.IsNullOrWhiteSpace(req.title)) ? req.title : "选择图片所在目录";
                string initialDir = (req != null && !string.IsNullOrWhiteSpace(req.initialDir) && System.IO.Directory.Exists(req.initialDir))
                    ? req.initialDir
                    : null;

                string pickedPath;
                if (ModernFolderPicker.TryPick(owner != null ? owner.Handle : IntPtr.Zero, title, initialDir, out pickedPath))
                {
                    if (string.IsNullOrWhiteSpace(pickedPath))
                    {
                        return new MediaPickFolderResult { cancelled = true };
                    }
                    return new MediaPickFolderResult
                    {
                        cancelled = false,
                        path = System.IO.Path.GetFullPath(pickedPath)
                    };
                }

                // Fallback to legacy WinForms dialog only if COM IFileOpenDialog is unavailable
                using (var dlg = new FolderBrowserDialog
                {
                    Description = title,
                    ShowNewFolderButton = false
                })
                {
                    if (!string.IsNullOrEmpty(initialDir)) dlg.SelectedPath = initialDir;
                    if (dlg.ShowDialog(owner) != DialogResult.OK || string.IsNullOrWhiteSpace(dlg.SelectedPath))
                    {
                        return new MediaPickFolderResult { cancelled = true };
                    }
                    return new MediaPickFolderResult
                    {
                        cancelled = false,
                        path = System.IO.Path.GetFullPath(dlg.SelectedPath)
                    };
                }
            }
            finally { dialogOpen = false; }
        }

        private string PickTableFile(TablePickRequest req)
        {
            if (dialogOpen) throw new InvalidOperationException("已有原生对话框正在打开，请先处理。");
            dialogOpen = true;
            try
            {
                using (var dlg = new OpenFileDialog
                {
                    Title = string.IsNullOrWhiteSpace(req.title) ? "选择数据表格" : req.title,
                    Filter = string.IsNullOrWhiteSpace(req.filter) ? TableService.DefaultOpenFilter : req.filter,
                    Multiselect = false,
                    CheckFileExists = true,
                    RestoreDirectory = true
                })
                {
                    if (!string.IsNullOrWhiteSpace(req.initialDir) && System.IO.Directory.Exists(req.initialDir)) dlg.InitialDirectory = req.initialDir;
                    return dlg.ShowDialog(owner) == DialogResult.OK ? System.IO.Path.GetFullPath(dlg.FileName) : null;
                }
            }
            finally { dialogOpen = false; }
        }

        private string PickSavePath(string title, string filter, string defaultExt, string suggestedName)
        {
            if (dialogOpen) throw new InvalidOperationException("已有原生对话框正在打开，请先处理。");
            dialogOpen = true;
            try
            {
                string name = SanitizeFileName(suggestedName);
                if (string.IsNullOrEmpty(name)) name = "untitled." + defaultExt;
                using (var dlg = new SaveFileDialog
                {
                    Title = title,
                    Filter = filter,
                    DefaultExt = defaultExt,
                    AddExtension = true,
                    OverwritePrompt = true,
                    RestoreDirectory = true,
                    FileName = name
                })
                {
                    return dlg.ShowDialog(owner) == DialogResult.OK ? dlg.FileName : null;
                }
            }
            finally { dialogOpen = false; }
        }

        private string PickPrnOutputPath(string jobName, string printerName)
        {
            if (dialogOpen) throw new InvalidOperationException("已有原生对话框正在打开，请先处理。");
            dialogOpen = true;
            try
            {
                string baseName = SanitizeFileName(string.IsNullOrWhiteSpace(jobName) ? "NovaLabel" : jobName);
                string prnTag = SanitizeFileName(string.IsNullOrWhiteSpace(printerName) ? "" : printerName);
                string suggested = string.IsNullOrEmpty(prnTag) ? (baseName + ".prn") : (baseName + "_" + prnTag + ".prn");
                if (suggested.Length > 100) suggested = suggested.Substring(0, 96) + ".prn";
                using (var dlg = new SaveFileDialog
                {
                    Title = "打印到文件 - 选择输出 .prn 指令文件位置",
                    Filter = "打印机指令文件 (*.prn)|*.prn|二进制文件 (*.bin)|*.bin|所有文件 (*.*)|*.*",
                    DefaultExt = "prn",
                    AddExtension = true,
                    OverwritePrompt = true,
                    RestoreDirectory = true,
                    FileName = suggested
                })
                {
                    return dlg.ShowDialog(owner) == DialogResult.OK ? dlg.FileName : null;
                }
            }
            finally { dialogOpen = false; }
        }

        private static string SanitizeFileName(string name)
        {
            if (string.IsNullOrWhiteSpace(name)) return "";
            char[] invalid = System.IO.Path.GetInvalidFileNameChars();
            var sb = new System.Text.StringBuilder(name.Length);
            for (int i = 0; i < name.Length; i++)
            {
                char c = name[i];
                bool bad = false;
                for (int j = 0; j < invalid.Length; j++) { if (invalid[j] == c) { bad = true; break; } }
                sb.Append(bad ? '_' : c);
            }
            return sb.ToString().Trim();
        }
    }

    // Modern Windows Explorer-style folder picker via Vista+ COM IFileOpenDialog (FOS_PICKFOLDERS).
    internal static class ModernFolderPicker
    {
        private const uint FOS_PICKFOLDERS = 0x00000020;
        private const uint FOS_FORCEFILESYSTEM = 0x00000040;
        private const uint FOS_PATHMUSTEXIST = 0x00000800;
        private const uint SIGDN_FILESYSPATH = 0x80058000;
        private const int HRESULT_CANCELLED = unchecked((int)0x800704C7);

        [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
        [ComImport]
        [Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
        private class FileOpenDialogCom { }

        [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
        [ComImport]
        [Guid("42f85136-db7e-439c-85f1-e4075d135fc8")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IFileDialog
        {
            [PreserveSig] int Show(IntPtr hwndOwner);
            void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
            void SetFileTypeIndex(uint iFileType);
            void GetFileTypeIndex(out uint piFileType);
            void Advise(IntPtr pfde, out uint pdwCookie);
            void Unadvise(uint dwCookie);
            void SetOptions(uint fos);
            void GetOptions(out uint pfos);
            void SetDefaultFolder(IShellItem psi);
            void SetFolder(IShellItem psi);
            void GetFolder(out IShellItem ppsi);
            void GetCurrentSelection(out IShellItem ppsi);
            void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
            void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
            void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
            void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
            void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
            void GetResult(out IShellItem ppsi);
            void AddPlace(IShellItem psi, int alignment);
            void SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)] string pszDefaultExtension);
            void Close(int hr);
            void SetClientGuid(ref Guid guid);
            void ClearClientData();
            void SetFilter(IntPtr pFilter);
        }

        [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
        [ComImport]
        [Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IShellItem
        {
            void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
            void GetParent(out IShellItem ppsi);
            void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
            void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
            void Compare(IShellItem psi, uint hint, out int piOrder);
        }

        [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
        private static extern int SHCreateItemFromParsingName(
            [MarshalAs(UnmanagedType.LPWStr)] string pszPath,
            IntPtr pbc,
            ref Guid riid,
            [MarshalAs(UnmanagedType.Interface)] out IShellItem ppv);

        internal static bool TryPick(IntPtr ownerHwnd, string title, string initialDir, out string selectedPath)
        {
            selectedPath = null;
            IFileDialog dialog = null;
            IShellItem initItem = null;
            IShellItem resultItem = null;
            try
            {
                dialog = (IFileDialog)new FileOpenDialogCom();
                uint options;
                dialog.GetOptions(out options);
                dialog.SetOptions(options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST);

                if (!string.IsNullOrWhiteSpace(title))
                {
                    dialog.SetTitle(title);
                }
                if (!string.IsNullOrWhiteSpace(initialDir) && System.IO.Directory.Exists(initialDir))
                {
                    Guid shellItemGuid = typeof(IShellItem).GUID;
                    if (SHCreateItemFromParsingName(initialDir, IntPtr.Zero, ref shellItemGuid, out initItem) == 0 && initItem != null)
                    {
                        dialog.SetFolder(initItem);
                    }
                }

                int hr = dialog.Show(ownerHwnd);
                if (hr == HRESULT_CANCELLED)
                {
                    selectedPath = null;
                    return true;
                }
                if (hr != 0) return false;

                dialog.GetResult(out resultItem);
                if (resultItem != null)
                {
                    string path;
                    resultItem.GetDisplayName(SIGDN_FILESYSPATH, out path);
                    selectedPath = path;
                }
                return true;
            }
            catch
            {
                return false;
            }
            finally
            {
                if (resultItem != null) try { Marshal.FinalReleaseComObject(resultItem); } catch { }
                if (initItem != null) try { Marshal.FinalReleaseComObject(initItem); } catch { }
                if (dialog != null) try { Marshal.FinalReleaseComObject(dialog); } catch { }
            }
        }
    }
}
