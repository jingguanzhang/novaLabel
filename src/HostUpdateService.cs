using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Xml;

namespace WebView2FastTemplate
{
    // Application-neutral update feed. The host never downloads or executes an update.
#pragma warning disable 0649 // Fields are populated by DataContractJsonSerializer.
    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    internal sealed class HostUpdateFeed
    {
        [DataMember(Name="latestVersion")] public string LatestVersion;
        [DataMember(Name="downloadUrl")] public string DownloadUrl;
        [DataMember(Name="releaseNotes")] public string ReleaseNotes;
    }
#pragma warning restore 0649

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    internal sealed class HostUpdateNotice
    {
        [DataMember(Name="type")] public string Type = "app_update_available";
        [DataMember(Name="currentVersion")] public string CurrentVersion;
        [DataMember(Name="latestVersion")] public string LatestVersion;
        [DataMember(Name="downloadUrl")] public string DownloadUrl;
        [DataMember(Name="releaseNotes")] public string ReleaseNotes;
    }

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    internal sealed class HostUpdateCheckResult
    {
        [DataMember(Name="ok")] public bool Ok = true;
        [DataMember(Name="configured")] public bool Configured;
        [DataMember(Name="hasUpdate")] public bool HasUpdate;
        [DataMember(Name="currentVersion")] public string CurrentVersion = "";
        [DataMember(Name="latestVersion")] public string LatestVersion = "";
        [DataMember(Name="downloadUrl")] public string DownloadUrl = "";
        [DataMember(Name="releaseNotes")] public string ReleaseNotes = "";
        [DataMember(Name="error", EmitDefaultValue = false)] public string Error;
    }

    internal static class HostUpdateService
    {
        internal const int MaxResponseBytes = 65536;
        internal const int MaxNotesChars = 4000;
        internal static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(10);

        internal static bool TryHttpUrl(string value, bool isEndpoint, out Uri uri)
        {
            uri = null;
            value = (value ?? "").Trim();
            if (value.Length == 0 || value.Length > 2048 || !Uri.TryCreate(value, UriKind.Absolute, out uri))
                return false;
            return (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps) &&
                !string.IsNullOrEmpty(uri.Host) && string.IsNullOrEmpty(uri.UserInfo) &&
                (!isEndpoint || string.IsNullOrEmpty(uri.Fragment));
        }

        // Version ordering is numeric, with missing trailing segments treated as zero.
        internal static bool TryVersion(string value, out Version version)
        {
            version = null;
            if (string.IsNullOrEmpty(value) || value.Length > 32) return false;
            string[] parts = value.Split('.');
            if (parts.Length < 1 || parts.Length > 4) return false;
            int[] nums = new int[4];
            for (int i = 0; i < parts.Length; i++)
            {
                if (parts[i].Length == 0) return false;
                foreach (char c in parts[i]) if (c < '0' || c > '9') return false;
                if (!int.TryParse(parts[i], NumberStyles.None, CultureInfo.InvariantCulture, out nums[i]) || nums[i] > 65534)
                    return false;
            }
            version = new Version(nums[0], nums[1], nums[2], nums[3]);
            return true;
        }

