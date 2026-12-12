using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace WebView2FastTemplate
{
    internal static class Program
    {
        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern uint RegisterWindowMessageW(string lpString);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern bool PostMessageW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

        [DllImport("kernel32.dll")]
        private static extern bool AttachConsole(int dwProcessId);

        [DllImport("kernel32.dll")]
        private static extern bool SetConsoleOutputCP(uint wCodePageID);

        private const int ATTACH_PARENT_PROCESS = -1;
        private const uint CP_UTF8 = 65001;
        private static readonly IntPtr HWND_BROADCAST = new IntPtr(0xFFFF);

        private static Mutex _singleInstanceMutex;
        internal static int ActivateWindowMsgId;
        internal static string[] LaunchFiles = new string[0];

        [STAThread]
        private static int Main(string[] args)
        {
            Stopwatch bootClock = Stopwatch.StartNew();

            // 0. 运行环境加固：未安装 .NET Framework 4.8 时弹窗引导下载（诊断模式不弹窗，自行输出结果）。
            //    必须放在最前面，在任何 WebView2 相关代码被 JIT 之前执行。
            if (!IsDiagnosticMode(args) && !RuntimeGuard.EnsureNet48()) return 5;

            // 1. Resolve the architecture-matched WebView2 loader before initializing WebView2.
            NativeLoader.Initialize();
            HostDiagnostics.Install(NativeLoader.AppDataRoot);
            long loaderReadyUs = ElapsedMicroseconds(bootClock);

            // 2. Map raw resources or decrypt protected resources into process memory.
            try
            {
                FastResourceHost.Initialize();
                if (!FastResourceHost.IsInitialized) throw new InvalidDataException("Embedded website resources are missing.");
            }
            catch (Exception ex)
            {
                if (IsDiagnosticMode(args))
                {
                    try { AttachConsole(ATTACH_PARENT_PROCESS); Console.Error.WriteLine("Resource initialization failed: " + ex.Message); } catch { }
                }
                else MessageBox.Show("无法加载应用内网页资源：" + ex.Message, "应用启动失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 7;
            }
            long resourceReadyUs = ElapsedMicroseconds(bootClock);

            // 3. Handle CLI self-test / diagnostic modes (used by debug.bat and Wine testing)
            if (args != null && args.Length > 0)
            {
                string mode = args[0].Trim().ToLowerInvariant();
                if (mode == "--self-test" || mode == "/selftest")
                {
                    return RunSelfTest(bootClock, loaderReadyUs, resourceReadyUs);
                }
                if (mode == "--dump-html")
                {
                    AttachConsole(ATTACH_PARENT_PROCESS);
                    try { SetConsoleOutputCP(CP_UTF8); Console.OutputEncoding = new UTF8Encoding(false); } catch { }
                    Stream s;
                    EmbeddedResourceSlice slice;
                    if (FastResourceHost.TryServe(GeneratedAppManifest.StartUrl, out s, out slice))
                    {
                        using (s)
                        using (var reader = new StreamReader(s, Encoding.UTF8))
                        {
                            Console.WriteLine(reader.ReadToEnd());
                        }
                        return 0;
                    }
                    return 2;
                }
            }

            bool smokeUiMode = false;
            if (args != null)
            {
                for (int i = 0; i < args.Length; i++)
                {
                    if (string.Equals(args[i], "--smoke-ui", StringComparison.OrdinalIgnoreCase))
                    {
                        smokeUiMode = true;
                        AttachConsole(ATTACH_PARENT_PROCESS);
                        try { SetConsoleOutputCP(CP_UTF8); Console.OutputEncoding = new UTF8Encoding(false); } catch { }
                    }
                }
            }

            try { LaunchFiles = (args ?? new string[0]).Where(a => !string.IsNullOrWhiteSpace(a) && !a.StartsWith("--")).Take(32).Select(Path.GetFullPath).ToArray(); }
            catch (Exception ex) { MessageBox.Show("文件参数无效："+ex.Message,"打开文件失败");return 2; }
            return RunGui(bootClock, loaderReadyUs, resourceReadyUs, smokeUiMode);
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static int RunGui(Stopwatch bootClock, long loaderReadyUs, long resourceReadyUs, bool smokeUiMode)
        {
            string pkgId = !string.IsNullOrEmpty(GeneratedAppManifest.PackageName)
                ? GeneratedAppManifest.PackageName
                : GeneratedAppManifest.AppName;

            try
            {
                ActivateWindowMsgId = (int)RegisterWindowMessageW("WM_WV2_ACTIVATE_" + pkgId);
            }
            catch { }

            // Single-instance check when AllowMultiInstance is false
            if (!GeneratedAppManifest.AllowMultiInstance && !smokeUiMode)
            {
                bool createdNew = true;
                try
                {
                    string mutexName = "Local\\WV2_SINGLE_" + pkgId.Replace('\\', '_').Replace('/', '_');
                    _singleInstanceMutex = new Mutex(true, mutexName, out createdNew);
                }
                catch
                {
                    createdNew = true;
                }

                if (!createdNew)
                {
                    // Preserve file arguments when the single-instance mutex already exists.
                    if (LaunchFiles.Length > 0 && !FileLaunchChannel.Send(FileLaunchChannel.Name(pkgId), LaunchFiles))
                    {
                        MessageBox.Show("现有窗口未接收文件。请等待启动完成后，在现有窗口使用打开命令重试。", "打开文件失败", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                        return 3;
                    }
                    // Another instance is already running -> wake & bring its window to front and exit
                    if (ActivateWindowMsgId != 0)
                    {
                        try
                        {
                            PostMessageW(HWND_BROADCAST, (uint)ActivateWindowMsgId, IntPtr.Zero, IntPtr.Zero);
                        }
                        catch { }
                    }
                    return 0;
                }
            }

            try
            {
                SetProcessDPIAware();
            }
            catch { }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try
            {
                // WebView2 Runtime 未安装：弹窗引导下载，不再进入启动图 / 空白窗口。
                // 放在 try 内，退出时单实例互斥体由 finally 释放。
                if (!smokeUiMode && !RuntimeGuard.EnsureWebView2Runtime()) return 6;

                using (var form = new MainForm(bootClock, loaderReadyUs, resourceReadyUs, smokeUiMode))
                {
                    var hwnd = form.Handle;
                    form.Files.QueueOpen(LaunchFiles);
                    using (var channel = GeneratedAppManifest.AllowMultiInstance || smokeUiMode ? null : new FileLaunchChannel(FileLaunchChannel.Name(pkgId), paths => form.Files.QueueOpen(paths)))
                        Application.Run(form);
                }
            }
            finally
            {
                if (_singleInstanceMutex != null)
                {
                    try { _singleInstanceMutex.ReleaseMutex(); } catch { }
                    try { _singleInstanceMutex.Dispose(); } catch { }
                    _singleInstanceMutex = null;
                }
            }
            return 0;
        }

        private static bool IsDiagnosticMode(string[] args)
        {
            if (args == null || args.Length == 0) return false;
            string mode = args[0].Trim().ToLowerInvariant();
            return mode == "--self-test" || mode == "/selftest" || mode == "--dump-html";
        }

        public static long ElapsedMicroseconds(Stopwatch sw)
        {
            return (sw.ElapsedTicks * 1000000L) / Stopwatch.Frequency;
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static int RunSelfTest(Stopwatch bootClock, long loaderReadyUs, long resourceReadyUs)
        {
            AttachConsole(ATTACH_PARENT_PROCESS);
            try
            {
                SetConsoleOutputCP(CP_UTF8);
                Console.OutputEncoding = new UTF8Encoding(false);
            }
            catch { }

            int failures = 0;
            Action<bool,string> check=(ok,label)=>{ Console.WriteLine((ok?"PASS ":"FAIL ")+label);if(!ok)failures++; };
            check(IntPtr.Size == (Environment.Is64BitProcess ? 8 : 4), (Environment.Is64BitProcess ? "x64" : "x86") + " process");
            check(FastResourceHost.IsInitialized,"wwwroot asset host");
            check(ReadEmbeddedText(GeneratedAppManifest.StartPage)!=null,"configured start page");
            var assembly=Assembly.GetExecutingAssembly();
            using(var bridge=assembly.GetManifestResourceStream("HostBridge.js"))check(bridge!=null,"independent HostBridge helper");
            check(typeof(IHostBridge).IsAssignableFrom(typeof(JsBridge)),"main bridge contract");
            check(typeof(IHostBridge).IsAssignableFrom(typeof(ScriptWindowBridge)),"child bridge contract");
            check(File.Exists(NativeLoader.NativeLoaderPath),"native loader");
            var extDirs=ExternalAssetHost.GetDirs();
            check(extDirs!=null,"external dirs API ("+extDirs.Length+" configured)");
            string dummyDir,dummyPath;
            check(!ExternalAssetHost.TryResolveFile("/weight/../EasyTile.exe",out dummyDir,out dummyPath),"external dir traversal guard");
            string version;int hr;check(NativeLoader.ProbeWebView2Runtime(out version,out hr),"WebView2 Runtime: "+version);
            Console.WriteLine("No application DOM checks or online TTS calls. Failures: "+failures);
            return failures==0?0:1;
        }

        private static string ReadEmbeddedText(string relativePath)
        {
            Stream stream;
            EmbeddedResourceSlice slice;
            string url = "https://" + GeneratedAppManifest.VirtualHost + "/" + relativePath.TrimStart('/');
            if (!FastResourceHost.TryServe(url, out stream, out slice, false) || stream == null) return null;
            using (stream)
            using (var reader = new StreamReader(stream, Encoding.UTF8))
                return reader.ReadToEnd();
        }
    }
}
