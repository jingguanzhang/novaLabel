using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Runtime.Serialization;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;

namespace WebView2FastTemplate
{
#pragma warning disable 0649
    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class MediaPickFileRequest
    {
        [DataMember(Name = "title")] public string title;
        [DataMember(Name = "filter")] public string filter;
        [DataMember(Name = "initialDir")] public string initialDir;
    }

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class MediaPickFileResult
    {
        [DataMember(Name = "cancelled")] public bool cancelled;
        [DataMember(Name = "path")] public string path;
        [DataMember(Name = "name")] public string name;
        [DataMember(Name = "dir")] public string dir;
    }

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class MediaPickFolderRequest
    {
        [DataMember(Name = "title")] public string title;
        [DataMember(Name = "initialDir")] public string initialDir;
    }

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class MediaPickFolderResult
    {
        [DataMember(Name = "cancelled")] public bool cancelled;
        [DataMember(Name = "path")] public string path;
    }

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class MediaResolveItemRequest
    {
        [DataMember(Name = "source")] public string source;
        [DataMember(Name = "baseDir")] public string baseDir;
        [DataMember(Name = "fallbackDirs")] public string[] fallbackDirs;
        [DataMember(Name = "defaultExt")] public string defaultExt; // "", "auto", ".jpg", ".png", etc.
        [DataMember(Name = "maxDim")] public int maxDim;            // optional resize cap in px (0 = original)
        [DataMember(Name = "allowRemote")] public bool? allowRemote;
    }

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class MediaResolveBatchRequest
    {
        [DataMember(Name = "items")] public MediaResolveItemRequest[] items;
    }

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class MediaResolveResult
    {
        [DataMember(Name = "ok")] public bool ok;
        [DataMember(Name = "exists")] public bool exists;
        [DataMember(Name = "kind")] public string kind;             // "local" | "remote" | "none"
        [DataMember(Name = "resolvedPath")] public string resolvedPath;
        [DataMember(Name = "proxyUrl")] public string proxyUrl;
        [DataMember(Name = "mimeType")] public string mimeType;
        [DataMember(Name = "mtimeMs")] public long mtimeMs;
        [DataMember(Name = "bytes")] public long bytes;
        [DataMember(Name = "error")] public string error;
    }

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class MediaResolveBatchResult
    {
        [DataMember(Name = "items")] public MediaResolveResult[] items;
    }
#pragma warning restore 0649

    // Application-neutral, high-performance image resolution & streaming proxy service.
    // Serves authorized local files and remote HTTP(S) images over https://<VirtualHost>/__host_media__/<token>
    // with zero Base64 IPC overhead, CORS-safe same-origin delivery, optional on-the-fly downsampling, and bounded LRU caching.
    internal static class MediaAssetService
    {
        internal const string RoutePrefix = "/__host_media__/";
        private const int MaxTokens = 16384;
        private const int MaxCacheEntries = 240;
        private const long MaxCacheBytes = 64L * 1024 * 1024; // 64 MB bounded LRU
        private const long MaxRemoteRawCacheBytes = 1536L * 1024; // Skip caching >1.5MB unscaled remote originals when downsampling
        private const long MaxLocalBytes = 40L * 1024 * 1024;
        private const long MaxRemoteBytes = 20L * 1024 * 1024;
        private static readonly TimeSpan RemoteCacheTtl = TimeSpan.FromMinutes(5);

        private static readonly string[] AutoProbeExts = new string[] { ".jpg", ".png", ".jpeg", ".webp", ".bmp", ".gif" };
        private static readonly HashSet<string> AllowedExts = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            ".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".svg"
        };

        private sealed class MediaTokenEntry
        {
            public string Token;
            public string Kind; // "local" | "remote"
            public string Target;
            public string MimeType;
            public LinkedListNode<string> LruNode;
        }

        private sealed class CacheEntry
        {
            public string Key;
            public byte[] Bytes;
            public string MimeType;
            public DateTime CachedUtc;
            public bool IsRemote;
            public LinkedListNode<string> LruNode;
        }

        private static readonly object TokenLock = new object();
        private static readonly Dictionary<string, MediaTokenEntry> TokenMap = new Dictionary<string, MediaTokenEntry>(StringComparer.OrdinalIgnoreCase);
        private static readonly LinkedList<string> TokenOrder = new LinkedList<string>();

