using System;
using Microsoft.Web.WebView2.Core;

namespace WebView2FastTemplate
{
    // The packaged application is trusted native code's UI, not a sandbox for
    // arbitrary websites. Only the configured HTTPS/default-port origin gets
    // COM objects, RPC access and injected helpers. Remote child pages can be
    // displayed, but have no native bridge privileges.
    internal static class HostSecurity
    {
        internal static string Origin { get { return "https://" + GeneratedAppManifest.VirtualHost; } }
        internal static bool IsTrusted(string source)
        {
            Uri uri;
            return Uri.TryCreate(source, UriKind.Absolute, out uri) &&
                uri.Scheme == Uri.UriSchemeHttps && uri.IsDefaultPort &&
                string.Equals(uri.Host, GeneratedAppManifest.VirtualHost, StringComparison.OrdinalIgnoreCase) &&
                string.IsNullOrEmpty(uri.UserInfo);
        }
        internal static void Bind(CoreWebView2 core, object bridge)
        {
            core.Settings.AreHostObjectsAllowed = false;
            core.AddHostObjectToScript("bridge", bridge);
            core.NavigationStarting += (s,e) => core.Settings.AreHostObjectsAllowed = IsTrusted(e.Uri);
            // Restore permissions to the actual document after cancelled/failed navigation.
            core.NavigationCompleted += (s,e) => core.Settings.AreHostObjectsAllowed = IsTrusted(core.Source);
        }
        internal static string WrapScript(string script)
        {
            return "if (location.origin === \"" + HostJson.Escape(Origin) + "\") {\n" + script + "\n}";
        }
    }
}
