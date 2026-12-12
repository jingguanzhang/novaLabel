using System;
using System.Drawing;
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace WebView2FastTemplate
{
    internal static class HostJson
    {
        internal static string Fail(string error)
        {
            return "{\"ok\":false,\"error\":\"" + Escape(error ?? "") + "\"}";
        }

        internal static string Ok(string id, string url, bool alreadyOpen, string extra = null)
        {
            var sb = new StringBuilder();
            sb.Append("{\"ok\":true,\"id\":\"").Append(Escape(id)).Append("\"");
            if (!string.IsNullOrEmpty(url)) sb.Append(",\"url\":\"").Append(Escape(url)).Append("\"");
            if (alreadyOpen) sb.Append(",\"alreadyOpen\":true");
            if (!string.IsNullOrEmpty(extra)) sb.Append(",").Append(extra);
            sb.Append("}");
            return sb.ToString();
        }

        internal static string Event(string ev, string from, string to, string id, string payloadJson)
        {
            if (string.IsNullOrWhiteSpace(payloadJson)) payloadJson = "null";
            return "{\"type\":\"host_window\",\"event\":\"" + Escape(ev)
                + "\",\"from\":\"" + Escape(from)
                + "\",\"to\":\"" + Escape(to)
                + "\",\"id\":\"" + Escape(id)
                + "\",\"payload\":" + payloadJson + "}";
        }

        internal static string Escape(string s)
        {
            string json=BridgeJson.Serialize(s??"");
            return json.Substring(1,json.Length-2);
        }

        internal static string NormalizePayload(string payload)
        {
            if (string.IsNullOrWhiteSpace(payload)) return "null";
            string t = payload.Trim();
            if (t.Length == 0) return "null";
            char c = t[0];
            if (c == '{' || c == '[' || c == '"' || c == 't' || c == 'f' || c == 'n' || c == '-' || (c >= '0' && c <= '9'))
                return t;
            return "\"" + Escape(t) + "\"";
        }

        internal static string UnwrapOptions(string json)
        {
            if (string.IsNullOrWhiteSpace(json)) return "";
            string t = json.Trim();
            if (!t.StartsWith("{")) return t;
            string nested = Raw(t, "options");
            if (!string.IsNullOrEmpty(nested))
            {
                string n = nested.Trim();
                if (n.StartsWith("{")) return n;
                if (n.StartsWith("\"") && n.EndsWith("\"") && n.Length >= 2)
                {
                    string decoded = Regex.Unescape(n.Substring(1, n.Length - 2));
                    if (!string.IsNullOrEmpty(decoded) && decoded.TrimStart().StartsWith("{")) return decoded.Trim();
                }
            }
            return t;
        }

        internal static string ResolveUrl(string url)
        {
            if (string.IsNullOrWhiteSpace(url)) return null;
            string t = url.Trim();
            if (t.StartsWith("javascript:", StringComparison.OrdinalIgnoreCase) ||
                t.StartsWith("data:", StringComparison.OrdinalIgnoreCase) ||
                t.StartsWith("file:", StringComparison.OrdinalIgnoreCase))
                return null;
            if (t.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
                t.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
                return t;
            while (t.StartsWith("/")) t = t.Substring(1);
            if (t.Length == 0) return null;
            return "https://" + GeneratedAppManifest.VirtualHost + "/" + t;
        }

        internal static string SanitizeId(string id)
        {
            if (string.IsNullOrWhiteSpace(id)) return null;
            var sb = new StringBuilder();
            string t = id.Trim();
            for (int i = 0; i < t.Length && sb.Length < 64; i++)
            {
                char c = t[i];
                if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_' || c == '.')
                    sb.Append(c);
            }
            string s = sb.ToString();
            if (s.Length == 0 || string.Equals(s, ScriptWindowService.MainId, StringComparison.OrdinalIgnoreCase)) return null;
            return s;
        }

        internal static string Action(string msg)
        {
            if (string.IsNullOrEmpty(msg)) return "";
            int brace = msg.IndexOf('{');
            if (brace < 0) return msg.Trim().ToLowerInvariant();
            string act = HeaderField(msg, "action", 512);
            if (string.IsNullOrEmpty(act)) act = HeaderField(msg, "method", 512);
            return string.IsNullOrEmpty(act) ? "" : act.ToLowerInvariant();
        }

        // Fast prefix-first field extraction: scans only the leading window of large JSON
        // envelopes (where host-bridge.js places action/requestId/op/metadata) to avoid
        // multi-megabyte Regex scans on the UI thread, falling back to full scan only if needed.
        internal static string HeaderField(string json, string key, int maxPrefix = 4096)
        {
            if (string.IsNullOrEmpty(json) || string.IsNullOrEmpty(key)) return null;
            if (json.Length > maxPrefix)
            {
                string prefix = json.Substring(0, maxPrefix);
                string hit = Field(prefix, key);
                if (hit != null) return hit;
            }
            return Field(json, key);
        }

        internal static bool HeaderBool(string json, string key, bool fallback, int maxPrefix = 4096)
        {
            string raw = HeaderField(json, key, maxPrefix);
            if (string.IsNullOrEmpty(raw)) return fallback;
            string v = raw.Trim().ToLowerInvariant();
            if (v == "true" || v == "1" || v == "yes") return true;
            if (v == "false" || v == "0" || v == "no") return false;
            return fallback;
        }

        internal static string First(string json, params string[] keys)
        {
            if (keys == null) return null;
            for (int i = 0; i < keys.Length; i++)
            {
                string v = Field(json, keys[i]);
                if (!string.IsNullOrEmpty(v)) return v;
            }
            return "";
        }

        internal static string Field(string json, string key)
        {
            if (string.IsNullOrEmpty(json) || string.IsNullOrEmpty(key)) return null;
            Match m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"((?:\\\\.|[^\"])*)\"", RegexOptions.IgnoreCase);
            if (m.Success) return Regex.Unescape(m.Groups[1].Value);
            Match prim = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*([^,}\\s]+)", RegexOptions.IgnoreCase);
            if (!prim.Success) return null;
            string val = prim.Groups[1].Value.Trim();
            if (string.Equals(val, "null", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(val, "undefined", StringComparison.OrdinalIgnoreCase))
                return null;
            return val;
        }

        internal static string Raw(string json, string key)
        {
            if (string.IsNullOrEmpty(json) || string.IsNullOrEmpty(key)) return null;
            Match m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:", RegexOptions.IgnoreCase);
            if (!m.Success) return null;
            int i = m.Index + m.Length;
            while (i < json.Length && char.IsWhiteSpace(json[i])) i++;
            if (i >= json.Length) return null;
            char c = json[i];
            if (c == '"')
            {
                int j = i + 1;
                while (j < json.Length)
                {
                    if (json[j] == '\\') { j += 2; continue; }
                    if (json[j] == '"') { j++; break; }
                    j++;
                }
                return json.Substring(i, Math.Min(j, json.Length) - i);
            }
            if (c == '{' || c == '[')
            {
                int depth = 0;
                bool inStr = false;
                for (int j = i; j < json.Length; j++)
                {
                    char ch = json[j];
                    if (inStr)
                    {
                        if (ch == '\\') { j++; continue; }
                        if (ch == '"') inStr = false;
                        continue;
                    }
                    if (ch == '"') { inStr = true; continue; }
                    if (ch == '{' || ch == '[') depth++;
                    else if (ch == '}' || ch == ']')
                    {
                        depth--;
                        if (depth == 0) return json.Substring(i, j - i + 1);
                    }
                }
                return null;
            }
            int k = i;
            while (k < json.Length && json[k] != ',' && json[k] != '}' && json[k] != ']') k++;
            return json.Substring(i, k - i).Trim();
        }

        internal static bool Has(string json, string key)
        {
            if (string.IsNullOrEmpty(json) || string.IsNullOrEmpty(key)) return false;
            return Regex.IsMatch(json, "\"" + Regex.Escape(key) + "\"\\s*:", RegexOptions.IgnoreCase);
        }

        internal static bool TryInt(string json, string key, out int value)
        {
            value = 0;
            if (!Has(json, key)) return false;
            string raw = Field(json, key);
            return !string.IsNullOrEmpty(raw) && int.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out value);
        }

        internal static bool Bool(string json, string key, bool fallback)
        {
            bool val;
            return TryBool(json, key, out val) ? val : fallback;
        }

        internal static bool TryBool(string json, string key, out bool value)
        {
            value = false;
            if (!Has(json, key)) return false;
            string raw = Field(json, key);
            if (string.IsNullOrEmpty(raw)) return false;
            string v = raw.Trim().ToLowerInvariant();
            if (v == "true" || v == "1" || v == "yes") { value = true; return true; }
            if (v == "false" || v == "0" || v == "no") { value = false; return true; }
            return false;
        }

        internal static Color? Color(string json, params string[] keys)
        {
            if (keys == null) return null;
            for (int i = 0; i < keys.Length; i++)
            {
                if (!Has(json, keys[i])) continue;
                string raw = Field(json, keys[i]);
                Color parsed;
                if (TryParseColor(raw, out parsed)) return parsed;
            }
            return null;
        }

        private static bool TryParseColor(string raw, out Color color)
        {
            color = System.Drawing.Color.Empty;
            if (string.IsNullOrWhiteSpace(raw)) return false;
            string h = raw.Trim();
            if (h.StartsWith("#")) h = h.Substring(1);
            if (h.Length == 3)
            {
                h = new string(h[0], 2) + new string(h[1], 2) + new string(h[2], 2);
            }
            int r, g, b, a = 255;
            if (h.Length == 6)
            {
                if (!int.TryParse(h.Substring(0, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out r)) return false;
                if (!int.TryParse(h.Substring(2, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out g)) return false;
                if (!int.TryParse(h.Substring(4, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out b)) return false;
                color = System.Drawing.Color.FromArgb(r, g, b);
                return true;
            }
            if (h.Length == 8)
            {
                if (!int.TryParse(h.Substring(0, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out a)) return false;
                if (!int.TryParse(h.Substring(2, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out r)) return false;
                if (!int.TryParse(h.Substring(4, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out g)) return false;
                if (!int.TryParse(h.Substring(6, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out b)) return false;
                color = System.Drawing.Color.FromArgb(a, r, g, b);
                return true;
            }
            return false;
        }
    }
}
