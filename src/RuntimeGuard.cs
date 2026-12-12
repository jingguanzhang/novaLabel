using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Win32;

namespace WebView2FastTemplate
{
    /// <summary>
    /// 运行环境加固：启动前检测 .NET Framework 4.8 与 WebView2 Runtime。
    /// 缺失时弹窗提示，用户点击按钮即用系统默认浏览器打开官方下载页。
    ///
    /// 约束：EnsureNet48 在 Main 最前面调用，此时低版本 .NET 4.x 仍可能在运行本程序，
    /// 所以这里只使用 .NET 4.0 就有的 API，且不引用 WebView2 类型（避免 JIT 提前失败）。
    /// </summary>
    internal static class RuntimeGuard
    {
        internal const string Net48Url = "https://dotnet.microsoft.com/zh-cn/download/dotnet-framework/net48";
        internal const string WebView2Url = "https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/consumer?form=MA13LH&cs=3641091416";

        // .NET Framework 4.8 的 Release 最小值（Windows 10 May 2019 Update 及以上自带为 528040，其余系统安装后为 528049 及以上）。
        private const int Net48MinRelease = 528040;

        private const uint MB_OK = 0x0, MB_ICONWARNING = 0x30, MB_TOPMOST = 0x40000;

        [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "MessageBoxW")]
        private static extern int MessageBoxNative(IntPtr hWnd, string text, string caption, uint type);

        // ───────────── .NET Framework 4.8 ─────────────

        /// <summary>已安装 .NET Framework 4.8（或更高）返回 true；否则弹窗并返回 false，调用方应直接退出。</summary>
        [MethodImpl(MethodImplOptions.NoInlining)]
        internal static bool EnsureNet48()
        {
            if (IsNet48OrLater()) return true;
            ShowMissingDialog(true, false);
            return false;
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        internal static bool IsNet48OrLater()
        {
            try
            {
                int? release = ReadNetFrameworkRelease(RegistryView.Registry32);
                int? release64 = null;
                if (Environment.Is64BitOperatingSystem) release64 = ReadNetFrameworkRelease(RegistryView.Registry64);

                bool keyFound = release.HasValue || release64.HasValue;
                // 注册表里没有 .NET 4.x 记录却仍在运行托管代码（例如 Wine / 精简环境）：不误拦截，交给后续流程。
                if (!keyFound) return true;

                int best = Math.Max(release ?? 0, release64 ?? 0);
                return best >= Net48MinRelease;
            }
            catch
            {
                return true; // 检测本身失败时放行，避免因注册表权限等问题把正常用户拦在门外
            }
        }

        // 返回 null 表示键不存在；返回 0 表示键存在但没有 Release 值（.NET 4.0 原版）。
        private static int? ReadNetFrameworkRelease(RegistryView view)
        {
            using (RegistryKey baseKey = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, view))
            using (RegistryKey key = baseKey.OpenSubKey(@"SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full"))
            {
                if (key == null) return null;
                object value = key.GetValue("Release");
                return value is int ? (int)value : 0;
            }
        }

        // ───────────── WebView2 Runtime ─────────────

        /// <summary>
        /// 在 NativeLoader.Initialize 之后调用。WebView2 Runtime 已安装返回 true；
        /// 确认未安装则弹窗并返回 false。原生 Loader 自身没加载成功时无法判断，放行给原有错误流程。
        /// </summary>
        [MethodImpl(MethodImplOptions.NoInlining)]
        internal static bool EnsureWebView2Runtime()
        {
            if (NativeLoader.LoaderModuleHandle == IntPtr.Zero) return true;
            string version;
            int hr;
            if (NativeLoader.ProbeWebView2Runtime(out version, out hr)) return true;
            ShowMissingDialog(false, true);
            return false;
        }

        /// <summary>运行中途才发现 Runtime 缺失（如启动后被卸载）时使用。</summary>
        internal static void ShowWebView2Missing()
        {
            ShowMissingDialog(false, true);
        }

        // ───────────── 弹窗 ─────────────

        private static void ShowMissingDialog(bool missingNet48, bool missingWebView2)
        {
            try
            {
                try { Application.EnableVisualStyles(); } catch { }
                // 已创建过窗口时再调用会抛 InvalidOperationException，忽略即可。
                try { Application.SetCompatibleTextRenderingDefault(false); } catch { }
                using (var dlg = new MissingRuntimeForm(missingNet48, missingWebView2)) dlg.ShowDialog();
            }
            catch
            {
                // WinForms 都起不来时退回系统原生消息框，至少让用户看到链接。
                var sb = new System.Text.StringBuilder("程序缺少必要的运行环境，请先安装后重新启动：\r\n\r\n");
                if (missingNet48)
                {
                    sb.Append("• Microsoft .NET Framework 4.8 Runtime（运行时）\r\n")
                      .Append("  ※ 备注：打开下载页后请选择下载「运行时 (Runtime)」，无需下载开发人员包。\r\n")
                      .Append("  ").Append(Net48Url).Append("\r\n\r\n");
                }
                if (missingWebView2)
                {
                    sb.Append("• Microsoft Edge WebView2 Runtime（运行时）\r\n  ")
                      .Append(WebView2Url).Append("\r\n");
                }
                MessageBoxNative(IntPtr.Zero, sb.ToString(), "缺少运行环境", MB_OK | MB_ICONWARNING | MB_TOPMOST);
            }
        }