        private static readonly object CacheLock = new object();
        private static readonly Dictionary<string, CacheEntry> CacheMap = new Dictionary<string, CacheEntry>(StringComparer.Ordinal);
        private static readonly LinkedList<string> CacheOrder = new LinkedList<string>();
        private static long _cacheBytes;

        private static readonly Lazy<HttpClient> SharedHttp = new Lazy<HttpClient>(() =>
        {
            try
            {
                ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
                ServicePointManager.DefaultConnectionLimit = 16;
            }
            catch { }
            var handler = new HttpClientHandler
            {
                AllowAutoRedirect = true,
                MaxAutomaticRedirections = 5,
                AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate
            };
            var client = new HttpClient(handler)
            {
                Timeout = TimeSpan.FromSeconds(15)
            };
            client.DefaultRequestHeaders.UserAgent.ParseAdd("NovaLabel-MediaProxy/1.0");
            return client;
        });

        private static readonly Lazy<ImageCodecInfo> JpegCodec = new Lazy<ImageCodecInfo>(() =>
        {
            var codecs = ImageCodecInfo.GetImageEncoders();
            for (int i = 0; i < codecs.Length; i++)
            {
                if (string.Equals(codecs[i].MimeType, "image/jpeg", StringComparison.OrdinalIgnoreCase))
                    return codecs[i];
            }
            return null;
        });

        internal static void ClearCache()
        {
            lock (CacheLock)
            {
                CacheMap.Clear();
                CacheOrder.Clear();
                _cacheBytes = 0;
            }
        }

        internal static MediaResolveBatchResult ResolveBatch(MediaResolveBatchRequest req)
        {
            if (req == null || req.items == null)
            {
                return new MediaResolveBatchResult { items = new MediaResolveResult[0] };
            }
            var results = new MediaResolveResult[req.items.Length];
            for (int i = 0; i < req.items.Length; i++)
            {
                results[i] = Resolve(req.items[i]);
            }
            return new MediaResolveBatchResult { items = results };
        }

