using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace WebView2FastTemplate
{
    /// <summary>
    /// Generic child-window host for any page in this WebView2 template.
    ///
    /// JavaScript (main window and every child window):
    ///   const win = await HostBridge.openWindow({
    ///     id: "editor", url: "page.html", title: "Editor",
    ///     width: 960, height: 720, minWidth: 640, minHeight: 480,
    ///     x: 80, y: 60, frameless: true, maximized: false,
    ///     backgroundColor: "#0F172A", modal: true
    ///   });
    ///   await HostBridge.postToWindow(win.id, { hello: "world" });
    ///   HostBridge.onHostWindow(function (msg) {
    ///     // msg.event: "message" | "opened" | "closed" | "focused" | "error"
    ///     //     | "hidden" | "hide-failed" | "close-requested"
    ///     //     | "close-deferred" | "close-failed"
    ///     // msg.from / msg.to: "main" or a child id
    ///     // message events use msg.from as the sender; payload is the JSON value
    ///   });
    ///   await HostBridge.hideWindow(win.id, "transition-token"); // completion event echoes token
    ///   await HostBridge.postToOpener({ ok: true }); // child → owner
    ///
    /// The same methods exist on window.chrome.webview.hostObjects.bridge
    /// (OpenWindow / CloseWindow / HideWindow / FocusWindow / ListWindows / PostToWindow / PostToOpener)
    /// and as postMessage actions open_window, close_window, hide_window, focus_window,
    /// list_windows, post_to_window, post_to_opener.
    /// Each WebView's bridge controls that WebView's own window.
    /// </summary>
    internal sealed class ScriptWindowService
    {
        internal const string MainId = "main";

        private readonly MainForm _main;
        private readonly CoreWebView2Environment _environment;
        private readonly JsBridge _mainBridge;
        private readonly Dictionary<string, ScriptWindowForm> _windows =
            new Dictionary<string, ScriptWindowForm>(StringComparer.OrdinalIgnoreCase);
        private readonly object _gate = new object();
        private readonly HashSet<ScriptWindowForm> _pendingCloses = new HashSet<ScriptWindowForm>();
        private readonly HashSet<ScriptWindowForm> _pendingHides = new HashSet<ScriptWindowForm>();
        private readonly HashSet<Form> _activationHooked = new HashSet<Form>();
        private int _seq;
        private bool _shuttingDown;
        private bool _focusingModal;
        private readonly Dictionary<Form,bool> _modalEnabled = new Dictionary<Form,bool>();

        internal ScriptWindowService(MainForm main, CoreWebView2Environment environment, JsBridge mainBridge)
        {
            _main = main;
            _environment = environment;
            _mainBridge = mainBridge;
        }

        internal JsBridge MainBridge
        {
            get { return _mainBridge; }
        }

        internal CoreWebView2Environment Environment
        {
            get { return _environment; }
        }

        internal string Open(string fromId, string optionsJson)
        {
            if (_main == null || _main.IsDisposed) return HostJson.Fail("窗口宿主尚未就绪");
            if (_main.InvokeRequired) return (string)_main.Invoke(new Func<string>(() => Open(fromId, optionsJson)));
            if (_shuttingDown) return HostJson.Fail("窗口宿主正在关闭");

            optionsJson = HostJson.UnwrapOptions(optionsJson);
            string url = HostJson.ResolveUrl(HostJson.Field(optionsJson, "url"));
            if (url == null) return HostJson.Fail("缺少有效的 url");

            string requested = HostJson.SanitizeId(HostJson.Field(optionsJson, "id"));
            WindowRequest request = WindowRequest.Parse(optionsJson);
            ScriptWindowForm existing = null;
            if (requested != null)
            {
                lock (_gate)
                {
                    _windows.TryGetValue(requested, out existing);
                    // Keep the id reserved until disposal has returned and the
                    // queued completion notification is processed on the UI loop.
                    if (existing != null && (existing.IsTearingDown || _pendingCloses.Contains(existing) || _pendingHides.Contains(existing)))
                        return HostJson.Fail("窗口正在切换状态，请稍后重试");
                }
            }
            if (existing != null)
            {
                HostDiagnostics.Window("reuse-start", existing.DiagnosticSerial);
                Form existingOpener = existing.OpenerForm ?? ResolveForm(fromId);
                try
                {
                    ApplyRequest(existing, request, existingOpener, false);
                    if (!existing.Visible)
                    {
                        existing.Show();
                        DisableOpenerForModal(existing);
                        HostDiagnostics.Window("shown-reused", existing.DiagnosticSerial);
                    }
                    if (existing.WindowState == FormWindowState.Minimized && !(request.Maximized ?? false))
                        existing.WindowState = FormWindowState.Normal;
                    existing.Activate();
                }
                catch (Exception ex) { HostDiagnostics.Exception("window.show-failed", ex); return HostJson.Fail("无法显示窗口"); }
                Emit(fromId, "focused", existing.Id, existing.Id, "null");
                return HostJson.Ok(existing.Id, existing.Url, true, Describe(existing));
            }

            string id = requested ?? NextId();
            bool modal = request.Modal ?? false;
            Form opener = ResolveForm(fromId);
            var form = new ScriptWindowForm(this, id, string.IsNullOrEmpty(fromId) ? MainId : fromId, modal, _environment);
            form.OpenerForm = opener;
            form.StartPosition = FormStartPosition.Manual;
            ApplyRequest(form, request, opener, true);
            try
            {
                form.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch { }

            lock (_gate) { _windows[id] = form; }

            try
            {
                // Keep independent taskbar/minimize behavior. Only an explicitly
                // modal child disables its opener; no nested ShowDialog loop.
                form.Show();
                DisableOpenerForModal(form);
                HostDiagnostics.Window("shown-new", form.DiagnosticSerial);
                form.Activate();
                form.Navigate(url);
            }
            catch (Exception ex)
            {
                HostDiagnostics.Exception("window.open-failed", ex);
                lock (_gate) { _windows.Remove(id); }
                try { ReleaseModal(form); form.Dispose(); } catch { }
                return HostJson.Fail("无法打开窗口: " + ex.Message);
            }

            Emit(form.OpenerId, "opened", id, id, "{\"url\":\"" + HostJson.Escape(url) + "\",\"title\":\"" + HostJson.Escape(form.Text) + "\"}");
            return HostJson.Ok(id, url, false, Describe(form));
        }

        internal string Close(string fromId, string windowId)
        {
            if (_main == null || _main.IsDisposed) return HostJson.Fail("窗口宿主尚未就绪");
            if (_main.InvokeRequired) return (string)_main.Invoke(new Func<string>(() => Close(fromId, windowId)));

            bool explicitId = !string.IsNullOrWhiteSpace(windowId);
            string id = explicitId ? windowId.Trim() : fromId;
            if (string.Equals(id, MainId, StringComparison.OrdinalIgnoreCase))
            {
                if (!explicitId) return HostJson.Fail("需要窗口 id");
                try { _main.BeginInvoke(new Action(() => _main.Close())); } catch { }
                return HostJson.Ok(MainId, null, false);
            }

            ScriptWindowForm win = Find(id);
            if (win == null || win.IsDisposed) return HostJson.Fail("找不到窗口");
            // Never destroy a WebView2 control inside a COM/host-object call.
            // The WebView can still be servicing an inter-window RPC; disposing
            // it synchronously on the same UI stack risks a re-entrant hang.
            // Capture this form, not just its id, so a later instance cannot be
            // accidentally closed. The separate closed event follows disposal.
            lock (_gate)
            {
                if (_pendingHides.Contains(win)) return HostJson.Fail("窗口正在隐藏，请稍后重试");
                if (!_pendingCloses.Add(win)) return HostJson.Ok(win.Id, win.Url, false);
            }
            try
            {
                win.BeginInvoke(new Action(() =>
                {
                    Exception failure = null;
                    try { if (!win.IsDisposed) { HostDiagnostics.Window("close-requested", win.DiagnosticSerial); win.CloseFromHost(); } }
                    catch (Exception ex) { failure = ex; HostDiagnostics.Exception("window.close-failed", ex); }
                    finally
                    {
                        // A document guard or FormClosing handler may defer or
                        // cancel closure. A disposed form stays reserved until
                        // HandleDisposed's queued completion removes it.
                        if (!win.IsDisposed)
                        {
                            win.CancelFailedClose();
                            lock (_gate) { _pendingCloses.Remove(win); }
                            Emit(win.OpenerId, failure == null ? "close-deferred" : "close-failed", win.Id, win.Id, "null");
                        }
                    }
                }));
            }
            catch (Exception ex)
            {
                lock (_gate) { _pendingCloses.Remove(win); }
                return HostJson.Fail(ex.Message);
            }
            return HostJson.Ok(win.Id, win.Url, false);
        }

        // Hiding is opt-in, asynchronous, and never destroys the underlying WebView.
        // The caller supplies a non-sensitive token echoed in the completion event.
        internal string Hide(string fromId, string windowId, string token)
        {
            if (_main == null || _main.IsDisposed) return HostJson.Fail("窗口宿主尚未就绪");
            if (_main.InvokeRequired) return (string)_main.Invoke(new Func<string>(() => Hide(fromId, windowId, token)));
            string id = string.IsNullOrWhiteSpace(windowId) ? fromId : windowId.Trim();
            if (string.IsNullOrEmpty(id) || string.Equals(id, MainId, StringComparison.OrdinalIgnoreCase)) return HostJson.Fail("不能隐藏主窗口");
            ScriptWindowForm win = Find(id);
            if (win == null || win.IsDisposed) return HostJson.Fail("找不到窗口");
            token = token ?? "";
            if (token.Length > 128) return HostJson.Fail("窗口令牌过长");
            lock (_gate)
            {
                if (_pendingCloses.Contains(win) || !_pendingHides.Add(win)) return HostJson.Fail("窗口正在切换状态，请稍后重试");
            }
            try
            {
                HostDiagnostics.Window("hide-queued", win.DiagnosticSerial);
                string transition = token;
                win.BeginInvoke(new Action(() =>
                {
                    bool success = false;
                    try
                    {
                        if (!win.IsDisposed && ReferenceEquals(Find(win.Id), win))
                        {
                            win.Hide();
                            ReleaseModal(win);
                            HostDiagnostics.Window("hidden", win.DiagnosticSerial);
                            success = true;
                        }
                    }
                    catch (Exception ex) { HostDiagnostics.Exception("window.hide-failed", ex); }
                    finally { lock (_gate) { _pendingHides.Remove(win); } }
                    string payload = "{\"token\":\"" + HostJson.Escape(transition) + "\"}";
                    Emit(win.OpenerId, success ? "hidden" : "hide-failed", win.Id, win.Id, payload);
                }));
            }
            catch (Exception ex)
            {
                lock (_gate) { _pendingHides.Remove(win); }
                HostDiagnostics.Exception("window.hide-queue-failed", ex);
                return HostJson.Fail("无法隐藏窗口");
            }
            return HostJson.Ok(win.Id, win.Url, false);
        }

        internal void HandleCloseRequested(ScriptWindowForm form)
        {
            if (form == null || _shuttingDown) return;
            HostDiagnostics.Window("user-close-requested", form.DiagnosticSerial);
            Emit(form.OpenerId, "close-requested", form.Id, form.Id, "null");
        }

        internal void HandleWebViewFailure(ScriptWindowForm form, CoreWebView2ProcessFailedEventArgs failure)
        {
            if (form == null) return;
            HostDiagnostics.WebViewFailure("child", form.DiagnosticSerial, failure);
            try
            {
                var kind = failure.ProcessFailedKind;
                if (kind == CoreWebView2ProcessFailedKind.BrowserProcessExited || kind == CoreWebView2ProcessFailedKind.RenderProcessExited)
                    Emit(form.OpenerId, "error", form.Id, form.Id, "{\"kind\":\"webview-process-failed\"}");
            }
            catch { }
        }

        internal string Focus(string fromId, string windowId)
        {
            if (_main == null || _main.IsDisposed) return HostJson.Fail("窗口宿主尚未就绪");
            if (_main.InvokeRequired) return (string)_main.Invoke(new Func<string>(() => Focus(fromId, windowId)));

            string id = string.IsNullOrWhiteSpace(windowId) ? fromId : windowId.Trim();
            if (string.Equals(id, MainId, StringComparison.OrdinalIgnoreCase))
            {
                try
                {
                    if (_main.WindowState == FormWindowState.Minimized) _main.WindowState = FormWindowState.Normal;
                    _main.Activate();
                }
                catch { }
                return HostJson.Ok(MainId, null, false);
            }

            ScriptWindowForm win = Find(id);
            if (win == null || win.IsDisposed) return HostJson.Fail("找不到窗口");
            try
            {
                lock (_gate) { if (_pendingCloses.Contains(win) || _pendingHides.Contains(win)) return HostJson.Fail("窗口正在切换状态，请稍后重试"); }
                if (!win.Visible) { win.Show(); DisableOpenerForModal(win); HostDiagnostics.Window("focused-reused", win.DiagnosticSerial); }
                if (win.WindowState == FormWindowState.Minimized) win.WindowState = FormWindowState.Normal;
                win.Activate();
            }
            catch (Exception ex) { HostDiagnostics.Exception("window.focus-failed", ex); return HostJson.Fail(ex.Message); }
            Emit(fromId, "focused", win.Id, win.Id, "null");
            return HostJson.Ok(win.Id, win.Url, false);
        }

        internal string List()
        {
            if (_main == null || _main.IsDisposed) return HostJson.Fail("窗口宿主尚未就绪");
            if (_main.InvokeRequired) return (string)_main.Invoke(new Func<string>(List));

            var sb = new StringBuilder();
            sb.Append("{\"ok\":true,\"windows\":[");
            sb.Append("{\"id\":\"main\",\"title\":\"").Append(HostJson.Escape(_main.Text));
            sb.Append("\",\"openerId\":\"\",\"modal\":false}");
            ScriptWindowForm[] all;
            lock (_gate) { all = new List<ScriptWindowForm>(_windows.Values).ToArray(); }
            for (int i = 0; i < all.Length; i++)
            {
                ScriptWindowForm w = all[i];
                if (w == null) continue;
                // A disposed form remains visible as a closing sentinel until
                // its queued completion has run; absence means the id is free.
                if (w.IsDisposed)
                {
                    sb.Append(",{\"id\":\"").Append(HostJson.Escape(w.Id));
                    sb.Append("\",\"visible\":false,\"closing\":true}");
                    continue;
                }
                bool closing;
                lock (_gate) { closing = w.IsTearingDown || _pendingCloses.Contains(w); }
                sb.Append(",{\"id\":\"").Append(HostJson.Escape(w.Id));
                sb.Append("\",\"title\":\"").Append(HostJson.Escape(w.Text));
                sb.Append("\",\"openerId\":\"").Append(HostJson.Escape(w.OpenerId));
                sb.Append("\",\"url\":\"").Append(HostJson.Escape(w.Url));
                sb.Append("\",\"modal\":").Append(w.IsModal ? "true" : "false");
                sb.Append(",\"frameless\":").Append(w.Frameless ? "true" : "false");
                sb.Append(",\"visible\":").Append(w.Visible ? "true" : "false");
                sb.Append(",\"closing\":").Append(closing ? "true" : "false");
                sb.Append(",\"width\":").Append(w.ClientSize.Width.ToString(CultureInfo.InvariantCulture));
                sb.Append(",\"height\":").Append(w.ClientSize.Height.ToString(CultureInfo.InvariantCulture));
                sb.Append(",\"x\":").Append(w.Left.ToString(CultureInfo.InvariantCulture));
                sb.Append(",\"y\":").Append(w.Top.ToString(CultureInfo.InvariantCulture));
                sb.Append(",\"state\":\"").Append(w.StateName()).Append("\"}");
            }
            sb.Append("]}");
            return sb.ToString();
        }

        internal string Post(string fromId, string windowId, string payloadJson)
        {
            if (_main == null || _main.IsDisposed) return HostJson.Fail("窗口宿主尚未就绪");
            if (_main.InvokeRequired) return (string)_main.Invoke(new Func<string>(() => Post(fromId, windowId, payloadJson)));

            if (string.IsNullOrWhiteSpace(windowId)) return HostJson.Fail("需要窗口 id");
            string to = windowId.Trim();
            string payload = HostJson.NormalizePayload(payloadJson);
            string subject = string.Equals(fromId, MainId, StringComparison.OrdinalIgnoreCase) ? to : fromId;
            if (!Deliver(to, HostJson.Event("message", fromId, to, subject, payload))) return HostJson.Fail("找不到窗口");
            return HostJson.Ok(to, null, false);
        }

        internal string PostToOpener(string fromId, string payloadJson)
        {
            if (_main == null || _main.IsDisposed) return HostJson.Fail("窗口宿主尚未就绪");
            if (_main.InvokeRequired) return (string)_main.Invoke(new Func<string>(() => PostToOpener(fromId, payloadJson)));
            if (string.IsNullOrEmpty(fromId) || string.Equals(fromId, MainId, StringComparison.OrdinalIgnoreCase))
                return HostJson.Fail("没有父窗口");

            ScriptWindowForm self = Find(fromId);
            if (self == null || self.IsDisposed) return HostJson.Fail("找不到窗口");
            return Post(fromId, self.OpenerId, payloadJson);
        }

        internal bool HasGuardedWindows()
        {
            lock (_gate) foreach(var window in _windows.Values)
                if(!window.IsDisposed && window.Files.GuardEnabled)return true;
            return false;
        }

        internal void CloseAll()
        {
            if (_main != null && _main.InvokeRequired)
            {
                try { _main.BeginInvoke(new Action(CloseAll)); } catch { }
                return;
            }
            _shuttingDown = true;
            ScriptWindowForm[] all;
            lock (_gate)
            {
                all = new List<ScriptWindowForm>(_windows.Values).ToArray();
                _windows.Clear();
            }
            for (int i = 0; i < all.Length; i++)
            {
                try { if (all[i] != null && !all[i].IsDisposed) all[i].CloseFromHost(); }
                catch (Exception ex) { HostDiagnostics.Exception("window.close-all-failed", ex); }
            }
        }

        internal void HandleClosing(ScriptWindowForm form)
        {
            if (form == null) return;
            lock (_gate)
            {
                ScriptWindowForm current;
                if (_windows.TryGetValue(form.Id, out current) && ReferenceEquals(current, form))
                    _pendingCloses.Add(form);
            }
        }

        internal void HandleDisposed(ScriptWindowForm form, bool cleanupSucceeded)
        {
            if (form == null) return;
            if (_shuttingDown) { CompleteClosed(form, cleanupSucceeded); return; }
            // Always queue on the still-live owner: do not publish "closed" in
            // OnFormClosed or while the child's Dispose call is still on stack.
            try
            {
                if (_main != null && !_main.IsDisposed && !_main.Disposing && _main.IsHandleCreated)
                {
                    _main.BeginInvoke(new Action(() => CompleteClosed(form, cleanupSucceeded)));
                    return;
                }
            }
            catch (Exception ex) { HostDiagnostics.Exception("window.close-notification-queue-failed", ex); }
            CompleteClosed(form, cleanupSucceeded);
        }

        private void CompleteClosed(ScriptWindowForm form, bool cleanupSucceeded)
        {
            bool known;
            lock (_gate)
            {
                ScriptWindowForm current;
                known = _windows.TryGetValue(form.Id, out current) && ReferenceEquals(current, form);
                if (known) _windows.Remove(form.Id);
                _pendingCloses.Remove(form);
                _pendingHides.Remove(form);
            }
            HostDiagnostics.Window("closed", form.DiagnosticSerial);
            ReleaseModal(form);
            if (known && !_shuttingDown)
            {
                if (!cleanupSucceeded)
                    Emit(form.OpenerId, "error", form.Id, form.Id, "{\"kind\":\"window-cleanup-failed\"}");
                Emit(form.OpenerId, "closed", form.Id, form.Id, "null");
            }
        }

        private void Emit(string targetId, string ev, string fromId, string subjectId, string payloadJson)
        {
            if (_shuttingDown) return;
            try
            {
                Deliver(targetId, HostJson.Event(ev, fromId, targetId, subjectId, payloadJson));
            }
            catch { }
        }

        private bool Deliver(string targetId, string json)
        {
            if (string.IsNullOrEmpty(json)) return false;
            if (string.IsNullOrEmpty(targetId) || string.Equals(targetId, MainId, StringComparison.OrdinalIgnoreCase))
            {
                if (_main == null || _main.IsDisposed) return false;
                _main.PostRawJsonMessage(json);
                return true;
            }
            ScriptWindowForm win = Find(targetId);
            if (win == null || win.IsDisposed) return false;
            win.PostJson(json);
            return true;
        }

        private void DisableOpenerForModal(ScriptWindowForm form)
        {
            Form opener = form == null ? null : form.OpenerForm;
            if (form == null || !form.IsModal || opener == null || opener.IsDisposed) return;
            if (!_modalEnabled.ContainsKey(opener)) _modalEnabled[opener] = opener.Enabled;
            opener.Enabled = false;
            EnsureActivationHook(opener);
        }

        private void ReleaseModal(ScriptWindowForm form)
        {
            if (form == null || !form.IsModal) return;
            Form opener = form.OpenerForm;
            if (opener == null || opener.IsDisposed) return;
            bool still = false;
            lock (_gate)
            {
                foreach (ScriptWindowForm w in _windows.Values)
                {
                    if (w != null && w.IsModal && w.Visible && !w.IsDisposed && ReferenceEquals(w.OpenerForm, opener))
                    {
                        still = true;
                        break;
                    }
                }
            }
            if (still) return;
            try
            {
                bool wasEnabled;
                if (_modalEnabled.TryGetValue(opener,out wasEnabled))
                { opener.Enabled=wasEnabled; _modalEnabled.Remove(opener); }
                if (!_shuttingDown) opener.Activate();
            }
            catch { }
        }

        private Form ResolveForm(string id)
        {
            if (string.IsNullOrEmpty(id) || string.Equals(id, MainId, StringComparison.OrdinalIgnoreCase)) return _main;
            return Find(id);
        }

        private ScriptWindowForm Find(string id)
        {
            if (string.IsNullOrEmpty(id)) return null;
            ScriptWindowForm win;
            lock (_gate)
            {
                if (_windows.TryGetValue(id, out win) && win != null && !win.IsDisposed) return win;
            }
            return null;
        }

        private string NextId()
        {
            while (true)
            {
                _seq++;
                string id = "win-" + _seq.ToString(CultureInfo.InvariantCulture);
                lock (_gate) { if (!_windows.ContainsKey(id)) return id; }
            }
        }

        private void EnsureActivationHook(Form opener)
        {
            if (opener == null || !_activationHooked.Add(opener)) return;
            opener.Activated += (s, e) =>
            {
                if (_shuttingDown || _focusingModal || opener.IsDisposed) return;
                ScriptWindowForm modal = null;
                lock (_gate)
                {
                    foreach (ScriptWindowForm w in _windows.Values)
                    {
                        if (w != null && w.IsModal && w.Visible && !w.IsDisposed && ReferenceEquals(w.OpenerForm, opener))
                        {
                            modal = w;
                            break;
                        }
                    }
                }
                if (modal == null) return;
                _focusingModal = true;
                try { modal.Activate(); }
                catch { }
                finally { _focusingModal = false; }
            };
        }

        private static string Describe(ScriptWindowForm form)
        {
            if (form == null || form.IsDisposed) return "";
            return "\"frameless\":" + (form.Frameless ? "true" : "false")
                + ",\"width\":" + form.ClientSize.Width.ToString(CultureInfo.InvariantCulture)
                + ",\"height\":" + form.ClientSize.Height.ToString(CultureInfo.InvariantCulture)
                + ",\"x\":" + form.Left.ToString(CultureInfo.InvariantCulture)
                + ",\"y\":" + form.Top.ToString(CultureInfo.InvariantCulture)
                + ",\"maximized\":" + (form.WindowState == FormWindowState.Maximized && !form.IsFullscreen ? "true" : "false")
                + ",\"state\":\"" + form.StateName() + "\"";
        }

        private void ApplyRequest(ScriptWindowForm form, WindowRequest req, Form opener, bool creating)
        {
            Screen screen = Screen.FromControl((opener != null && !opener.IsDisposed) ? opener : _main) ?? Screen.PrimaryScreen;
            Rectangle area = screen.WorkingArea;

            if (req.HasTitle || creating)
            {
                string title = req.HasTitle ? req.Title : null;
                if (string.IsNullOrWhiteSpace(title)) title = "窗口";
                if (title.Length > 120) title = title.Substring(0, 120);
                form.Text = title;
            }

            if (req.InterceptClose.HasValue) form.InterceptClose = req.InterceptClose.Value;
            else if (creating) form.InterceptClose = false;

            bool frameless = req.Frameless ?? (creating ? false : form.Frameless);
            bool resizable = req.Resizable ?? (creating ? true : form.Resizable);
            bool maximizable = req.Maximizable ?? resizable;
            bool minimizable = req.Minimizable ?? (creating ? true : form.MinimizeBox);
            form.ConfigureChrome(frameless, resizable, maximizable, minimizable);

            if (!form.IsHandleCreated)
            {
                if (req.ShowInTaskbar.HasValue) form.ShowInTaskbar = req.ShowInTaskbar.Value;
                else if (creating) form.ShowInTaskbar = true;
            }

            if (req.TopMost.HasValue) form.TopMost = req.TopMost.Value;
            if (req.Background.HasValue) form.ApplyBackground(req.Background.Value);
            else if (creating) form.ApplyBackground(Color.White);

            int width = req.HasWidth ? req.Width : (creating ? 1100 : form.ClientSize.Width);
            int height = req.HasHeight ? req.Height : (creating ? 760 : form.ClientSize.Height);
            width = Clamp(width, 480, Math.Max(480, area.Width - 24));
            height = Clamp(height, 320, Math.Max(320, area.Height - 24));

            int minWidth = req.HasMinWidth ? req.MinWidth : (creating ? Math.Min(640, width) : form.MinimumSize.Width);
            int minHeight = req.HasMinHeight ? req.MinHeight : (creating ? Math.Min(480, height) : form.MinimumSize.Height);
            minWidth = Clamp(minWidth, 320, Math.Max(320, width));
            minHeight = Clamp(minHeight, 240, Math.Max(240, height));
            if (req.HasMaxWidth && req.MaxWidth > 0) width = Math.Min(width, Math.Max(minWidth, req.MaxWidth));
            if (req.HasMaxHeight && req.MaxHeight > 0) height = Math.Min(height, Math.Max(minHeight, req.MaxHeight));

            bool sizeTouched = creating || req.HasWidth || req.HasHeight || req.HasMinWidth || req.HasMinHeight || req.HasMaxWidth || req.HasMaxHeight;
            if (sizeTouched)
            {
                form.MinimumSize = new Size(minWidth, minHeight);
                int maxW = req.HasMaxWidth ? Math.Max(minWidth, req.MaxWidth) : 0;
                int maxH = req.HasMaxHeight ? Math.Max(minHeight, req.MaxHeight) : 0;
                if (creating || req.HasMaxWidth || req.HasMaxHeight)
                    form.MaximumSize = new Size(maxW, maxH);
                if ((creating || req.HasWidth || req.HasHeight) && !(req.Maximized ?? false))
                {
                    if (form.WindowState != FormWindowState.Normal)
                        form.ApplyRestore();
                    form.ClientSize = new Size(Math.Max(minWidth, width), Math.Max(minHeight, height));
                }
                else if (creating || req.HasWidth || req.HasHeight)
                {
                    form.ClientSize = new Size(Math.Max(minWidth, width), Math.Max(minHeight, height));
                }
            }

            bool center = req.Center ?? (creating && !req.HasX && !req.HasY);
            if (center && !(req.Maximized ?? false))
                CenterNear(form, opener ?? _main);
            else if (req.HasX || req.HasY)
            {
                form.StartPosition = FormStartPosition.Manual;
                form.Location = new Point(req.HasX ? req.X : form.Left, req.HasY ? req.Y : form.Top);
            }

            if (req.Maximized ?? false) form.ApplyMaximize(true);
            else if (!creating && req.Maximized.HasValue) form.ApplyRestore();
        }

        private sealed class WindowRequest
        {
            public string Title;
            public bool HasTitle;
            public int Width, Height, MinWidth, MinHeight, MaxWidth, MaxHeight, X, Y;
            public bool HasWidth, HasHeight, HasMinWidth, HasMinHeight, HasMaxWidth, HasMaxHeight, HasX, HasY;
            public bool? Modal, Resizable, Center, ShowInTaskbar, Frameless, Maximized, TopMost, Minimizable, Maximizable, InterceptClose;
            public Color? Background;

            public static WindowRequest Parse(string json)
            {
                var req = new WindowRequest();
                req.HasTitle = HostJson.Has(json, "title");
                req.Title = HostJson.Field(json, "title");
                req.HasWidth = HostJson.TryInt(json, "width", out req.Width);
                req.HasHeight = HostJson.TryInt(json, "height", out req.Height);
                req.HasMinWidth = HostJson.TryInt(json, "minWidth", out req.MinWidth);
                req.HasMinHeight = HostJson.TryInt(json, "minHeight", out req.MinHeight);
                req.HasMaxWidth = HostJson.TryInt(json, "maxWidth", out req.MaxWidth);
                req.HasMaxHeight = HostJson.TryInt(json, "maxHeight", out req.MaxHeight);
                int axis;
                if (HostJson.TryInt(json, "x", out axis) || HostJson.TryInt(json, "left", out axis))
                {
                    req.HasX = true;
                    req.X = axis;
                }
                if (HostJson.TryInt(json, "y", out axis) || HostJson.TryInt(json, "top", out axis))
                {
                    req.HasY = true;
                    req.Y = axis;
                }
                req.Modal = OptionalBool(json, "modal");
                req.InterceptClose = OptionalBool(json, "interceptClose");
                req.Resizable = OptionalBool(json, "resizable");
                req.Center = OptionalBool(json, "center");
                req.ShowInTaskbar = OptionalBool(json, "showInTaskbar");
                req.Frameless = OptionalBool(json, "frameless", "enableFrameless", "borderless");
                req.Maximized = OptionalBool(json, "startMaximized", "maximized");
                req.TopMost = OptionalBool(json, "topMost", "topmost");
                req.Minimizable = OptionalBool(json, "minimizable", "minimizeBox");
                req.Maximizable = OptionalBool(json, "maximizable", "maximizeBox");
                req.Background = HostJson.Color(json, "backgroundColor", "background", "bg");
                return req;
            }

            private static bool? OptionalBool(string json, params string[] keys)
            {
                bool? value = null;
                if (keys == null) return null;
                for (int i = 0; i < keys.Length; i++)
                {
                    bool parsed;
                    if (HostJson.TryBool(json, keys[i], out parsed)) value = parsed;
                }
                return value;
            }
        }

        private static void CenterNear(Form child, Form anchor)
        {
            Rectangle area;
            try
            {
                if (anchor != null && !anchor.IsDisposed && anchor.Visible && anchor.Width > 0 && anchor.Height > 0)
                    area = anchor.Bounds;
                else
                {
                    Screen screen = anchor != null ? (Screen.FromControl(anchor) ?? Screen.PrimaryScreen) : Screen.PrimaryScreen;
                    area = screen.WorkingArea;
                }
            }
            catch
            {
                area = Screen.PrimaryScreen.WorkingArea;
            }
            child.Location = new Point(
                area.Left + Math.Max(0, (area.Width - child.Width) / 2),
                area.Top + Math.Max(0, (area.Height - child.Height) / 2));
        }

        private static int Clamp(int value, int min, int max)
        {
            if (max < min) max = min;
            if (value < min) return min;
            if (value > max) return max;
            return value;
        }
    }

}
