using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.Serialization;
using Microsoft.Web.WebView2.Core;

namespace WebView2FastTemplate
{
    [DataContract]
    internal sealed class ExternalDirInfo
    {
        [DataMember(Name = "name")] public string Name;
        [DataMember(Name = "urlPrefix")] public string UrlPrefix;
        [DataMember(Name = "absoluteUrl")] public string AbsoluteUrl;
        [DataMember(Name = "exists")] public bool Exists;
    }

    [DataContract]
    internal sealed class ExternalFileEntry
    {
        [DataMember(Name = "dir")] public string Dir;
        [DataMember(Name = "name")] public string Name;
        [DataMember(Name = "relativePath")] public string RelativePath;
        [DataMember(Name = "route")] public string Route;
        [DataMember(Name = "url")] public string Url;
        [DataMember(Name = "ext")] public string Ext;
        [DataMember(Name = "mimeType")] public string MimeType;
        [DataMember(Name = "bytes")] public long Bytes;
        [DataMember(Name = "modifiedUtc")] public string ModifiedUtc;
    }

    [DataContract]
    internal sealed class ExternalFileListResult
    {
        [DataMember(Name = "dir")] public string Dir;
        [DataMember(Name = "exists")] public bool Exists;
        [DataMember(Name = "files")] public ExternalFileEntry[] Files;
    }

    // Application-neutral host for unembedded external resource directories mounted
    // beside the executable (e.g. large AI weights, media, or user-supplied data).
    // Serves files directly under https://<VirtualHost>/<dir>/... with streaming and
    // HTTP Range support, and exposes directory listing strictly scoped to ExternalDirs.
    internal static class ExternalAssetHost
    {
        private const int MaxListedFiles = 20000;
        private static string _exeBaseDir;

        internal static string ExeBaseDir
        {
            get
            {
                if (_exeBaseDir != null) return _exeBaseDir;
                try
                {
                    string exePath = Process.GetCurrentProcess().MainModule != null
                        ? Process.GetCurrentProcess().MainModule.FileName
                        : null;
                    if (!string.IsNullOrEmpty(exePath))
                    {
                        string dir = Path.GetDirectoryName(Path.GetFullPath(exePath));
                        if (!string.IsNullOrEmpty(dir)) { _exeBaseDir = dir; return _exeBaseDir; }
                    }
                }
                catch { }
                _exeBaseDir = Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory)
                    .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
                return _exeBaseDir;
            }
        }

        private static string[] ConfiguredDirs()
        {
            return GeneratedAppManifest.ExternalDirs ?? new string[0];
        }