        internal static MediaResolveResult Resolve(MediaResolveItemRequest req)
        {
            if (req == null || string.IsNullOrWhiteSpace(req.source))
            {
                return new MediaResolveResult { ok = false, exists = false, kind = "none", error = "图片路径为空" };
            }

            string raw = req.source.Trim().Trim('"', '\'');
            if (string.IsNullOrWhiteSpace(raw))
            {
                return new MediaResolveResult { ok = false, exists = false, kind = "none", error = "图片路径为空" };
            }

            // 1. Remote HTTP(S) URL
            if (raw.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
                raw.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            {
                if (req.allowRemote == false)
                {
                    return new MediaResolveResult { ok = false, exists = false, kind = "remote", resolvedPath = raw, error = "已禁止加载远程图片" };
                }
                Uri uri;
                if (!Uri.TryCreate(raw, UriKind.Absolute, out uri) ||
                    (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps) ||
                    !string.IsNullOrEmpty(uri.UserInfo))
                {
                    return new MediaResolveResult { ok = false, exists = false, kind = "remote", resolvedPath = raw, error = "无效的 HTTP(S) 图片链接" };
                }

                string canonicalUrl = uri.AbsoluteUri;
                string ext = Path.GetExtension(uri.AbsolutePath);
                string mime = GuessMimeFromExtension(ext);
                string token = RegisterToken("remote", canonicalUrl, mime);
                return new MediaResolveResult
                {
                    ok = true,
                    exists = true,
                    kind = "remote",
                    resolvedPath = canonicalUrl,
                    proxyUrl = BuildProxyUrl(token, req.maxDim, 0),
                    mimeType = mime,
                    mtimeMs = 0,
                    bytes = 0
                };
            }

            // 2. Local file path (absolute or relative + baseDir/fallbackDirs + optional auto-extension)
            if (raw.StartsWith("file://", StringComparison.OrdinalIgnoreCase))
            {
                Uri fileUri;
                if (Uri.TryCreate(raw, UriKind.Absolute, out fileUri) && fileUri.IsFile)
                {
                    raw = fileUri.LocalPath;
                }
            }

            string normalized = raw.Replace('/', Path.DirectorySeparatorChar);
            string foundPath = TryLocateLocalImage(normalized, req.baseDir, req.fallbackDirs, req.defaultExt);
            if (string.IsNullOrEmpty(foundPath))
            {
                return new MediaResolveResult
                {
                    ok = false,
                    exists = false,
                    kind = "local",
                    resolvedPath = normalized,
                    error = "找不到本地图片文件"
                };
            }

            try
            {
                var fi = new FileInfo(foundPath);
                if (!fi.Exists)
                {
                    return new MediaResolveResult { ok = false, exists = false, kind = "local", resolvedPath = foundPath, error = "找不到本地图片文件" };
                }
                if (fi.Length <= 0 || fi.Length > MaxLocalBytes)
                {
                    return new MediaResolveResult { ok = false, exists = false, kind = "local", resolvedPath = foundPath, error = "图片文件为空或超过 40MB 限制" };
                }
                string ext = fi.Extension;
                if (!AllowedExts.Contains(ext))
                {
                    return new MediaResolveResult { ok = false, exists = false, kind = "local", resolvedPath = foundPath, error = "不支持的图片文件类型" };
                }

                long mtimeMs = (long)(fi.LastWriteTimeUtc - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
                string mime = GuessMimeFromExtension(ext);
                string token = RegisterToken("local", fi.FullName, mime);
                return new MediaResolveResult
                {
                    ok = true,
                    exists = true,
                    kind = "local",
                    resolvedPath = fi.FullName,
                    proxyUrl = BuildProxyUrl(token, req.maxDim, mtimeMs),
                    mimeType = mime,
                    mtimeMs = mtimeMs,
                    bytes = fi.Length
                };
            }
            catch (Exception ex)
            {
                return new MediaResolveResult { ok = false, exists = false, kind = "local", resolvedPath = foundPath, error = ex.Message };
            }
        }

        internal static bool TryServe(CoreWebView2 core, CoreWebView2WebResourceRequestedEventArgs e, string method)
        {
            if (core == null || e == null || e.Request == null || string.IsNullOrEmpty(e.Request.Uri))
                return false;

            Uri reqUri;
            if (!Uri.TryCreate(e.Request.Uri, UriKind.Absolute, out reqUri))
                return false;

            string path = reqUri.AbsolutePath;
            if (!path.StartsWith(RoutePrefix, StringComparison.OrdinalIgnoreCase))
                return false;

            string token = path.Substring(RoutePrefix.Length).Trim('/');
            MediaTokenEntry entry = LookupToken(token);
            if (entry == null)
            {
                e.Response = core.Environment.CreateWebResourceResponse(
                    Stream.Null, 404, "Not Found", BuildErrorHeaders());
                return true;
            }

            int maxDim = ParseQueryInt(reqUri.Query, "maxDim", 0);
            if (maxDim > 4096) maxDim = 4096;
            if (maxDim < 0) maxDim = 0;

            bool isHead = string.Equals(method, "HEAD", StringComparison.OrdinalIgnoreCase);

            // Use async deferral so disk/network I/O & GDI+ resizing never block the WebView2 UI thread!
            var deferral = e.GetDeferral();
            Task.Run(async () =>
            {
                try
                {
                    var loaded = await LoadAndProcessAsync(entry, maxDim).ConfigureAwait(false);
                    if (loaded == null || !loaded.Item1 || loaded.Item2 == null)
                    {
                        return new Tuple<int, string, byte[], string>(404, "Not Found", null, null);
                    }
                    return new Tuple<int, string, byte[], string>(200, "OK", loaded.Item2, loaded.Item3);
                }
                catch
                {
                    return new Tuple<int, string, byte[], string>(500, "Internal Server Error", null, null);
                }
            }).ContinueWith(t =>
            {
                try
                {
                    var res = t.IsFaulted || t.Result == null
                        ? new Tuple<int, string, byte[], string>(500, "Internal Server Error", null, null)
                        : t.Result;

                    if (res.Item1 == 200 && res.Item3 != null)
                    {
                        string headers = BuildOkHeaders(res.Item4, res.Item3.Length);
                        Stream body = isHead ? Stream.Null : new MemoryStream(res.Item3, writable: false);
                        e.Response = core.Environment.CreateWebResourceResponse(body, 200, "OK", headers);
                    }
                    else
                    {
                        e.Response = core.Environment.CreateWebResourceResponse(Stream.Null, res.Item1, res.Item2, BuildErrorHeaders());
                    }
                }
                catch { }
                finally
                {
                    try { deferral.Complete(); } catch { }
                }
            }, TaskScheduler.FromCurrentSynchronizationContext());

            return true;
        }

        private static async Task<Tuple<bool, byte[], string>> LoadAndProcessAsync(MediaTokenEntry entry, int maxDim)
        {
            long mtimeTag = 0;
            if (entry.Kind == "local")
            {
                if (!File.Exists(entry.Target)) return Tuple.Create(false, (byte[])null, (string)null);
                var fi = new FileInfo(entry.Target);
                if (fi.Length <= 0 || fi.Length > MaxLocalBytes) return Tuple.Create(false, (byte[])null, (string)null);
                mtimeTag = fi.LastWriteTimeUtc.Ticks;
            }

            string cacheKey = entry.Token + "|" + mtimeTag.ToString(CultureInfo.InvariantCulture) + "|" + maxDim.ToString(CultureInfo.InvariantCulture);
            CacheEntry hit = TryGetCache(cacheKey);
            if (hit != null)
            {
                return Tuple.Create(true, hit.Bytes, hit.MimeType);
            }

            // Load raw bytes (from local disk or remote cache/HTTP)
            byte[] rawBytes = null;
            string rawMime = entry.MimeType ?? "image/png";
            if (entry.Kind == "local")
            {
                rawBytes = File.ReadAllBytes(entry.Target);
                rawMime = GuessMimeFromExtension(Path.GetExtension(entry.Target));
            }
            else
            {
                string rawKey = entry.Token + "|0|0";
                CacheEntry rawHit = TryGetCache(rawKey);
                if (rawHit != null)
                {
                    rawBytes = rawHit.Bytes;
                    rawMime = rawHit.MimeType;
                }
                else
                {
                    var fetched = await FetchRemoteImageAsync(entry.Target).ConfigureAwait(false);
                    if (fetched == null) return Tuple.Create(false, (byte[])null, (string)null);
                    rawBytes = fetched.Item1;
                    rawMime = fetched.Item2;
                    // Avoid polluting the bounded 64 MB LRU cache with huge unscaled remote originals when downsampling is requested
                    if (maxDim <= 0 || !CanGdiResize(rawMime) || rawBytes.Length <= MaxRemoteRawCacheBytes)
                    {
                        PutCache(rawKey, rawBytes, rawMime, isRemote: true);
                    }
                }
            }

            if (rawBytes == null || rawBytes.Length == 0) return Tuple.Create(false, (byte[])null, (string)null);

            // Optional on-the-fly downsampling for raster formats supported by GDI+ (JPEG/PNG/BMP/GIF)
            byte[] finalBytes = rawBytes;
            string finalMime = rawMime;
            if (maxDim > 0 && CanGdiResize(rawMime))
            {
                byte[] resized;
                string resizedMime;
                if (TryDownsampleImage(rawBytes, rawMime, maxDim, out resized, out resizedMime))
                {
                    finalBytes = resized;
                    finalMime = resizedMime;
                }
            }

            PutCache(cacheKey, finalBytes, finalMime, isRemote: entry.Kind == "remote");
            return Tuple.Create(true, finalBytes, finalMime);
        }

        private static async Task<Tuple<byte[], string>> FetchRemoteImageAsync(string url)
        {
            using (var resp = await SharedHttp.Value.GetAsync(url, HttpCompletionOption.ResponseHeadersRead).ConfigureAwait(false))
            {
                if (!resp.IsSuccessStatusCode) return null;
                if (resp.Content.Headers.ContentLength.HasValue && resp.Content.Headers.ContentLength.Value > MaxRemoteBytes)
                    return null;

                string ct = resp.Content.Headers.ContentType != null ? (resp.Content.Headers.ContentType.MediaType ?? "") : "";
                using (var stream = await resp.Content.ReadAsStreamAsync().ConfigureAwait(false))
                using (var ms = new MemoryStream())
                {
                    byte[] buf = new byte[32768];
                    int read;
                    long total = 0;
                    while ((read = await stream.ReadAsync(buf, 0, buf.Length).ConfigureAwait(false)) > 0)
                    {
                        total += read;
                        if (total > MaxRemoteBytes) return null;
                        ms.Write(buf, 0, read);
                    }
                    byte[] bytes = ms.ToArray();
                    if (bytes.Length == 0) return null;

                    string detectedMime = DetectMimeFromMagic(bytes);
                    if (string.IsNullOrEmpty(detectedMime))
                    {
                        if (!ct.StartsWith("image/", StringComparison.OrdinalIgnoreCase)) return null;
                        detectedMime = ct;
                    }
                    return Tuple.Create(bytes, detectedMime);
                }
            }
        }

        private static bool CanGdiResize(string mime)
        {
            if (string.IsNullOrEmpty(mime)) return false;
            return string.Equals(mime, "image/jpeg", StringComparison.OrdinalIgnoreCase) ||
                   string.Equals(mime, "image/png", StringComparison.OrdinalIgnoreCase) ||
                   string.Equals(mime, "image/bmp", StringComparison.OrdinalIgnoreCase) ||
                   string.Equals(mime, "image/gif", StringComparison.OrdinalIgnoreCase);
        }

        private static bool TryDownsampleImage(byte[] rawBytes, string rawMime, int maxDim, out byte[] outBytes, out string outMime)
        {
            outBytes = null;
            outMime = rawMime;
            try
            {
                using (var inMs = new MemoryStream(rawBytes, writable: false))
                using (var src = Image.FromStream(inMs, useEmbeddedColorManagement: false, validateImageData: false))
                {
                    int w = src.Width;
                    int h = src.Height;
                    if (w <= 0 || h <= 0 || (w <= maxDim && h <= maxDim))
                    {
                        return false;
                    }

                    double scale = (double)maxDim / Math.Max(w, h);
                    int nw = Math.Max(1, (int)Math.Round(w * scale));
                    int nh = Math.Max(1, (int)Math.Round(h * scale));

                    bool keepAlpha = string.Equals(rawMime, "image/png", StringComparison.OrdinalIgnoreCase) ||
                                     string.Equals(rawMime, "image/gif", StringComparison.OrdinalIgnoreCase);

                    using (var dst = new Bitmap(nw, nh, keepAlpha ? PixelFormat.Format32bppArgb : PixelFormat.Format24bppRgb))
                    {
                        using (var g = Graphics.FromImage(dst))
                        {
                            if (!keepAlpha) g.Clear(Color.White);
                            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                            g.SmoothingMode = SmoothingMode.HighQuality;
                            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                            g.CompositingQuality = CompositingQuality.HighQuality;
                            g.DrawImage(src, new Rectangle(0, 0, nw, nh), new Rectangle(0, 0, w, h), GraphicsUnit.Pixel);
                        }
                        using (var outMs = new MemoryStream())
                        {
                            if (keepAlpha || JpegCodec.Value == null)
                            {
                                dst.Save(outMs, ImageFormat.Png);
                                outMime = "image/png";
                            }
                            else
                            {
                                using (var ep = new EncoderParameters(1))
                                {
                                    ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 90L);
                                    dst.Save(outMs, JpegCodec.Value, ep);
                                }
                                outMime = "image/jpeg";
                            }
                            outBytes = outMs.ToArray();
                            return outBytes.Length > 0;
                        }
                    }
                }
            }
            catch
            {
                return false;
            }
        }

        private static string TryLocateLocalImage(string path, string baseDir, string[] fallbackDirs, string defaultExt)
        {
            var candidates = new List<string>(8);
            bool rooted = false;
            try { rooted = Path.IsPathRooted(path); } catch { return null; }

            if (rooted)
            {
                candidates.Add(path);
            }
            else
            {
                if (!string.IsNullOrWhiteSpace(baseDir))
                {
                    TryAddCombined(candidates, baseDir.Trim(), path);
                }
                if (fallbackDirs != null)
                {
                    for (int i = 0; i < fallbackDirs.Length; i++)
                    {
                        if (!string.IsNullOrWhiteSpace(fallbackDirs[i]))
                        {
                            TryAddCombined(candidates, fallbackDirs[i].Trim(), path);
                        }
                    }
                }
            }

            string extMode = (defaultExt ?? "").Trim().ToLowerInvariant();
            for (int i = 0; i < candidates.Count; i++)
            {
                string cand = candidates[i];
                string found = ProbeSingleCandidate(cand, extMode);
                if (!string.IsNullOrEmpty(found)) return found;
            }
            return null;
        }

        private static void TryAddCombined(List<string> list, string dir, string rel)
        {
            try
            {
                string combined = Path.GetFullPath(Path.Combine(dir, rel));
                if (!list.Contains(combined)) list.Add(combined);
            }
            catch { }
        }

        private static string ProbeSingleCandidate(string cand, string extMode)
        {
            try
            {
                string ext = Path.GetExtension(cand);
                if (!string.IsNullOrEmpty(ext) && AllowedExts.Contains(ext) && File.Exists(cand))
                {
                    return Path.GetFullPath(cand);
                }
                if (extMode == "auto")
                {
                    for (int i = 0; i < AutoProbeExts.Length; i++)
                    {
                        string p = cand + AutoProbeExts[i];
                        if (File.Exists(p)) return Path.GetFullPath(p);
                    }
                }
                else if (!string.IsNullOrEmpty(extMode))
                {
                    string normalizedExt = extMode.StartsWith(".") ? extMode : ("." + extMode);
                    if (AllowedExts.Contains(normalizedExt))
                    {
                        string p = cand + normalizedExt;
                        if (File.Exists(p)) return Path.GetFullPath(p);
                    }
                }
            }
            catch { }
            return null;
        }

        private static string RegisterToken(string kind, string target, string mimeType)
        {
            string token = ComputeToken(kind + "|" + target);
            lock (TokenLock)
            {
                MediaTokenEntry existing;
                if (TokenMap.TryGetValue(token, out existing))
                {
                    TokenOrder.Remove(existing.LruNode);
                    existing.LruNode = TokenOrder.AddFirst(token);
                    if (!string.IsNullOrEmpty(mimeType)) existing.MimeType = mimeType;
                    return token;
                }
                while (TokenMap.Count >= MaxTokens && TokenOrder.Last != null)
                {
                    string oldest = TokenOrder.Last.Value;
                    TokenOrder.RemoveLast();
                    TokenMap.Remove(oldest);
                }
                var node = TokenOrder.AddFirst(token);
                TokenMap[token] = new MediaTokenEntry
                {
                    Token = token,
                    Kind = kind,
                    Target = target,
                    MimeType = mimeType,
                    LruNode = node
                };
                return token;
            }
        }

        private static MediaTokenEntry LookupToken(string token)
        {
            if (string.IsNullOrEmpty(token)) return null;
            lock (TokenLock)
            {
                MediaTokenEntry entry;
                if (!TokenMap.TryGetValue(token, out entry)) return null;
                TokenOrder.Remove(entry.LruNode);
                entry.LruNode = TokenOrder.AddFirst(token);
                return entry;
            }
        }

        private static CacheEntry TryGetCache(string key)
        {
            lock (CacheLock)
            {
                CacheEntry entry;
                if (!CacheMap.TryGetValue(key, out entry)) return null;
                if (entry.IsRemote && (DateTime.UtcNow - entry.CachedUtc) > RemoteCacheTtl)
                {
                    CacheOrder.Remove(entry.LruNode);
                    CacheMap.Remove(key);
                    _cacheBytes -= entry.Bytes.Length;
                    return null;
                }
                CacheOrder.Remove(entry.LruNode);
                entry.LruNode = CacheOrder.AddFirst(key);
                return entry;
            }
        }

        private static void PutCache(string key, byte[] bytes, string mimeType, bool isRemote)
        {
            if (bytes == null || bytes.Length == 0 || bytes.Length > MaxCacheBytes / 2) return;
            lock (CacheLock)
            {
                CacheEntry existing;
                if (CacheMap.TryGetValue(key, out existing))
                {
                    _cacheBytes -= existing.Bytes.Length;
                    CacheOrder.Remove(existing.LruNode);
                    CacheMap.Remove(key);
                }
                while ((CacheMap.Count >= MaxCacheEntries || _cacheBytes + bytes.Length > MaxCacheBytes) && CacheOrder.Last != null)
                {
                    string oldestKey = CacheOrder.Last.Value;
                    CacheOrder.RemoveLast();
                    CacheEntry oldEntry;
                    if (CacheMap.TryGetValue(oldestKey, out oldEntry))
                    {
                        _cacheBytes -= oldEntry.Bytes.Length;
                        CacheMap.Remove(oldestKey);
                    }
                }
                var node = CacheOrder.AddFirst(key);
                CacheMap[key] = new CacheEntry
                {
                    Key = key,
                    Bytes = bytes,
                    MimeType = mimeType,
                    CachedUtc = DateTime.UtcNow,
                    IsRemote = isRemote,
                    LruNode = node
                };
                _cacheBytes += bytes.Length;
            }
        }

        private static string BuildProxyUrl(string token, int maxDim, long mtimeMs)
        {
            var sb = new StringBuilder();
            sb.Append("https://").Append(GeneratedAppManifest.VirtualHost).Append(RoutePrefix).Append(token);
            bool hasQ = false;
            if (maxDim > 0)
            {
                sb.Append("?maxDim=").Append(maxDim.ToString(CultureInfo.InvariantCulture));
                hasQ = true;
            }
            if (mtimeMs > 0)
            {
                sb.Append(hasQ ? "&v=" : "?v=").Append(mtimeMs.ToString(CultureInfo.InvariantCulture));
            }
            return sb.ToString();
        }

        private static string ComputeToken(string input)
        {
            using (var sha = SHA256.Create())
            {
                byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(input));
                var sb = new StringBuilder(24);
                for (int i = 0; i < 12; i++) sb.Append(hash[i].ToString("x2"));
                return sb.ToString();
            }
        }

