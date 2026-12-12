using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace WebView2FastTemplate
{
    // Bounded, payload-free diagnostics for any application hosted by this template.
    // Do not log page URLs, messages, document contents, image data or exception messages.
    internal static class HostDiagnostics
    {
        private static int _installed;

        internal static void Install(string appDataRoot)
        {
            if (Interlocked.Exchange(ref _installed, 1) != 0) return;
            try { Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException); } catch { }
            try { Application.ThreadException += OnThreadException; } catch { }
        }

        private static void OnThreadException(object sender, ThreadExceptionEventArgs e)
        {
            try
            {
                MessageBox.Show("程序发生未处理的异常。请先保存可以保存的内容并重新启动。\n\n" +
                    "错误代码：" + ErrorCode(e.Exception),
                    "程序异常", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            catch { }
        }

        internal static string ErrorCode(Exception ex)
        {
            if (ex == null) return "unknown";
            try { return "0x" + unchecked((uint)Marshal.GetHRForException(ex)).ToString("X8", CultureInfo.InvariantCulture); }
            catch { return "unknown"; }
        }

        internal static void Exception(string action, Exception ex) { }

        internal static void WebViewFailure(string role, int serial, CoreWebView2ProcessFailedEventArgs args) { }

        internal static void Window(string action, int serial) { }

        internal static void Write(string action) { }
    }
}
