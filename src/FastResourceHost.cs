using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Security;

namespace WebView2FastTemplate
{
    // Loads the normal, editable wwwroot folder. No generated blob or proprietary packer required.
    internal static unsafe class FastResourceHost
    {
        private static IntPtr _blob;
        private static long _totalBytes;
        private static bool _initialized;
        public static long TotalBytes { get { return _totalBytes; } }
        public static bool IsInitialized { get { return _initialized && _blob != IntPtr.Zero; } }

        public static void Initialize()
        {
            if (_initialized) return;
            string root = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "wwwroot");
            string start = "/" + (GeneratedAppManifest.StartPage ?? "index.html").TrimStart('/');
            var files = new List<KeyValuePair<string, byte[]>>();
            if (!Directory.Exists(root)) throw new DirectoryNotFoundException("网页资源目录不存在: " + root);
            foreach (string file in Directory.GetFiles(root, "*", SearchOption.AllDirectories))
            {
                string relative = file.Substring(root.Length).TrimStart(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar).Replace('\\', '/');
                files.Add(new KeyValuePair<string, byte[]>("/" + relative, File.ReadAllBytes(file)));
            }
            long total = 0;
            foreach (var file in files) total += file.Value.Length;
            if (total > int.MaxValue) throw new InvalidDataException("网页资源总量超过支持范围。");
            IntPtr memory = Marshal.AllocHGlobal(new IntPtr(Math.Max(1, total)));
            long offset = 0;
            try
            {
                GeneratedAppManifest.Routes.Clear();
                EmbeddedResourceSlice index = default(EmbeddedResourceSlice);
                foreach (var file in files)
                {
                    byte[] bytes = file.Value;
                    if (bytes.Length > 0) Marshal.Copy(bytes, 0, new IntPtr(memory.ToInt64() + offset), bytes.Length);
                    string mime = MimeType(file.Key);
                    string headers = "Content-Type: " + mime + "\r\nContent-Length: " + bytes.Length.ToString(CultureInfo.InvariantCulture) +
                        "\r\nAccept-Ranges: bytes\r\nX-Content-Type-Options: nosniff\r\nCache-Control: no-cache" +
                        (GeneratedAppManifest.AllowExternalAssetCors ? "\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, HEAD, OPTIONS" : "");
                    var slice = new EmbeddedResourceSlice(offset, bytes.Length, mime, headers);
                    GeneratedAppManifest.Routes[file.Key] = slice;
                    if (string.Equals(file.Key, start, StringComparison.OrdinalIgnoreCase)) index = slice;
                    offset += bytes.Length;
                }
                if (index.Length == 0 && GeneratedAppManifest.Routes.TryGetValue("/index.html", out index) == false)
                    throw new FileNotFoundException("wwwroot/index.html is missing.");
                GeneratedAppManifest.IndexSlice = index;
                GeneratedAppManifest.Routes["/"] = index;
                _blob = memory; _totalBytes = total; _initialized = true;
            }
            catch { Marshal.FreeHGlobal(memory); throw; }
        }

        public static bool TryServe(string rawUriOrPath, out Stream stream, out EmbeddedResourceSlice slice, bool allowSpaFallback = true)
        {
            if (!_initialized) Initialize();
            string path = NormalizePath(rawUriOrPath);
            if (path == "/" || string.Equals(path, GeneratedAppManifest.StartPage, StringComparison.OrdinalIgnoreCase))
                slice = GeneratedAppManifest.IndexSlice;
            else if (!GeneratedAppManifest.Routes.TryGetValue(path, out slice))
            {
                string dirIndex = path.TrimEnd('/') + "/index.html";
                if (!GeneratedAppManifest.Routes.TryGetValue(dirIndex, out slice))
                {
                    int slash = path.LastIndexOf('/');
                    string last = slash >= 0 ? path.Substring(slash + 1) : path;
                    if (!allowSpaFallback || last.Contains(".")) { stream = null; slice = default(EmbeddedResourceSlice); return false; }
                    slice = GeneratedAppManifest.IndexSlice;
                }
            }
            stream = new UnmanagedMemoryStream((byte*)IntPtr.Add(_blob, checked((int)slice.Offset)).ToPointer(), slice.Length, slice.Length, FileAccess.Read);
            return true;
        }

        public static bool TryServeRange(EmbeddedResourceSlice slice, string rangeHeader, out Stream rangeStream, out string rangeResponseHeaders)
        {
            rangeStream = null; rangeResponseHeaders = null;
            if (string.IsNullOrEmpty(rangeHeader) || !rangeHeader.StartsWith("bytes=", StringComparison.OrdinalIgnoreCase)) return false;
            string spec = rangeHeader.Substring(6).Split(',')[0].Trim(); int dash = spec.IndexOf('-'); if (dash < 0) return false;
            long start, end, total = slice.Length;
            string first = spec.Substring(0, dash).Trim(), last = spec.Substring(dash + 1).Trim();
            if (first.Length == 0) { long suffix; if (!long.TryParse(last, out suffix) || suffix <= 0) return false; start = Math.Max(0, total - suffix); end = total - 1; }
            else { if (!long.TryParse(first, out start) || start < 0 || start >= total) return false; if (last.Length == 0 || !long.TryParse(last, out end) || end >= total) end = total - 1; }
            if (end < start) return false;
            long length = end - start + 1;
            rangeStream = new UnmanagedMemoryStream((byte*)IntPtr.Add(_blob, checked((int)(slice.Offset + start))).ToPointer(), length, length, FileAccess.Read);
            rangeResponseHeaders = "Content-Type: " + slice.MimeType + "\r\nContent-Length: " + length + "\r\nContent-Range: bytes " + start + "-" + end + "/" + total + "\r\nAccept-Ranges: bytes\r\nX-Content-Type-Options: nosniff\r\nCache-Control: no-cache";
            if (GeneratedAppManifest.AllowExternalAssetCors) rangeResponseHeaders += "\r\nAccess-Control-Allow-Origin: *";
            return true;
        }

        public static string NormalizePath(string value)
        {
            if (string.IsNullOrEmpty(value)) return "/";
            Uri uri; if (Uri.TryCreate(value, UriKind.Absolute, out uri)) value = uri.AbsolutePath;
            int query = value.IndexOfAny(new[] { '?', '#' }); if (query >= 0) value = value.Substring(0, query);
            try { value = Uri.UnescapeDataString(value); } catch { }
            value = value.Replace('\\', '/');
            var parts = new List<string>();
            foreach (string part in value.Split('/')) { if (part == "" || part == ".") continue; if (part == "..") { if (parts.Count > 0) parts.RemoveAt(parts.Count - 1); } else parts.Add(part); }
            return "/" + string.Join("/", parts.ToArray());
        }

        private static string MimeType(string path)
        {
            switch (Path.GetExtension(path).ToLowerInvariant())
            {
                case ".html": case ".htm": return "text/html; charset=utf-8";
                case ".js": case ".mjs": return "application/javascript; charset=utf-8";
                case ".css": return "text/css; charset=utf-8";
                case ".json": case ".map": return "application/json; charset=utf-8";
                case ".svg": return "image/svg+xml";
                case ".png": return "image/png";
                case ".jpg": case ".jpeg": return "image/jpeg";
                case ".webp": return "image/webp";
                case ".gif": return "image/gif";
                case ".woff": return "font/woff";
                case ".woff2": return "font/woff2";
                case ".ttf": return "font/ttf";
                case ".wasm": return "application/wasm";
                case ".pdf": return "application/pdf";
                case ".xml": return "application/xml; charset=utf-8";
                default: return "application/octet-stream";
            }
        }
    }
}