        internal static HostUpdateNotice Parse(byte[] data, string currentVersion)
        {
            if (data == null || data.Length == 0 || data.Length > MaxResponseBytes) return null;
            try
            {
                // Strict UTF-8 and standard JSON prevent serializer extensions
                // (such as trailing commas or multiple roots) from being accepted.
                string json = new UTF8Encoding(false, true).GetString(data);
                if (json.Length > 0 && json[0] == '\uFEFF') json = json.Substring(1);
                StrictJsonValidator.Validate(json);
                HostUpdateFeed feed;
                var quotas = new XmlDictionaryReaderQuotas {
                    MaxDepth = 16, MaxStringContentLength = MaxResponseBytes,
                    MaxArrayLength = MaxResponseBytes, MaxBytesPerRead = 4096, MaxNameTableCharCount = MaxResponseBytes
                };
                byte[] cleanBytes = Encoding.UTF8.GetBytes(json);
                if (!HasExpectedFieldTypes(cleanBytes, quotas)) return null;
                using (var reader = JsonReaderWriterFactory.CreateJsonReader(cleanBytes, quotas))
                    feed = (HostUpdateFeed)new DataContractJsonSerializer(typeof(HostUpdateFeed)).ReadObject(reader);
                if (feed == null) return null;
                string latest = (feed.LatestVersion ?? "").Trim();
                Version current, available;
                Uri download;
                if (!TryVersion(currentVersion, out current) || !TryVersion(latest, out available) ||
                    available.CompareTo(current) <= 0 || !TryHttpUrl(feed.DownloadUrl, false, out download))
                    return null;
                string notes = feed.ReleaseNotes ?? "";
                if (notes.Length > MaxNotesChars) notes = notes.Substring(0, MaxNotesChars);
                return new HostUpdateNotice {
                    CurrentVersion = currentVersion, LatestVersion = latest,
                    DownloadUrl = download.AbsoluteUri, ReleaseNotes = notes
                };
            }
            catch (Exception) { return null; }
        }

        // DataContractJsonSerializer coerces numbers to strings and accepts
        // duplicate members. Check the public feed fields before deserializing.
        private static bool HasExpectedFieldTypes(byte[] data, XmlDictionaryReaderQuotas quotas)
        {
            using (var reader = JsonReaderWriterFactory.CreateJsonReader(data, quotas))
            {
                if (reader.MoveToContent() != XmlNodeType.Element || reader.GetAttribute("type") != "object") return false;
                var seen = new HashSet<string>(StringComparer.Ordinal);
                while (reader.Read())
                {
                    if (reader.NodeType != XmlNodeType.Element || reader.Depth != 1) continue;
                    string key = reader.LocalName;
                    if (key != "latestVersion" && key != "downloadUrl" && key != "releaseNotes") continue;
                    if (!seen.Add(key)) return false;
                    string type = reader.GetAttribute("type");
                    if (type != "string" && !(key == "releaseNotes" && type == "null")) return false;
                }
                return seen.Contains("latestVersion");
            }
        }