        private static int ParseQueryInt(string query, string key, int fallback)
        {
            if (string.IsNullOrEmpty(query)) return fallback;
            string q = query.TrimStart('?');
            string[] parts = q.Split('&');
            for (int i = 0; i < parts.Length; i++)
            {
                int eq = parts[i].IndexOf('=');
                if (eq <= 0) continue;
                if (string.Equals(parts[i].Substring(0, eq), key, StringComparison.OrdinalIgnoreCase))
                {
                    int v;
                    if (int.TryParse(parts[i].Substring(eq + 1), NumberStyles.Integer, CultureInfo.InvariantCulture, out v))
                        return v;
                }
            }
            return fallback;
        }

        private static string GuessMimeFromExtension(string ext)
        {
            if (string.IsNullOrEmpty(ext)) return "image/jpeg";
            switch (ext.ToLowerInvariant())
            {
                case ".png": return "image/png";
                case ".jpg":
                case ".jpeg": return "image/jpeg";
                case ".webp": return "image/webp";
                case ".gif": return "image/gif";
                case ".bmp": return "image/bmp";
                case ".svg": return "image/svg+xml";
                default: return "image/jpeg";
            }
        }

        private static string DetectMimeFromMagic(byte[] b)
        {
            if (b == null || b.Length < 4) return null;
            if (b[0] == 0x89 && b[1] == 0x50 && b[2] == 0x4E && b[3] == 0x47) return "image/png";
            if (b[0] == 0xFF && b[1] == 0xD8 && b[2] == 0xFF) return "image/jpeg";
            if (b[0] == 0x47 && b[1] == 0x49 && b[2] == 0x46 && b[3] == 0x38) return "image/gif";
            if (b[0] == 0x42 && b[1] == 0x4D) return "image/bmp";
            if (b.Length >= 12 && b[0] == 0x52 && b[1] == 0x49 && b[2] == 0x46 && b[3] == 0x46 &&
                b[8] == 0x57 && b[9] == 0x45 && b[10] == 0x42 && b[11] == 0x50) return "image/webp";
            int headLen = Math.Min(b.Length, 256);
            string head = Encoding.UTF8.GetString(b, 0, headLen).TrimStart();
            if (head.StartsWith("<svg", StringComparison.OrdinalIgnoreCase) ||
                (head.StartsWith("<?xml", StringComparison.OrdinalIgnoreCase) && head.IndexOf("<svg", StringComparison.OrdinalIgnoreCase) >= 0))
                return "image/svg+xml";
            return null;
        }

        private static string BuildOkHeaders(string mimeType, int contentLength)
        {
            return "Content-Type: " + (string.IsNullOrEmpty(mimeType) ? "application/octet-stream" : mimeType) +
                   "\r\nContent-Length: " + contentLength.ToString(CultureInfo.InvariantCulture) +
                   "\r\nCache-Control: private, max-age=120" +
                   "\r\nAccess-Control-Allow-Origin: *" +
                   "\r\nX-Content-Type-Options: nosniff";
        }

        private static string BuildErrorHeaders()
        {
            return "Content-Type: text/plain; charset=utf-8\r\nCache-Control: no-cache\r\nAccess-Control-Allow-Origin: *";
        }
    }
}
