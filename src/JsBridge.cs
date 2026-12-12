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
    /// <summary>
    /// 暴露给网页端 (JavaScript) 调用的原生 C# 功能接口类。
    ///
    /// 已内置：
    ///   1. 窗体控制接口：Minimize / Maximize(showSystemTaskbar) / Restore / ToggleMaximize / Close / DragWindow 等
    ///   1b. 通用子窗口：OpenWindow / CloseWindow / FocusWindow / ListWindows / PostToWindow / PostToOpener
    ///       子页面使用自己的 hostObjects.bridge，PostToOpener 回到打开它的窗口。事件 type=host_window。
    ///   2. 本地文字转语音 (TTS) 接口：
    ///      - GetVoices() / GetTtsVoices()          : 获取系统本地 SAPI5 / OneCore / NaturalVoiceSAPIAdapter 及神经音色列表（含晓晓 Xiaoxiao 等）
    ///      - SynthesizeSpeech(requestJson)         : 调用语音引擎合成语音并返回 Base64 音频数据、时长与引擎标识
    ///      - TextToSpeech(text, voice, speed)      : 简化版文字转语音接口
    ///      - PreviewVoice(voice, speed, text)      : 音色试听合成接口
    ///      - WebMessage 异步通道                   : action="tts_get_voices" / action="tts_synthesize" / action="tts_preview"
    /// </summary>
    [ComVisible(true)]
    [ClassInterface(ClassInterfaceType.AutoDual)]
    public sealed partial class JsBridge : IHostBridge
    {
        private readonly MainForm _form;
        private ScriptWindowService _windows;

        static JsBridge()
        {
            try { AppContext.SetSwitch("Switch.System.Net.DontEnableSchUseStrongCrypto", false); } catch { }
            try { AppContext.SetSwitch("Switch.System.Net.DontEnableSystemDefaultTlsVersions", false); } catch { }
            try
            {
                ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12 | (SecurityProtocolType)0x3000;
            }
            catch
            {
                try { ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12; } catch { }
            }
        }

        [DllImport("user32.dll")]
        private static extern bool ReleaseCapture();

        [DllImport("user32.dll")]
        private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

        private const int WM_NCLBUTTONDOWN = 0x00A1;
        private static readonly IntPtr HTCAPTION = new IntPtr(2);

        internal JsBridge(MainForm form)
        {
            _form = form;
        }

        internal void AttachScriptWindows(ScriptWindowService windows)
        {
            _windows = windows;
        }

        // =========================================================================
        // 1. 核心窗体控制接口（最小化、最大化、还原、切换最大化/还原、关闭）
        // =========================================================================

        public string Minimize()
        {
            return InvokeOnUi(() =>
            {
                _form.WindowState = FormWindowState.Minimized;
                return GetWindowState();
            });
        }

        public string Maximize()
        {
            return Maximize(true);
        }

        // Hidden from COM. WebView2 binds only one method per name, so the
        // parameterless entry is the one JavaScript can call reliably.
        [ComVisible(false)]
        public string Maximize(bool showSystemTaskbar)
        {
            return InvokeOnUi(() =>
            {
                _form.MaximizeWindow(showSystemTaskbar);
                return GetWindowState();
            });
        }

        public string Restore()
        {
            return InvokeOnUi(() =>
            {
                _form.RestoreWindow();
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
            return InvokeOnUi(() =>
            {
                if (_form.IsFullscreen || _form.WindowState == FormWindowState.Maximized)
                {
                    _form.RestoreWindow();
                }
                else
                {
                    _form.MaximizeWindow(showSystemTaskbar);
                }
                return GetWindowState();
            });
        }

        public void Close()
        {
            InvokeOnUi(() =>
            {
                _form.Close();
            });
        }

        // =========================================================================
        // 2. 常用桌面窗体辅助接口（拖拽、全屏、标题、尺寸、置顶、状态查询、开发者工具）
        // =========================================================================

        public string GetWindowState()
        {
            return InvokeOnUi(() =>
            {
                if (_form.IsFullscreen) return "fullscreen";
                switch (_form.WindowState)
                {
                    case FormWindowState.Maximized: return "maximized";
                    case FormWindowState.Minimized: return "minimized";
                    default: return "normal";
                }
            });
        }

        public bool IsSystemTaskbarVisible()
        {
            return InvokeOnUi(() => _form.MaximizeShowTaskbar);
        }

        public void DragWindow()
        {
            InvokeOnUi(() =>
            {
                ReleaseCapture();
                SendMessage(_form.Handle, WM_NCLBUTTONDOWN, HTCAPTION, IntPtr.Zero);
            });
        }

        public void ResizeWindow(string direction)
        {
            int ht = DirectionToHitTest(direction);
            if (ht == 0) return;
            InvokeOnUi(() =>
            {
                if (_form.IsFullscreen || _form.WindowState != FormWindowState.Normal) return;
                ReleaseCapture();
                SendMessage(_form.Handle, WM_NCLBUTTONDOWN, new IntPtr(ht), IntPtr.Zero);
            });
        }

        internal static int DirectionToHitTest(string direction)
        {
            if (string.IsNullOrEmpty(direction)) return 0;
            switch (direction.Trim().ToLowerInvariant())
            {
                case "w":
                case "left":
                    return 10; // HTLEFT
                case "e":
                case "right":
                    return 11; // HTRIGHT
                case "n":
                case "top":
                    return 12; // HTTOP
                case "nw":
                case "topleft":
                case "top-left":
                    return 13; // HTTOPLEFT
                case "ne":
                case "topright":
                case "top-right":
                    return 14; // HTTOPRIGHT
                case "s":
                case "bottom":
                    return 15; // HTBOTTOM
                case "sw":
                case "bottomleft":
                case "bottom-left":
                    return 16; // HTBOTTOMLEFT
                case "se":
                case "bottomright":
                case "bottom-right":
                    return 17; // HTBOTTOMRIGHT
                default:
                    return 0;
            }
        }

        public string ToggleFullscreen()
        {
            return InvokeOnUi(() =>
            {
                _form.ToggleFullscreen();
                return GetWindowState();
            });
        }

        public void SetTitle(string title)
        {
            InvokeOnUi(() =>
            {
                if (!string.IsNullOrEmpty(title))
                {
                    _form.Text = title;
                }
            });
        }

        public void SetSize(int width, int height)
        {
            InvokeOnUi(() =>
            {
                if (width >= _form.MinimumSize.Width && height >= _form.MinimumSize.Height)
                {
                    if (_form.WindowState != FormWindowState.Normal)
                    {
                        _form.RestoreWindow();
                    }
                    _form.ClientSize = new System.Drawing.Size(width, height);
                }
            });
        }

        public void CenterWindow()
        {
            InvokeOnUi(() =>
            {
                _form.CenterToScreenOnDemand();
            });
        }

        public bool SetTopMost(bool topMost)
        {
            return InvokeOnUi(() =>
            {
                _form.TopMost = topMost;
                return _form.TopMost;
            });
        }

        public void OpenDevTools()
        {
            InvokeOnUi(() =>
            {
                _form.OpenDevTools();
            });
        }

        public void RequestMetrics()
        {
            InvokeOnUi(() =>
            {
                _form.SendBridgeTelemetry();
            });
        }

        // =========================================================================
        // 3. 本地文字转语音 (TTS) 接口（支持系统 SAPI5 / OneCore / NaturalVoiceSAPIAdapter 及晓晓等神经音色）
        // =========================================================================

        /// <summary>
        /// 获取可用语音音色列表（含系统本地 SAPI5、Windows 10/11 OneCore、NaturalVoiceSAPIAdapter 神经音色及内置 Xiaoxiao 等神经音色）
        /// 前端调用:
        ///   - await HostBridge.speech.getVoices()
        ///   - await window.chrome.webview.hostObjects.bridge.GetVoices()
        /// </summary>
        public string GetVoices()
        {
            lock (_voiceLock)
            {
                if (!string.IsNullOrEmpty(_cachedVoicesJson))
                {
                    return _cachedVoicesJson;
                }

                List<TtsVoiceEntry> voices = DiscoverAllVoices();
                _cachedVoices = voices;

                string defaultVoice = "zh-CN-XiaoxiaoNeural";
                for (int i = 0; i < voices.Count; i++)
                {
                    if (voices[i].Id.IndexOf("Xiaoxiao", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        voices[i].Name.IndexOf("Xiaoxiao", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        voices[i].Name.IndexOf("晓晓", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        defaultVoice = voices[i].Id;
                        break;
                    }
                }

                StringBuilder sb = new StringBuilder(2048);
                sb.Append("{\"code\":0,\"message\":\"ok\",\"defaultVoice\":\"");
                sb.Append(EscapeJsonString(defaultVoice));
                sb.Append("\",\"voices\":[");

                for (int i = 0; i < voices.Count; i++)
                {
                    if (i > 0) sb.Append(',');
                    TtsVoiceEntry v = voices[i];
                    sb.Append("{\"id\":\"");
                    sb.Append(EscapeJsonString(v.Id));
                    sb.Append("\",\"name\":\"");
                    sb.Append(EscapeJsonString(v.Name));
                    sb.Append("\",\"lang\":\"");
                    sb.Append(EscapeJsonString(v.Lang ?? "zh-CN"));
                    sb.Append("\",\"gender\":\"");
                    sb.Append(EscapeJsonString(v.Gender ?? "Female"));
                    sb.Append("\",\"isNeural\":");
                    sb.Append(v.IsNeural ? "true" : "false");
                    sb.Append(",\"source\":\"");
                    sb.Append(EscapeJsonString(v.Source ?? "local"));
                    sb.Append("\"}");
                }

                sb.Append("]}");
                _cachedVoicesJson = sb.ToString();
                return _cachedVoicesJson;
            }
        }

        /// <summary>
        /// GetVoices 的别名方法，方便前端不同命名习惯调用
        /// </summary>
        public string GetTtsVoices()
        {
            return GetVoices();
        }

        /// <summary>
        /// 刷新并重新扫描系统音色列表
        /// </summary>
        public string RefreshVoices()
        {
            lock (_voiceLock)
            {
                _cachedVoices = null;
                _cachedVoicesJson = null;
            }
            return GetVoices();
        }

        /// <summary>
        /// 简化版文字转语音接口
        /// </summary>
        public string TextToSpeech(string text, string voice, double speed)
        {
            string reqJson = string.Format(
                CultureInfo.InvariantCulture,
                "{{\"text\":\"{0}\",\"voice\":\"{1}\",\"speed\":{2:F2},\"lang\":\"zh-CN\",\"format\":\"wav\"}}",
                EscapeJsonString(text ?? ""),
                EscapeJsonString(voice ?? "zh-CN-XiaoxiaoNeural"),
                speed <= 0 ? 1.0 : speed);
            return SynthesizeSpeech(reqJson);
        }

        /// <summary>
        /// 音色试听合成接口（供前端音色选择下拉框后面的「试听」按钮调用）
        /// </summary>
        public string PreviewVoice(string voice, double speed, string sampleText)
        {
            string text = string.IsNullOrEmpty(sampleText) || string.IsNullOrEmpty(sampleText.Trim())
                ? "您好，当前正在试听语音效果，请确认音色与语速是否合适。"
                : sampleText.Trim();
            return TextToSpeech(text, string.IsNullOrEmpty(voice) ? "zh-CN-XiaoxiaoNeural" : voice, speed <= 0 ? 1.0 : speed);
        }

        /// <summary>
        /// 核心文字转语音合成接口（接收前端请求 JSON，返回包含 Base64 音频与时长的标准响应 JSON）
        /// 请求示例: { "text": "第1步...", "voice": "zh-CN-XiaoxiaoNeural", "speed": 1.0, "lang": "zh-CN", "format": "wav" }
        /// 响应示例: { "code": 0, "message": "ok", "data": { "audio": "data:audio/mpeg;base64,...", "format": "mp3", "sampleRate": 24000, "duration": 3.85, "voice": "zh-CN-XiaoxiaoNeural", "engine": "edge-neural" } }
        /// </summary>
        public string SynthesizeSpeech(string requestJson)
        {
            try
            {
                if (string.IsNullOrEmpty(requestJson))
                {
                    return BuildTtsErrorJson("TTS 请求参数为空");
                }

                string text = ExtractField(requestJson, "text");
                if (string.IsNullOrEmpty(text) || string.IsNullOrEmpty(text.Trim()))
                {
                    return BuildTtsErrorJson("TTS 朗读文本为空");
                }

                string voice = ExtractField(requestJson, "voice");
                if (string.IsNullOrEmpty(voice) || string.IsNullOrEmpty(voice.Trim()))
                {
                    voice = "zh-CN-XiaoxiaoNeural";
                }
                else
                {
                    voice = voice.Trim();
                }

                double speed = ExtractDoubleField(requestJson, "speed", 1.0);
                if (speed < 0.5) speed = 0.5;
                if (speed > 2.0) speed = 2.0;

                string format;
                int sampleRate;
                double duration;
                string usedEngine;
                string usedVoice;
                byte[] audioBytes = SynthesizeAudioBytes(text, voice, speed, out format, out sampleRate, out duration, out usedEngine, out usedVoice);

                if (audioBytes == null || audioBytes.Length < 48)
                {
                    return BuildTtsErrorJson("音色 " + voice + " 无法合成，没有改用默认音色");
                }

                string mime = string.Equals(format, "mp3", StringComparison.OrdinalIgnoreCase)
                    ? "audio/mpeg"
                    : "audio/wav";
                string b64 = Convert.ToBase64String(audioBytes);

                StringBuilder sb = new StringBuilder(b64.Length + 320);
                sb.Append("{\"code\":0,\"message\":\"ok\",\"data\":{\"audio\":\"data:");
                sb.Append(mime);
                sb.Append(";base64,");
                sb.Append(b64);
                sb.Append("\",\"format\":\"");
                sb.Append(EscapeJsonString(format));
                sb.Append("\",\"sampleRate\":");
                sb.Append(sampleRate.ToString(CultureInfo.InvariantCulture));
                sb.Append(",\"duration\":");
                sb.Append(duration.ToString("F3", CultureInfo.InvariantCulture));
                sb.Append(",\"voice\":\"");
                sb.Append(EscapeJsonString(usedVoice ?? voice));
                sb.Append("\",\"engine\":\"");
                sb.Append(EscapeJsonString(usedEngine ?? "neural"));
                sb.Append("\"}}");
                return sb.ToString();
            }
            catch (Exception ex)
            {
                return BuildTtsErrorJson("语音合成异常: " + ex.Message);
            }
        }

        // =========================================================================
        // 3b. 通用子窗口（主窗口与子弹窗页面都能调用；子弹窗 bridge 控制它自己的窗体）
        // =========================================================================

        /// <summary>
        /// 打开一个独立 WebView2 子窗体。optionsJson 示例：
        /// {"id":"editor","url":"page.html","title":"Editor","width":960,"height":720,"minWidth":640,"minHeight":480,"modal":true,"resizable":true,"center":true,"showInTaskbar":false}
        /// url 可以是相对路径（相对虚拟域名）或 http(s) 绝对地址。modal=true 时禁用父窗体，但不用 ShowDialog，避免堵住页面调用。
        /// 返回 {"ok":true,"id":"...","url":"..."} ；同一 id 已打开时附带 "alreadyOpen":true 并激活原窗口。
        /// </summary>
        public string OpenWindow(string optionsJson)
        {
            if (_windows == null) return HostJson.Fail("窗口宿主尚未就绪");
            return _windows.Open(ScriptWindowService.MainId, optionsJson ?? "");
        }

        public string CloseWindow(string windowId)
        {
            if (_windows == null) return HostJson.Fail("窗口宿主尚未就绪");
            return _windows.Close(ScriptWindowService.MainId, windowId ?? "");
        }

        public string HideWindow(string windowId, string token)
        {
            if (_windows == null) return HostJson.Fail("窗口宿主尚未就绪");
            return _windows.Hide(ScriptWindowService.MainId, windowId ?? "", token ?? "");
        }

        public string FocusWindow(string windowId)
        {
            if (_windows == null) return HostJson.Fail("窗口宿主尚未就绪");
            return _windows.Focus(ScriptWindowService.MainId, windowId ?? "");
        }

        public string ListWindows()
        {
            if (_windows == null) return HostJson.Fail("窗口宿主尚未就绪");
            return _windows.List();
        }

        public string PostToWindow(string windowId, string payloadJson)
        {
            if (_windows == null) return HostJson.Fail("窗口宿主尚未就绪");
            return _windows.Post(ScriptWindowService.MainId, windowId, payloadJson);
        }

        public string PostToOpener(string payloadJson)
        {
            if (_windows == null) return HostJson.Fail("窗口宿主尚未就绪");
            return _windows.PostToOpener(ScriptWindowService.MainId, payloadJson);
        }

        public string GetWindowInfo()
        { return InvokeOnUi(() => BridgeContract.WindowInfo(_form, GetWindowState(), true)); }

        public string GetHostVersion()
        {
            return string.Format(
                "{{\"appName\":\"{0}\",\"packageName\":\"{1}\",\"version\":\"{2}\",\"arch\":\"{3}\",\"clr\":\"{4}\",\"frameless\":{5},\"allowMultiInstance\":{6}}}",
                HostJson.Escape(GeneratedAppManifest.AppName),
                HostJson.Escape(GeneratedAppManifest.PackageName),
                GeneratedAppManifest.AppVersion,
                Environment.Is64BitProcess ? "x64" : "x86",
                Environment.Version,
                GeneratedAppManifest.Frameless ? "true" : "false",
                GeneratedAppManifest.AllowMultiInstance ? "true" : "false");
        }

        // =========================================================================
        // 4. WebMessage (postMessage) 统一消息分发器（含异步后台 TTS 合成通道）
        // =========================================================================

        public string GetFileApiVersion() { return "1"; }
        internal bool HandleFileMessage(Microsoft.Web.WebView2.Core.CoreWebView2WebMessageReceivedEventArgs e, string raw)
        { return _form.Files.Handle(e, raw); }

    }
}
