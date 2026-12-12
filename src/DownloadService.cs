using System;
using System.IO;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace WebView2FastTemplate
{
    internal static class DownloadService
    {
        internal static void HandleDownloadStarting(Form owner, CoreWebView2 core, CoreWebView2DownloadStartingEventArgs e, Action<string> postJson)
        {
            if (owner == null || e == null) return;
            // Hide default WebView2 browser download bar/popup
            e.Handled = true;

            CoreWebView2Deferral deferral = e.GetDeferral();
            CoreWebView2DownloadOperation downloadOp = e.DownloadOperation;
            string initialResultPath = e.ResultFilePath;
            string downloadUri = downloadOp != null ? downloadOp.Uri : "";

            try { owner.BeginInvoke(new Action(() =>
            {
                try
                {
                    string suggestedFileName = ExtractSuggestedFileName(initialResultPath, downloadUri);
                    string initialDir = null;
                    try
                    {
                        if (!string.IsNullOrEmpty(initialResultPath))
                        {
                            initialDir = Path.GetDirectoryName(initialResultPath);
                        }
                    }
                    catch { }

                    if (string.IsNullOrEmpty(initialDir) || !Directory.Exists(initialDir))
                    {
                        string userProfile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
                        string downloadsDir = string.IsNullOrEmpty(userProfile) ? null : Path.Combine(userProfile, "Downloads");
                        initialDir = (!string.IsNullOrEmpty(downloadsDir) && Directory.Exists(downloadsDir))
                            ? downloadsDir
                            : Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                    }

                    using (var sfd = new SaveFileDialog())
                    {
                        sfd.Title = "选择文件保存位置";
                        sfd.FileName = suggestedFileName;
                        sfd.Filter = BuildSaveDialogFilter(suggestedFileName);
                        sfd.InitialDirectory = initialDir;
                        sfd.OverwritePrompt = true;
                        sfd.RestoreDirectory = true;
                        sfd.AddExtension = true;

                        DialogResult dr = sfd.ShowDialog(owner);
                        if (dr == DialogResult.OK && !string.IsNullOrEmpty(sfd.FileName))
                        {
                            string targetPath = Path.GetFullPath(sfd.FileName);
                            if (downloadOp == null) throw new InvalidOperationException("下载操作不可用。");
                            // Never delete a pre-existing user file before the download succeeds.
                            DownloadCommit.Snapshot snapshot = DownloadCommit.Capture(targetPath);
                            string temporaryPath = DownloadCommit.NewTemporaryPath(targetPath);
                            e.ResultFilePath = temporaryPath;
                            e.Cancel = false;

                            AttachDownloadProgressMonitor(downloadOp, owner, temporaryPath, targetPath, snapshot, postJson);
                        }
                        else
                        {
                            e.Cancel = true;
                            PostDownloadEvent(postJson, "canceled", suggestedFileName, "", 0, 0);
                        }
                    }
                }
                catch
                {
                    // Never fall back to an unconfirmed automatic destination.
                    e.Cancel = true;
                    PostDownloadEvent(postJson, "interrupted", "", "", 0, 0);
                }
                finally
                {
                    deferral.Complete();
                }
            })); }
            catch (InvalidOperationException) { e.Cancel=true;deferral.Complete(); }
        }

        private static void AttachDownloadProgressMonitor(CoreWebView2DownloadOperation downloadOp, Form owner,
            string temporaryPath, string targetPath, DownloadCommit.Snapshot snapshot, Action<string> postJson)
        {
            if (downloadOp == null) return;

            string fileName = Path.GetFileName(targetPath);
            int lastNotifyTick = Environment.TickCount - 250;
            bool finished = false;

            PostDownloadEvent(postJson, "started", fileName, targetPath, 0L, (long)(downloadOp.TotalBytesToReceive ?? 0UL));

            downloadOp.BytesReceivedChanged += (s, args) =>
            {
                // Throttle progress updates to at most 4 times/sec (250ms) so fast multi-GB downloads
                // never flood the UI thread or JS message bridge.
                int nowTick = Environment.TickCount;
                if ( unchecked(nowTick - lastNotifyTick) < 250 ) return;
                lastNotifyTick = nowTick;

                long received = downloadOp.BytesReceived;
                long total = (long)(downloadOp.TotalBytesToReceive ?? 0UL);
                PostDownloadEvent(postJson, "inProgress", fileName, targetPath, received, total);
            };

            downloadOp.StateChanged += (s, args) =>
            {
                CoreWebView2DownloadState state = downloadOp.State;
                long received = downloadOp.BytesReceived;
                long total = (long)(downloadOp.TotalBytesToReceive ?? (ulong)Math.Max(0L, received));

                if (finished) return;
                if (state == CoreWebView2DownloadState.Completed)
                {
                    finished = true;
                    // Leave the WebView2 callback before any modal UI. If publishing
                    // fails, keep the completed temporary file for user recovery.
                    Action publish = () =>
                    {
                        try
                        {
                            DownloadCommit.Publish(temporaryPath, targetPath, snapshot);
                            PostDownloadEvent(postJson, "completed", fileName, targetPath, received, total);
                        }
                        catch (Exception ex)
                        {
                            PostDownloadEvent(postJson, "interrupted", fileName, temporaryPath, received, total);
                            try
                            {
                                if (owner != null && !owner.IsDisposed)
                                    MessageBox.Show(owner, "下载已完成，但未能写入目标文件：" + ex.Message +
                                        "\n原文件未被主动删除。下载内容暂存于：\n" + temporaryPath,
                                        "下载保存失败", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                            }
                            catch { }
                        }
                    };
                    try { if (owner == null || owner.IsDisposed) publish(); else owner.BeginInvoke(publish); }
                    catch (InvalidOperationException) { publish(); }
                }
                else if (state == CoreWebView2DownloadState.Interrupted)
                {
                    finished = true;
                    try { if (File.Exists(temporaryPath)) File.Delete(temporaryPath); } catch { }
                    PostDownloadEvent(postJson, "interrupted", fileName, targetPath, received, total);
                }
            };
        }

        private static void PostDownloadEvent(Action<string> postJson, string state, string fileName, string filePath, long bytesReceived, long totalBytes)
        {
            if (postJson == null) return;
            try
            {
                string json = string.Format(
                    System.Globalization.CultureInfo.InvariantCulture,
                    "{{\"type\":\"download\",\"state\":\"{0}\",\"fileName\":\"{1}\",\"filePath\":\"{2}\",\"bytesReceived\":{3},\"totalBytes\":{4}}}",
                    HostJson.Escape(state),
                    HostJson.Escape(fileName),
                    HostJson.Escape(filePath),
                    bytesReceived,
                    totalBytes);
                postJson(json);
            }
            catch { }
        }

        internal static string ExtractSuggestedFileName(string resultFilePath, string uri)
        {
            string name = null;
            if (!string.IsNullOrEmpty(resultFilePath))
            {
                try { name = Path.GetFileName(resultFilePath); } catch { }
            }

            if (string.IsNullOrEmpty(name) && !string.IsNullOrEmpty(uri))
            {
                try
                {
                    int q = uri.IndexOf('?');
                    string cleanUri = q >= 0 ? uri.Substring(0, q) : uri;
                    name = Path.GetFileName(Uri.UnescapeDataString(cleanUri));
                }
                catch { }
            }

            if (string.IsNullOrEmpty(name))
            {
                name = "download.bin";
            }

            char[] invalid = Path.GetInvalidFileNameChars();
            for (int i = 0; i < invalid.Length; i++)
            {
                name = name.Replace(invalid[i], '_');
            }
            return name;
        }

        internal static string BuildSaveDialogFilter(string fileName)
        {
            string ext = "";
            try { ext = Path.GetExtension(fileName); } catch { }

            if (string.IsNullOrEmpty(ext) || ext == ".")
            {
                return "所有文件 (*.*)|*.*";
            }

            string cleanExt = ext.TrimStart('.').ToUpperInvariant();
            return string.Format("{0} 文件 (*{1})|*{1}|所有文件 (*.*)|*.*", cleanExt, ext.ToLowerInvariant());
        }

    }
}
