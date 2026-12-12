using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace WebView2FastTemplate
{
    internal sealed class MainForm : Form
    {
        private readonly Stopwatch _bootClock;
        private readonly long _loaderReadyUs;
        private readonly long _resourceReadyUs;
        private readonly bool _smokeUiMode;
        private readonly JsBridge _jsBridge;
        internal readonly FileHostService Files;
        private readonly HostServices Services;
        private readonly FormBorderStyle _defaultBorderStyle;

        private long _windowShownUs;
        private long _webviewEnvReadyUs;
        private long _navigationStartedUs;

        private WebView2 _webView;
        private ScriptWindowService _scriptWindows;
        private HostUpdateCoordinator _updates;
        private ulong _updateNavigationId;
        private bool _webviewReady;
        private bool _firstNavigationCompleted;
        private string _fallbackStatusMessage;

        private SplashForm _splashForm;
        private Timer _defaultSplashTimer;
        private Timer _minimumSplashTimer;
        private Timer _revealFadeTimer;
        private readonly Stopwatch _revealFadeClock = new Stopwatch();
        private Timer _firstPaintTimer;
        private Timer _navigationSafetyTimer;
        private readonly Stopwatch _splashClock = new Stopwatch();
        private bool _revealRequested;
        private bool _closing;
        private int _dotCount = 1;
        private float _dpiScale = 1.0f;

        private FormWindowState _prevWindowState = FormWindowState.Normal;
        private FormBorderStyle _prevBorderStyle = FormBorderStyle.Sizable;
        private FormWindowState _lastNotifiedState = FormWindowState.Normal;
        private bool _isFullscreen;
        private bool _maximizeShowTaskbar = true;

        private const int WM_SETFOCUS = 0x0007;
        private const int WM_KILLFOCUS = 0x0008;
        private const int WM_GETMINMAXINFO = 0x0024;
        private const int WM_INPUTLANGCHANGE = 0x0051;
        private const int WM_NCHITTEST = 0x0084;
        private const int WM_IME_NOTIFY = 0x0282;

        protected override bool CanEnableIme
        {
            get { return true; }
        }
        private const int HTLEFT = 10;
        private const int HTRIGHT = 11;
        private const int HTTOP = 12;
        private const int HTTOPLEFT = 13;
        private const int HTTOPRIGHT = 14;
        private const int HTBOTTOM = 15;
        private const int HTBOTTOMLEFT = 16;
        private const int HTBOTTOMRIGHT = 17;

        // DOM-level guard script injected before any page script when disableDevMode is true.
        // Note: Uses e.preventDefault() WITHOUT e.stopPropagation() on common keys (Ctrl+S, Ctrl+F, Ctrl+P, F5, etc.)
        // so the browser's native action is blocked while custom JavaScript keydown listeners in the web page still work!
        internal const string DisableDevModeGuardScript = @"
(function(){
  'use strict';
  window.addEventListener('contextmenu', function(e){
    e.preventDefault();
  }, false);
  window.addEventListener('wheel', function(e){
    if (e.ctrlKey) {
      e.preventDefault();
    }
  }, { capture: true, passive: false });
  window.addEventListener('dragstart', function(e){
    var tag = e.target && e.target.tagName ? e.target.tagName.toUpperCase() : '';
    if (tag === 'A' || tag === 'IMG') {
      e.preventDefault();
    }
  }, false);
  window.addEventListener('keydown', function(e){
    var k = (e.key || '').toUpperCase();
    var code = e.keyCode || 0;
    // Hard-block DevTools & View-Source shortcuts (F12, Ctrl+Shift+I/J/C, Ctrl+U)
    if (code === 123 || k === 'F12' ||
        (e.ctrlKey && e.shiftKey && (k === 'I' || k === 'J' || k === 'C')) ||
        (e.ctrlKey && k === 'U')) {
      e.preventDefault();
      e.stopPropagation();
      return false;
    }
    // For browser shortcuts (F3, F5, F7, Ctrl+R/P/S/F/G/H/J/N/T/W, Alt+Left/Right):
    // Only preventDefault() so the browser does not refresh/print/save-html,
    // while allowing the web page's own JavaScript keydown listeners (e.g. custom Ctrl+S / Ctrl+F) to fire normally!
    if (code === 114 || code === 116 || code === 118 ||
        k === 'F3' || k === 'F5' || k === 'F7') {
      e.preventDefault();
      return;
    }
    if (e.ctrlKey && (k === 'R' || k === 'P' || k === 'S' || k === 'F' ||
                      k === 'G' || k === 'H' || k === 'J' || k === 'N' || k === 'T' || k === 'W' ||
                      k === '+' || k === '-' || k === '=' || k === '0')) {
      e.preventDefault();
      return;
    }
    if (e.altKey && (k === 'ARROWLEFT' || k === 'ARROWRIGHT' || k === 'HOME')) {
      e.preventDefault();
      return;
    }
  }, false);
})();";

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT
        {
            public int X;
            public int Y;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MINMAXINFO
        {
            public POINT ptReserved;
            public POINT ptMaxSize;
            public POINT ptMaxPosition;
            public POINT ptMinTrackSize;
            public POINT ptMaxTrackSize;
        }

        [DllImport("user32.dll")]
        private static extern uint GetDpiForSystem();

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        internal JsBridge Bridge
        {
            get { return _jsBridge; }
        }

        internal bool IsFullscreen
        {
            get { return _isFullscreen; }
        }

        internal bool MaximizeShowTaskbar
        {
            get { return _maximizeShowTaskbar; }
        }

        public MainForm(Stopwatch bootClock, long loaderReadyUs, long resourceReadyUs, bool smokeUiMode)
        {
            _bootClock = bootClock;
            _loaderReadyUs = loaderReadyUs;
            _resourceReadyUs = resourceReadyUs;
            _smokeUiMode = smokeUiMode;
            _jsBridge = new JsBridge(this);
            Files = new FileHostService(this, PostRawJsonMessage, () => _webView?.CoreWebView2?.Source);
            Services = new HostServices(this, PostRawJsonMessage, () => _webView?.CoreWebView2?.Source, _jsBridge);

            SetStyle(
                ControlStyles.Opaque |
                ControlStyles.AllPaintingInWmPaint |
                ControlStyles.UserPaint |
                ControlStyles.OptimizedDoubleBuffer,
                true);

            _dpiScale = DetectDpiScale();

            Text = GeneratedAppManifest.WindowTitle;
            BackColor = Color.FromArgb(GeneratedAppManifest.BgR, GeneratedAppManifest.BgG, GeneratedAppManifest.BgB);
            ForeColor = Color.FromArgb(226, 232, 240);
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(GeneratedAppManifest.DefaultWidth, GeneratedAppManifest.DefaultHeight);
            MinimumSize = new Size(GeneratedAppManifest.MinWidth, GeneratedAppManifest.MinHeight);

            // Hide the default Windows top titlebar while keeping a crisp border and 8-way edge drag resizing
            _defaultBorderStyle = FormBorderStyle.None;
            FormBorderStyle = _defaultBorderStyle;
            UpdateBorderPadding();

            try
            {
                Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch { }

            KeyPreview = true;

            // Splash Mode 0 ("none" / 无前置启动页):
            // Keep MainForm completely invisible (Opacity = 0) while WebView2 initializes and paints the first frame
            // so the user NEVER sees a black/dark/blank window flash before the webpage is ready!
            if (GeneratedAppManifest.SplashMode == 0)
            {
                Opacity = 0;
            }
            // Splash Mode 2 ("image" / 自定义PNG透明启动图):
            // Show independent per-pixel alpha SplashForm centered on screen while MainForm initializes WebView2
            else if (GeneratedAppManifest.SplashMode == 2)
            {
                try
                {
                    Opacity = 0;
                    _splashForm = new SplashForm();
                    _splashForm.Shown += (sender, args) => _splashClock.Restart();
                    _splashForm.Show();
                }
                catch
                {
                    if (_splashForm != null) { _splashForm.Dispose(); _splashForm = null; }
                    _splashClock.Reset();
                    Opacity = 1;
                }
            }
            else if (GeneratedAppManifest.SplashMode == 1)
            {
                // Splash Mode 1 ("default" / 默认前置页): animate dots on MainForm canvas
                _defaultSplashTimer = new Timer
                {
                    Interval = Math.Max(80, GeneratedAppManifest.SplashDotIntervalMs)
                };
                _defaultSplashTimer.Tick += (s, e) =>
                {
                    if (_firstNavigationCompleted)
                    {
                        _defaultSplashTimer.Stop();
                        return;
                    }
                    _dotCount = (_dotCount % 3) + 1;
                    Invalidate();
                };
                _defaultSplashTimer.Start();
            }
        }

        private static float DetectDpiScale()
        {
            try
            {
                uint dpi = GetDpiForSystem();
                if (dpi >= 72 && dpi <= 480) return dpi / 96.0f;
            }
            catch { }
            return 1.0f;
        }

        private void UpdateBorderPadding()
        {
            Padding desired = (WindowState == FormWindowState.Normal && !_isFullscreen)
                ? new Padding(2)
                : Padding.Empty;
            if (Padding != desired)
            {
                Padding = desired;
                Invalidate();
            }
        }

        internal static int HitTestBorder(Form form, IntPtr lParam)
        {
            if (form == null || form.WindowState != FormWindowState.Normal) return 0;
            int xy = unchecked((int)lParam.ToInt64());
            int sx = (short)(xy & 0xFFFF);
            int sy = (short)((xy >> 16) & 0xFFFF);
            Point pt = form.PointToClient(new Point(sx, sy));
            int w = form.ClientSize.Width;
            int h = form.ClientSize.Height;
            const int edge = 6;
            const int corner = 12;

            bool left = pt.X >= 0 && pt.X < edge;
            bool right = pt.X <= w && pt.X >= w - edge;
            bool top = pt.Y >= 0 && pt.Y < edge;
            bool bottom = pt.Y <= h && pt.Y >= h - edge;

            if (top && pt.X < corner) return HTTOPLEFT;
            if (top && pt.X >= w - corner) return HTTOPRIGHT;
            if (bottom && pt.X < corner) return HTBOTTOMLEFT;
            if (bottom && pt.X >= w - corner) return HTBOTTOMRIGHT;
            if (left && pt.Y < corner) return HTTOPLEFT;
            if (right && pt.Y < corner) return HTTOPRIGHT;
            if (left && pt.Y >= h - corner) return HTBOTTOMLEFT;
            if (right && pt.Y >= h - corner) return HTBOTTOMRIGHT;
            if (left) return HTLEFT;
            if (right) return HTRIGHT;
            if (top) return HTTOP;
            if (bottom) return HTBOTTOM;
            return 0;
        }

        internal static void DrawWindowBorder(Graphics g, Size clientSize)
        {
            if (g == null || clientSize.Width <= 2 || clientSize.Height <= 2) return;
            using (var outerPen = new Pen(Color.FromArgb(40, 86, 123), 1f))
            using (var innerPen = new Pen(Color.FromArgb(141, 168, 184), 1f))
            {
                g.DrawRectangle(outerPen, 0, 0, clientSize.Width - 1, clientSize.Height - 1);
                g.DrawRectangle(innerPen, 1, 1, clientSize.Width - 3, clientSize.Height - 3);
            }
        }

        protected override void WndProc(ref Message m)
        {
            // When AllowMultiInstance is false and the user launches a second EXE instance,
            // wake up and bring this existing window to the foreground.
            if (Program.ActivateWindowMsgId != 0 && m.Msg == Program.ActivateWindowMsgId)
            {
                try
                {
                    if (_splashForm != null && (!_firstNavigationCompleted || _revealFadeTimer != null))
                    {
                        _splashForm.BringToFront();
                        return;
                    }
                    if (WindowState == FormWindowState.Minimized)
                    {
                        RestoreWindow();
                    }
                    if (Opacity < 1.0 && _firstNavigationCompleted)
                    {
                        Opacity = 1.0;
                    }
                    Show();
                    Activate();
                    BringToFront();
                    SetForegroundWindow(Handle);
                }
                catch { }
                return;
            }

            if (m.Msg == WM_NCHITTEST && WindowState == FormWindowState.Normal && !_isFullscreen)
            {
                int ht = HitTestBorder(this, m.LParam);
                if (ht != 0)
                {
                    m.Result = new IntPtr(ht);
                    return;
                }
            }

            if (m.Msg == WM_SETFOCUS || m.Msg == WM_KILLFOCUS || m.Msg == WM_INPUTLANGCHANGE || m.Msg == WM_IME_NOTIFY)
            {
                DefWndProc(ref m);
                if (m.Msg == WM_SETFOCUS && !_closing && !IsDisposed && !Disposing && _webView != null && !_webView.IsDisposed && _webView.Visible)
                {
                    try { _webView.Focus(); } catch { }
                }
                return;
            }

            base.WndProc(ref m);

            // Handle WM_GETMINMAXINFO so borderless (Frameless) or taskbar-hiding maximization
            // accurately respects or covers the Windows system taskbar (WorkingArea vs Bounds).
            if (m.Msg == WM_GETMINMAXINFO && FormBorderStyle == FormBorderStyle.None)
            {
                try
                {
                    Screen screen = Screen.FromControl(this) ?? Screen.PrimaryScreen;
                    Rectangle bounds = screen.Bounds;
                    Rectangle work = screen.WorkingArea;

                    MINMAXINFO mmi = (MINMAXINFO)Marshal.PtrToStructure(m.LParam, typeof(MINMAXINFO));
                    if (_maximizeShowTaskbar && !_isFullscreen)
                    {
                        // Show Windows system taskbar: constrain maximized window to WorkingArea
                        mmi.ptMaxPosition.X = Math.Abs(work.Left - bounds.Left);
                        mmi.ptMaxPosition.Y = Math.Abs(work.Top - bounds.Top);
                        mmi.ptMaxSize.X = work.Width;
                        mmi.ptMaxSize.Y = work.Height;
                    }
                    else
                    {
                        // Hide Windows system taskbar: cover the entire monitor Bounds
                        mmi.ptMaxPosition.X = 0;
                        mmi.ptMaxPosition.Y = 0;
                        mmi.ptMaxSize.X = bounds.Width;
                        mmi.ptMaxSize.Y = bounds.Height;
                    }
                    Marshal.StructureToPtr(mmi, m.LParam, true);
                }
                catch { }
            }
        }

        /// <summary>
        /// Maximize the window with optional control over whether the Windows system taskbar is visible.
        /// </summary>
        /// <param name="showSystemTaskbar">true (default) to keep the Windows taskbar visible; false to cover the taskbar.</param>
        internal void MaximizeWindow(bool showSystemTaskbar = true)
        {
            if (_isFullscreen)
            {
                _isFullscreen = false;
            }

            bool modeChanged = (_maximizeShowTaskbar != showSystemTaskbar);
            _maximizeShowTaskbar = showSystemTaskbar;

            if (WindowState == FormWindowState.Maximized && modeChanged)
            {
                WindowState = FormWindowState.Normal;
            }

            if (showSystemTaskbar)
            {
                // Keep Windows system taskbar visible
                FormBorderStyle = _defaultBorderStyle;
                if (FormBorderStyle == FormBorderStyle.None)
                {
                    Screen screen = Screen.FromControl(this) ?? Screen.PrimaryScreen;
                    MaximizedBounds = screen.WorkingArea;
                }
                else
                {
                    MaximizedBounds = Rectangle.Empty;
                }
            }
            else
            {
                // Hide Windows system taskbar (cover full monitor bounds)
                FormBorderStyle = FormBorderStyle.None;
                MaximizedBounds = Rectangle.Empty;
            }

            WindowState = FormWindowState.Maximized;
            NotifyWindowStateChanged();
        }

        /// <summary>
        /// Restore the window to normal state and restore its configured border style (Frameless or Sizable).
        /// </summary>
        internal void RestoreWindow()
        {
            _isFullscreen = false;
            _maximizeShowTaskbar = true;
            FormBorderStyle = _defaultBorderStyle;
            MaximizedBounds = Rectangle.Empty;

            if (WindowState != FormWindowState.Normal)
            {
                WindowState = FormWindowState.Normal;
            }
            Activate();
            NotifyWindowStateChanged();
        }

        protected override void OnLoad(EventArgs e)
        {
            base.OnLoad(e);
            // Maximize before the window is shown. Smoke UI drives its own maximize/restore sequence.
            if (GeneratedAppManifest.StartMaximized && !_smokeUiMode)
            {
                MaximizeWindow(true);
            }
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            _windowShownUs = Program.ElapsedMicroseconds(_bootClock);
            if (GeneratedAppManifest.SplashMode == 1) _splashClock.Restart();
            // Never await the minimum display duration here. WebView2 starts immediately.
            _ = InitializeWebViewAsync();

            if (_smokeUiMode)
            {
                var timer = new Timer { Interval = 450 };
                timer.Tick += (s, args) =>
                {
                    timer.Stop();
                    CloseSplashAndRevealMain();

                    // Exercise JsBridge Window Controls:
                    // Maximize(showTaskbar=true) -> Maximize(showTaskbar=false) -> Restore -> Minimize -> Restore -> Close
                    string s1 = _jsBridge.Maximize(true);
                    string s2 = _jsBridge.Maximize(false);
                    string s3 = _jsBridge.Restore();
                    string s4 = _jsBridge.Minimize();
                    string s5 = _jsBridge.Restore();

                    Console.WriteLine(string.Format(
                        "[SMOKE-UI] WinForms Host Window HWND=0x{0:X} (SplashMode={1}, Frameless={2}, DisableDevMode={3}) rendered in {4:F2} ms | JsBridge(MaxTaskbar={5}, MaxFull={6}, Restore={7}, Min={8}, Restore={9}) -> Closing",
                        Handle.ToInt64(),
                        GeneratedAppManifest.SplashModeName,
                        GeneratedAppManifest.Frameless,
                        GeneratedAppManifest.DisableDevMode,
                        _windowShownUs / 1000.0,
                        s1, s2, s3, s4, s5));
                    _jsBridge.Close();
                };
                timer.Start();
            }
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            UpdateBorderPadding();
            if (_webviewReady && WindowState != _lastNotifiedState)
            {
                _lastNotifiedState = WindowState;
                NotifyWindowStateChanged();
            }
        }

        private void NotifyWindowStateChanged()
        {
            if (!_webviewReady || _webView == null || _webView.CoreWebView2 == null) return;
            try
            {
                string state = _jsBridge.GetWindowState();
                string json = string.Format(
                    "{{\"type\":\"windowState\",\"state\":\"{0}\",\"showSystemTaskbar\":{1}}}",
                    EscapeJson(state),
                    _maximizeShowTaskbar ? "true" : "false");
                if (HostSecurity.IsTrusted(_webView.CoreWebView2.Source))
                    _webView.CoreWebView2.PostWebMessageAsJson(json);
            }
            catch { }
        }

        // All existing first-paint, 28ms, safety and error paths request reveal through this gate.
        // _firstNavigationCompleted means "reveal started", not "ready but still waiting".
        private void CloseSplashAndRevealMain()
        {
            if (_closing || IsDisposed || Disposing || _firstNavigationCompleted) return;
            _revealRequested = true;
            if (_splashForm != null) _splashForm.SetStartupReady();
            TryRevealMain();
        }

        private void TryRevealMain()
        {
            if (_closing || IsDisposed || Disposing || _firstNavigationCompleted || !_revealRequested) return;
            int remaining = _splashClock.IsRunning && GeneratedAppManifest.SplashMode != 0
                ? StartupPresentation.RemainingDelay(GeneratedAppManifest.SplashMinDurationMs, _splashClock.ElapsedMilliseconds)
                : 0;
            if (remaining > 0)
            {
                if (_minimumSplashTimer == null)
                {
                    _minimumSplashTimer = new Timer();
                    _minimumSplashTimer.Tick += (sender, args) => TryRevealMain();
                }
                // A WinForms timer yields the UI thread. No Sleep, Wait or busy loop.
                _minimumSplashTimer.Interval = Math.Max(1, remaining);
                _minimumSplashTimer.Start();
                return;
            }

            _firstNavigationCompleted = true;
            StopTimer(ref _minimumSplashTimer);
            StopTimer(ref _firstPaintTimer);
            StopTimer(ref _navigationSafetyTimer);
            if (_webView != null && !_webView.IsDisposed) _webView.Visible = true;
            StopTimer(ref _defaultSplashTimer);
            // Only image-splash transitions animate. No-splash/default mode keeps its prior behavior.
            if (GeneratedAppManifest.SplashFadeDurationMs > 0 && _splashForm != null &&
                !_splashForm.IsDisposed && _splashForm.CanFade && Opacity < 1.0)
            {
                _revealFadeClock.Restart();
                _revealFadeTimer = new Timer { Interval = 16 };
                _revealFadeTimer.Tick += (sender, args) => AdvanceRevealFade();
                try
                {
                    _splashForm.SetFadeOpacity(1.0);
                    _revealFadeTimer.Start();
                }
                catch { FinishReveal(); }
                return;
            }
            FinishReveal();
        }

        private void AdvanceRevealFade()
        {
            if (_closing || IsDisposed || Disposing)
            {
                StopTimer(ref _revealFadeTimer);
                _revealFadeClock.Stop();
                return;
            }
            double progress = StartupPresentation.FadeProgress(
                _revealFadeClock.Elapsed.TotalMilliseconds, GeneratedAppManifest.SplashFadeDurationMs);
            try
            {
                // Leave the splash on top until the main window is opaque; no intermediate Hide/Show.
                Opacity = progress;
                if (_splashForm != null && !_splashForm.IsDisposed) _splashForm.SetFadeOpacity(1.0 - progress);
            }
            catch
            {
                // If layered-window animation is unavailable, finish normally rather than strand a hidden window.
                FinishReveal();
                return;
            }
            if (progress >= 1.0) FinishReveal();
        }

        private void FinishReveal()
        {
            StopTimer(ref _revealFadeTimer);
            _revealFadeClock.Stop();
            if (_closing || IsDisposed || Disposing) return;
            bool needsActivation = Opacity < 1.0 || _splashForm != null;
            Opacity = 1.0;
            DisposeSplash();
            if (needsActivation && WindowState != FormWindowState.Minimized) Activate();
            Invalidate();
        }

        private static void StopTimer(ref Timer timer)
        {
            if (timer == null) return;
            timer.Stop();
            timer.Dispose();
            timer = null;
        }

        private void DisposeSplash()
        {
            _splashClock.Stop();
            StopTimer(ref _defaultSplashTimer);
            if (_splashForm != null)
            {
                try { _splashForm.Close(); _splashForm.Dispose(); } catch { }
                _splashForm = null;
            }
        }

        private async Task InitializeWebViewAsync()
        {
            try
            {
                try
                {
                    CoreWebView2Environment.SetLoaderDllFolderPath(NativeLoader.NativeLoaderDir);
                }
                catch { }

                string probeVer;
                int probeHr;
                if (!NativeLoader.ProbeWebView2Runtime(out probeVer, out probeHr))
                {
                    _fallbackStatusMessage = "WebView2 Runtime Notice: " + probeVer;
                    CloseSplashAndRevealMain();
                    return;
                }

                HostDiagnostics.Write("webview.runtime version=" + probeVer);
                string userDataFolder = Path.Combine(NativeLoader.AppDataRoot, "UserData");
                var envOptions = new CoreWebView2EnvironmentOptions(GeneratedAppManifest.BrowserArgs);

                Task<CoreWebView2Environment> envTask = CoreWebView2Environment.CreateAsync(
                    null,
                    userDataFolder,
                    envOptions);

                _webView = new HostWebView
                {
                    Dock = DockStyle.Fill,
                    DefaultBackgroundColor = (GeneratedAppManifest.SplashMode == 0)
                        ? Color.Transparent
                        : Color.FromArgb(
                            255,
                            GeneratedAppManifest.BgR,
                            GeneratedAppManifest.BgG,
                            GeneratedAppManifest.BgB),
                    // When SplashMode is 0 ("none") or 2 ("image"), MainForm itself has Opacity = 0,
                    // so keeping _webView.Visible = true lets Chromium rasterize the first frame immediately
                    // into the DirectComposition surface BEFORE MainForm sets Opacity = 1.0 (eliminating any black flash!).
                    Visible = (GeneratedAppManifest.SplashMode != 1)
                };

                Controls.Add(_webView);

                CoreWebView2Environment env = await envTask;
                if (_closing || IsDisposed || Disposing) return;
                await _webView.EnsureCoreWebView2Async(env);
                if (_closing || IsDisposed || Disposing) return;

                _webviewEnvReadyUs = Program.ElapsedMicroseconds(_bootClock);

                CoreWebView2 core = _webView.CoreWebView2;
                HostDiagnostics.Write("main.webview-ready");
                core.ProcessFailed += (sender, failure) =>
                {
                    HostDiagnostics.WebViewFailure("main", 0, failure);
                    try
                    {
                        if (!_closing && (failure.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                            failure.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited))
                            BeginInvoke(new Action(() =>
                            {
                                if (!_closing && !IsDisposed)
                                    MessageBox.Show(this, "浏览器进程异常退出。请重新启动应用。", "浏览器进程异常", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                            }));
                    }
                    catch { }
                };
                await WebViewHostSetup.EnsureAssetCacheFreshAsync(core);
                if (_closing || IsDisposed || Disposing) return;

                // Apply DevMode / Kiosk Hardening Settings:
                // When DisableDevMode is true, disable browser shortcuts, right-click menu, DevTools, status bar, zoom, swipe navigation & built-in error pages.
                WebViewHostSetup.ApplySettings(core);
                if (_closing || IsDisposed || Disposing) return;
                // Expose standalone JsBridge object to JavaScript:
                // 1) Direct COM HostObject: window.chrome.webview.hostObjects.bridge
                // 2) WebMessage RPC: window.chrome.webview.postMessage(...) -> _jsBridge.HandleWebMessage
                HostSecurity.Bind(core, _jsBridge);
                _scriptWindows = new ScriptWindowService(this, env, _jsBridge);
                PdfService.SetEnvironment(env);
                _jsBridge.AttachScriptWindows(_scriptWindows);
                await WebViewHostSetup.InstallHostBridgeAsync(core, true);
                if (_closing || IsDisposed || Disposing) return;
                core.WebMessageReceived += OnWebMessageReceived;
                Files.Attach(core);
                Services.Attach(core);

                // Intercept default WebView2 downloads and prompt user with native C# SaveFileDialog
                // while keeping Chromium's native C++ zero-copy disk streaming for large files
                core.DownloadStarting += OnDownloadStarting;

                // Register Zero-Copy In-Memory Virtual Domain (https://app.local/*)
                EmbeddedVirtualHost.Attach(core);

                // Generic update check: the first successfully loaded trusted main
                // document starts a five-second delay; subwindows never check.
                _updates = new HostUpdateCoordinator(GeneratedAppManifest.UpdateApiUrl,
                    GeneratedAppManifest.PackageName, GeneratedAppManifest.AppVersion, notice =>
                    {
                        if (_closing || IsDisposed || Disposing || _webView == null ||
                            _webView.CoreWebView2 != core || !HostSecurity.IsTrusted(core.Source)) return false;
                        try { core.PostWebMessageAsJson(BridgeJson.Serialize(notice)); return true; }
                        catch { return false; }
                    });
                core.NavigationStarting += (s, args) =>
                {
                    _updateNavigationId = args.NavigationId;
                    if (_updates != null) _updates.NavigationStarting();
                };

                // Reveal WebView2 & close SplashForm right after the entry page's first frame is painted by the GPU compositor
                core.NavigationCompleted += (s, args) =>
                {
                    if (_closing || IsDisposed) return;
                    if (_updates != null && args.NavigationId == _updateNavigationId)
                        _updates.NavigationCompleted(args.IsSuccess && HostSecurity.IsTrusted(core.Source));
                    if (_webView != null && !_webView.Visible &&
                        (GeneratedAppManifest.SplashMode != 1 || _firstNavigationCompleted))
                    {
                        _webView.Visible = true;
                    }
                    try
                    {
                        core.ExecuteScriptAsync("requestAnimationFrame(function(){requestAnimationFrame(function(){try{window.chrome.webview.postMessage('__first_paint__');}catch(e){}});});");
                    }
                    catch { }

                    if (!_firstNavigationCompleted && _firstPaintTimer == null)
                    {
                        _firstPaintTimer = new Timer { Interval = 28 };
                        _firstPaintTimer.Tick += (ts, ta) =>
                        {
                            StopTimer(ref _firstPaintTimer);
                            CloseSplashAndRevealMain();
                        };
                        _firstPaintTimer.Start();
                    }
                };

                WebViewHostSetup.MapLocalAssets(core);

                _navigationStartedUs = Program.ElapsedMicroseconds(_bootClock);
                _webviewReady = true;
                core.Navigate(GeneratedAppManifest.StartUrl);

                // Safety fallback timer in case index.html loads a slow external asset that delays NavigationCompleted
                _navigationSafetyTimer = new Timer { Interval = 2000 };
                _navigationSafetyTimer.Tick += (st, sa) =>
                {
                    StopTimer(ref _navigationSafetyTimer);
                    if (!_firstNavigationCompleted) CloseSplashAndRevealMain();
                };
                _navigationSafetyTimer.Start();
            }
            catch (Exception ex)
            {
                if (_closing || IsDisposed || Disposing) return;
                // 启动后才发现 WebView2 Runtime 缺失（如被卸载 / 安装损坏）：同样弹窗引导下载。
                if (ex is WebView2RuntimeNotFoundException)
                {
                    DisposeSplash();
                    RuntimeGuard.ShowWebView2Missing();
                    _closing = true;
                    BeginInvoke(new Action(Close));
                    return;
                }
                _fallbackStatusMessage = ex.GetType().Name + ": " + ex.Message;
                if (_webView != null)
                {
                    Controls.Remove(_webView);
                    _webView.Dispose();
                    _webView = null;
                }
                CloseSplashAndRevealMain();
            }
        }

        /// <summary>
        /// High-Performance Download Interceptor:
        /// 1. Suppresses WebView2's built-in browser download UI (e.Handled = true).
        /// 2. Uses CoreWebView2Deferral so showing the native C# SaveFileDialog never blocks Chromium's network pipeline.
        /// 3. Redirects e.ResultFilePath directly to the user's chosen path so Chromium's native C++ engine
        ///    streams multi-GB files directly to disk with 0 bytes allocated on the C# managed heap.
        /// </summary>
        private void OnDownloadStarting(object sender, CoreWebView2DownloadStartingEventArgs e)
        {
            DownloadService.HandleDownloadStarting(this, _webView != null ? _webView.CoreWebView2 : null, e, PostRawJsonMessage);
        }

        private void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                if (!HostSecurity.IsTrusted(e.Source) || !HostSecurity.IsTrusted(_webView?.CoreWebView2?.Source)) return;
                string msg = null;
                try
                {
                    msg = e.TryGetWebMessageAsString();
                }
                catch
                {
                    msg = e.WebMessageAsJson;
                }

                if (!string.IsNullOrEmpty(msg))
                {
                    if (string.Equals(msg.Trim('"', ' '), "__first_paint__", StringComparison.Ordinal))
                    {
                        CloseSplashAndRevealMain();
                        return;
                    }
                    if (!Services.Handle(e, msg) && !_jsBridge.HandleFileMessage(e, msg)) _jsBridge.HandleWebMessage(msg);
                }
            }
            catch { }
        }

        internal void PostBridgeResponse(string reqId, string action, bool ok, object result, string error)
        {
            if (!_webviewReady || _webView == null || _webView.CoreWebView2 == null) return;
            try
            {
                string resStr = result == null ? "" : EscapeJson(result.ToString());
                string errStr = error == null ? "" : EscapeJson(error);
                string json = string.Format(
                    "{{\"type\":\"response\",\"id\":\"{0}\",\"action\":\"{1}\",\"ok\":{2},\"result\":\"{3}\",\"error\":\"{4}\"}}",
                    EscapeJson(reqId),
                    EscapeJson(action),
                    ok ? "true" : "false",
                    resStr,
                    errStr);
                PostRawJsonMessage(json);
            }
            catch { }
        }

        internal void PostRawJsonMessage(string json)
        {
            if (string.IsNullOrEmpty(json) || IsDisposed) return;
            if (InvokeRequired)
            {
                try
                {
                    BeginInvoke(new Action(() => PostRawJsonMessage(json)));
                }
                catch { }
                return;
            }
            if (!_webviewReady || _webView == null || _webView.CoreWebView2 == null) return;
            try
            {
                if (HostSecurity.IsTrusted(_webView.CoreWebView2.Source))
                    _webView.CoreWebView2.PostWebMessageAsJson(json);
            }
            catch { }
        }

        internal void SendBridgeTelemetry()
        {
            if (!_webviewReady || _webView == null || _webView.CoreWebView2 == null) return;

            long nowUs = Program.ElapsedMicroseconds(_bootClock);
            long workingSetMb = Process.GetCurrentProcess().WorkingSet64 / (1024 * 1024);

            string json = string.Format(
                System.Globalization.CultureInfo.InvariantCulture,
                "{{\"type\":\"metrics\",\"loaderReadyMs\":{0:F2},\"resourceMapMs\":{1:F2},\"windowShownMs\":{2:F2},\"webviewEnvMs\":{3:F2},\"navStartMs\":{4:F2},\"uptimeMs\":{5:F2},\"virtualHost\":\"https://{6}\",\"totalAssets\":{7},\"totalBytes\":{8},\"workingSetMb\":{9},\"clr\":\"{10}\",\"os\":\"{11}\",\"splashMode\":\"{12}\",\"windowState\":\"{13}\",\"frameless\":{14},\"disableDevMode\":{15},\"packageName\":\"{16}\",\"allowMultiInstance\":{17},\"arch\":\"{18}\"}}",
                _loaderReadyUs / 1000.0,
                _resourceReadyUs / 1000.0,
                _windowShownUs / 1000.0,
                _webviewEnvReadyUs / 1000.0,
                _navigationStartedUs / 1000.0,
                nowUs / 1000.0,
                GeneratedAppManifest.VirtualHost,
                GeneratedAppManifest.TotalAssetCount,
                FastResourceHost.TotalBytes,
                workingSetMb,
                Environment.Version,
                EscapeJson(Environment.OSVersion.VersionString),
                GeneratedAppManifest.SplashModeName,
                _jsBridge.GetWindowState(),
                GeneratedAppManifest.Frameless ? "true" : "false",
                GeneratedAppManifest.DisableDevMode ? "true" : "false",
                EscapeJson(GeneratedAppManifest.PackageName),
                GeneratedAppManifest.AllowMultiInstance ? "true" : "false",
                Environment.Is64BitProcess ? "x64 (64-bit)" : "x86 (32-bit)");

            _webView.CoreWebView2.PostWebMessageAsJson(json);
        }

        internal void ToggleFullscreen()
        {
            if (!_isFullscreen)
            {
                _prevWindowState = WindowState;
                _prevBorderStyle = FormBorderStyle;
                _isFullscreen = true;
                FormBorderStyle = FormBorderStyle.None;
                MaximizedBounds = Rectangle.Empty;
                if (WindowState == FormWindowState.Maximized)
                {
                    WindowState = FormWindowState.Normal;
                }
                WindowState = FormWindowState.Maximized;
            }
            else
            {
                ExitFullscreen();
            }
            NotifyWindowStateChanged();
        }

        internal void ExitFullscreen()
        {
            if (_isFullscreen)
            {
                _isFullscreen = false;
                FormBorderStyle = _prevBorderStyle;
                WindowState = _prevWindowState;
            }
        }

        internal void CenterToScreenOnDemand()
        {
            Screen screen = Screen.FromControl(this) ?? Screen.PrimaryScreen;
            Rectangle area = screen.WorkingArea;
            Location = new Point(
                area.Left + (area.Width - Width) / 2,
                area.Top + (area.Height - Height) / 2);
        }

        internal void OpenDevTools()
        {
            if (GeneratedAppManifest.DisableDevMode || !GeneratedAppManifest.EnableDevTools)
            {
                return;
            }
            if (_webviewReady && _webView != null && _webView.CoreWebView2 != null)
            {
                _webView.CoreWebView2.OpenDevToolsWindow();
            }
        }

        protected override void OnKeyDown(KeyEventArgs e)
        {
            base.OnKeyDown(e);

            // When DisableDevMode is true, block F12 DevTools at WinForms Host level
            if (GeneratedAppManifest.DisableDevMode && e.KeyCode == Keys.F12)
            {
                e.Handled = true;
                e.SuppressKeyPress = true;
                return;
            }

            if (e.KeyCode == Keys.F11)
            {
                ToggleFullscreen();
                e.Handled = true;
            }
            else if (e.KeyCode == Keys.F12 && !GeneratedAppManifest.DisableDevMode && GeneratedAppManifest.EnableDevTools)
            {
                OpenDevTools();
                e.Handled = true;
            }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            if (WindowState == FormWindowState.Normal && !_isFullscreen)
            {
                DrawWindowBorder(e.Graphics, ClientSize);
            }

            if (string.IsNullOrEmpty(_fallbackStatusMessage) && (GeneratedAppManifest.SplashMode == 0 || _firstNavigationCompleted))
            {
                return;
            }

            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
            Color bg = Color.FromArgb(GeneratedAppManifest.BgR, GeneratedAppManifest.BgG, GeneratedAppManifest.BgB);
            g.Clear(bg);
            if (WindowState == FormWindowState.Normal && !_isFullscreen)
            {
                DrawWindowBorder(g, ClientSize);
            }

            int cx = ClientSize.Width / 2;
            int cy = ClientSize.Height / 2;

            if (string.IsNullOrEmpty(_fallbackStatusMessage))
            {
                if (GeneratedAppManifest.SplashMode == 0)
                {
                    return;
                }

                using (var titleFont = new Font(SystemFonts.DefaultFont.FontFamily, 15f * _dpiScale, FontStyle.Bold))
                using (var statusFont = new Font(
                    SystemFonts.DefaultFont.FontFamily,
                    Math.Max(9f, GeneratedAppManifest.SplashFontSize * _dpiScale * (96f / 72f)),
                    FontStyle.Regular,
                    GraphicsUnit.Pixel))
                using (var brushTitle = new SolidBrush(Color.FromArgb(241, 245, 249)))
                using (var brushStatus = new SolidBrush(Color.FromArgb(
                    GeneratedAppManifest.SplashTextA,
                    GeneratedAppManifest.SplashTextR,
                    GeneratedAppManifest.SplashTextG,
                    GeneratedAppManifest.SplashTextB)))
                using (var brushAccent = new SolidBrush(Color.FromArgb(56, 189, 248)))
                {
                    var sf = new StringFormat { Alignment = StringAlignment.Center };
                    g.FillEllipse(brushAccent, cx - 6, cy - 36, 12, 12);
                    g.DrawString(GeneratedAppManifest.WindowTitle, titleFont, brushTitle, cx, cy - 12, sf);

                    string baseText = (GeneratedAppManifest.SplashText ?? "应用启动中").TrimEnd('.');
                    if (!string.IsNullOrEmpty(baseText))
                    {
                        SizeF fullMeasure = g.MeasureString(baseText + "...", statusFont);
                        float tx = cx + (GeneratedAppManifest.SplashTextOffsetX * _dpiScale) - (fullMeasure.Width / 2.0f);
                        float ty = cy + 28f + (GeneratedAppManifest.SplashTextOffsetY * _dpiScale) - (fullMeasure.Height / 2.0f);
                        g.DrawString(baseText + new string('.', _dotCount), statusFont, brushStatus, tx, ty);
                    }
                }
            }
            else
            {
                using (var titleFont = new Font(SystemFonts.DefaultFont.FontFamily, 14f, FontStyle.Bold))
                using (var subFont = new Font(SystemFonts.DefaultFont.FontFamily, 9.5f, FontStyle.Regular))
                using (var brushTitle = new SolidBrush(Color.FromArgb(241, 245, 249)))
                using (var brushSub = new SolidBrush(Color.FromArgb(148, 163, 184)))
                using (var brushAccent = new SolidBrush(Color.FromArgb(56, 189, 248)))
                {
                    Rectangle card = new Rectangle(Math.Max(20, cx - 320), Math.Max(20, cy - 150), Math.Min(640, ClientSize.Width - 40), 300);
                    using (var cardBrush = new SolidBrush(Color.FromArgb(30, 41, 59)))
                    using (var borderPen = new SolidBrush(Color.FromArgb(51, 65, 85)))
                    using (var pen = new Pen(borderPen, 1f))
                    {
                        g.FillRectangle(cardBrush, card);
                        g.DrawRectangle(pen, card);
                    }

                    int left = card.Left + 24;
                    int top = card.Top + 20;
                    g.DrawString(GeneratedAppManifest.WindowTitle + " — Native Host Diagnostic Mode", titleFont, brushTitle, left, top);
                    top += 38;
                    g.DrawString("Architecture     : " + (Environment.Is64BitProcess ? "x64 (64-bit)" : "x86 (32-bit)") + " (IntPtr.Size = " + IntPtr.Size + ") | SplashMode=" + GeneratedAppManifest.SplashModeName, subFont, brushAccent, left, top);
                    top += 24;
                    g.DrawString(string.Format("Startup Timing   : NativeLoader {0:F2} ms | ZeroCopy VFS {1:F2} ms | Window {2:F2} ms",
                        _loaderReadyUs / 1000.0, _resourceReadyUs / 1000.0, _windowShownUs / 1000.0), subFont, brushSub, left, top);
                    top += 24;
                    g.DrawString(string.Format("Virtual Domain   : {0} ({1} embedded files, {2:N1} KB in PE memory)",
                        GeneratedAppManifest.StartUrl, GeneratedAppManifest.TotalAssetCount, FastResourceHost.TotalBytes / 1024.0), subFont, brushSub, left, top);
                    top += 24;
                    g.DrawString("Entry Index Slice: Offset=" + GeneratedAppManifest.IndexSlice.Offset + ", Length=" + GeneratedAppManifest.IndexSlice.Length + " bytes (" + GeneratedAppManifest.IndexSlice.MimeType + ")", subFont, brushSub, left, top);
                    top += 30;
                    g.DrawString(_fallbackStatusMessage, subFont, brushSub, new RectangleF(left, top, card.Width - 48, 80));
                }
            }
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            // Do not stop the application message loop while an independent
            // child document still needs its asynchronous close/save guard.
            if (_scriptWindows != null && _scriptWindows.HasGuardedWindows())
            {
                Files.RevokeCloseAllowance();e.Cancel=true;
                MessageBox.Show(this,"请先关闭已注册文件保护的子窗口，完成各窗口的保存确认，再退出主窗口。","仍有打开的文档窗口",MessageBoxButtons.OK,MessageBoxIcon.Information);
                return;
            }
            base.OnFormClosing(e);
            if(e.Cancel && Files!=null)Files.RevokeCloseAllowance();
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            _closing = true;
            if (_updates != null) { _updates.Dispose(); _updates = null; }
            StopTimer(ref _revealFadeTimer);
            _revealFadeClock.Stop();
            StopTimer(ref _minimumSplashTimer);
            StopTimer(ref _firstPaintTimer);
            StopTimer(ref _navigationSafetyTimer);
            DisposeSplash(); // Closing must NEVER reveal the main window or schedule another timer.
            try { if (_scriptWindows != null) _scriptWindows.CloseAll(); } catch { }
            base.OnFormClosed(e);
        }

        internal static string EscapeJson(string s)
        {
            return HostJson.Escape(s);
        }
    }
}
