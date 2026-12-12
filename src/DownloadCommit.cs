using System;
using System.IO;

namespace WebView2FastTemplate
{
    // The WebView2 download stream is staged beside the target, then published
    // only after success. This helper never reads multi-GB downloads into memory.
    internal static class DownloadCommit
    {
        internal struct Snapshot
        {
            internal bool Exists;
            internal long Length;
            internal DateTime LastWriteUtc;
        }

        internal static Snapshot Capture(string targetPath)
        {
            var file = new FileInfo(targetPath);
            if (!file.Exists) return new Snapshot { Exists = false };
            return new Snapshot { Exists = true, Length = file.Length, LastWriteUtc = file.LastWriteTimeUtc };
        }

        internal static string NewTemporaryPath(string targetPath)
        {
            string dir = Path.GetDirectoryName(Path.GetFullPath(targetPath));
            string ext = Path.GetExtension(targetPath);
            return Path.Combine(dir, ".wv-download-" + Guid.NewGuid().ToString("N") + ext);
        }

        internal static void Publish(string temporaryPath, string targetPath, Snapshot expected)
        {
            if (!File.Exists(temporaryPath)) throw new FileNotFoundException("下载临时文件不存在。", temporaryPath);
            Snapshot actual = Capture(targetPath);
            if (expected.Exists != actual.Exists ||
                (actual.Exists && (expected.Length != actual.Length || expected.LastWriteUtc != actual.LastWriteUtc)))
                throw new IOException("目标文件在下载期间已改变，未覆盖原文件。");
            if (actual.Exists) File.Replace(temporaryPath, targetPath, null);
            else File.Move(temporaryPath, targetPath);
        }
    }
}
