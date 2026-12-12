using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace WebView2FastTemplate
{
    public sealed partial class JsBridge
    {
        internal void HandleWebMessage(string rawMessage)
        {
            if (string.IsNullOrEmpty(rawMessage)) return;

            string action = ExtractAction(rawMessage);
            string reqId = ExtractField(rawMessage, "requestId");
            if (string.IsNullOrEmpty(reqId)) reqId = ExtractField(rawMessage, "id");

            // Asynchronous non-blocking TTS routes so WebView2 UI & progress bars stay 60fps
            if (action == "tts_get_voices" || action == "get_voices" || action == "getvoices" || action == "getttsvoices")
            {
                Task.Run(() =>
                {
                    try
                    {
                        string voicesJson = GetVoices();
                        string msg = string.Format(
                            "{{\"type\":\"tts_voices_response\",\"requestId\":\"{0}\",\"id\":\"{0}\",\"payload\":{1}}}",
                            EscapeJsonString(reqId ?? ""),
                            voicesJson);
                        _form.PostRawJsonMessage(msg);
                    }
                    catch (Exception ex)
                    {
                        string errMsg = string.Format(
                            "{{\"type\":\"tts_voices_response\",\"requestId\":\"{0}\",\"id\":\"{0}\",\"payload\":{1}}}",
                            EscapeJsonString(reqId ?? ""),
                            BuildTtsErrorJson(ex.Message));
                        _form.PostRawJsonMessage(errMsg);
                    }
                });
                return;
            }

            if (action == "tts_synthesize" || action == "synthesize_speech" || action == "synthesizespeech" || action == "tts" || action == "tts_preview" || action == "preview_voice")
            {
                Task.Run(() =>
                {
                    try
                    {
                        string ttsResultJson = SynthesizeSpeech(rawMessage);
                        string msg = string.Format(
                            "{{\"type\":\"tts_synthesize_response\",\"requestId\":\"{0}\",\"id\":\"{0}\",\"payload\":{1}}}",
                            EscapeJsonString(reqId ?? ""),
                            ttsResultJson);
                        _form.PostRawJsonMessage(msg);
                    }
                    catch (Exception ex)
                    {
                        string errMsg = string.Format(
                            "{{\"type\":\"tts_synthesize_response\",\"requestId\":\"{0}\",\"id\":\"{0}\",\"payload\":{1}}}",
                            EscapeJsonString(reqId ?? ""),
                            BuildTtsErrorJson(ex.Message));
                        _form.PostRawJsonMessage(errMsg);
                    }
                });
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
                        {
                            bool showTaskbar = ExtractShowTaskbarOption(rawMessage, true);
                            result = Maximize(showTaskbar);
                        }
                        break;

                    case "restore":
                    case "normal":
                        result = Restore();
                        break;

                    case "togglemaximize":
                    case "toggle-maximize":
                    case "toggle_maximize":
                        {
                            bool showTaskbar = ExtractShowTaskbarOption(rawMessage, true);
                            result = ToggleMaximize(showTaskbar);
                        }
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
                        ResizeWindow(ExtractField(rawMessage, "direction") ?? ExtractField(rawMessage, "edge") ?? ExtractField(rawMessage, "value"));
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
                        SetTitle(ExtractField(rawMessage, "value"));
                        result = _form.Text;
                        break;

                    case "size":
                    case "setsize":
                        {
                            int w = ExtractIntField(rawMessage, "width", _form.ClientSize.Width);
                            int h = ExtractIntField(rawMessage, "height", _form.ClientSize.Height);
                            SetSize(w, h);
                            result = w + "x" + h;
                        }
                        break;

                    case "center":
                    case "centerwindow":
                        CenterWindow();
                        result = "centered";
                        break;

                    case "topmost":
                    case "settopmost":
                        {
                            string val = ExtractField(rawMessage, "value");
                            bool top = string.IsNullOrEmpty(val) ? !_form.TopMost : ParseBoolString(val, _form.TopMost);
                            result = SetTopMost(top);
                        }
                        break;

                    case "devtools":
                    case "opendevtools":
                        OpenDevTools();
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

                    case "metrics":
                    case "ping":
                        RequestMetrics();
                        break;

                    default:
                        result = TryInvokeCustomMethod(action, ExtractField(rawMessage, "value"));
                        break;
                }

                if (!string.IsNullOrEmpty(reqId))
                {
                    _form.PostBridgeResponse(reqId, action, true, result, null);
                }
            }
            catch (Exception ex)
            {
                if (!string.IsNullOrEmpty(reqId))
                {
                    _form.PostBridgeResponse(reqId, action, false, null, ex.Message);
                }
            }
        }

        // =========================================================================
        // 8. 通用辅助工具方法
        // =========================================================================

        private static bool ExtractShowTaskbarOption(string json, bool defaultValue)
        {
            if (string.IsNullOrEmpty(json) || json.IndexOf('{') < 0) return defaultValue;

            string raw = ExtractField(json, "showSystemTaskbar");
            if (string.IsNullOrEmpty(raw)) raw = ExtractField(json, "showTaskbar");
            if (string.IsNullOrEmpty(raw)) raw = ExtractField(json, "showStatusBar");
            if (string.IsNullOrEmpty(raw)) raw = ExtractField(json, "value");

            return ParseBoolString(raw, defaultValue);
        }

        private static bool ParseBoolString(string raw, bool defaultValue)
        {
            if (string.IsNullOrEmpty(raw)) return defaultValue;
            string v = raw.Trim().ToLowerInvariant();
            if (v == "true" || v == "1" || v == "yes") return true;
            if (v == "false" || v == "0" || v == "no") return false;
            return defaultValue;
        }

        private object TryInvokeCustomMethod(string methodName, string singleArg)
        {
            if (string.IsNullOrEmpty(methodName)) return null;

            MethodInfo[] methods = typeof(IHostBridge).GetMethods();
            for (int i = 0; i < methods.Length; i++)
            {
                MethodInfo m = methods[i];
                if (!string.Equals(m.Name, methodName, StringComparison.OrdinalIgnoreCase)) continue;

                ParameterInfo[] parameters = m.GetParameters();
                if (parameters.Length == 0 && string.IsNullOrEmpty(singleArg))
                {
                    return m.Invoke(this, null);
                }
                if (parameters.Length == 1 && !string.IsNullOrEmpty(singleArg))
                {
                    object convertedArg = Convert.ChangeType(singleArg, parameters[0].ParameterType);
                    return m.Invoke(this, new object[] { convertedArg });
                }
            }
            return null;
        }

        private void InvokeOnUi(Action action)
        {
            if (_form == null || _form.IsDisposed) return;
            if (_form.InvokeRequired)
            {
                _form.Invoke(action);
                return;
            }
            action();
        }

        private T InvokeOnUi<T>(Func<T> func)
        {
            if (_form == null || _form.IsDisposed) return default(T);
            if (_form.InvokeRequired)
            {
                return (T)_form.Invoke(func);
            }
            return func();
        }

        private static string ExtractAction(string msg)
        {
            if (msg.IndexOf('{') < 0) return msg.Trim().ToLowerInvariant();
            string act = ExtractField(msg, "action");
            if (string.IsNullOrEmpty(act)) act = ExtractField(msg, "method");
            return string.IsNullOrEmpty(act) ? "" : act.ToLowerInvariant();
        }

        private static string ExtractField(string json, string key)
        {
            Match m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"((?:\\\\.|[^\"])*)\"", RegexOptions.IgnoreCase);
            if (m.Success) return Regex.Unescape(m.Groups[1].Value);

            Match mPrim = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*([^,}\\s]+)", RegexOptions.IgnoreCase);
            if (mPrim.Success)
            {
                string val = mPrim.Groups[1].Value.Trim();
                if (string.Equals(val, "null", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(val, "undefined", StringComparison.OrdinalIgnoreCase))
                {
                    return null;
                }
                return val;
            }
            return null;
        }

        private static int ExtractIntField(string json, string key, int fallback)
        {
            string raw = ExtractField(json, key);
            int val;
            return (!string.IsNullOrEmpty(raw) && int.TryParse(raw, out val)) ? val : fallback;
        }

        private static double ExtractDoubleField(string json, string key, double fallback)
        {
            string raw = ExtractField(json, key);
            double val;
            return (!string.IsNullOrEmpty(raw) && double.TryParse(raw, NumberStyles.Float, CultureInfo.InvariantCulture, out val)) ? val : fallback;
        }

    }
}