        internal static bool OpenUrl(string url)
        {
            try
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
                return true;
            }
            catch { }
            try
            {
                Process.Start(new ProcessStartInfo("explorer.exe", "\"" + url + "\"") { UseShellExecute = false });
                return true;
            }
            catch { }
            try
            {
                Clipboard.SetText(url);
                MessageBox.Show("无法自动打开浏览器，下载链接已复制到剪贴板，请粘贴到浏览器地址栏打开：\r\n\r\n" + url,
                    "无法打开链接", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
            catch
            {
                MessageBox.Show("无法自动打开浏览器，请手动访问：\r\n\r\n" + url,
                    "无法打开链接", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
            return false;
        }

        private sealed class MissingRuntimeForm : Form
        {
            internal MissingRuntimeForm(bool missingNet48, bool missingWebView2)
            {
                Text = "缺少运行环境";
                Font = new Font("Microsoft YaHei UI", 9f);
                AutoScaleMode = AutoScaleMode.Dpi;
                FormBorderStyle = FormBorderStyle.FixedDialog;
                StartPosition = FormStartPosition.CenterScreen;
                MinimizeBox = false;
                MaximizeBox = false;
                ShowInTaskbar = true;
                TopMost = true;
                AutoSize = true;
                AutoSizeMode = AutoSizeMode.GrowAndShrink;
                Padding = new Padding(20, 18, 20, 16);

                var layout = new FlowLayoutPanel
                {
                    FlowDirection = FlowDirection.TopDown,
                    WrapContents = false,
                    AutoSize = true,
                    AutoSizeMode = AutoSizeMode.GrowAndShrink,
                    Dock = DockStyle.Fill,
                    Margin = Padding.Empty
                };
                Controls.Add(layout);

                layout.Controls.Add(MakeLabel("程序无法启动：本机缺少必要的运行环境。", true));

                var items = new List<string>();
                if (missingNet48) items.Add("• Microsoft .NET Framework 4.8 Runtime（运行时）");
                if (missingWebView2) items.Add("• Microsoft Edge WebView2 Runtime（运行时）");
                layout.Controls.Add(MakeLabel(string.Join("\r\n", items.ToArray()), false));

                if (missingNet48)
                {
                    var tipBox = new Panel
                    {
                        AutoSize = true,
                        AutoSizeMode = AutoSizeMode.GrowAndShrink,
                        BackColor = Color.FromArgb(255, 247, 237),
                        BorderStyle = BorderStyle.FixedSingle,
                        Padding = new Padding(10, 8, 10, 8),
                        Margin = new Padding(0, 2, 0, 10)
                    };
                    var tipLabel = new Label
                    {
                        Text = "备注：打开微软官方下载页后，请务必选择下载「运行时 (Runtime)」（运行应用 - Runtime，支持在线/离线安装程序），无需下载「开发人员包 (Developer Pack)」。",
                        AutoSize = true,
                        MaximumSize = new Size(420, 0),
                        ForeColor = Color.FromArgb(180, 83, 9),
                        Font = new Font("Microsoft YaHei UI", 9f, FontStyle.Bold),
                        Margin = Padding.Empty
                    };
                    tipBox.Controls.Add(tipLabel);
                    layout.Controls.Add(tipBox);
                }

                layout.Controls.Add(MakeLabel(
                    missingNet48
                        ? "请点击下方按钮打开官方下载页，下载并安装「运行时 (Runtime)」完成后重新启动本程序。"
                        : "请点击下方按钮打开官方下载页，安装完成后重新启动本程序。",
                    false));

                var buttons = new FlowLayoutPanel
                {
                    FlowDirection = FlowDirection.LeftToRight,
                    WrapContents = false,
                    AutoSize = true,
                    AutoSizeMode = AutoSizeMode.GrowAndShrink,
                    Margin = new Padding(0, 10, 0, 0)
                };
                if (missingNet48) buttons.Controls.Add(MakeButton("下载 .NET 4.8 运行时", Net48Url));
                if (missingWebView2) buttons.Controls.Add(MakeButton("下载 WebView2 运行时", WebView2Url));

                var exit = new Button
                {
                    Text = "退出",
                    AutoSize = true,
                    AutoSizeMode = AutoSizeMode.GrowAndShrink,
                    MinimumSize = new Size(72, 32),
                    Padding = new Padding(10, 2, 10, 2),
                    Margin = new Padding(0, 0, 0, 0),
                    DialogResult = DialogResult.Cancel
                };
                buttons.Controls.Add(exit);
                layout.Controls.Add(buttons);
                CancelButton = exit;
            }

            private static Label MakeLabel(string text, bool bold)
            {
                var label = new Label
                {
                    Text = text,
                    AutoSize = true,
                    MaximumSize = new Size(440, 0),
                    Margin = new Padding(0, 0, 0, 8)
                };
                if (bold) label.Font = new Font("Microsoft YaHei UI", 10.5f, FontStyle.Bold);
                return label;
            }

            private Button MakeButton(string text, string url)
            {
                var button = new Button
                {
                    Text = text,
                    AutoSize = true,
                    AutoSizeMode = AutoSizeMode.GrowAndShrink,
                    MinimumSize = new Size(150, 32),
                    Padding = new Padding(10, 2, 10, 2),
                    Margin = new Padding(0, 0, 10, 0)
                };
                button.Click += delegate { OpenUrl(url); };
                return button;
            }
        }
    }
}
