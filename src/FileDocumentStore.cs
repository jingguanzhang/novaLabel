using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Security.Cryptography;
using System.Text;

namespace WebView2FastTemplate
{
    // Generic binary container. Application identifiers/schema belong to wwwroot,
    // not this host. Compression is NOT encryption. No BinaryFormatter is used.
    internal static class FileDocumentStore
    {
        internal const int MaxBytes = 32 * 1024 * 1024;
        private static readonly byte[] Magic = Encoding.ASCII.GetBytes("WVPROJ1\0");
        internal static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
        internal static string Hash(byte[] bytes)
        {
            using (var sha = SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
        }
        internal static byte[] Encode(byte[] data, string format)
        {
            if (data == null || data.Length > MaxBytes) throw new InvalidDataException("文件内容超过 32 MiB 限制。");
            byte[] type = Utf8.GetBytes(format ?? "");
            if (type.Length == 0 || type.Length > 128) throw new InvalidDataException("需要 1–128 字节的应用格式标识。");
            byte[] compressed;
            using (var memory = new MemoryStream())
            {
                using (var gzip = new GZipStream(memory, CompressionMode.Compress, true)) gzip.Write(data, 0, data.Length);
                compressed = memory.ToArray();
                Transform(compressed);
            }
            using (var memory = new MemoryStream())
            using (var writer = new BinaryWriter(memory, Utf8))
            using (var sha = SHA256.Create())
            {
                writer.Write(Magic); writer.Write(1); writer.Write(type.Length); writer.Write(type);
                writer.Write(data.Length); writer.Write(compressed.Length); writer.Write(sha.ComputeHash(data));
                writer.Write(compressed); writer.Flush(); return memory.ToArray();
            }
        }
        internal static byte[] Decode(byte[] bytes, string expectedFormat)
        {
            if (bytes == null || bytes.Length > MaxBytes + 65536) throw new InvalidDataException("文件过大。");
            using (var input = new MemoryStream(bytes, false))
            using (var reader = new BinaryReader(input, Utf8))
            {
                if (!reader.ReadBytes(8).SequenceEqual(Magic)) throw new InvalidDataException("不是有效的二进制容器文件。");
                if (reader.ReadInt32() != 1) throw new InvalidDataException("不支持此容器版本，请更新程序。");
                int length = reader.ReadInt32();
                if (length < 1 || length > 128) throw new InvalidDataException("文件格式标识损坏。");
                if (Utf8.GetString(reader.ReadBytes(length)) != expectedFormat) throw new InvalidDataException("此文件不属于当前应用。");
                int rawLength = reader.ReadInt32(), compressedLength = reader.ReadInt32();
                if (rawLength < 0 || rawLength > MaxBytes || compressedLength < 0 || compressedLength > MaxBytes + 32768)
                    throw new InvalidDataException("文件长度超限或损坏。");
                byte[] digest = reader.ReadBytes(32);
                if (digest.Length != 32 || input.Length - input.Position != compressedLength) throw new InvalidDataException("文件截断或存在多余数据。");
                byte[] payload = reader.ReadBytes(compressedLength); Transform(payload);
                using (var compressed = new MemoryStream(payload, false))
                using (var gzip = new GZipStream(compressed, CompressionMode.Decompress))
                using (var output = new MemoryStream())
                {
                    byte[] block = new byte[65536]; int n;
                    while ((n = gzip.Read(block, 0, block.Length)) > 0)
                    {
                        if (output.Length + n > rawLength) throw new InvalidDataException("解压长度超过文件声明。");
                        output.Write(block, 0, n);
                    }
                    byte[] data = output.ToArray();
                    using (var sha = SHA256.Create())
                        if (data.Length != rawLength || !sha.ComputeHash(data).SequenceEqual(digest)) throw new InvalidDataException("文件完整性校验失败。");
                    return data;
                }
            }
        }
        // Reversible byte masking prevents a stored (uncompressed) GZip block
        // exposing text in tiny/high-entropy documents. This is NOT encryption.
        private static void Transform(byte[] bytes) { for(int i=0;i<bytes.Length;i++)bytes[i]^=(byte)(0xA5+i*31); }
        internal static byte[] Read(string path)
        {
            using (var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                if (file.Length > MaxBytes + 65536) throw new IOException("文件超过读取限制。");
                var data = new byte[(int)file.Length]; int done = 0, n;
                while (done < data.Length && (n = file.Read(data, done, data.Length - done)) > 0) done += n;
                if (done != data.Length) throw new EndOfStreamException();
                return data;
            }
        }
        internal static string Revision(string path) { return File.Exists(path) ? Hash(Read(path)) : ""; }
        internal static void AtomicWrite(string path, byte[] bytes, string expectedRevision)
        {
            if (bytes == null || bytes.Length > MaxBytes + 65536) throw new IOException("文件超过写入限制。");
            path = Path.GetFullPath(path);
            if (Revision(path) != (expectedRevision ?? "")) throw new IOException("文件已被外部修改、移动或删除。未覆盖原文件，请重新打开或另存为。");
            string temp = Path.Combine(Path.GetDirectoryName(path), ".wv-save-" + Guid.NewGuid().ToString("N") + ".tmp");
            try
            {
                using (var file = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None, 65536, FileOptions.WriteThrough))
                { file.Write(bytes, 0, bytes.Length); file.Flush(true); }
                if (Revision(path) != (expectedRevision ?? "")) throw new IOException("保存期间原文件已改变，请另存为。");
                if (File.Exists(path)) File.Replace(temp, path, null);
                else File.Move(temp, path);
            }
            finally { try { if (File.Exists(temp)) File.Delete(temp); } catch { } }
        }
    }
}
