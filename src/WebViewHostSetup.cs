using System;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace WebView2FastTemplate
{
    internal static class WebViewHostSetup
    {
        private static string _bridgeJs;

        internal static void ApplySettings(CoreWebView2 core)
        {
            bool disableDev = GeneratedAppManifest.DisableDevMode;
            CoreWebView2Settings settings = core.Settings;
            settings.AreDefaultContextMenusEnabled = !disableDev && GeneratedAppManifest.EnableContextMenu;
            settings.AreDevToolsEnabled = !disableDev && GeneratedAppManifest.EnableDevTools;
            settings.IsStatusBarEnabled = !disableDev && GeneratedAppManifest.EnableStatusBar;
            settings.IsZoomControlEnabled = !disableDev && GeneratedAppManifest.EnableZoomControl;
            settings.IsPinchZoomEnabled = !disableDev && GeneratedAppManifest.EnableZoomControl;
            settings.AreBrowserAcceleratorKeysEnabled = !disableDev;
            settings.IsSwipeNavigationEnabled = !disableDev;
            settings.IsBuiltInErrorPageEnabled = !disableDev;
            settings.IsGeneralAutofillEnabled = false;
            settings.IsPasswordAutosaveEnabled = false;
            settings.IsWebMessageEnabled = true;
            settings.AreHostObjectsAllowed = false;

            // Auto-allow all browser permissions (LocalFonts, ClipboardRead, FileReadWrite, etc.)
            // for our own trusted local virtual host so desktop users never see web permission prompts.
            core.PermissionRequested -= OnPermissionRequested;
            core.PermissionRequested += OnPermissionRequested;
            core.FrameCreated -= OnFrameCreated;
            core.FrameCreated += OnFrameCreated;
        }

        private static void OnPermissionRequested(object sender, CoreWebView2PermissionRequestedEventArgs e)
        {
            if (e == null) return;
            if (HostSecurity.IsTrusted(e.Uri))
            {
                e.State = CoreWebView2PermissionState.Allow;
                try { e.Handled = true; } catch { }
                try { e.SavesInProfile = true; } catch { }
            }
        }

        private static void OnFrameCreated(object sender, CoreWebView2FrameCreatedEventArgs e)
        {
            try
            {
                if (e != null && e.Frame != null)
                {
                    e.Frame.PermissionRequested += OnPermissionRequested;
                }
            }
            catch { }
        }

        internal static async Task PreGrantTrustedPermissionsAsync(CoreWebView2 core)
        {
            if (core == null) return;
            CoreWebView2Profile profile = null;
            try { profile = core.Profile; } catch { return; }
            if (profile == null) return;

            string origin = "https://" + GeneratedAppManifest.VirtualHost;
            CoreWebView2PermissionKind[] kinds = new CoreWebView2PermissionKind[]
            {
                CoreWebView2PermissionKind.LocalFonts,
                CoreWebView2PermissionKind.ClipboardRead,
                CoreWebView2PermissionKind.FileReadWrite,
                CoreWebView2PermissionKind.MultipleAutomaticDownloads,
                CoreWebView2PermissionKind.Autoplay,
                CoreWebView2PermissionKind.Notifications,
                CoreWebView2PermissionKind.PersistentStorage,
                CoreWebView2PermissionKind.WindowManagement,
                CoreWebView2PermissionKind.Microphone,
                CoreWebView2PermissionKind.Camera,
                CoreWebView2PermissionKind.Geolocation,
                CoreWebView2PermissionKind.OtherSensors
            };
            for (int i = 0; i < kinds.Length; i++)
            {
                try
                {
                    await profile.SetPermissionStateAsync(kinds[i], origin, CoreWebView2PermissionState.Allow);
                }
                catch { }
            }
        }

        internal static async Task InstallHostBridgeAsync(CoreWebView2 core, bool includeDevGuard)
        {
            if (core == null) return;
            await PreGrantTrustedPermissionsAsync(core);
            if (includeDevGuard && GeneratedAppManifest.DisableDevMode)
            {
                try { await core.AddScriptToExecuteOnDocumentCreatedAsync(MainForm.DisableDevModeGuardScript); }
                catch { }
            }
            // A missing/injectable bridge is a setup error, not a partially working app.
            string js = BridgeScript();
            await core.AddScriptToExecuteOnDocumentCreatedAsync(HostSecurity.WrapScript(js));
        }

        internal static void MapLocalAssets(CoreWebView2 core)
        {
            try
            {
                string localDiskAssets = Path.Combine(NativeLoader.AppDataRoot, "LocalAssets");
                Directory.CreateDirectory(localDiskAssets);
                core.SetVirtualHostNameToFolderMapping(
                    "local." + GeneratedAppManifest.VirtualHost,
                    localDiskAssets,
                    CoreWebView2HostResourceAccessKind.Allow);
            }
            catch { }
        }

        // Old releases used immutable URLs. Clear the browser's HTTP disk cache once
        // when packaged resources change, never localStorage/cookies/IndexedDB. The tag
        // is not an application identifier and has no effect on user-data location.
        internal static async Task EnsureAssetCacheFreshAsync(CoreWebView2 core)
        {
            string marker = Path.Combine(NativeLoader.AppDataRoot, "asset-http-cache.tag");
            try
            {
                if (File.Exists(marker) && File.ReadAllText(marker).Trim() == GeneratedAppManifest.AssetCacheTag) return;
                await core.Profile.ClearBrowsingDataAsync(CoreWebView2BrowsingDataKinds.DiskCache);
                Directory.CreateDirectory(Path.GetDirectoryName(marker));
                File.WriteAllText(marker, GeneratedAppManifest.AssetCacheTag, new UTF8Encoding(false));
            }
            catch (Exception ex)
            {
                // Do not delete the WebView profile as a fallback. Retry next launch;
                // older runtimes may not expose Profile.ClearBrowsingDataAsync.
                System.Diagnostics.Debug.WriteLine("HTTP cache migration failed: " + ex.Message);
            }
        }

        private static string BridgeScript()
        {
            if (_bridgeJs != null) return _bridgeJs;
            using (Stream stream = System.Reflection.Assembly.GetExecutingAssembly().GetManifestResourceStream("HostBridge.js"))
            {
                if (stream == null) throw new InvalidOperationException("Embedded HostBridge.js is missing.");
                using (var reader = new StreamReader(stream, Encoding.UTF8)) _bridgeJs = reader.ReadToEnd();
            }
            if (string.IsNullOrWhiteSpace(_bridgeJs)) throw new InvalidOperationException("Embedded HostBridge.js is empty.");
            return _bridgeJs;
        }

    }

    internal sealed class HostWebView : WebView2
    {
        private const int WM_SETFOCUS = 0x0007;
        private const int WM_KILLFOCUS = 0x0008;
        private const int WM_INPUTLANGCHANGE = 0x0051;
        private const int WM_IME_NOTIFY = 0x0282;

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_SETFOCUS)
            {
                DefWndProc(ref m);
                OnGotFocus(EventArgs.Empty);
                return;
            }
            if (m.Msg == WM_KILLFOCUS)
            {
                DefWndProc(ref m);
                OnLostFocus(EventArgs.Empty);
                return;
            }
            if (m.Msg == WM_INPUTLANGCHANGE || m.Msg == WM_IME_NOTIFY)
            {
                DefWndProc(ref m);
                return;
            }
            base.WndProc(ref m);
        }
    }

}
