using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace WebView2FastTemplate
{
    internal sealed class ScriptWindowForm : Form
    {
        private static int _nextDiagnosticSerial;
        private readonly ScriptWindowService _service;
        private readonly CoreWebView2Environment _environment;
        private readonly ScriptWindowBridge _bridge;
        internal readonly FileHostService Files;
        private readonly HostServices Services;
        private readonly List<string> _pending = new List<string>();
        private WebView2 _webView;
        private string _url = "";
        private bool _navigationDone;
        private bool _hostCloseAllowed;
        private bool _tearingDown;
        private bool _disposeStarted;
        private bool _disposeNotified;
        private bool _cleanupFailed;
        private int _disposeDepth;
        private FormBorderStyle _defaultBorderStyle = FormBorderStyle.None;
        private FormBorderStyle _borderBefore = FormBorderStyle.None;
        private FormWindowState _stateBefore = FormWindowState.Normal;
        private FormWindowState _lastNotifiedState = FormWindowState.Normal;
        private bool _fullscreen;
        private bool _maximizeShowTaskbar = true;
        private Color _pageBackground = Color.White;

        private const int WM_SETFOCUS = 0x0007;
        private const int WM_KILLFOCUS = 0x0008;
        private const int WM_GETMINMAXINFO = 0x0024;
        private const int WM_INPUTLANGCHANGE = 0x0051;
        private const int WM_NCHITTEST = 0x0084;
        private const int WM_IME_NOTIFY = 0x0282;

        // ContainerControl defaults CanEnableIme to false, which causes WinForms
        // Control.UpdateImeContextMode() to call ImmSetOpenStatus(hImc, false) on
        // the top-level Form HWND during WM_SETFOCUS. Third-party TSF TIPs such as
        // PalmInputTSF.dll crash with AccessViolationException (0xc0000005) when
        // WinForms mutates the host Form's IMM context after a child WebView2 has
        // been disposed. Returning true keeps DefaultImeMode (ImeMode.Inherit),
        // making UpdateImeContextMode() a no-op while WebView2 manages its own IME.
        protected override bool CanEnableIme
        {
            get { return true; }
        }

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

        internal ScriptWindowForm(ScriptWindowService service, string id, string openerId, bool modal, CoreWebView2Environment environment)
        {
            _service = service;
            DiagnosticSerial = Interlocked.Increment(ref _nextDiagnosticSerial);
            HostDiagnostics.Window("created", DiagnosticSerial);
            Id = id;
            OpenerId = string.IsNullOrEmpty(openerId) ? ScriptWindowService.MainId : openerId;
            IsModal = modal;
            _environment = environment;
            _bridge = new ScriptWindowBridge(service, this, Id);
            Files = new FileHostService(this, PostFileJson, () => _webView?.CoreWebView2?.Source);
            Services = new HostServices(this, PostFileJson, () => _webView?.CoreWebView2?.Source, _bridge);
            KeyPreview = true;
            SetStyle(
                ControlStyles.Opaque |
                ControlStyles.AllPaintingInWmPaint |
                ControlStyles.UserPaint |
                ControlStyles.OptimizedDoubleBuffer,
                true);
        }

        internal int DiagnosticSerial { get; private set; }
        internal bool InterceptClose { get; set; }
        internal bool IsTearingDown { get { return _tearingDown || IsDisposed || Disposing; } }
        internal string Id { get; private set; }
        internal string OpenerId { get; private set; }
        internal Form OpenerForm { get; set; }
        internal bool IsModal { get; private set; }
        internal bool Frameless { get; private set; }
        internal bool Resizable { get; private set; }
        internal bool IsFullscreen { get { return _fullscreen; } }
        internal string Url { get { return _url ?? ""; } }
        internal WebView2 WebView { get { return _webView; } }
        internal ScriptWindowBridge Bridge { get { return _bridge; } }

        private void UpdateBorderPadding()
        {
            Padding desired = (Frameless && WindowState == FormWindowState.Normal && !_fullscreen)
                ? new Padding(2)
                : Padding.Empty;
            if (Padding != desired)
            {
                Padding = desired;
                Invalidate();
            }
        }

        internal void ConfigureChrome(bool frameless, bool resizable, bool maximizable, bool minimizable)
        {
            Frameless = frameless;
            Resizable = resizable;
            _defaultBorderStyle = frameless ? FormBorderStyle.None :
                (resizable ? FormBorderStyle.Sizable : FormBorderStyle.FixedDialog);
            MaximizeBox = maximizable;
            MinimizeBox = minimizable;
            if (_fullscreen) return;
            FormBorderStyle = _defaultBorderStyle;
            UpdateBorderPadding();
            if (WindowState == FormWindowState.Maximized)
            {
                Screen screen = Screen.FromControl(this) ?? Screen.PrimaryScreen;
                MaximizedBounds = _maximizeShowTaskbar ? screen.WorkingArea : Rectangle.Empty;
            }
        }

        internal void ApplyBackground(Color color)
        {
            _pageBackground = color;
            BackColor = color;
            if (_webView != null) _webView.DefaultBackgroundColor = color;
        }

        internal void ApplyMaximize(bool showSystemTaskbar)
        {
            if (showSystemTaskbar && !MaximizeBox) return;
            _fullscreen = !showSystemTaskbar;
            _maximizeShowTaskbar = showSystemTaskbar;
            FormBorderStyle = showSystemTaskbar ? _defaultBorderStyle : FormBorderStyle.None;
            if (showSystemTaskbar)
            {
                Screen screen = Screen.FromControl(this) ?? Screen.PrimaryScreen;
                MaximizedBounds = screen.WorkingArea;
            }
            else
            {
                MaximizedBounds = Rectangle.Empty;
            }
            WindowState = FormWindowState.Maximized;
            UpdateBorderPadding();
            NotifyWindowStateChanged();
        }

        internal void ApplyRestore()
        {
            _fullscreen = false;
            _maximizeShowTaskbar = true;
            FormBorderStyle = _defaultBorderStyle;
            MaximizedBounds = Rectangle.Empty;
            if (WindowState != FormWindowState.Normal) WindowState = FormWindowState.Normal;
            UpdateBorderPadding();
            NotifyWindowStateChanged();
        }

        internal string ToggleFullscreen()
        {
            if (_fullscreen)
            {
                _fullscreen = false;
                _maximizeShowTaskbar = true;
                FormBorderStyle = _borderBefore;
                MaximizedBounds = Rectangle.Empty;
                WindowState = _stateBefore;
            }
            else
            {
                _borderBefore = FormBorderStyle;
                _stateBefore = WindowState == FormWindowState.Minimized ? FormWindowState.Normal : WindowState;
                _fullscreen = true;
                _maximizeShowTaskbar = false;
                FormBorderStyle = FormBorderStyle.None;
                MaximizedBounds = Rectangle.Empty;
                if (WindowState == FormWindowState.Maximized) WindowState = FormWindowState.Normal;
                WindowState = FormWindowState.Maximized;
            }
            UpdateBorderPadding();
            NotifyWindowStateChanged();
            return StateName();
        }

        internal string StateName()
        {
            if (_fullscreen) return "fullscreen";
            switch (WindowState)
            {
                case FormWindowState.Maximized: return "maximized";
                case FormWindowState.Minimized: return "minimized";
                default: return "normal";
            }
        }

        internal bool TaskbarVisible()
        {
            return !_fullscreen && (WindowState != FormWindowState.Maximized || _maximizeShowTaskbar);
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            UpdateBorderPadding();
            if (_navigationDone && WindowState != _lastNotifiedState)
            {
                _lastNotifiedState = WindowState;
                NotifyWindowStateChanged();
            }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            using (var brush = new SolidBrush(_pageBackground))
            {
                e.Graphics.FillRectangle(brush, ClientRectangle);
            }
            if (WindowState == FormWindowState.Normal && !_fullscreen)
            {
                MainForm.DrawWindowBorder(e.Graphics, ClientSize);
            }
        }

        internal void NotifyWindowStateChanged()
        {
            if (!_navigationDone || _webView == null || _webView.CoreWebView2 == null) return;
            try
            {
                string state = StateName();
                string json = string.Format(
                    "{{\"type\":\"windowState\",\"state\":\"{0}\",\"showSystemTaskbar\":{1}}}",
                    HostJson.Escape(state),
                    _maximizeShowTaskbar ? "true" : "false");
                _webView.CoreWebView2.PostWebMessageAsJson(json);
            }
            catch { }
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_NCHITTEST && Frameless && Resizable && WindowState == FormWindowState.Normal && !_fullscreen)
            {
                int ht = MainForm.HitTestBorder(this, m.LParam);
                if (ht != 0)
                {
                    m.Result = new IntPtr(ht);
                    return;
                }
            }
            if (m.Msg == WM_SETFOCUS || m.Msg == WM_KILLFOCUS || m.Msg == WM_INPUTLANGCHANGE || m.Msg == WM_IME_NOTIFY)
            {
                DefWndProc(ref m);
                if (m.Msg == WM_SETFOCUS && !IsTearingDown && _webView != null && !_webView.IsDisposed && _webView.Visible)
                {
                    try { _webView.Focus(); } catch { }
                }
                return;
            }
            base.WndProc(ref m);
            if (m.Msg != WM_GETMINMAXINFO || FormBorderStyle != FormBorderStyle.None) return;
            try
            {
                Screen screen = Screen.FromControl(this) ?? Screen.PrimaryScreen;
                Rectangle bounds = screen.Bounds;
                Rectangle work = screen.WorkingArea;
                MINMAXINFO mmi = (MINMAXINFO)Marshal.PtrToStructure(m.LParam, typeof(MINMAXINFO));
                if (_maximizeShowTaskbar && !_fullscreen)
                {
                    mmi.ptMaxPosition.X = Math.Abs(work.Left - bounds.Left);
                    mmi.ptMaxPosition.Y = Math.Abs(work.Top - bounds.Top);
                    mmi.ptMaxSize.X = work.Width;
                    mmi.ptMaxSize.Y = work.Height;
                }
                else
                {
                    mmi.ptMaxPosition.X = 0;
                    mmi.ptMaxPosition.Y = 0;
                    mmi.ptMaxSize.X = bounds.Width;
                    mmi.ptMaxSize.Y = bounds.Height;
                }
                Marshal.StructureToPtr(mmi, m.LParam, true);
            }
            catch { }
        }

        internal void EnsureWebView()
        {
            if (_webView == null && !IsTearingDown)
            {
                _webView = new HostWebView
                {
                    Dock = DockStyle.Fill,
                    DefaultBackgroundColor = _pageBackground
                };
                Controls.Add(_webView);
            }
        }

        internal void Navigate(string url)
        {
            _url = url ?? "";
            EnsureWebView();
            BeginNavigate();
        }

        private async void BeginNavigate()
        {
            await StartAsync();
        }

        private void PostFileJson(string json)
        {
            // Receiving an RPC already proves script readiness. Waiting for
            // NavigationCompleted can deadlock a module awaiting files.ready().
            if(IsDisposed)return;
            if(InvokeRequired){try{BeginInvoke(new Action(()=>PostFileJson(json)));}catch{}return;}
            try{if(_webView?.CoreWebView2!=null && HostSecurity.IsTrusted(_webView.CoreWebView2.Source))_webView.CoreWebView2.PostWebMessageAsJson(json);}catch{}
        }

        internal void PostJson(string json)
        {
            if (string.IsNullOrEmpty(json) || IsTearingDown) return;
            if (InvokeRequired)
            {
                try { BeginInvoke(new Action(() => PostJson(json))); } catch { }
                return;
            }
            if (!_navigationDone || _webView == null || _webView.CoreWebView2 == null)
            {
                _pending.Add(json);
                return;
            }
            try { if(HostSecurity.IsTrusted(_webView.CoreWebView2.Source))_webView.CoreWebView2.PostWebMessageAsJson(json); }
            catch { }
        }

        internal void CloseFromHost()
        {
            _hostCloseAllowed = true;
            try { Close(); }
            finally { _hostCloseAllowed = false; }
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (InterceptClose && !_hostCloseAllowed && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                _service.HandleCloseRequested(this);
                return;
            }
            base.OnFormClosing(e);
            if (!e.Cancel)
            {
                _tearingDown = true;
                _service.HandleClosing(this);
                HostDiagnostics.Window("form-closing", DiagnosticSerial);
            }
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            HostDiagnostics.Window("form-closed", DiagnosticSerial);
            base.OnFormClosed(e);
            // FormClosed is not a disposal-complete notification. WinForms can
            // still be executing WM_CLOSE and the WebView has not been disposed.
        }

        protected override void Dispose(bool disposing)
        {
            if (!disposing) { base.Dispose(false); return; }
            _disposeDepth++;
            try
            {
                if (!_disposeStarted)
                {
                    _disposeStarted = true;
                    _tearingDown = true;
                    if (_service != null) _service.HandleClosing(this);
                    _navigationDone = false;
                    _pending.Clear();
                    // Invalidate the field before any event/callback can re-enter.
                    // Dispose the control on the owning UI thread, before the
                    // parent Form and its native handle are finally torn down.
                    WebView2 oldView = _webView;
                    _webView = null;
                    if (oldView != null)
                    {
                        HostDiagnostics.Window("webview-dispose-start", DiagnosticSerial);
                        try { oldView.Dispose(); }
                        catch (Exception ex) { _cleanupFailed = true; HostDiagnostics.Exception("window.webview-dispose-failed", ex); }
                        try { if (Controls.Contains(oldView)) Controls.Remove(oldView); }
                        catch (Exception ex) { _cleanupFailed = true; HostDiagnostics.Exception("window.webview-remove-failed", ex); }
                        if (!_cleanupFailed) HostDiagnostics.Window("webview-dispose-complete", DiagnosticSerial);
                    }
                }
                base.Dispose(true);
            }
            finally
            {
                _disposeDepth--;
                if (_disposeDepth == 0 && IsDisposed && !_disposeNotified)
                {
                    _disposeNotified = true;
                    HostDiagnostics.Window("form-dispose-complete", DiagnosticSerial);
                    if (_service != null) _service.HandleDisposed(this, !_cleanupFailed);
                }
            }
        }

        internal void CancelFailedClose()
        {
            // Only used after Close returned/failed without disposing the form.
            if (!_disposeStarted && !IsDisposed) _tearingDown = false;
        }

        private bool IsCurrentWebView(WebView2 view)
        {
            return view != null && ReferenceEquals(_webView, view) && !IsTearingDown;
        }

        private async Task StartAsync()
        {
            try
            {
                WebView2 view = _webView;
                if (!IsCurrentWebView(view)) return;
                HostDiagnostics.Window("webview-start", DiagnosticSerial);
                await view.EnsureCoreWebView2Async(_environment);
                if (!IsCurrentWebView(view) || view.CoreWebView2 == null) return;

                CoreWebView2 core = view.CoreWebView2;
                HostDiagnostics.Window("webview-ready", DiagnosticSerial);
                core.ProcessFailed += (sender, failure) => { if (IsCurrentWebView(view)) _service.HandleWebViewFailure(this, failure); };
                WebViewHostSetup.ApplySettings(core);
                await WebViewHostSetup.InstallHostBridgeAsync(core, true);
                // Initialization can finish after the window started closing.
                if (!IsCurrentWebView(view)) return;
                HostSecurity.Bind(core, _bridge);
                core.WebMessageReceived += OnWebMessage;
                Files.Attach(core);
                Services.Attach(core);
                core.NavigationStarting += (s,e) => { _navigationDone=false; };
                core.DownloadStarting += OnDownloadStarting;
                EmbeddedVirtualHost.Attach(core);
                WebViewHostSetup.MapLocalAssets(core);
                core.NavigationCompleted += (s, args) => { if (IsCurrentWebView(view)) { HostDiagnostics.Window(args.IsSuccess ? "navigation-complete" : "navigation-failed", DiagnosticSerial); FlushPending(); } };
                core.Navigate(_url);
            }
            catch (Exception ex)
            {
                if (IsTearingDown) return;
                HostDiagnostics.Exception("window.webview-init-failed", ex);
                try
                {
                    _service.Post(Id, OpenerId, "{\"kind\":\"host:error\",\"message\":\"" + HostJson.Escape(ex.Message) + "\"}");
                }
                catch { }
            }
        }

        private void FlushPending()
        {
            if (IsTearingDown) return;
            if (InvokeRequired)
            {
                try { BeginInvoke(new Action(FlushPending)); } catch { }
                return;
            }
            _navigationDone = true;
            if (_webView == null || _webView.CoreWebView2 == null) return;
            string[] copy = _pending.ToArray();
            _pending.Clear();
            for (int i = 0; i < copy.Length; i++)
            {
                try { if(HostSecurity.IsTrusted(_webView.CoreWebView2.Source))_webView.CoreWebView2.PostWebMessageAsJson(copy[i]); } catch { }
            }
        }

        private void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            if (IsTearingDown) return;
            try
            {
                if (!HostSecurity.IsTrusted(e.Source) || !HostSecurity.IsTrusted(_webView?.CoreWebView2?.Source)) return;
                string msg = null;
                try { msg = e.TryGetWebMessageAsString(); }
                catch { msg = e.WebMessageAsJson; }
                if (!string.IsNullOrEmpty(msg) && !Services.Handle(e, msg) && !Files.Handle(e, msg)) _bridge.HandleWebMessage(msg);
            }
            catch { }
        }

        private void OnDownloadStarting(object sender, CoreWebView2DownloadStartingEventArgs e)
        {
            CoreWebView2 core = _webView != null ? _webView.CoreWebView2 : null;
            DownloadService.HandleDownloadStarting(this, core, e, PostJson);
        }
    }

}
