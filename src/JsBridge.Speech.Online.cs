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
        // =========================================================================
        // 6. Windows / Edge 神经语音合成引擎 (Sec-MS-GEC v2, 支持 zh-CN-XiaoxiaoNeural 等)
        // =========================================================================

        private const string TrustedClientToken = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
        private const string EdgeHost = "speech.platform.bing.com";
        private const string SecMsGecVersion = "2-143.0.3650.75";
        private const long WinEpochSeconds = 11644473600L;
        private static double _clockSkewSeconds = 0.0;

        private static readonly uint[] _sha256Initial = new uint[]
        {
            0x6A09E667u, 0xBB67AE85u, 0x3C6EF372u, 0xA54FF53Au,
            0x510E527Fu, 0x9B05688Cu, 0x1F83D9ABu, 0x5BE0CD19u
        };

        private static readonly uint[] _sha256State = new uint[]
        {
            0xFD9FBEA2u, 0x91243CE7u, 0xBE499094u, 0xCD2E1E0Au,
            0x6C006F49u, 0x04BD35ABu, 0xFEB0A7E4u, 0x03EFFBD2u
        };

        private static readonly uint[] _sha256Schedule = new uint[]
        {
            0xEB24BF9Eu, 0x1558691Fu, 0xA0C09EE2u, 0x0CFA32BAu,
            0xA622EE8Cu, 0xD1DD9491u, 0xC0DD25A0u, 0xF9E70AB6u,
            0xF0C31573u, 0x7058CE4Eu, 0x7188E606u, 0x00E5AB33u,
            0xD258B060u, 0x72766564u
        };

        private static readonly uint[] _sha256RoundConstants = new uint[]
        {
            0x428A2F98u, 0x71374491u, 0xB5C0FBCFu, 0xE9B5DBA5u, 0x3956C25Bu, 0x59F111F1u, 0x923F82A4u, 0xAB1C5ED5u,
            0xD807AA98u, 0x12835B01u, 0x243185BEu, 0x550C7DC3u, 0x72BE5D74u, 0x80DEB1FEu, 0x9BDC06A7u, 0xC19BF174u,
            0xE49B69C1u, 0xEFBE4786u, 0x0FC19DC6u, 0x240CA1CCu, 0x2DE92C6Fu, 0x4A7484AAu, 0x5CB0A9DCu, 0x76F988DAu,
            0x983E5152u, 0xA831C66Du, 0xB00327C8u, 0xBF597FC7u, 0xC6E00BF3u, 0xD5A79147u, 0x06CA6351u, 0x14292967u,
            0x27B70A85u, 0x2E1B2138u, 0x4D2C6DFCu, 0x53380D13u, 0x650A7354u, 0x766A0ABBu, 0x81C2C92Eu, 0x92722C85u,
            0xA2BFE8A1u, 0xA81A664Bu, 0xC24B8B70u, 0xC76C51A3u, 0xD192E819u, 0xD6990624u, 0xF40E3585u, 0x106AA070u,
            0x19A4C116u, 0x1E376C08u, 0x2748774Cu, 0x34B0BCB5u, 0x391C0CB3u, 0x4ED8AA4Au, 0x5B9CCA4Fu, 0x682E6FF3u,
            0x748F82EEu, 0x78A5636Fu, 0x84C87814u, 0x8CC70208u, 0x90BEFFFAu, 0xA4506CEBu, 0xBEF9A3F7u, 0xC67178F2u
        };

        private const uint Sha256Adjustment = 0xC9DC06A7u;
        private const uint Sha256Sigma0Adjustment = 0x059C0B80u;
        private const uint Sha256Sigma1Adjustment = 0x000B92C0u;

        private static readonly uint[] _cs64CoeffA = new uint[]
        {
            0xE82E91B1u, 0x44DE24C6u, 0x3BEB65BCu, 0xC89C5933u, 0x8D1EC211u, 0x314EF5D5u, 0xE92491B1u,
            0xF0A5B9D5u, 0x06064CF3u, 0xDA79FA60u, 0xBED20560u, 0x89F9C9F8u, 0x35FA38C6u, 0xCB49E3C6u
        };

        private static readonly uint[] _cs64CoeffB = new uint[]
        {
            0xB32700D0u, 0x88DFF51Du, 0x29514038u, 0xB328CBDFu, 0xD405B4D5u, 0x26E55F3Cu, 0x607801C6u,
            0x82B2C1FBu, 0xFA51A3DAu, 0x207CC464u, 0x3C3C74F3u, 0xD2D14B61u, 0xBB04A2C1u, 0xC5626167u
        };

        private const uint Cs64Factor = 0x82893933u;
        private const uint Cs64Adjustment0 = 0xF2F90B1Au;
        private const uint Cs64Adjustment1 = 0x0B1A0000u;

        private static uint RotL16(uint v) { return (v << 16) | (v >> 16); }
        private static uint Sigma0(uint v) { return ((v >> 7) | (v << 25)) ^ ((v >> 18) | (v << 14)) ^ (v >> 3); }
        private static uint Sigma1(uint v) { return ((v >> 17) | (v << 15)) ^ ((v >> 19) | (v << 13)) ^ (v >> 10); }
        private static uint BigSigma0(uint a) { return ((a >> 2) | (a << 30)) ^ ((a >> 13) | (a << 19)) ^ ((a >> 22) | (a << 10)); }
        private static uint BigSigma1(uint e) { return ((e >> 6) | (e << 26)) ^ ((e >> 11) | (e << 21)) ^ ((e >> 25) | (e << 7)); }

        private static uint[] Sha256Rounds(uint[] state, uint[] words, int firstRound)
        {
            unchecked
            {
                uint a = state[0], b = state[1], c = state[2], d = state[3];
                uint e = state[4], f = state[5], g = state[6], h = state[7];

                for (int i = firstRound; i < 64; i++)
                {
                    uint k = (firstRound == 14 && i == 14) ? Sha256Adjustment : _sha256RoundConstants[i];
                    uint t1 = h + BigSigma1(e) + (g ^ (e & (f ^ g))) + k + words[i];
                    uint t2 = BigSigma0(a) + ((a & b) | (c & (a | b)));
                    h = g;
                    g = f;
                    f = e;
                    e = d + t1;
                    d = c;
                    c = b;
                    b = a;
                    a = t1 + t2;
                }
                return new uint[] { a, b, c, d, e, f, g, h };
            }
        }

        private static void ExpandSha256Schedule(uint[] words, int firstWord)
        {
            unchecked
            {
                for (int i = firstWord; i < 64; i++)
                {
                    words[i] = Sigma1(words[i - 2]) + words[i - 7] + Sigma0(words[i - 15]) + words[i - 16];
                }
            }
        }

        private static uint[] Sha256Init(byte[] data7)
        {
            unchecked
            {
                uint[] words = new uint[64];
                words[14] = ((uint)data7[0] << 16) | ((uint)data7[1] << 8) | data7[2];
                words[15] = ((uint)data7[3] << 24) | ((uint)data7[4] << 16) | ((uint)data7[5] << 8) | data7[6];

                for (int i = 16; i < 30; i++)
                {
                    uint val = _sha256Schedule[i - 16];
                    if (i - 2 >= 14)
                    {
                        val += (i == 16) ? (Sigma1(words[i - 2]) ^ Sha256Sigma1Adjustment) : Sigma1(words[i - 2]);
                    }
                    if (i - 7 >= 14)
                    {
                        val += words[i - 7];
                    }
                    if (i - 15 >= 14)
                    {
                        val += (i == 29) ? (Sigma0(words[i - 15]) ^ Sha256Sigma0Adjustment) : Sigma0(words[i - 15]);
                    }
                    words[i] = val;
                }

                words[30] = Sigma1(words[28]) + words[23] + Sigma0(words[15]) + words[14] + Sha256Adjustment - _sha256RoundConstants[14];
                ExpandSha256Schedule(words, 31);

                uint[] working = Sha256Rounds(_sha256State, words, 14);
                uint[] result = new uint[8];
                for (int i = 0; i < 8; i++) result[i] = _sha256Initial[i] + working[i];
                return result;
            }
        }

        private static byte[] Sha256DigestV2(byte[] data)
        {
            unchecked
            {
                long length = 57L + data.Length;
                int tailLen = data.Length - 7;
                int padZeroes = (int)((55L - length) % 64L);
                if (padZeroes < 0) padZeroes += 64;

                byte[] padded = new byte[tailLen + 1 + padZeroes + 8];
                Buffer.BlockCopy(data, 7, padded, 0, tailLen);
                padded[tailLen] = 0x80;

                ulong bitLen = (ulong)(length * 8L);
                int lenPos = padded.Length - 8;
                padded[lenPos + 0] = (byte)(bitLen >> 56);
                padded[lenPos + 1] = (byte)(bitLen >> 48);
                padded[lenPos + 2] = (byte)(bitLen >> 40);
                padded[lenPos + 3] = (byte)(bitLen >> 32);
                padded[lenPos + 4] = (byte)(bitLen >> 24);
                padded[lenPos + 5] = (byte)(bitLen >> 16);
                padded[lenPos + 6] = (byte)(bitLen >> 8);
                padded[lenPos + 7] = (byte)(bitLen);

                uint[] state = Sha256Init(data);
                for (int offset = 0; offset < padded.Length; offset += 64)
                {
                    uint[] words = new uint[64];
                    for (int w = 0; w < 16; w++)
                    {
                        int p = offset + w * 4;
                        words[w] = ((uint)padded[p] << 24) | ((uint)padded[p + 1] << 16) | ((uint)padded[p + 2] << 8) | padded[p + 3];
                    }
                    ExpandSha256Schedule(words, 16);
                    uint[] working = Sha256Rounds(state, words, 0);
                    for (int i = 0; i < 8; i++) state[i] += working[i];
                }

                byte[] digest = new byte[32];
                for (int i = 0; i < 8; i++)
                {
                    uint v = state[i];
                    digest[i * 4 + 0] = (byte)(v >> 24);
                    digest[i * 4 + 1] = (byte)(v >> 16);
                    digest[i * 4 + 2] = (byte)(v >> 8);
                    digest[i * 4 + 3] = (byte)(v);
                }
                return digest;
            }
        }

        private static void Cs64DigestV2(byte[] data, byte[] digest, out uint outWord0, out uint outWord1)
        {
            unchecked
            {
                uint keyA = BitConverter.ToUInt32(digest, 0) | 1u;
                uint keyB = BitConverter.ToUInt32(digest, 4) | 1u;
                uint factor0 = keyA * Cs64Factor;
                uint factor1 = keyB * Cs64Factor;

                List<uint> terms = new List<uint>(32);
                List<uint> offsets = new List<uint>(32);
                for (int i = 0; i < 14; i++)
                {
                    terms.Add(_cs64CoeffA[i] * ((i % 2 == 0) ? factor0 : factor1));
                    offsets.Add(_cs64CoeffB[i]);
                }

                int prefLen = 1 + data.Length;
                int paddedLen = (prefLen + 3) & ~3;
                byte[] padded = new byte[paddedLen];
                Buffer.BlockCopy(data, 0, padded, 1, data.Length);
                int wordCount = paddedLen / 4;
                List<uint> dataWords = new List<uint>(wordCount + 1);
                for (int i = 0; i < wordCount; i++)
                {
                    dataWords.Add(BitConverter.ToUInt32(padded, i * 4));
                }
                if (dataWords.Count % 2 != 0) dataWords.Add(0u);

                for (int i = 0; i < dataWords.Count; i++)
                {
                    uint word = dataWords[i];
                    uint term = word * ((i % 2 == 0) ? keyA : keyB);
                    uint offset = RotL16(word) * ((i % 2 == 0) ? 0xEF0569FBu : 0xC31713DBu);
                    if (i == 0)
                    {
                        term += Cs64Adjustment0 * factor0;
                        offset += Cs64Adjustment1;
                    }
                    terms.Add(term);
                    offsets.Add(offset);
                }

                uint swapAcc = 0u, swapLast = 0u, state = 0u, acc = 0u;
                for (int i = 0; i < terms.Count; i += 2)
                {
                    uint x = terms[i], y = terms[i + 1];
                    uint t = RotL16(offsets[i] + x);
                    uint q = t * 0x76F50F34u;
                    swapAcc += RotL16(q) * 0xC3EFEA97u + q;

                    t = RotL16(offsets[i + 1] + y);
                    q = t * 0x1881CE3Cu;
                    swapLast = RotL16(q) * 0x35BD1EC9u + q;
                    swapAcc += swapLast;

                    state = state * keyA + x;
                    state = RotL16(state) * 0xCF98B111u;
                    state = RotL16(state) * 0x87085B9Fu;
                    state = RotL16(state) * 0x12CEB96Du;
                    state = RotL16(state) * 0x257E1D83u;
                    acc += state;

                    t = state * keyB + y;
                    t = RotL16(t) * 0xA27416F5u;
                    t = RotL16(t) * 0xD38396FFu;
                    state = RotL16(RotL16(t) * 0x7C932B89u) * 0xBFA49F69u;
                    acc += state;
                }

                outWord0 = swapLast ^ state;
                outWord1 = swapAcc ^ acc;
            }
        }

        internal static string GenerateSecMsGecV2()
        {
            double unixNow = (DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalSeconds + _clockSkewSeconds;
            long ticks = (long)Math.Floor(unixNow) + WinEpochSeconds;
            ticks -= (ticks % 300L);
            ticks *= 10000000L;

            byte[] inputBytes = Encoding.ASCII.GetBytes(ticks.ToString(CultureInfo.InvariantCulture) + TrustedClientToken);
            byte[] shaDigest = Sha256DigestV2(inputBytes);
            uint w0, w1;
            Cs64DigestV2(inputBytes, shaDigest, out w0, out w1);

            byte[] csBytes = new byte[8];
            Buffer.BlockCopy(BitConverter.GetBytes(w0), 0, csBytes, 0, 4);
            Buffer.BlockCopy(BitConverter.GetBytes(w1), 0, csBytes, 4, 4);

            return BytesToHexUpper(csBytes) + "-" + BytesToHexUpper(shaDigest);
        }

        private static string BytesToHexUpper(byte[] bytes)
        {
            char[] hex = new char[bytes.Length * 2];
            const string alphabet = "0123456789ABCDEF";
            for (int i = 0; i < bytes.Length; i++)
            {
                hex[i * 2] = alphabet[bytes[i] >> 4];
                hex[i * 2 + 1] = alphabet[bytes[i] & 0x0F];
            }
            return new string(hex);
        }

        private const string EdgeUserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0";
        private const string EdgeOrigin = "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold";

        private struct EdgeSynthAttempt
        {
            public byte[] Audio;
            public bool Rejected;
        }

        private static bool IsUnsupportedVoiceMessage(string text)
        {
            return !string.IsNullOrEmpty(text) &&
                   text.IndexOf("Unsupported voice", StringComparison.OrdinalIgnoreCase) >= 0;
        }

        private static byte[] TrySynthesizeEdgeNeuralTts(string text, string voiceShortName, double speed)
        {
            for (int attempt = 0; attempt < 3; attempt++)
            {
                if (attempt > 0)
                {
                    try { Thread.Sleep(150 * attempt); } catch { }
                }

                // Transport 1: Native .NET ClientWebSocket (uses Windows WinHttp, system proxy, and Schannel TLS 1.2/1.3)
                try
                {
                    EdgeSynthAttempt ws = TrySynthesizeEdgeWithClientWebSocket(text, voiceShortName, speed).GetAwaiter().GetResult();
                    if (ws.Rejected) return null;
                    if (ws.Audio != null && ws.Audio.Length > 100) return ws.Audio;
                }
                catch { }

                // Transport 2: Direct/Proxy SslStream WebSocket with automatic HTTP Date clock-skew calibration
                try
                {
                    EdgeSynthAttempt ssl = TrySynthesizeEdgeWithSslStream(text, voiceShortName, speed);
                    if (ssl.Rejected) return null;
                    if (ssl.Audio != null && ssl.Audio.Length > 100) return ssl.Audio;
                }
                catch { }
            }
            return null;
        }

        private static void TrySetWsHeader(ClientWebSocket ws, string key, string value)
        {
            try
            {
                ws.Options.SetRequestHeader(key, value);
            }
            catch { }
        }

        private static async Task<EdgeSynthAttempt> TrySynthesizeEdgeWithClientWebSocket(string text, string voiceShortName, double speed)
        {
            string connId = Guid.NewGuid().ToString("N");
            string secMsGec = GenerateSecMsGecV2();
            string muid = Guid.NewGuid().ToString("N").ToUpperInvariant();
            string wssUrl = string.Format(
                CultureInfo.InvariantCulture,
                "wss://{0}/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken={1}&ConnectionId={2}&Sec-MS-GEC={3}&Sec-MS-GEC-Version={4}",
                EdgeHost,
                TrustedClientToken,
                connId,
                secMsGec,
                SecMsGecVersion);

            using (CancellationTokenSource cts = new CancellationTokenSource(22000))
            using (ClientWebSocket ws = new ClientWebSocket())
            {
                try
                {
                    IWebProxy sysProxy = WebRequest.DefaultWebProxy ?? WebRequest.GetSystemWebProxy();
                    if (sysProxy != null) ws.Options.Proxy = sysProxy;
                }
                catch { }

                TrySetWsHeader(ws, "Pragma", "no-cache");
                TrySetWsHeader(ws, "Cache-Control", "no-cache");
                TrySetWsHeader(ws, "Origin", EdgeOrigin);
                TrySetWsHeader(ws, "User-Agent", EdgeUserAgent);
                TrySetWsHeader(ws, "Accept-Encoding", "gzip, deflate, br, zstd");
                TrySetWsHeader(ws, "Accept-Language", "en-US,en;q=0.9");
                TrySetWsHeader(ws, "Cookie", "muid=" + muid + ";");

                await ws.ConnectAsync(new Uri(wssUrl), cts.Token).ConfigureAwait(false);

                string timestamp = DateTime.UtcNow.ToString("ddd MMM dd yyyy HH:mm:ss 'GMT+0000 (Coordinated Universal Time)'", CultureInfo.InvariantCulture);

                string configMsg =
                    "X-Timestamp:" + timestamp + "\r\n" +
                    "Content-Type:application/json; charset=utf-8\r\n" +
                    "Path:speech.config\r\n\r\n" +
                    "{\"context\":{\"synthesis\":{\"audio\":{\"metadataoptions\":{\"sentenceBoundaryEnabled\":\"true\",\"wordBoundaryEnabled\":\"false\"},\"outputFormat\":\"audio-24khz-48kbitrate-mono-mp3\"}}}}\r\n";

                byte[] configBytes = Encoding.UTF8.GetBytes(configMsg);
                await ws.SendAsync(new ArraySegment<byte>(configBytes), WebSocketMessageType.Text, true, cts.Token).ConfigureAwait(false);

                int ratePct = (int)Math.Round((speed - 1.0) * 100.0);
                string rateStr = (ratePct >= 0 ? "+" : "") + ratePct.ToString(CultureInfo.InvariantCulture) + "%";
                string reqId = Guid.NewGuid().ToString("N");
                string cleanText = EscapeXmlText(SanitizeControlChars(text));

                string ssml =
                    "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'>" +
                    "<voice name='" + voiceShortName + "'>" +
                    "<prosody pitch='+0Hz' rate='" + rateStr + "' volume='+0%'>" +
                    cleanText +
                    "</prosody></voice></speak>";

                string ssmlMsg =
                    "X-RequestId:" + reqId + "\r\n" +
                    "Content-Type:application/ssml+xml\r\n" +
                    "X-Timestamp:" + timestamp + "Z\r\n" +
                    "Path:ssml\r\n\r\n" +
                    ssml;

                byte[] ssmlBytes = Encoding.UTF8.GetBytes(ssmlMsg);
                await ws.SendAsync(new ArraySegment<byte>(ssmlBytes), WebSocketMessageType.Text, true, cts.Token).ConfigureAwait(false);

                byte[] recvBuf = new byte[16384];
                using (MemoryStream audioBuffer = new MemoryStream())
                using (MemoryStream messageBuffer = new MemoryStream())
                {
                    bool sawTurnEnd = false;
                    bool rejected = false;
                    while (ws.State == WebSocketState.Open)
                    {
                        messageBuffer.SetLength(0);
                        WebSocketReceiveResult result;
                        do
                        {
                            result = await ws.ReceiveAsync(new ArraySegment<byte>(recvBuf), cts.Token).ConfigureAwait(false);
                            if (result.MessageType == WebSocketMessageType.Close)
                            {
                                if (IsUnsupportedVoiceMessage(result.CloseStatusDescription)) rejected = true;
                                break;
                            }
                            if (result.Count > 0)
                            {
                                messageBuffer.Write(recvBuf, 0, result.Count);
                            }
                        } while (!result.EndOfMessage);

                        if (result.MessageType == WebSocketMessageType.Close)
                        {
                            if (IsUnsupportedVoiceMessage(result.CloseStatusDescription)) rejected = true;
                            break;
                        }

                        byte[] payload = messageBuffer.ToArray();
                        if (result.MessageType == WebSocketMessageType.Text)
                        {
                            string txt = Encoding.UTF8.GetString(payload);
                            if (IsUnsupportedVoiceMessage(txt))
                            {
                                rejected = true;
                                break;
                            }
                            if (txt.IndexOf("Path:turn.end", StringComparison.OrdinalIgnoreCase) >= 0)
                            {
                                sawTurnEnd = true;
                                break;
                            }
                        }
                        else if (result.MessageType == WebSocketMessageType.Binary)
                        {
                            if (payload.Length > 2)
                            {
                                int hdrLen = (payload[0] << 8) | payload[1];
                                if (payload.Length >= 2 + hdrLen)
                                {
                                    string hdr = Encoding.ASCII.GetString(payload, 2, hdrLen);
                                    if (hdr.IndexOf("Path:audio", StringComparison.OrdinalIgnoreCase) >= 0)
                                    {
                                        int audioOffset = 2 + hdrLen;
                                        int audioCount = payload.Length - audioOffset;
                                        if (audioCount > 0)
                                        {
                                            audioBuffer.Write(payload, audioOffset, audioCount);
                                        }
                                    }
                                }
                            }
                        }
                    }

                    byte[] mp3 = audioBuffer.ToArray();
                    if (mp3.Length > 100) return new EdgeSynthAttempt { Audio = mp3 };
                    if (rejected || sawTurnEnd) return new EdgeSynthAttempt { Rejected = true };
                    return new EdgeSynthAttempt();
                }
            }
        }

        private static TcpClient OpenEdgeTcpClient()
        {
            try
            {
                Uri targetUri = new Uri("https://" + EdgeHost + "/");
                IWebProxy proxy = WebRequest.DefaultWebProxy ?? WebRequest.GetSystemWebProxy();
                if (proxy != null && !proxy.IsBypassed(targetUri))
                {
                    Uri proxyUri = proxy.GetProxy(targetUri);
                    if (proxyUri != null &&
                        !string.IsNullOrEmpty(proxyUri.Host) &&
                        !string.Equals(proxyUri.Host, EdgeHost, StringComparison.OrdinalIgnoreCase))
                    {
                        TcpClient proxyTcp = new TcpClient();
                        try
                        {
                            IAsyncResult arProxy = proxyTcp.BeginConnect(proxyUri.Host, proxyUri.Port > 0 ? proxyUri.Port : 80, null, null);
                            if (arProxy.AsyncWaitHandle.WaitOne(5000))
                            {
                                proxyTcp.EndConnect(arProxy);
                                proxyTcp.ReceiveTimeout = 20000;
                                proxyTcp.SendTimeout = 10000;
                                NetworkStream ns = proxyTcp.GetStream();
                                string connectReq =
                                    "CONNECT " + EdgeHost + ":443 HTTP/1.1\r\n" +
                                    "Host: " + EdgeHost + ":443\r\n" +
                                    "User-Agent: " + EdgeUserAgent + "\r\n" +
                                    "Proxy-Connection: Keep-Alive\r\n\r\n";
                                byte[] connectBytes = Encoding.ASCII.GetBytes(connectReq);
                                ns.Write(connectBytes, 0, connectBytes.Length);
                                ns.Flush();
                                string proxyResp = ReadHttpHeader(ns);
                                if (proxyResp.IndexOf(" 200 ", StringComparison.Ordinal) >= 0)
                                {
                                    return proxyTcp;
                                }
                            }
                        }
                        catch { }
                        try { proxyTcp.Close(); } catch { }
                    }
                }
            }
            catch { }

            TcpClient tcp = new TcpClient();
            IAsyncResult ar = tcp.BeginConnect(EdgeHost, 443, null, null);
            if (!ar.AsyncWaitHandle.WaitOne(8000))
            {
                try { tcp.Close(); } catch { }
                throw new TimeoutException("Neural TTS connection timed out");
            }
            tcp.EndConnect(ar);
            tcp.ReceiveTimeout = 20000;
            tcp.SendTimeout = 10000;
            return tcp;
        }

        private static EdgeSynthAttempt TrySynthesizeEdgeWithSslStream(string text, string voiceShortName, double speed)
        {
            string connId = Guid.NewGuid().ToString("N");
            string secMsGec = GenerateSecMsGecV2();
            string muid = Guid.NewGuid().ToString("N").ToUpperInvariant();
            string path = string.Format(
                CultureInfo.InvariantCulture,
                "/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken={0}&ConnectionId={1}&Sec-MS-GEC={2}&Sec-MS-GEC-Version={3}",
                TrustedClientToken,
                connId,
                secMsGec,
                SecMsGecVersion);

            using (TcpClient tcp = OpenEdgeTcpClient())
            using (SslStream ssl = new SslStream(tcp.GetStream(), false, delegate { return true; }))
            {
                try
                {
                    ssl.AuthenticateAsClient(EdgeHost, null, SslProtocols.Tls12 | (SslProtocols)0x3000, false);
                }
                catch
                {
                    try
                    {
                        ssl.AuthenticateAsClient(EdgeHost, null, SslProtocols.Tls12, false);
                    }
                    catch
                    {
                        ssl.AuthenticateAsClient(EdgeHost);
                    }
                }

                byte[] wsKeyBytes = Guid.NewGuid().ToByteArray();
                string wsKey = Convert.ToBase64String(wsKeyBytes);

                string handshake =
                    "GET " + path + " HTTP/1.1\r\n" +
                    "Host: " + EdgeHost + "\r\n" +
                    "Pragma: no-cache\r\n" +
                    "Cache-Control: no-cache\r\n" +
                    "User-Agent: " + EdgeUserAgent + "\r\n" +
                    "Origin: " + EdgeOrigin + "\r\n" +
                    "Accept-Encoding: gzip, deflate, br, zstd\r\n" +
                    "Accept-Language: en-US,en;q=0.9\r\n" +
                    "Cookie: muid=" + muid + ";\r\n" +
                    "Upgrade: websocket\r\n" +
                    "Connection: Upgrade\r\n" +
                    "Sec-WebSocket-Key: " + wsKey + "\r\n" +
                    "Sec-WebSocket-Version: 13\r\n\r\n";

                byte[] reqBytes = Encoding.ASCII.GetBytes(handshake);
                ssl.Write(reqBytes, 0, reqBytes.Length);
                ssl.Flush();

                string headerText = ReadHttpHeader(ssl);
                if (headerText.IndexOf(" 101 ", StringComparison.Ordinal) < 0)
                {
                    TryAdjustClockSkewFromHeader(headerText);
                    return new EdgeSynthAttempt();
                }

                string timestamp = DateTime.UtcNow.ToString("ddd MMM dd yyyy HH:mm:ss 'GMT+0000 (Coordinated Universal Time)'", CultureInfo.InvariantCulture);

                string configMsg =
                    "X-Timestamp:" + timestamp + "\r\n" +
                    "Content-Type:application/json; charset=utf-8\r\n" +
                    "Path:speech.config\r\n\r\n" +
                    "{\"context\":{\"synthesis\":{\"audio\":{\"metadataoptions\":{\"sentenceBoundaryEnabled\":\"true\",\"wordBoundaryEnabled\":\"false\"},\"outputFormat\":\"audio-24khz-48kbitrate-mono-mp3\"}}}}\r\n";
                SendWebSocketTextFrame(ssl, configMsg);

                int ratePct = (int)Math.Round((speed - 1.0) * 100.0);
                string rateStr = (ratePct >= 0 ? "+" : "") + ratePct.ToString(CultureInfo.InvariantCulture) + "%";
                string reqId = Guid.NewGuid().ToString("N");
                string cleanText = EscapeXmlText(SanitizeControlChars(text));

                string ssml =
                    "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'>" +
                    "<voice name='" + voiceShortName + "'>" +
                    "<prosody pitch='+0Hz' rate='" + rateStr + "' volume='+0%'>" +
                    cleanText +
                    "</prosody></voice></speak>";

                string ssmlMsg =
                    "X-RequestId:" + reqId + "\r\n" +
                    "Content-Type:application/ssml+xml\r\n" +
                    "X-Timestamp:" + timestamp + "Z\r\n" +
                    "Path:ssml\r\n\r\n" +
                    ssml;
                SendWebSocketTextFrame(ssl, ssmlMsg);

                using (MemoryStream audioBuffer = new MemoryStream())
                using (MemoryStream fragBuffer = new MemoryStream())
                {
                    int currentMsgOpcode = 0;
                    bool sawTurnEnd = false;
                    bool rejected = false;
                    while (true)
                    {
                        bool fin;
                        int opcode;
                        byte[] framePayload = ReadWebSocketFrame(ssl, out opcode, out fin);
                        if (framePayload == null) break;
                        if (opcode == 8)
                        {
                            string why = Encoding.UTF8.GetString(framePayload);
                            if (IsUnsupportedVoiceMessage(why)) rejected = true;
                            break;
                        }

                        if (opcode == 9) // Ping -> reply with Pong
                        {
                            try { SendWebSocketControlFrame(ssl, 0x8A, framePayload); } catch { }
                            continue;
                        }
                        if (opcode == 10) continue; // Pong

                        byte[] fullMessage = null;
                        int msgOpcode = opcode;

                        if (opcode == 0) // Continuation frame
                        {
                            if (framePayload.Length > 0) fragBuffer.Write(framePayload, 0, framePayload.Length);
                            if (!fin) continue;
                            fullMessage = fragBuffer.ToArray();
                            fragBuffer.SetLength(0);
                            msgOpcode = currentMsgOpcode;
                        }
                        else if (!fin)
                        {
                            currentMsgOpcode = opcode;
                            fragBuffer.SetLength(0);
                            if (framePayload.Length > 0) fragBuffer.Write(framePayload, 0, framePayload.Length);
                            continue;
                        }
                        else
                        {
                            fullMessage = framePayload;
                        }

                        if (msgOpcode == 1) // Text message
                        {
                            string txt = Encoding.UTF8.GetString(fullMessage);
                            if (IsUnsupportedVoiceMessage(txt))
                            {
                                rejected = true;
                                break;
                            }
                            if (txt.IndexOf("Path:turn.end", StringComparison.OrdinalIgnoreCase) >= 0)
                            {
                                sawTurnEnd = true;
                                break;
                            }
                        }
                        else if (msgOpcode == 2) // Binary message
                        {
                            if (fullMessage.Length > 2)
                            {
                                int hdrLen = (fullMessage[0] << 8) | fullMessage[1];
                                if (fullMessage.Length >= 2 + hdrLen)
                                {
                                    string hdr = Encoding.ASCII.GetString(fullMessage, 2, hdrLen);
                                    if (hdr.IndexOf("Path:audio", StringComparison.OrdinalIgnoreCase) >= 0)
                                    {
                                        int audioOffset = 2 + hdrLen;
                                        int audioCount = fullMessage.Length - audioOffset;
                                        if (audioCount > 0)
                                        {
                                            audioBuffer.Write(fullMessage, audioOffset, audioCount);
                                        }
                                    }
                                }
                            }
                        }
                    }

                    byte[] mp3 = audioBuffer.ToArray();
                    if (mp3.Length > 100) return new EdgeSynthAttempt { Audio = mp3 };
                    if (rejected || sawTurnEnd) return new EdgeSynthAttempt { Rejected = true };
                    return new EdgeSynthAttempt();
                }
            }
        }

        private static string ReadHttpHeader(Stream s)
        {
            List<byte> bytes = new List<byte>(512);
            int b;
            while ((b = s.ReadByte()) != -1)
            {
                bytes.Add((byte)b);
                int n = bytes.Count;
                if (n >= 4 &&
                    bytes[n - 4] == '\r' &&
                    bytes[n - 3] == '\n' &&
                    bytes[n - 2] == '\r' &&
                    bytes[n - 1] == '\n')
                {
                    break;
                }
                if (n > 16384) break;
            }
            return Encoding.ASCII.GetString(bytes.ToArray());
        }

        private static void TryAdjustClockSkewFromHeader(string headerText)
        {
            try
            {
                Match m = Regex.Match(headerText, @"^Date:\s*(.+)$", RegexOptions.Multiline | RegexOptions.IgnoreCase);
                if (m.Success)
                {
                    string dateRaw = m.Groups[1].Value.Trim();
                    DateTime srvUtc;
                    if (DateTime.TryParseExact(dateRaw, "r", CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out srvUtc) ||
                        DateTime.TryParse(dateRaw, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out srvUtc))
                    {
                        double srvSec = (srvUtc - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalSeconds;
                        double cliSec = (DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalSeconds;
                        _clockSkewSeconds = srvSec - cliSec;
                    }
                }
            }
            catch { }
        }

        private static void SendWebSocketControlFrame(Stream s, byte firstByte, byte[] payload)
        {
            byte[] data = payload ?? new byte[0];
            if (data.Length > 125)
            {
                byte[] truncated = new byte[125];
                Buffer.BlockCopy(data, 0, truncated, 0, 125);
                data = truncated;
            }
            byte[] mask = Guid.NewGuid().ToByteArray();
            using (MemoryStream frame = new MemoryStream(data.Length + 6))
            {
                frame.WriteByte(firstByte);
                frame.WriteByte((byte)(0x80 | data.Length));
                frame.Write(mask, 0, 4);
                for (int i = 0; i < data.Length; i++)
                {
                    frame.WriteByte((byte)(data[i] ^ mask[i & 3]));
                }
                byte[] buf = frame.ToArray();
                s.Write(buf, 0, buf.Length);
                s.Flush();
            }
        }

        private static void SendWebSocketTextFrame(Stream s, string text)
        {
            byte[] payload = Encoding.UTF8.GetBytes(text);
            byte[] mask = Guid.NewGuid().ToByteArray();

            using (MemoryStream frame = new MemoryStream(payload.Length + 14))
            {
                frame.WriteByte(0x81); // FIN + Text frame
                if (payload.Length < 126)
                {
                    frame.WriteByte((byte)(0x80 | payload.Length));
                }
                else if (payload.Length <= 65535)
                {
                    frame.WriteByte(0x80 | 126);
                    frame.WriteByte((byte)((payload.Length >> 8) & 0xFF));
                    frame.WriteByte((byte)(payload.Length & 0xFF));
                }
                else
                {
                    frame.WriteByte(0x80 | 127);
                    ulong len = (ulong)payload.Length;
                    for (int i = 7; i >= 0; i--)
                    {
                        frame.WriteByte((byte)((len >> (i * 8)) & 0xFF));
                    }
                }

                frame.Write(mask, 0, 4);
                for (int i = 0; i < payload.Length; i++)
                {
                    frame.WriteByte((byte)(payload[i] ^ mask[i & 3]));
                }

                byte[] buf = frame.ToArray();
                s.Write(buf, 0, buf.Length);
                s.Flush();
            }
        }

        private static byte[] ReadWebSocketFrame(Stream s, out int opcode, out bool fin)
        {
            opcode = 8;
            fin = true;
            int b0 = s.ReadByte();
            int b1 = s.ReadByte();
            if (b0 == -1 || b1 == -1) return null;

            fin = (b0 & 0x80) != 0;
            opcode = b0 & 0x0F;
            bool masked = (b1 & 0x80) != 0;
            long payloadLen = b1 & 0x7F;

            if (payloadLen == 126)
            {
                byte[] ext = ReadExactBytes(s, 2);
                if (ext == null) return null;
                payloadLen = (ext[0] << 8) | ext[1];
            }
            else if (payloadLen == 127)
            {
                byte[] ext = ReadExactBytes(s, 8);
                if (ext == null) return null;
                payloadLen = 0;
                for (int i = 0; i < 8; i++) payloadLen = (payloadLen << 8) | ext[i];
            }

            byte[] maskKey = masked ? ReadExactBytes(s, 4) : null;
            if (payloadLen < 0 || payloadLen > 32 * 1024 * 1024) return null;

            byte[] payload = ReadExactBytes(s, (int)payloadLen);
            if (payload == null) return null;

            if (masked && maskKey != null)
            {
                for (int i = 0; i < payload.Length; i++)
                {
                    payload[i] ^= maskKey[i & 3];
                }
            }
            return payload;
        }

        private static byte[] ReadExactBytes(Stream s, int count)
        {
            byte[] buf = new byte[count];
            int offset = 0;
            while (offset < count)
            {
                int read = s.Read(buf, offset, count - offset);
                if (read <= 0) return null;
                offset += read;
            }
            return buf;
        }


    }
}