        internal static async Task<HostUpdateNotice> CheckAsync(
            string endpoint, string appId, string currentVersion, CancellationToken cancellation)
        {
            Uri uri;
            if (!TryHttpUrl(endpoint, true, out uri)) return null;
            // Use the system proxy and TLS configuration, but do not send cookies or
            // automatically follow redirects to a different origin or downgrade TLS.
            try
            {
                using (var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellation))
                using (var handler = new HttpClientHandler {
                    AllowAutoRedirect = false, UseCookies = false,
                    AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate
                })
                using (var client = new HttpClient(handler) { Timeout = Timeout.InfiniteTimeSpan })
                using (var request = new HttpRequestMessage(HttpMethod.Get, uri))
                {
                    timeout.CancelAfter(RequestTimeout);
                    request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
                    request.Headers.CacheControl = new CacheControlHeaderValue { NoCache = true };
                    request.Headers.TryAddWithoutValidation("X-App-Id", appId ?? "");
                    request.Headers.TryAddWithoutValidation("X-App-Version", currentVersion ?? "");
                    using (var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token).ConfigureAwait(false))
                    {
                        if (response.StatusCode != HttpStatusCode.OK || response.Content == null) return null;
                        long? contentLength = response.Content.Headers.ContentLength;
                        if (contentLength.HasValue && contentLength.Value > MaxResponseBytes) return null;
                        using (var input = await response.Content.ReadAsStreamAsync().ConfigureAwait(false))
                        using (var output = new MemoryStream())
                        using (timeout.Token.Register(() => { try { response.Dispose(); } catch { } }))
                        {
                            var buffer = new byte[4096];
                            int count;
                            while ((count = await input.ReadAsync(buffer, 0, buffer.Length, timeout.Token).ConfigureAwait(false)) > 0)
                            {
                                if (output.Length + count > MaxResponseBytes) return null;
                                output.Write(buffer, 0, count);
                            }
                            timeout.Token.ThrowIfCancellationRequested();
                            return Parse(output.ToArray(), currentVersion);
                        }
                    }
                }
            }
            // Offline, timeout, bad JSON and non-200 replies are silent. They must
            // never block startup or affect the packaged application.
            catch (Exception) { return null; }
        }

        internal static async Task<HostUpdateCheckResult> CheckManualAsync(
            string endpoint, string appId, string currentVersion, CancellationToken cancellation)
        {
            string curVer = currentVersion ?? "";
            Uri uri;
            if (!TryHttpUrl(endpoint, true, out uri))
            {
                return new HostUpdateCheckResult { Ok = true, Configured = false, HasUpdate = false, CurrentVersion = curVer };
            }
            try
            {
                using (var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellation))
                using (var handler = new HttpClientHandler {
                    AllowAutoRedirect = false, UseCookies = false,
                    AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate
                })
                using (var client = new HttpClient(handler) { Timeout = Timeout.InfiniteTimeSpan })
                using (var request = new HttpRequestMessage(HttpMethod.Get, uri))
                {
                    timeout.CancelAfter(RequestTimeout);
                    request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
                    request.Headers.CacheControl = new CacheControlHeaderValue { NoCache = true };
                    request.Headers.TryAddWithoutValidation("X-App-Id", appId ?? "");
                    request.Headers.TryAddWithoutValidation("X-App-Version", curVer);
                    using (var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token).ConfigureAwait(false))
                    {
                        if (response.StatusCode != HttpStatusCode.OK || response.Content == null)
                            return new HostUpdateCheckResult { Ok = false, Configured = true, CurrentVersion = curVer, Error = "更新服务响应异常（HTTP " + (int)response.StatusCode + "）" };
                        long? contentLength = response.Content.Headers.ContentLength;
                        if (contentLength.HasValue && contentLength.Value > MaxResponseBytes)
                            return new HostUpdateCheckResult { Ok = false, Configured = true, CurrentVersion = curVer, Error = "更新响应体积超限" };
                        using (var input = await response.Content.ReadAsStreamAsync().ConfigureAwait(false))
                        using (var output = new MemoryStream())
                        using (timeout.Token.Register(() => { try { response.Dispose(); } catch { } }))
                        {
                            var buffer = new byte[4096];
                            int count;
                            while ((count = await input.ReadAsync(buffer, 0, buffer.Length, timeout.Token).ConfigureAwait(false)) > 0)
                            {
                                if (output.Length + count > MaxResponseBytes)
                                    return new HostUpdateCheckResult { Ok = false, Configured = true, CurrentVersion = curVer, Error = "更新响应体积超限" };
                                output.Write(buffer, 0, count);
                            }
                            timeout.Token.ThrowIfCancellationRequested();
                            HostUpdateNotice notice = Parse(output.ToArray(), curVer);
                            if (notice != null)
                            {
                                return new HostUpdateCheckResult {
                                    Ok = true, Configured = true, HasUpdate = true,
                                    CurrentVersion = notice.CurrentVersion ?? curVer,
                                    LatestVersion = notice.LatestVersion ?? "",
                                    DownloadUrl = notice.DownloadUrl ?? "",
                                    ReleaseNotes = notice.ReleaseNotes ?? ""
                                };
                            }
                            return new HostUpdateCheckResult { Ok = true, Configured = true, HasUpdate = false, CurrentVersion = curVer };
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                return new HostUpdateCheckResult { Ok = false, Configured = true, CurrentVersion = curVer, Error = ex.Message };
            }
        }
    }

    // Called from the main WebView's UI thread only. One network attempt per
    // process; navigation before the delay restarts the delay. If navigation
    // occurs during the request, delivery waits for a trusted loaded document.
    internal sealed class HostUpdateCoordinator : IDisposable
    {
        private readonly bool enabled;
        private readonly Func<CancellationToken, Task<HostUpdateNotice>> check;
        private readonly Func<HostUpdateNotice, bool> send;
        private readonly Func<TimeSpan, CancellationToken, Task> delay;
        private readonly TimeSpan wait;
        private readonly CancellationTokenSource lifetime = new CancellationTokenSource();
        private readonly CancellationToken lifetimeToken;
        private CancellationTokenSource pendingDelay;
        private HostUpdateNotice pendingNotice;
        private bool started, ready, delivered, disposed;
        private int generation;

        internal HostUpdateCoordinator(string endpoint, string appId, string version, Func<HostUpdateNotice, bool> send)
            : this(IsEnabled(endpoint), ct => HostUpdateService.CheckAsync(endpoint, appId, version, ct),
                   send, (duration, ct) => Task.Delay(duration, ct), TimeSpan.FromSeconds(5)) { }

        // Injectable timing and transport keep the lifecycle independently testable.
        internal HostUpdateCoordinator(bool enabled, Func<CancellationToken, Task<HostUpdateNotice>> check,
            Func<HostUpdateNotice, bool> send, Func<TimeSpan, CancellationToken, Task> delay, TimeSpan wait)
        {
            this.enabled = enabled; this.check = check; this.send = send; this.delay = delay; this.wait = wait;
            lifetimeToken = lifetime.Token;
        }
        private static bool IsEnabled(string endpoint) { Uri uri; return HostUpdateService.TryHttpUrl(endpoint, true, out uri); }

        internal void NavigationStarting()
        {
            if (disposed) return;
            ready = false; generation++;
            CancelDelay();
        }

        internal void NavigationCompleted(bool successAndTrusted)
        {
            if (disposed) return;
            ready = successAndTrusted;
            if (!ready) { CancelDelay(); return; }
            DeliverIfReady();
            if (!enabled || started) return;
            CancelDelay();
            var cts = CancellationTokenSource.CreateLinkedTokenSource(lifetimeToken);
            pendingDelay = cts;
            DelayAndCheckAsync(generation, cts);
        }

        private async void DelayAndCheckAsync(int expectedGeneration, CancellationTokenSource cts)
        {
            try
            {
                await delay(wait, cts.Token);
                if (disposed || cts.IsCancellationRequested || expectedGeneration != generation || !ready || started) return;
                started = true;
                HostUpdateNotice notice = await check(lifetimeToken);
                if (disposed || lifetimeToken.IsCancellationRequested || notice == null) return;
                pendingNotice = notice;
                DeliverIfReady();
            }
            catch (Exception) { /* Includes cancellation and transient transport errors. */ }
            finally
            {
                if (ReferenceEquals(pendingDelay, cts)) pendingDelay = null;
                cts.Dispose();
            }
        }

        private void DeliverIfReady()
        {
            if (disposed || !ready || delivered || pendingNotice == null) return;
            // Claim delivery before calling out, so a re-entrant navigation
            // cannot deliver the same notice twice.
            delivered = true;
            try
            {
                if (send(pendingNotice)) pendingNotice = null;
                else delivered = false;
            }
            catch (Exception) { delivered = false; /* Retry after a trusted navigation. */ }
        }

        private void CancelDelay()
        {
            var old = pendingDelay; pendingDelay = null;
            if (old != null) { try { old.Cancel(); } catch (ObjectDisposedException) { } }
        }

        public void Dispose()
        {
            if (disposed) return;
            disposed = true; ready = false;
            CancelDelay();
            try { lifetime.Cancel(); } catch (ObjectDisposedException) { }
            lifetime.Dispose(); pendingNotice = null;
        }
    }
}
