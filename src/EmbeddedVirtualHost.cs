using System;
using System.IO;
using System.Text;
using Microsoft.Web.WebView2.Core;

namespace WebView2FastTemplate
{
    internal static class EmbeddedVirtualHost
    {
        internal static void Attach(CoreWebView2 core)
        {
            if (core == null) return;
            string filterPattern = "https://" + GeneratedAppManifest.VirtualHost + "/*";
            core.AddWebResourceRequestedFilter(filterPattern, CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += (sender, e) => Serve(sender as CoreWebView2 ?? core, e);
        }

        internal static void Serve(CoreWebView2 core, CoreWebView2WebResourceRequestedEventArgs e)
        {
            if (core == null || e == null || e.Request == null) return;
            string method = e.Request.Method ?? "GET";

            if (string.Equals(method, "OPTIONS", StringComparison.OrdinalIgnoreCase))
            {
                e.Response = core.Environment.CreateWebResourceResponse(
                    Stream.Null,
                    204,
                    "No Content",
                    GeneratedAppManifest.AllowExternalAssetCors
                        ? "Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, HEAD, POST, OPTIONS\r\nAccess-Control-Allow-Headers: *\r\nAccess-Control-Max-Age: 86400"
                        : "");
                return;
            }

            // Serve unembedded external resource directories mounted beside the EXE first.
            if (ExternalAssetHost.TryServe(core, e, method))
            {
                return;
            }

            // Serve authorized dynamic/linked media streams (local files & CORS-safe remote HTTP(S) images).
            if (MediaAssetService.TryServe(core, e, method))
            {
                return;
            }

            // Serve binary file read/upload streams for HostBridge.files (zero-Base64 transfer).
            if (FileHostService.TryServe(core, e, method))
            {
                return;
            }

            bool isDocNavigation = (e.ResourceContext == CoreWebView2WebResourceContext.Document);
            Stream stream;
            EmbeddedResourceSlice slice;

            if (FastResourceHost.TryServe(e.Request.Uri, out stream, out slice, allowSpaFallback: isDocNavigation))
            {
                try
                {
                    if (!string.Equals(method, "HEAD", StringComparison.OrdinalIgnoreCase) && e.Request.Headers != null && e.Request.Headers.Contains("Range"))
                    {
                        string rangeHeader = e.Request.Headers.GetHeader("Range");
                        Stream rangeStream;
                        string rangeHeaders;
                        if (FastResourceHost.TryServeRange(slice, rangeHeader, out rangeStream, out rangeHeaders))
                        {
                            stream.Dispose();
                            e.Response = core.Environment.CreateWebResourceResponse(
                                rangeStream,
                                206,
                                "Partial Content",
                                rangeHeaders);
                            return;
                        }
                    }
                }
                catch { }

                if (string.Equals(method, "HEAD", StringComparison.OrdinalIgnoreCase))
                {
                    stream.Dispose();
                    e.Response = core.Environment.CreateWebResourceResponse(
                        Stream.Null,
                        200,
                        "OK",
                        slice.Headers);
                    return;
                }

                e.Response = core.Environment.CreateWebResourceResponse(
                    stream,
                    200,
                    "OK",
                    slice.Headers);
            }
            else
            {
                e.Response = core.Environment.CreateWebResourceResponse(
                    Stream.Null,
                    404,
                    "Not Found",
                    "Content-Type: text/plain; charset=utf-8\r\nCache-Control: no-cache" +
                    (GeneratedAppManifest.AllowExternalAssetCors ? "\r\nAccess-Control-Allow-Origin: *" : ""));
            }
        }
    }

}
