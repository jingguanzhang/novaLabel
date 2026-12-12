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
    [ComVisible(true)]
    [ClassInterface(ClassInterfaceType.AutoDual)]
    public sealed class ScriptWindowBridge : IHostBridge
    {
        private readonly ScriptWindowService _service;
        private readonly ScriptWindowForm _form;
        private readonly string _windowId;

        [DllImport("user32.dll")]
        private static extern bool ReleaseCapture();

        [DllImport("user32.dll")]
        private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

        private const int WM_NCLBUTTONDOWN = 0x00A1;
        private static readonly IntPtr HTCAPTION = new IntPtr(2);

        internal ScriptWindowBridge(ScriptWindowService service, ScriptWindowForm form, string windowId)
        {
            _service = service;
            _form = form;
            _windowId = windowId;
        }

        public string Minimize()
        {
            return OnUi(() =>
            {
                if (_form.MinimizeBox) _form.WindowState = FormWindowState.Minimized;
                return GetWindowState();
            });
        }

        public string Maximize()
        {
            return Maximize(true);
        }

        [ComVisible(false)]
        public string Maximize(bool showSystemTaskbar)
        {
            return OnUi(() =>
            {
                _form.ApplyMaximize(showSystemTaskbar);
                return GetWindowState();
            });
        }

        public string Restore()
        {
            return OnUi(() =>
            {
                _form.ApplyRestore();
                _form.Activate();
                return GetWindowState();
            });
        }

        public string ToggleMaximize()
        {
            return ToggleMaximize(true);
        }

        [ComVisible(false)]
        public string ToggleMaximize(bool showSystemTaskbar)
        {
            return OnUi(() =>
            {
                if (_form.IsFullscreen || _form.WindowState == FormWindowState.Maximized) Restore();
                else Maximize(showSystemTaskbar);
                return GetWindowState();
            });
        }

        public void Close()
        {
            // The generic service defers destruction until this host call has
            // returned and reports the actual completion through "closed".
            _service.Close(_windowId, null);
        }

        public string GetWindowState()
        {
            return OnUi(() => _form.StateName());
        }

        public bool IsSystemTaskbarVisible()
        {
            return OnUi(() => _form.TaskbarVisible());
        }

        public void DragWindow()
        {
            OnUi(() =>
            {
                ReleaseCapture();
                SendMessage(_form.Handle, WM_NCLBUTTONDOWN, HTCAPTION, IntPtr.Zero);
            });
        }

        public void ResizeWindow(string direction)
        {
            int ht = JsBridge.DirectionToHitTest(direction);
            if (ht == 0) return;
            OnUi(() =>
            {
                if (!_form.Resizable || _form.IsFullscreen || _form.WindowState != FormWindowState.Normal) return;
                ReleaseCapture();
                SendMessage(_form.Handle, WM_NCLBUTTONDOWN, new IntPtr(ht), IntPtr.Zero);
            });
        }

        public string ToggleFullscreen()
        {
            return OnUi(() => _form.ToggleFullscreen());
        }

        public void SetTitle(string title)
        {
            OnUi(() => { if (!string.IsNullOrEmpty(title)) _form.Text = title; });
        }

        public void SetSize(int width, int height)
        {
            OnUi(() =>
            {
                if (width < _form.MinimumSize.Width || height < _form.MinimumSize.Height) return;
                if (_form.IsFullscreen || _form.WindowState != FormWindowState.Normal) _form.ApplyRestore();
                _form.ClientSize = new Size(width, height);
            });
        }

        public void CenterWindow()
        {
            OnUi(() =>
            {
                Screen screen = Screen.FromControl(_form) ?? Screen.PrimaryScreen;
                Rectangle area = screen.WorkingArea;
                _form.Location = new Point(
                    area.Left + Math.Max(0, (area.Width - _form.Width) / 2),
                    area.Top + Math.Max(0, (area.Height - _form.Height) / 2));
            });
        }

        public bool SetTopMost(bool topMost)
        {
            return OnUi(() =>
            {
                _form.TopMost = topMost;
                return _form.TopMost;
            });
        }

        public void OpenDevTools()
        {
            OnUi(() =>
            {
                if (GeneratedAppManifest.DisableDevMode || !GeneratedAppManifest.EnableDevTools) return;
                try
                {
                    if (_form.WebView != null && _form.WebView.CoreWebView2 != null)
                        _form.WebView.CoreWebView2.OpenDevToolsWindow();
                }
                catch { }
            });
        }

        public string GetVoices()
        {
            return _service.MainBridge.GetVoices();
        }

        public string SynthesizeSpeech(string requestJson)
        {
            return _service.MainBridge.SynthesizeSpeech(requestJson);
        }

        public string TextToSpeech(string text, string voice, double speed)
        {
            return _service.MainBridge.TextToSpeech(text, voice, speed);
        }

        public string PreviewVoice(string voice, double speed, string sampleText)
        {
            return _service.MainBridge.PreviewVoice(voice, speed, sampleText);
        }

        public string GetTtsVoices() { return GetVoices(); }
        public string RefreshVoices() { return _service.MainBridge.RefreshVoices(); }
        public string GetWindowInfo()
        { return OnUi(() => BridgeContract.WindowInfo(_form, GetWindowState(), _form.Resizable)); }

        public string GetFileApiVersion() { return "1"; }

        public string GetHostVersion()
        {
            return _service.MainBridge.GetHostVersion();
        }

        public string OpenWindow(string optionsJson)
        {
            return _service.Open(_windowId, optionsJson ?? "");
        }

        public string CloseWindow(string windowId)
        {
            return _service.Close(_windowId, windowId ?? "");
        }

        public string HideWindow(string windowId, string token)
        {
            return _service.Hide(_windowId, windowId ?? "", token ?? "");
        }

        public string FocusWindow(string windowId)
        {
            return _service.Focus(_windowId, windowId ?? "");
        }

        public string ListWindows()
        {
            return _service.List();
        }

        public string PostToWindow(string windowId, string payloadJson)
        {
            return _service.Post(_windowId, windowId, payloadJson);
        }

        public string PostToOpener(string payloadJson)
        {
            return _service.PostToOpener(_windowId, payloadJson);
        }

        internal void HandleWebMessage(string rawMessage)
        {
            if (string.IsNullOrEmpty(rawMessage)) return;
            string action = HostJson.Action(rawMessage);
            string reqId = HostJson.Field(rawMessage, "requestId");
            if (string.IsNullOrEmpty(reqId)) reqId = HostJson.Field(rawMessage, "id");

            if (action == "tts_get_voices" || action == "get_voices" || action == "getvoices" || action == "getttsvoices")
            {
                Task.Run(() => ReplyTts(reqId, "tts_voices_response", () => GetVoices()));
                return;
            }
            if (action == "tts_synthesize" || action == "synthesize_speech" || action == "synthesizespeech" || action == "tts" || action == "tts_preview" || action == "preview_voice")
            {
                Task.Run(() => ReplyTts(reqId, "tts_synthesize_response", () => SynthesizeSpeech(rawMessage)));
                return;
            }

            try
            {
                object result = null;
                switch (action)
                {
                    case "minimize":
                    case "min":
                        result = Minimize();
                        break;
                    case "maximize":
                    case "max":
                        result = Maximize(HostJson.Bool(rawMessage, "showSystemTaskbar", true));
                        break;
                    case "restore":
                    case "normal":
                        result = Restore();
                        break;
                    case "togglemaximize":
                    case "toggle-maximize":
                    case "toggle_maximize":
                        result = ToggleMaximize(HostJson.Bool(rawMessage, "showSystemTaskbar", true));
                        break;
                    case "close":
                    case "exit":
                    case "quit":
                        Close();
                        return;
                    case "drag":
                    case "dragwindow":
                        DragWindow();
                        break;
                    case "resize":
                    case "resizewindow":
                    case "resize_window":
                        ResizeWindow(HostJson.First(rawMessage, "direction", "edge", "value"));
                        break;
                    case "fullscreen":
                    case "togglefullscreen":
                        result = ToggleFullscreen();
                        break;
                    case "getwindowstate":
                    case "windowstate":
                        result = GetWindowState();
                        break;
                    case "title":
                    case "settitle":
                        SetTitle(HostJson.Field(rawMessage, "value"));
                        result = _form.Text;
                        break;
                    case "open_window":
                    case "openwindow":
                        result = OpenWindow(rawMessage);
                        break;
                    case "close_window":
                    case "closewindow":
                        result = CloseWindow(HostJson.First(rawMessage, "windowId", "target"));
                        break;
                    case "hide_window":
                    case "hidewindow":
                        result = HideWindow(HostJson.First(rawMessage, "windowId", "target"), HostJson.Field(rawMessage, "token"));
                        break;

                    case "focus_window":
                    case "focuswindow":
                        result = FocusWindow(HostJson.First(rawMessage, "windowId", "target"));
                        break;
                    case "list_windows":
                    case "listwindows":
                        result = ListWindows();
                        break;
                    case "post_to_window":
                    case "posttowindow":
                        result = PostToWindow(HostJson.First(rawMessage, "windowId", "target"), HostJson.Raw(rawMessage, "payload"));
                        break;
                    case "post_to_opener":
                    case "posttoopener":
                        result = PostToOpener(HostJson.Raw(rawMessage, "payload"));
                        break;
                    case "devtools":
                    case "opendevtools":
                        OpenDevTools();
                        break;
                    default:
                        break;
                }
                if (!string.IsNullOrEmpty(reqId)) PostResponse(reqId, action, true, result, null);
            }
            catch (Exception ex)
            {
                if (!string.IsNullOrEmpty(reqId)) PostResponse(reqId, action, false, null, ex.Message);
            }
        }

        private void ReplyTts(string reqId, string type, Func<string> work)
        {
            string payload;
            try { payload = work(); }
            catch (Exception ex)
            {
                payload = "{\"code\":500,\"message\":\"" + HostJson.Escape(ex.Message) + "\"}";
            }
            if (string.IsNullOrEmpty(payload)) payload = "null";
            _form.PostJson("{\"type\":\"" + type + "\",\"requestId\":\"" + HostJson.Escape(reqId ?? "") + "\",\"id\":\"" + HostJson.Escape(reqId ?? "") + "\",\"payload\":" + payload + "}");
        }

        private void PostResponse(string reqId, string action, bool ok, object result, string error)
        {
            _form.PostJson(string.Format(
                "{{\"type\":\"response\",\"id\":\"{0}\",\"action\":\"{1}\",\"ok\":{2},\"result\":\"{3}\",\"error\":\"{4}\"}}",
                HostJson.Escape(reqId),
                HostJson.Escape(action),
                ok ? "true" : "false",
                HostJson.Escape(result == null ? "" : result.ToString()),
                HostJson.Escape(error)));
        }

        private void OnUi(Action action)
        {
            if (_form == null || _form.IsDisposed || action == null) return;
            if (_form.InvokeRequired) { _form.Invoke(action); return; }
            action();
        }

        private T OnUi<T>(Func<T> func)
        {
            if (_form == null || _form.IsDisposed || func == null) return default(T);
            if (_form.InvokeRequired) return (T)_form.Invoke(func);
            return func();
        }
    }

}