        // Match normalized virtual path ("/weight/det.onnx") against configured ExternalDirs.
        // Longest-prefix wins so nested configured dirs match accurately.
        internal static bool TryMatchConfiguredDir(string normalizedPath, out string matchedDir, out string subPath)
        {
            matchedDir = null;
            subPath = null;
            string[] dirs = ConfiguredDirs();
            if (dirs.Length == 0 || string.IsNullOrEmpty(normalizedPath)) return false;

            string p = normalizedPath.StartsWith("/", StringComparison.Ordinal) ? normalizedPath : ("/" + normalizedPath);
            int bestLen = -1;
            for (int i = 0; i < dirs.Length; i++)
            {
                string d = dirs[i];
                if (string.IsNullOrEmpty(d)) continue;
                string prefix = "/" + d;
                if (string.Equals(p, prefix, StringComparison.OrdinalIgnoreCase))
                {
                    if (d.Length > bestLen)
                    {
                        bestLen = d.Length;
                        matchedDir = d;
                        subPath = "";
                    }
                }
                else if (p.Length > prefix.Length &&
                         p[prefix.Length] == '/' &&
                         p.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                {
                    if (d.Length > bestLen)
                    {
                        bestLen = d.Length;
                        matchedDir = d;
                        subPath = p.Substring(prefix.Length + 1);
                    }
                }
            }
            return matchedDir != null;
        }

        internal static bool TryResolveFile(string rawUriOrPath, out string matchedDir, out string fullFilePath)
        {
            matchedDir = null;
            fullFilePath = null;
            string normalized = FastResourceHost.NormalizePath(rawUriOrPath);
            string subPath;
            if (!TryMatchConfiguredDir(normalized, out matchedDir, out subPath)) return false;
            if (string.IsNullOrEmpty(subPath)) return false;
            return TryResolveSafePath(matchedDir, subPath, out fullFilePath) && File.Exists(fullFilePath);
        }

        private static bool TryResolveSafePath(string configuredDir, string relativeSubPath, out string fullPath)
        {
            fullPath = null;
            if (string.IsNullOrEmpty(configuredDir)) return false;
            try
            {
                string rootFull = Path.GetFullPath(Path.Combine(ExeBaseDir, configuredDir.Replace('/', Path.DirectorySeparatorChar)));
                string rootPrefix = rootFull.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;
                if (string.IsNullOrEmpty(relativeSubPath))
                {
                    fullPath = rootFull;
                    return true;
                }
                string cleanSub = relativeSubPath.Replace('\\', '/').TrimStart('/');
                if (cleanSub.IndexOf(':') >= 0) return false;
                string[] segs = cleanSub.Split(new char[] { '/' }, StringSplitOptions.RemoveEmptyEntries);
                for (int i = 0; i < segs.Length; i++)
                {
                    if (segs[i] == "." || segs[i] == "..") return false;
                }
                string candidate = Path.GetFullPath(Path.Combine(rootFull, string.Join(Path.DirectorySeparatorChar.ToString(), segs)));
                if (!candidate.StartsWith(rootPrefix, StringComparison.OrdinalIgnoreCase)) return false;
                fullPath = candidate;
                return true;
            }
            catch
            {
                return false;
            }
        }

        internal static bool TryServe(CoreWebView2 core, CoreWebView2WebResourceRequestedEventArgs e, string method)
        {
            if (core == null || e == null || e.Request == null) return false;
            string[] dirs = ConfiguredDirs();
            if (dirs.Length == 0) return false;

            string normalized = FastResourceHost.NormalizePath(e.Request.Uri);
            string matchedDir, subPath;
            if (!TryMatchConfiguredDir(normalized, out matchedDir, out subPath)) return false;

            string fullFilePath;
            if (string.IsNullOrEmpty(subPath) || !TryResolveSafePath(matchedDir, subPath, out fullFilePath) || !File.Exists(fullFilePath))
            {
                e.Response = core.Environment.CreateWebResourceResponse(
                    Stream.Null,
                    404,
                    "Not Found",
                    "Content-Type: text/plain; charset=utf-8\r\nCache-Control: no-cache" +
                    (GeneratedAppManifest.AllowExternalAssetCors ? "\r\nAccess-Control-Allow-Origin: *" : ""));
                return true;
            }

            FileStream fs = null;
            try
            {
                fs = new FileStream(fullFilePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 65536);
                long totalLength = fs.Length;
                string mime = GetMimeType(Path.GetExtension(fullFilePath).ToLowerInvariant());

                if (string.Equals(method, "HEAD", StringComparison.OrdinalIgnoreCase))
                {
                    fs.Dispose();
                    e.Response = core.Environment.CreateWebResourceResponse(
                        Stream.Null,
                        200,
                        "OK",
                        BuildHeaders(mime, totalLength, null));
                    return true;
                }

                if (e.Request.Headers != null && e.Request.Headers.Contains("Range"))
                {
                    string rangeHeader = e.Request.Headers.GetHeader("Range");
                    long start, end;
                    if (TryParseRange(rangeHeader, totalLength, out start, out end))
                    {
                        long len = end - start + 1;
                        fs.Seek(start, SeekOrigin.Begin);
                        Stream subStream = new BoundedSubStream(fs, len);
                        fs = null; // Ownership transferred to subStream
                        string contentRange = "bytes " + start.ToString(CultureInfo.InvariantCulture) + "-" +
                            end.ToString(CultureInfo.InvariantCulture) + "/" + totalLength.ToString(CultureInfo.InvariantCulture);
                        e.Response = core.Environment.CreateWebResourceResponse(
                            subStream,
                            206,
                            "Partial Content",
                            BuildHeaders(mime, len, contentRange));
                        return true;
                    }
                }

                Stream responseStream = fs;
                fs = null; // Ownership transferred to WebView2 response
                e.Response = core.Environment.CreateWebResourceResponse(
                    responseStream,
                    200,
                    "OK",
                    BuildHeaders(mime, totalLength, null));
                return true;
            }
            catch
            {
                if (fs != null) { try { fs.Dispose(); } catch { } }
                e.Response = core.Environment.CreateWebResourceResponse(
                    Stream.Null,
                    500,
                    "Internal Server Error",
                    "Content-Type: text/plain; charset=utf-8\r\nCache-Control: no-cache");
                return true;
            }
        }

        private static string BuildHeaders(string mime, long contentLength, string contentRange)
        {
            string headers =
                "Content-Type: " + mime +
                "\r\nContent-Length: " + contentLength.ToString(CultureInfo.InvariantCulture) +
                (string.IsNullOrEmpty(contentRange) ? "" : ("\r\nContent-Range: " + contentRange)) +
                "\r\nAccept-Ranges: bytes" +
                "\r\nX-Content-Type-Options: nosniff" +
                "\r\nCache-Control: no-cache";
            if (GeneratedAppManifest.AllowExternalAssetCors)
            {
                headers += "\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, HEAD, OPTIONS";
            }
            return headers;
        }

        private static bool TryParseRange(string rangeHeader, long total, out long start, out long end)
        {
            start = 0; end = 0;
            if (total <= 0 || string.IsNullOrEmpty(rangeHeader) ||
                !rangeHeader.StartsWith("bytes=", StringComparison.OrdinalIgnoreCase))
                return false;

            string spec = rangeHeader.Substring(6).Split(',')[0].Trim();
            int dashIdx = spec.IndexOf('-');
            if (dashIdx < 0) return false;

            string startStr = spec.Substring(0, dashIdx).Trim();
            string endStr = spec.Substring(dashIdx + 1).Trim();

            if (startStr.Length == 0)
            {
                long suffixLen;
                if (!long.TryParse(endStr, NumberStyles.Integer, CultureInfo.InvariantCulture, out suffixLen) || suffixLen <= 0)
                    return false;
                start = Math.Max(0, total - suffixLen);
                end = total - 1;
            }
            else
            {
                if (!long.TryParse(startStr, NumberStyles.Integer, CultureInfo.InvariantCulture, out start) || start < 0 || start >= total)
                    return false;
                if (endStr.Length == 0 || !long.TryParse(endStr, NumberStyles.Integer, CultureInfo.InvariantCulture, out end) || end >= total)
                    end = total - 1;
            }
            return end >= start;
        }

        internal static ExternalDirInfo[] GetDirs()
        {
            string[] dirs = ConfiguredDirs();
            var list = new ExternalDirInfo[dirs.Length];
            for (int i = 0; i < dirs.Length; i++)
            {
                string d = dirs[i];
                string fullDir;
                bool exists = TryResolveSafePath(d, "", out fullDir) && Directory.Exists(fullDir);
                string prefix = EncodeRoute(d) + "/";
                list[i] = new ExternalDirInfo
                {
                    Name = d,
                    UrlPrefix = prefix,
                    AbsoluteUrl = "https://" + GeneratedAppManifest.VirtualHost + prefix,
                    Exists = exists
                };
            }
            return list;
        }

        internal static ExternalFileListResult ListFiles(string dir, bool recursive, string[] extensions)
        {
            string[] configured = ConfiguredDirs();
            HashSet<string> extFilter = NormalizeExtensions(extensions);
            var entries = new List<ExternalFileEntry>();

            string cleanDir = NormalizeDirArg(dir);
            if (string.IsNullOrEmpty(cleanDir))
            {
                bool anyExists = false;
                for (int i = 0; i < configured.Length; i++)
                {
                    string rootFull;
                    if (!TryResolveSafePath(configured[i], "", out rootFull) || !Directory.Exists(rootFull)) continue;
                    anyExists = true;
                    CollectFiles(configured[i], rootFull, rootFull, recursive, extFilter, entries);
                    if (entries.Count >= MaxListedFiles) break;
                }
                entries.Sort((a, b) => StringComparer.OrdinalIgnoreCase.Compare(a.Route, b.Route));
                return new ExternalFileListResult { Dir = "", Exists = anyExists, Files = entries.ToArray() };
            }

            string matchedDir, subPath;
            if (!TryMatchConfiguredDir("/" + cleanDir, out matchedDir, out subPath))
                throw new ArgumentException("未配置的外部资源目录：" + cleanDir);

            string rootDirFull, targetDirFull;
            if (!TryResolveSafePath(matchedDir, "", out rootDirFull) ||
                !TryResolveSafePath(matchedDir, subPath, out targetDirFull))
                throw new ArgumentException("无效的外部资源目录路径：" + cleanDir);

            if (!Directory.Exists(targetDirFull))
            {
                return new ExternalFileListResult { Dir = cleanDir, Exists = false, Files = new ExternalFileEntry[0] };
            }

            CollectFiles(matchedDir, rootDirFull, targetDirFull, recursive, extFilter, entries);
            entries.Sort((a, b) => StringComparer.OrdinalIgnoreCase.Compare(a.Route, b.Route));
            return new ExternalFileListResult { Dir = cleanDir, Exists = true, Files = entries.ToArray() };
        }

        internal static bool Exists(string dir, string relativePath)
        {
            string cleanDir = NormalizeDirArg(dir);
            if (string.IsNullOrEmpty(cleanDir)) return false;

            string matchedDir, subPath;
            if (!TryMatchConfiguredDir("/" + cleanDir, out matchedDir, out subPath))
                throw new ArgumentException("未配置的外部资源目录：" + cleanDir);

            string rel = string.IsNullOrEmpty(relativePath) ? "" : relativePath.Replace('\\', '/').Trim('/');
            string combinedSub = string.IsNullOrEmpty(subPath)
                ? rel
                : (string.IsNullOrEmpty(rel) ? subPath : (subPath + "/" + rel));

            string fullPath;
            if (!TryResolveSafePath(matchedDir, combinedSub, out fullPath)) return false;
            return string.IsNullOrEmpty(rel)
                ? Directory.Exists(fullPath)
                : (File.Exists(fullPath) || Directory.Exists(fullPath));
        }

        private static string NormalizeDirArg(string dir)
        {
            string s = (dir ?? "").Trim().Replace('\\', '/').Trim('/');
            if (s.Length == 0) return "";
            if (s.IndexOf(':') >= 0) throw new ArgumentException("外部资源目录必须为相对路径：" + dir);
            string[] segs = s.Split(new char[] { '/' }, StringSplitOptions.RemoveEmptyEntries);
            for (int i = 0; i < segs.Length; i++)
            {
                if (segs[i] == "." || segs[i] == "..")
                    throw new ArgumentException("外部资源目录不允许包含相对跳转：" + dir);
            }
            return string.Join("/", segs);
        }

        private static HashSet<string> NormalizeExtensions(string[] extensions)
        {
            if (extensions == null || extensions.Length == 0) return null;
            var set = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            for (int i = 0; i < extensions.Length; i++)
            {
                string ext = (extensions[i] ?? "").Trim().ToLowerInvariant();
                if (ext.Length == 0) continue;
                if (ext[0] != '.') ext = "." + ext;
                set.Add(ext);
            }
            return set.Count > 0 ? set : null;
        }

        private static void CollectFiles(
            string configuredDir,
            string rootFull,
            string currentDir,
            bool recursive,
            HashSet<string> extFilter,
            List<ExternalFileEntry> output)
        {
            if (output.Count >= MaxListedFiles) return;
            string rootPrefix = rootFull.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;
            string[] files;
            try { files = Directory.GetFiles(currentDir, "*", SearchOption.TopDirectoryOnly); }
            catch { return; }

            for (int i = 0; i < files.Length && output.Count < MaxListedFiles; i++)
            {
                string filePath = files[i];
                string fileName = Path.GetFileName(filePath);
                if (string.Equals(fileName, ".DS_Store", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(fileName, "Thumbs.db", StringComparison.OrdinalIgnoreCase))
                    continue;

                string ext = Path.GetExtension(fileName).ToLowerInvariant();
                if (extFilter != null && !extFilter.Contains(ext)) continue;

                try
                {
                    var info = new FileInfo(filePath);
                    string full = info.FullName;
                    if (!full.StartsWith(rootPrefix, StringComparison.OrdinalIgnoreCase)) continue;
                    string rel = full.Substring(rootPrefix.Length).Replace('\\', '/');
                    string route = EncodeRoute(configuredDir + "/" + rel);
                    output.Add(new ExternalFileEntry
                    {
                        Dir = configuredDir,
                        Name = fileName,
                        RelativePath = rel,
                        Route = route,
                        Url = "https://" + GeneratedAppManifest.VirtualHost + route,
                        Ext = ext,
                        MimeType = GetMimeType(ext),
                        Bytes = info.Length,
                        ModifiedUtc = info.LastWriteTimeUtc.ToString("o", CultureInfo.InvariantCulture)
                    });
                }
                catch { }
            }

            if (!recursive || output.Count >= MaxListedFiles) return;
            string[] subDirs;
            try { subDirs = Directory.GetDirectories(currentDir, "*", SearchOption.TopDirectoryOnly); }
            catch { return; }

            for (int i = 0; i < subDirs.Length && output.Count < MaxListedFiles; i++)
            {
                try
                {
                    // Avoid infinite symlink loops during recursive enumeration.
                    if ((File.GetAttributes(subDirs[i]) & FileAttributes.ReparsePoint) != 0) continue;
                    CollectFiles(configuredDir, rootFull, subDirs[i], true, extFilter, output);
                }
                catch { }
            }
        }

        private static string EncodeRoute(string path)
        {
            string[] segs = (path ?? "").Replace('\\', '/').Split(new char[] { '/' }, StringSplitOptions.RemoveEmptyEntries);
            for (int i = 0; i < segs.Length; i++) segs[i] = Uri.EscapeDataString(segs[i]);
            return "/" + string.Join("/", segs);
        }

        internal static string GetMimeType(string ext)
        {
            switch (ext)
            {
                case ".html": case ".htm": return "text/html; charset=utf-8";
                case ".css": return "text/css; charset=utf-8";
                case ".js": case ".mjs": case ".cjs": return "text/javascript; charset=utf-8";
                case ".json": case ".map": case ".geojson": return "application/json; charset=utf-8";
                case ".xml": return "application/xml; charset=utf-8";
                case ".yaml": case ".yml": return "text/yaml; charset=utf-8";
                case ".txt": case ".log": case ".ini": case ".cfg": case ".conf": case ".srt": return "text/plain; charset=utf-8";
                case ".md": case ".markdown": return "text/markdown; charset=utf-8";
                case ".csv": return "text/csv; charset=utf-8";
                case ".wasm": return "application/wasm";
                case ".woff2": return "font/woff2";
                case ".woff": return "font/woff";
                case ".ttf": return "font/ttf";
                case ".otf": return "font/otf";
                case ".svg": return "image/svg+xml";
                case ".png": return "image/png";
                case ".jpg": case ".jpeg": return "image/jpeg";
                case ".gif": return "image/gif";
                case ".webp": return "image/webp";
                case ".avif": return "image/avif";
                case ".ico": return "image/x-icon";
                case ".bmp": return "image/bmp";
                case ".mp3": return "audio/mpeg";
                case ".wav": return "audio/wav";
                case ".ogg": case ".oga": case ".opus": return "audio/ogg";
                case ".m4a": return "audio/mp4";
                case ".flac": return "audio/flac";
                case ".mp4": case ".m4v": return "video/mp4";
                case ".webm": return "video/webm";
                case ".mov": return "video/quicktime";
                case ".mkv": return "video/x-matroska";
                case ".glb": return "model/gltf-binary";
                case ".gltf": return "model/gltf+json";
                case ".obj": return "model/obj";
                case ".stl": return "model/stl";
                case ".pdf": return "application/pdf";
                case ".zip": return "application/zip";
                case ".gz": return "application/gzip";
                case ".onnx":
                case ".bin":
                case ".dat":
                case ".db":
                case ".sqlite":
                default:
                    return "application/octet-stream";
            }
        }

        // Streaming slice over an underlying FileStream for HTTP 206 Range responses.
        private sealed class BoundedSubStream : Stream
        {
            private readonly Stream inner;
            private readonly long startOffset;
            private readonly long length;
            private long position;

            internal BoundedSubStream(Stream inner, long length)
            {
                this.inner = inner;
                this.startOffset = inner.Position;
                this.length = length;
            }

            public override bool CanRead { get { return true; } }
            public override bool CanSeek { get { return inner.CanSeek; } }
            public override bool CanWrite { get { return false; } }
            public override long Length { get { return length; } }
            public override long Position
            {
                get { return position; }
                set { Seek(value, SeekOrigin.Begin); }
            }

            public override int Read(byte[] buffer, int offset, int count)
            {
                long remaining = length - position;
                if (remaining <= 0) return 0;
                int toRead = (int)Math.Min(count, remaining);
                int read = inner.Read(buffer, offset, toRead);
                position += read;
                return read;
            }

            public override long Seek(long offset, SeekOrigin origin)
            {
                long next;
                if (origin == SeekOrigin.Begin) next = offset;
                else if (origin == SeekOrigin.Current) next = position + offset;
                else next = length + offset;
                if (next < 0) next = 0;
                if (next > length) next = length;
                inner.Seek(startOffset + next, SeekOrigin.Begin);
                position = next;
                return position;
            }

            public override void Flush() { }
            public override void SetLength(long value) { throw new NotSupportedException(); }
            public override void Write(byte[] buffer, int offset, int count) { throw new NotSupportedException(); }

            protected override void Dispose(bool disposing)
            {
                if (disposing) inner.Dispose();
                base.Dispose(disposing);
            }
        }
    }
}
