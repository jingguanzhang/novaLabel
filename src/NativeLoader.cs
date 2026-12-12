using System;
using System.IO;
using System.Runtime.InteropServices;

namespace WebView2FastTemplate
{
    // WebView2 assemblies and loader are restored by NuGet and copied by MSBuild.
    internal static class NativeLoader
    {
        private static IntPtr _module;
        private static string _appDataRoot;
        private static string _nativeLoaderPath;
        internal static string AppDataRoot { get { return _appDataRoot; } }
        internal static string NativeLoaderPath { get { return _nativeLoaderPath; } }
        internal static string NativeLoaderDir { get { return Path.GetDirectoryName(_nativeLoaderPath); } }
        internal static IntPtr LoaderModuleHandle { get { return _module; } }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr LoadLibraryW(string path);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool SetDllDirectoryW(string path);
        [DllImport("WebView2Loader.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        private static extern int GetAvailableCoreWebView2BrowserVersionString(string browserExecutableFolder, out IntPtr versionInfo);

        internal static void Initialize()
        {
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            _appDataRoot = Path.Combine(string.IsNullOrEmpty(local) ? Path.GetTempPath() : local, GeneratedAppManifest.PackageName);
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string architecture = Environment.Is64BitProcess ? "x64" : "x86";
            string[] candidates = {
                Path.Combine(baseDir, "WebView2Loader.dll"),
                Path.Combine(baseDir, architecture, "WebView2Loader.dll"),
                Path.Combine(baseDir, "runtimes", "win-" + architecture, "native", "WebView2Loader.dll")
            };
            foreach (string path in candidates)
                if (File.Exists(path)) { _nativeLoaderPath = path; break; }
            if (_nativeLoaderPath == null)
                _nativeLoaderPath = Path.Combine(baseDir, "runtimes", "win-" + architecture, "native", "WebView2Loader.dll");
            if (File.Exists(_nativeLoaderPath))
            {
                SetDllDirectoryW(Path.GetDirectoryName(_nativeLoaderPath));
                _module = LoadLibraryW(_nativeLoaderPath);
            }
        }

        internal static bool ProbeWebView2Runtime(out string versionOrError, out int hresult)
        {
            versionOrError = null; hresult = 0;
            try
            {
                IntPtr version;
                hresult = GetAvailableCoreWebView2BrowserVersionString(null, out version);
                if (hresult == 0 && version != IntPtr.Zero)
                {
                    versionOrError = Marshal.PtrToStringUni(version);
                    Marshal.FreeCoTaskMem(version);
                    return !string.IsNullOrEmpty(versionOrError);
                }
                versionOrError = "HRESULT 0x" + hresult.ToString("X8") + " (WebView2 Runtime 未安装)";
                return false;
            }
            catch (Exception ex) { hresult = Marshal.GetHRForException(ex); versionOrError = ex.Message; return false; }
        }
    }
}
