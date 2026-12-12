using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Runtime.Serialization;
using System.Text;
using System.Xml;

namespace WebView2FastTemplate
{
    // =====================================================================
    // 通用表格读写服务（宿主原生实现，前端无需 SheetJS）
    //   读取：.xlsx / .xlsm / .xls(BIFF8) / .csv / .tsv / .txt
    //   写入：.xlsx / .csv
    // 读出的单元格一律为"显示文本"（按单元格数字格式格式化，日期按格式输出），
    // 与 Excel 中看到的内容保持一致，供标签数据源直接使用。
    // 纯 .NET Framework 4.8 实现：自带 ZIP 读写（DeflateStream）+ CFB/BIFF8 解析，无第三方依赖。
    // =====================================================================

#pragma warning disable 0649
    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract] internal sealed class TableReadRequest
    {
        [DataMember(Name = "path")] public string path;          // 本地文件路径（优先）
        [DataMember(Name = "content")] public string content;    // 或者：文件内容 base64
        [DataMember(Name = "name")] public string name;          // content 模式下的文件名（用于判断格式）
        [DataMember(Name = "format")] public string format;      // 可选：强制格式 xlsx/xls/csv/tsv
        [DataMember(Name = "encoding")] public string encoding;  // 可选：CSV 编码 auto/utf-8/gbk/...
        [DataMember(Name = "sheets")] public string[] sheets;    // 可选：只读取这些工作表
        [DataMember(Name = "maxRows")] public int maxRows;       // 可选：每表最多读取行数（0 = 不限）
    }
    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract] internal sealed class TablePickRequest
    {
        [DataMember(Name = "title")] public string title;
        [DataMember(Name = "filter")] public string filter;
        [DataMember(Name = "initialDir")] public string initialDir;
        [DataMember(Name = "encoding")] public string encoding;
        [DataMember(Name = "maxRows")] public int maxRows;
    }
    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract] internal sealed class TableSheetData
    {
        [DataMember(Name = "name")] public string name;
        [DataMember(Name = "rows")] public string[][] rows;
    }
    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract] internal sealed class TableWriteRequest
    {
        [DataMember(Name = "path")] public string path;
        [DataMember(Name = "suggestedName")] public string suggestedName;
        [DataMember(Name = "format")] public string format;                // xlsx（默认）/ csv
        [DataMember(Name = "title")] public string title;
        [DataMember(Name = "saveAs")] public bool saveAs;
        [DataMember(Name = "bom")] public bool? bom;                       // CSV 是否写 UTF-8 BOM（缺省 true，Excel 友好）
        [DataMember(Name = "numbersAsNumbers")] public bool numbersAsNumbers; // xlsx：纯数字文本写成数值单元格
        [DataMember(Name = "sheets")] public TableSheetData[] sheets;
    }
    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract] internal sealed class TableStatRequest
    {
        [DataMember(Name = "path")] public string path;
    }
#pragma warning restore 0649

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract] internal sealed class TableReadResult
    {
        [DataMember(Name = "cancelled")] public bool cancelled;
        [DataMember(Name = "path")] public string path;
        [DataMember(Name = "name")] public string name;
        [DataMember(Name = "format")] public string format;
        [DataMember(Name = "bytes")] public long bytes;
        [DataMember(Name = "modifiedUtc")] public string modifiedUtc;
        [DataMember(Name = "sheets")] public TableSheetData[] sheets;
    }
    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract] internal sealed class TableStatResult
    {
        [DataMember(Name = "exists")] public bool exists;
        [DataMember(Name = "path")] public string path;
        [DataMember(Name = "bytes")] public long bytes;
        [DataMember(Name = "modifiedUtc")] public string modifiedUtc;
    }
    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract] internal sealed class TableWriteResult
    {
        [DataMember(Name = "cancelled")] public bool cancelled;
        [DataMember(Name = "path")] public string path;
        [DataMember(Name = "bytes")] public long bytes;
    }

    internal static class TableService
    {
        internal const string DefaultOpenFilter =
            "表格文件 (*.xlsx;*.xlsm;*.xls;*.csv;*.tsv;*.txt)|*.xlsx;*.xlsm;*.xls;*.csv;*.tsv;*.txt|所有文件 (*.*)|*.*";

        // ------------------------------------------------------------------
        // 读取
        // ------------------------------------------------------------------
        internal static TableReadResult Read(TableReadRequest req)
        {
            if (req == null) throw new ArgumentException("缺少读取参数");
            byte[] data;
            string path = null, name, modifiedUtc = null;
            if (!string.IsNullOrWhiteSpace(req.path))
            {
                path = Path.GetFullPath(req.path);
                if (!File.Exists(path)) throw new FileNotFoundException("文件不存在：" + path);
                try { modifiedUtc = File.GetLastWriteTimeUtc(path).ToString("o"); } catch { }
                data = ReadAllBytesShared(path);
                name = Path.GetFileName(path);
            }
            else if (!string.IsNullOrEmpty(req.content))
            {
                string b64 = req.content;
                int comma = b64.IndexOf(',');
                if (b64.StartsWith("data:", StringComparison.OrdinalIgnoreCase) && comma > 0) b64 = b64.Substring(comma + 1);
                data = Convert.FromBase64String(b64);
                name = string.IsNullOrWhiteSpace(req.name) ? "data" : req.name;
            }
            else throw new ArgumentException("必须提供 path 或 content");

            string fmt = DetectFormat(req.format, name, data);
            List<TableSheetData> sheets;
            switch (fmt)
            {
                case "xlsx": sheets = XlsxReader.Read(data, req.sheets, req.maxRows); break;
                case "xls": sheets = XlsReader.Read(data, req.sheets, req.maxRows); break;
                default: sheets = CsvCodec.Read(data, req.encoding, fmt == "tsv" ? '\t' : '\0', req.maxRows); break;
            }
            return new TableReadResult
            {
                path = path,
                name = name,
                format = fmt,
                bytes = data != null ? data.LongLength : 0,
                modifiedUtc = modifiedUtc,
                sheets = sheets.ToArray(),
            };
        }

        internal static TableStatResult Stat(TableStatRequest req)
        {
            if (req == null || string.IsNullOrWhiteSpace(req.path))
                return new TableStatResult { exists = false };
            string path = Path.GetFullPath(req.path);
            var fi = new FileInfo(path);
            if (!fi.Exists)
                return new TableStatResult { exists = false, path = path };
            return new TableStatResult
            {
                exists = true,
                path = path,
                bytes = fi.Length,
                modifiedUtc = fi.LastWriteTimeUtc.ToString("o"),
            };
        }

        private static byte[] ReadAllBytesShared(string path)
        {
            // Excel 打开文件时会加独占写锁，用共享读取避免"文件被占用"
            using (var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            {
                var ms = new MemoryStream(fs.CanSeek ? (int)Math.Min(int.MaxValue, fs.Length) : 0);
                fs.CopyTo(ms);
                return ms.ToArray();
            }
        }

        private static string DetectFormat(string forced, string name, byte[] data)
        {
            if (!string.IsNullOrWhiteSpace(forced)) return forced.Trim().ToLowerInvariant().TrimStart('.');
            if (data.Length >= 4 && data[0] == 0x50 && data[1] == 0x4B && data[2] == 3 && data[3] == 4) return "xlsx";
            if (data.Length >= 8 && data[0] == 0xD0 && data[1] == 0xCF && data[2] == 0x11 && data[3] == 0xE0) return "xls";
            string ext = (Path.GetExtension(name ?? "") ?? "").ToLowerInvariant();
            if (ext == ".tsv" || ext == ".tab") return "tsv";
            return "csv";
        }

        // ------------------------------------------------------------------
        // 写入
        // ------------------------------------------------------------------
        internal static TableWriteResult Write(TableWriteRequest req, string resolvedPath)
        {
            if (req == null || req.sheets == null || req.sheets.Length == 0) throw new ArgumentException("没有可写入的数据");
            string fmt = (req.format ?? "").Trim().ToLowerInvariant().TrimStart('.');
            if (string.IsNullOrEmpty(fmt))
            {
                string ext = (Path.GetExtension(resolvedPath) ?? "").ToLowerInvariant();
                fmt = ext == ".csv" ? "csv" : (ext == ".tsv" ? "tsv" : "xlsx");
            }
            byte[] bytes;
            if (fmt == "csv" || fmt == "tsv") bytes = CsvCodec.Write(req.sheets[0].rows, fmt == "tsv" ? '\t' : ',', req.bom ?? true);
            else bytes = XlsxWriter.Write(req.sheets, req.numbersAsNumbers);

            string dir = Path.GetDirectoryName(resolvedPath);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            string tmp = resolvedPath + ".tmp-" + Guid.NewGuid().ToString("N").Substring(0, 8);
            File.WriteAllBytes(tmp, bytes);
            if (File.Exists(resolvedPath)) File.Replace(tmp, resolvedPath, null, true);
            else File.Move(tmp, resolvedPath);
            return new TableWriteResult { path = resolvedPath, bytes = bytes.LongLength };
        }

        internal static string WriteFilter(string format)
        {
            string f = (format ?? "").ToLowerInvariant();
            if (f == "csv") return "CSV 文件 (*.csv)|*.csv|Excel 工作簿 (*.xlsx)|*.xlsx";
            return "Excel 工作簿 (*.xlsx)|*.xlsx|CSV 文件 (*.csv)|*.csv";
        }
    }

    // =====================================================================
    // 高速 JSON 输出：大表直接拼接 JSON，避免 DataContractJsonSerializer 的反射开销，
    // 并由 HostServices 以原始 JSON 回传（前端只解析一次，不再二次转义/解析）
    // =====================================================================
    internal static class TableJson
    {
        internal static string Serialize(TableReadResult r)
        {
            long est = 256;
            if (r.sheets != null)
                foreach (var sh in r.sheets)
                    if (sh.rows != null)
                        foreach (var row in sh.rows)
                            if (row != null) foreach (var c in row) est += (c == null ? 0 : c.Length) + 3;
            var sb = new StringBuilder((int)Math.Min(int.MaxValue / 4, est + 64));
            sb.Append("{\"ok\":true,\"cancelled\":").Append(r.cancelled ? "true" : "false");
            sb.Append(",\"path\":"); Str(sb, r.path);
            sb.Append(",\"name\":"); Str(sb, r.name);
            sb.Append(",\"format\":"); Str(sb, r.format);
            sb.Append(",\"bytes\":").Append(r.bytes);
            sb.Append(",\"modifiedUtc\":"); Str(sb, r.modifiedUtc);
            sb.Append(",\"sheets\":[");
            if (r.sheets != null)
            {
                for (int i = 0; i < r.sheets.Length; i++)
                {
                    var sh = r.sheets[i];
                    if (i > 0) sb.Append(',');
                    sb.Append("{\"name\":"); Str(sb, sh.name);
                    sb.Append(",\"rows\":[");
                    if (sh.rows != null)
                    {
                        for (int ri = 0; ri < sh.rows.Length; ri++)
                        {
                            if (ri > 0) sb.Append(',');
                            sb.Append('[');
                            var row = sh.rows[ri];
                            if (row != null)
                                for (int ci = 0; ci < row.Length; ci++) { if (ci > 0) sb.Append(','); Str(sb, row[ci] ?? ""); }
                            sb.Append(']');
                        }
                    }
                    sb.Append("]}");
                }
            }
            sb.Append("]}");
            return sb.ToString();
        }

        internal static void Str(StringBuilder sb, string s)
        {
            if (s == null) { sb.Append("null"); return; }
            sb.Append('"');
            int start = 0;
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                string esc = null;
                if (c == '"') esc = "\\\"";
                else if (c == '\\') esc = "\\\\";
                else if (c < 0x20 || c == '\u2028' || c == '\u2029')
                {
                    switch (c)
                    {
                        case '\n': esc = "\\n"; break;
                        case '\r': esc = "\\r"; break;
                        case '\t': esc = "\\t"; break;
                        default: esc = "\\u" + ((int)c).ToString("x4"); break;
                    }
                }
                else if (char.IsSurrogate(c))
                {
                    bool paired = char.IsHighSurrogate(c) ? (i + 1 < s.Length && char.IsLowSurrogate(s[i + 1]))
                                                          : (i > 0 && char.IsHighSurrogate(s[i - 1]));
                    if (!paired) esc = "\\ufffd"; // 孤立代理项会让 JSON 非法，替换掉
                }
                if (esc == null) continue;
                if (i > start) sb.Append(s, start, i - start);
                sb.Append(esc);
                start = i + 1;
            }
            if (start < s.Length) sb.Append(s, start, s.Length - start);
            sb.Append('"');
        }
    }

    // =====================================================================
    // 极简 ZIP（只依赖 System.dll 的 DeflateStream）
    // =====================================================================
    internal static class MiniZip
    {
        internal sealed class Entry
        {
            public string Name;
            public int Method;
            public long CompSize, Size, LocalOffset;
        }

        // 只解析中央目录，条目按需解压（大工作簿里的图片、图表等无关部件完全不解压）
        internal sealed class Archive
        {
            private readonly byte[] zip;
            private readonly Dictionary<string, Entry> entries = new Dictionary<string, Entry>(StringComparer.OrdinalIgnoreCase);
            internal Archive(byte[] zip)
            {
                this.zip = zip;
                int eocd = -1;
                for (int i = zip.Length - 22; i >= Math.Max(0, zip.Length - 65557); i--)
                {
                    if (zip[i] == 0x50 && zip[i + 1] == 0x4B && zip[i + 2] == 5 && zip[i + 3] == 6) { eocd = i; break; }
                }
                if (eocd < 0) throw new InvalidDataException("不是有效的 xlsx 文件（ZIP 目录缺失）");
                int count = U16(zip, eocd + 10);
                long cdOffset = U32(zip, eocd + 16);
                if (count == 0xFFFF || cdOffset == 0xFFFFFFFFL) throw new NotSupportedException("暂不支持 ZIP64 格式的超大 xlsx，请另存为 CSV 后导入");
                int p = (int)cdOffset;
                for (int n = 0; n < count && p + 46 <= zip.Length; n++)
                {
                    if (U32(zip, p) != 0x02014B50) break;
                    int flags = U16(zip, p + 8);
                    var e = new Entry
                    {
                        Method = U16(zip, p + 10),
                        CompSize = U32(zip, p + 20),
                        Size = U32(zip, p + 24),
                        LocalOffset = U32(zip, p + 42)
                    };
                    int nameLen = U16(zip, p + 28), extraLen = U16(zip, p + 30), commentLen = U16(zip, p + 32);
                    Encoding enc = (flags & 0x800) != 0 ? Encoding.UTF8 : Encoding.GetEncoding(437);
                    e.Name = enc.GetString(zip, p + 46, nameLen).Replace('\\', '/').TrimStart('/');
                    p += 46 + nameLen + extraLen + commentLen;
                    if (!e.Name.EndsWith("/")) entries[e.Name] = e;
                }
            }

            internal bool Contains(string name) { return entries.ContainsKey(name); }

            internal byte[] Extract(string name)
            {
                Entry e;
                if (!entries.TryGetValue(name, out e)) return null;
                int lp = (int)e.LocalOffset;
                if (lp + 30 > zip.Length || U32(zip, lp) != 0x04034B50) throw new InvalidDataException("xlsx 文件已损坏：" + name);
                int dataStart = lp + 30 + U16(zip, lp + 26) + U16(zip, lp + 28);
                if (dataStart + e.CompSize > zip.Length) throw new InvalidDataException("xlsx 文件已损坏：" + name);
                if (e.Method == 0)
                {
                    var buf = new byte[e.CompSize];
                    Buffer.BlockCopy(zip, dataStart, buf, 0, (int)e.CompSize);
                    return buf;
                }
                if (e.Method != 8) throw new NotSupportedException("不支持的 ZIP 压缩方式：" + e.Method);
                using (var src = new MemoryStream(zip, dataStart, (int)e.CompSize, false))
                using (var ds = new DeflateStream(src, CompressionMode.Decompress))
                {
                    if (e.Size > 0 && e.Size < int.MaxValue)
                    {
                        // 已知解压大小：直接读入定长数组，避免 MemoryStream 反复扩容拷贝
                        var buf = new byte[e.Size];
                        int off = 0, r;
                        while (off < buf.Length && (r = ds.Read(buf, off, buf.Length - off)) > 0) off += r;
                        if (off == buf.Length) return buf;
                        Array.Resize(ref buf, off);
                        return buf;
                    }
                    using (var dst = new MemoryStream())
                    {
                        ds.CopyTo(dst, 1 << 16);
                        return dst.ToArray();
                    }
                }
            }
        }

        internal static byte[] Write(IList<KeyValuePair<string, byte[]>> entries)
        {
            var ms = new MemoryStream();
            var central = new MemoryStream();
            var w = new BinaryWriter(ms);
            var cw = new BinaryWriter(central);
            ushort dosTime, dosDate;
            DosDateTime(DateTime.Now, out dosTime, out dosDate);
            foreach (var e in entries)
            {
                byte[] name = Encoding.UTF8.GetBytes(e.Key);
                byte[] raw = e.Value;
                uint crc = Crc32(raw);
                byte[] comp;
                using (var cms = new MemoryStream())
                {
                    using (var ds = new DeflateStream(cms, CompressionLevel.Optimal, true)) ds.Write(raw, 0, raw.Length);
                    comp = cms.ToArray();
                }
                long offset = ms.Position;
                w.Write(0x04034B50u); w.Write((ushort)20); w.Write((ushort)0x800); w.Write((ushort)8);
                w.Write(dosTime); w.Write(dosDate); w.Write(crc); w.Write((uint)comp.Length); w.Write((uint)raw.Length);
                w.Write((ushort)name.Length); w.Write((ushort)0); w.Write(name); w.Write(comp);

                cw.Write(0x02014B50u); cw.Write((ushort)20); cw.Write((ushort)20); cw.Write((ushort)0x800); cw.Write((ushort)8);
                cw.Write(dosTime); cw.Write(dosDate); cw.Write(crc); cw.Write((uint)comp.Length); cw.Write((uint)raw.Length);
                cw.Write((ushort)name.Length); cw.Write((ushort)0); cw.Write((ushort)0); cw.Write((ushort)0); cw.Write((ushort)0);
                cw.Write(0u); cw.Write((uint)offset); cw.Write(name);
            }
            cw.Flush();
            long cdStart = ms.Position;
            byte[] cd = central.ToArray();
            w.Write(cd);
            w.Write(0x06054B50u); w.Write((ushort)0); w.Write((ushort)0);
            w.Write((ushort)entries.Count); w.Write((ushort)entries.Count);
            w.Write((uint)cd.Length); w.Write((uint)cdStart); w.Write((ushort)0);
            w.Flush();
            return ms.ToArray();
        }

        private static void DosDateTime(DateTime t, out ushort time, out ushort date)
        {
            time = (ushort)((t.Hour << 11) | (t.Minute << 5) | (t.Second / 2));
            date = (ushort)(((Math.Max(1980, t.Year) - 1980) << 9) | (t.Month << 5) | t.Day);
        }

        private static uint[] _crcTable;
        internal static uint Crc32(byte[] data)
        {
            if (_crcTable == null)
            {
                var t = new uint[256];
                for (uint i = 0; i < 256; i++)
                {
                    uint c = i;
                    for (int k = 0; k < 8; k++) c = (c & 1) != 0 ? 0xEDB88320u ^ (c >> 1) : c >> 1;
                    t[i] = c;
                }
                _crcTable = t;
            }
            uint crc = 0xFFFFFFFFu;
            for (int i = 0; i < data.Length; i++) crc = _crcTable[(crc ^ data[i]) & 0xFF] ^ (crc >> 8);
            return crc ^ 0xFFFFFFFFu;
        }

        internal static int U16(byte[] b, int o) { return b[o] | (b[o + 1] << 8); }
        internal static long U32(byte[] b, int o) { return (uint)(b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)); }
    }

    // =====================================================================
    // 稀疏行收集器：把 (row, col, text) 汇总为紧凑二维数组
    // =====================================================================
    internal sealed class SheetGrid
    {
        // 行号 -> 单元格列表（XML/BIFF 中单元格基本按列递增出现，追加即可；乱序时再排序）
        private sealed class RowCells
        {
            public List<int> Cols = new List<int>(8);
            public List<string> Texts = new List<string>(8);
            public bool Unsorted;
        }
        private readonly Dictionary<int, RowCells> rows = new Dictionary<int, RowCells>();
        private int minCol = int.MaxValue, minRow = int.MaxValue, maxRow = -1;

        internal void Set(int row, int col, string text)
        {
            if (string.IsNullOrEmpty(text) || row < 0 || col < 0) return;
            RowCells r;
            if (!rows.TryGetValue(row, out r)) { r = new RowCells(); rows[row] = r; }
            int n = r.Cols.Count;
            if (n > 0 && r.Cols[n - 1] >= col)
            {
                int idx = r.Cols.IndexOf(col);
                if (idx >= 0) { r.Texts[idx] = text; return; }
                r.Unsorted = true;
            }
            r.Cols.Add(col);
            r.Texts.Add(text);
            if (col < minCol) minCol = col;
            if (row < minRow) minRow = row;
            if (row > maxRow) maxRow = row;
        }

        internal int RowCount { get { return rows.Count; } }

        internal string[][] ToArray(int maxRows)
        {
            if (rows.Count == 0) return new string[0][];
            int span = maxRow - minRow + 1;
            if (maxRows > 0) span = Math.Min(span, maxRows);
            var result = new string[span][];
            var empty = new string[0];
            for (int i = 0; i < span; i++)
            {
                RowCells cells;
                if (!rows.TryGetValue(minRow + i, out cells)) { result[i] = empty; continue; }
                if (cells.Unsorted)
                {
                    var cols = cells.Cols.ToArray();
                    var texts = cells.Texts.ToArray();
                    Array.Sort(cols, texts);
                    cells.Cols = new List<int>(cols);
                    cells.Texts = new List<string>(texts);
                }
                int last = cells.Cols[cells.Cols.Count - 1];
                var arr = new string[last - minCol + 1];
                for (int k = 0; k < arr.Length; k++) arr[k] = "";
                for (int k = 0; k < cells.Cols.Count; k++) arr[cells.Cols[k] - minCol] = cells.Texts[k];
                result[i] = arr;
            }
            return result;
        }
    }

    // =====================================================================
    // XLSX 读取
    // =====================================================================
    internal static class XlsxReader
    {
        internal static List<TableSheetData> Read(byte[] data, string[] onlySheets, int maxRows)
        {
            var zip = new MiniZip.Archive(data);
            string wbPath = "xl/workbook.xml";
            // 兼容非标准包：从 _rels/.rels 找 officeDocument
            byte[] rootRels = zip.Extract("_rels/.rels");
            if (rootRels != null)
            {
                foreach (XmlElement el in ByLocal(LoadXml(rootRels), "Relationship"))
                {
                    if (el.GetAttribute("Type").EndsWith("/officeDocument", StringComparison.Ordinal))
                    {
                        wbPath = NormalizePath(el.GetAttribute("Target").TrimStart('/'));
                        break;
                    }
                }
            }
            byte[] wbBytes = zip.Extract(wbPath);
            if (wbBytes == null) throw new InvalidDataException("xlsx 缺少 workbook.xml（可能不是 Excel 文件或已加密）");
            string wbDir = wbPath.Contains("/") ? wbPath.Substring(0, wbPath.LastIndexOf('/') + 1) : "";
            string wbRelsPath = wbDir + "_rels/" + wbPath.Substring(wbDir.Length) + ".rels";

            // 1. 关系：rId -> (目标路径, 类型)
            var rels = new Dictionary<string, string>(StringComparer.Ordinal);
            string sstPath = wbDir + "sharedStrings.xml", stylesPath = wbDir + "styles.xml";
            byte[] relBytes = zip.Extract(wbRelsPath);
            if (relBytes != null)
            {
                foreach (XmlElement el in ByLocal(LoadXml(relBytes), "Relationship"))
                {
                    string target = el.GetAttribute("Target");
                    target = target.StartsWith("/") ? target.Substring(1) : wbDir + target;
                    target = NormalizePath(target);
                    rels[el.GetAttribute("Id")] = target;
                    string type = el.GetAttribute("Type");
                    if (type.EndsWith("/sharedStrings", StringComparison.Ordinal)) sstPath = target;
                    else if (type.EndsWith("/styles", StringComparison.Ordinal)) stylesPath = target;
                }
            }

            // 2. 工作簿：工作表列表与 1904 日期系统（不依赖命名空间，兼容 Strict OOXML / WPS）
            var wb = LoadXml(wbBytes);
            bool date1904 = false;
            foreach (XmlElement pr in ByLocal(wb, "workbookPr"))
            {
                string v = pr.GetAttribute("date1904");
                date1904 = v == "1" || string.Equals(v, "true", StringComparison.OrdinalIgnoreCase);
            }
            var sheetList = new List<KeyValuePair<string, string>>();
            foreach (XmlElement sh in ByLocal(wb, "sheet"))
            {
                string rid = null;
                foreach (XmlAttribute at in sh.Attributes)
                {
                    if (at.LocalName == "id" && at.NamespaceURI.IndexOf("relationships", StringComparison.OrdinalIgnoreCase) >= 0) { rid = at.Value; break; }
                }
                string target;
                if (rid == null || !rels.TryGetValue(rid, out target)) continue;
                if (target.IndexOf("chartsheets/", StringComparison.OrdinalIgnoreCase) >= 0 || target.IndexOf("dialogsheets/", StringComparison.OrdinalIgnoreCase) >= 0) continue;
                if (!zip.Contains(target)) continue;
                sheetList.Add(new KeyValuePair<string, string>(sh.GetAttribute("name"), target));
            }

            // 3. 共享字符串
            var sst = new List<string>();
            byte[] sstBytes = zip.Extract(sstPath);
            if (sstBytes != null) { ReadSharedStrings(sstBytes, sst); sstBytes = null; }

            // 4. 样式：cellXfs -> numFmtId，自定义 numFmt
            var xfFmt = new List<int>();
            var customFmts = new Dictionary<int, string>();
            byte[] styleBytes = zip.Extract(stylesPath);
            if (styleBytes != null) ReadStyles(styleBytes, xfFmt, customFmts);

            var fmt = new CellFormatter(date1904, customFmts);
            var result = new List<TableSheetData>();
            foreach (var sheet in sheetList)
            {
                if (onlySheets != null && onlySheets.Length > 0 && Array.IndexOf(onlySheets, sheet.Key) < 0) continue;
                byte[] sheetBytes = zip.Extract(sheet.Value); // 逐表解压，解析完即释放
                if (sheetBytes == null) continue;
                var grid = new SheetGrid();
                ReadSheet(sheetBytes, grid, sst, xfFmt, fmt, maxRows);
                result.Add(new TableSheetData { name = sheet.Key, rows = grid.ToArray(maxRows) });
            }
            return result;
        }

        private static IEnumerable<XmlElement> ByLocal(XmlDocument doc, string localName)
        {
            foreach (XmlNode n in doc.GetElementsByTagName("*"))
            {
                var el = n as XmlElement;
                if (el != null && el.LocalName == localName) yield return el;
            }
        }

        // OOXML 用 _xHHHH_ 转义控制字符（如换行 _x000D_）；_x005F_ 是下划线本身的转义
        internal static string DecodeOoxml(string s)
        {
            if (string.IsNullOrEmpty(s) || s.IndexOf("_x", StringComparison.Ordinal) < 0) return s;
            var sb = new StringBuilder(s.Length);
            int i = 0;
            while (i < s.Length)
            {
                if (s[i] == '_' && i + 6 < s.Length && s[i + 1] == 'x' && s[i + 6] == '_' && IsHex(s, i + 2, 4))
                {
                    sb.Append((char)Convert.ToInt32(s.Substring(i + 2, 4), 16));
                    i += 7;
                    continue;
                }
                sb.Append(s[i]);
                i++;
            }
            return sb.ToString();
        }

        private static bool IsHex(string s, int start, int len)
        {
            for (int k = start; k < start + len; k++)
            {
                char c = s[k];
                if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F'))) return false;
            }
            return true;
        }

        private static string NormalizePath(string p)
        {
            var segs = new List<string>();
            foreach (var s in p.Split('/'))
            {
                if (s == "" || s == ".") continue;
                if (s == "..") { if (segs.Count > 0) segs.RemoveAt(segs.Count - 1); continue; }
                segs.Add(s);
            }
            return string.Join("/", segs);
        }

        private static XmlDocument LoadXml(byte[] bytes)
        {
            var doc = new XmlDocument { XmlResolver = null };
            using (var ms = new MemoryStream(bytes))
            using (var xr = XmlReader.Create(ms, SafeSettings())) doc.Load(xr);
            return doc;
        }

        private static XmlReaderSettings SafeSettings()
        {
            return new XmlReaderSettings { DtdProcessing = DtdProcessing.Ignore, XmlResolver = null, IgnoreComments = true, IgnoreWhitespace = false, CheckCharacters = false };
        }

        // 共享字符串：字节级扫描（比 XmlReader 快数倍，十万级字符串表也很快）
        private static void ReadSharedStrings(byte[] b, List<string> sst)
        {
            var x = new XmlScan(b);
            StringBuilder cur = null;
            int phonetic = 0;
            string name; bool isEnd, selfClose; int tagEnd;
            while (x.NextTag(out name, out isEnd, out selfClose, out tagEnd))
            {
                if (!isEnd)
                {
                    if (name == "si") { if (selfClose) sst.Add(""); else cur = new StringBuilder(); }
                    else if (name == "rPh") { if (!selfClose) phonetic++; }
                    else if (name == "t" && !selfClose)
                    {
                        string t = x.ReadTextUntilEnd("t", tagEnd);
                        if (cur != null && phonetic == 0) cur.Append(t);
                    }
                }
                else
                {
                    if (name == "rPh") phonetic--;
                    else if (name == "si" && cur != null) { sst.Add(DecodeOoxml(cur.ToString())); cur = null; }
                }
            }
        }


        private static void ReadStyles(byte[] bytes, List<int> xfFmt, Dictionary<int, string> custom)
        {
            var doc = LoadXml(bytes);
            foreach (XmlElement nf in ByLocal(doc, "numFmt"))
            {
                int id;
                if (int.TryParse(nf.GetAttribute("numFmtId"), out id)) custom[id] = nf.GetAttribute("formatCode");
            }
            foreach (XmlElement cellXfs in ByLocal(doc, "cellXfs"))
            {
                foreach (XmlNode n in cellXfs.ChildNodes)
                {
                    var xf = n as XmlElement;
                    if (xf == null || xf.LocalName != "xf") continue;
                    int id;
                    xfFmt.Add(int.TryParse(xf.GetAttribute("numFmtId"), out id) ? id : 0);
                }
            }
        }

        // 工作表：字节级扫描 <row>/<c>/<v>/<is>，不构建 DOM、不做命名空间解析
        private static void ReadSheet(byte[] bytes, SheetGrid grid, List<string> sst, List<int> xfFmt, CellFormatter fmt, int maxRows)
        {
            var x = new XmlScan(bytes);
            int rowIdx = -1, nextCol = 0;
            string name; bool isEnd, selfClose; int tagEnd;
            while (x.NextTag(out name, out isEnd, out selfClose, out tagEnd))
            {
                if (isEnd) continue;
                if (name == "row")
                {
                    int rr = x.AttrInt("r", -1);
                    rowIdx = rr > 0 ? rr - 1 : rowIdx + 1;
                    nextCol = 0;
                    if (maxRows > 0 && grid.RowCount > maxRows + 1) return;
                    continue;
                }
                if (name != "c") continue;

                int row, col;
                if (!x.AttrCellRef(out row, out col)) { row = rowIdx; col = nextCol; }
                char t = x.AttrCellType();
                int xfIndex = x.AttrInt("s", 0);
                if (row < 0) row = Math.Max(0, rowIdx);
                if (row > rowIdx) rowIdx = row;
                nextCol = col + 1;
                if (selfClose) continue;

                string v = null, inline = null;
                StringBuilder isb = null;
                int ph = 0;
                bool inIs = false;
                string cn; bool cEnd, cSelf; int cTagEnd;
                while (x.NextTag(out cn, out cEnd, out cSelf, out cTagEnd))
                {
                    if (cEnd)
                    {
                        if (cn == "c") break;
                        if (cn == "is") { inIs = false; inline = DecodeOoxml(isb != null ? isb.ToString() : (inline ?? "")); }
                        else if (cn == "rPh") ph--;
                        continue;
                    }
                    if (cSelf) continue;
                    if (cn == "v") v = x.ReadTextUntilEnd("v", cTagEnd);
                    else if (cn == "f") x.SkipUntilEnd("f", cTagEnd);
                    else if (cn == "is") { inIs = true; inline = null; isb = null; }
                    else if (cn == "rPh") ph++;
                    else if (cn == "t" && inIs)
                    {
                        string tt = x.ReadTextUntilEnd("t", cTagEnd);
                        if (ph != 0) continue;
                        // 绝大多数内联串只有一个 <t>，富文本多段时才用 StringBuilder
                        if (inline == null && isb == null) inline = tt;
                        else { if (isb == null) isb = new StringBuilder(inline); isb.Append(tt); }
                    }
                }

                string text;
                switch (t)
                {
                    case 's':
                        int si;
                        text = (v != null && int.TryParse(v, NumberStyles.None, CultureInfo.InvariantCulture, out si) && si >= 0 && si < sst.Count) ? sst[si] : "";
                        break;
                    case 'i': text = inline ?? v ?? ""; break;
                    case 'S': text = DecodeOoxml(v ?? ""); break;
                    case 'b': text = v == "1" ? "TRUE" : "FALSE"; break;
                    case 'e': text = v ?? ""; break;
                    case 'd': text = v ?? ""; break;
                    default:
                        if (v == null) { text = inline ?? ""; break; }
                        double num;
                        if (!double.TryParse(v, NumberStyles.Float, CultureInfo.InvariantCulture, out num)) { text = v; break; }
                        int fmtId = (xfIndex >= 0 && xfIndex < xfFmt.Count) ? xfFmt[xfIndex] : 0;
                        text = fmt.Format(num, fmtId);
                        break;
                }
                grid.Set(row, col, text);
            }
        }
    }

    // =====================================================================
    // 极简 UTF-8 XML 扫描器（仅用于 SpreadsheetML 的固定结构，忽略命名空间前缀）
    // =====================================================================
    internal sealed class XmlScan
    {
        private readonly byte[] b;
        private int pos;
        private int tagStart, tagNameEnd, tagClose; // 当前开始标签的属性区间
        private static readonly Encoding Utf8 = new UTF8Encoding(false, false);

        internal XmlScan(byte[] bytes)
        {
            b = bytes;
            pos = (bytes.Length >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF) ? 3 : 0;
        }

        // 读取下一个元素标签；name 为去掉前缀的本地名
        internal bool NextTag(out string name, out bool isEnd, out bool selfClose, out int tagEnd)
        {
            name = null; isEnd = false; selfClose = false; tagEnd = -1;
            int n = b.Length;
            while (true)
            {
                int lt = Array.IndexOf(b, (byte)'<', pos);
                if (lt < 0 || lt + 1 >= n) { pos = n; return false; }
                int j = lt + 1;
                byte c0 = b[j];
                if (c0 == (byte)'?' ) { pos = Find(b, "?>", j); continue; }
                if (c0 == (byte)'!')
                {
                    if (Starts(b, j, "!--")) { pos = Find(b, "-->", j); continue; }
                    if (Starts(b, j, "![CDATA[")) { pos = Find(b, "]]>", j); continue; }
                    pos = IndexOfTagEnd(j); continue;
                }
                if (c0 == (byte)'/') { isEnd = true; j++; }
                int ns = j;
                while (j < n)
                {
                    byte c = b[j];
                    if (c == (byte)' ' || c == (byte)'>' || c == (byte)'/' || c == (byte)'\t' || c == (byte)'\r' || c == (byte)'\n') break;
                    j++;
                }
                int ne = j;
                for (int k = ne - 1; k >= ns; k--) if (b[k] == (byte)':') { ns = k + 1; break; }
                name = LocalName(ns, ne);
                int gt = IndexOfTagEnd(ne);
                if (gt <= 0) { pos = n; return false; }
                selfClose = !isEnd && b[gt - 1] == (byte)'/';
                tagStart = lt; tagNameEnd = ne; tagClose = gt;
                tagEnd = gt + 1;
                pos = gt + 1;
                return true;
            }
        }

        private int IndexOfTagEnd(int from)
        {
            byte q = 0;
            for (int i = from; i < b.Length; i++)
            {
                byte c = b[i];
                if (q != 0) { if (c == q) q = 0; continue; }
                if (c == (byte)'"' || c == (byte)'\'') { q = c; continue; }
                if (c == (byte)'>') return i;
            }
            return b.Length;
        }

        // 定位当前开始标签上的属性值字节区间（忽略前缀，如 r、t、s）
        internal bool AttrRange(string attr, out int vs, out int ve)
        {
            vs = ve = -1;
            int i = tagNameEnd, end = tagClose;
            while (i < end)
            {
                while (i < end && (b[i] == (byte)' ' || b[i] == (byte)'\t' || b[i] == (byte)'\r' || b[i] == (byte)'\n' || b[i] == (byte)'/')) i++;
                int ks = i;
                while (i < end && b[i] != (byte)'=' && b[i] != (byte)' ') i++;
                int ke = i;
                while (i < end && b[i] != (byte)'"' && b[i] != (byte)'\'') i++;
                if (i >= end) return false;
                byte q = b[i++];
                int s0 = i;
                while (i < end && b[i] != q) i++;
                int e0 = i;
                i++;
                int lks = ks;
                for (int k = ke - 1; k >= ks; k--) if (b[k] == (byte)':') { lks = k + 1; break; }
                if (ke - lks == attr.Length && Starts(b, lks, attr) && (lks == ks || !Starts(b, ks, "xmlns")))
                {
                    vs = s0; ve = e0;
                    return true;
                }
            }
            return false;
        }

        // 非负整数属性（如 s、行号 r），缺失或非法时返回 def
        internal int AttrInt(string attr, int def)
        {
            int vs, ve;
            if (!AttrRange(attr, out vs, out ve) || vs == ve) return def;
            long v = 0;
            for (int i = vs; i < ve; i++)
            {
                int d = b[i] - '0';
                if (d < 0 || d > 9) return def;
                v = v * 10 + d;
                if (v > int.MaxValue) return def;
            }
            return (int)v;
        }

        // 单元格引用 r="AB12" → 0 基行列；无该属性返回 false
        internal bool AttrCellRef(out int row, out int col)
        {
            row = -1; col = -1;
            int vs, ve;
            if (!AttrRange("r", out vs, out ve) || vs == ve) return false;
            int i = vs, c = 0;
            while (i < ve)
            {
                int ch = b[i] | 0x20;
                if (ch < 'a' || ch > 'z') break;
                c = c * 26 + (ch - 'a' + 1);
                i++;
            }
            int r = 0;
            for (; i < ve; i++)
            {
                int d = b[i] - '0';
                if (d < 0 || d > 9) break;
                r = r * 10 + d;
            }
            col = c - 1;
            row = r - 1;
            return c > 0;
        }

        // 单元格类型 t：'s' 共享串 / 'S' str / 'i' inlineStr / 'b' / 'e' / 'd' / 'n'
        internal char AttrCellType()
        {
            int vs, ve;
            if (!AttrRange("t", out vs, out ve) || vs == ve) return 'n';
            int len = ve - vs;
            byte c0 = b[vs];
            if (len == 1) return (char)c0;
            if (len == 3 && c0 == (byte)'s') return 'S';
            if (c0 == (byte)'i') return 'i';
            return 'n';
        }

        // 读取元素文本直到对应结束标签（SpreadsheetML 的 v/t 不含子元素）
        internal string ReadTextUntilEnd(string local, int from)
        {
            int lt = Array.IndexOf(b, (byte)'<', from);
            if (lt < 0) lt = b.Length;
            string text = Unescape(Utf8.GetString(b, from, lt - from));
            pos = lt;
            string name; bool isEnd, selfClose; int tagEnd;
            int save = pos;
            if (NextTag(out name, out isEnd, out selfClose, out tagEnd) && !(isEnd && name == local)) pos = save;
            return text;
        }

        internal void SkipUntilEnd(string local, int from)
        {
            pos = from;
            string name; bool isEnd, selfClose; int tagEnd;
            int depth = 0;
            while (NextTag(out name, out isEnd, out selfClose, out tagEnd))
            {
                if (name != local) continue;
                if (isEnd) { if (depth == 0) return; depth--; }
                else if (!selfClose) depth++;
            }
        }

        private string LocalName(int s, int e)
        {
            int len = e - s;
            // 常见短名直接返回常量，避免大量小字符串分配
            if (len == 1)
            {
                switch (b[s]) { case (byte)'c': return "c"; case (byte)'v': return "v"; case (byte)'t': return "t"; case (byte)'f': return "f"; case (byte)'r': return "r"; }
            }
            else if (len == 2)
            {
                if (b[s] == (byte)'s' && b[s + 1] == (byte)'i') return "si";
                if (b[s] == (byte)'i' && b[s + 1] == (byte)'s') return "is";
            }
            else if (len == 3 && b[s] == (byte)'r' && b[s + 1] == (byte)'o' && b[s + 2] == (byte)'w') return "row";
            else if (len == 3 && b[s] == (byte)'r' && b[s + 1] == (byte)'P' && b[s + 2] == (byte)'h') return "rPh";
            return Encoding.ASCII.GetString(b, s, len);
        }

        private static bool Starts(byte[] b, int i, string s)
        {
            if (i + s.Length > b.Length) return false;
            for (int k = 0; k < s.Length; k++) if (b[i + k] != (byte)s[k]) return false;
            return true;
        }

        private static int Find(byte[] b, string s, int from)
        {
            for (int i = from; i <= b.Length - s.Length; i++) if (b[i] == (byte)s[0] && Starts(b, i, s)) return i + s.Length;
            return b.Length;
        }

        internal static string Unescape(string s)
        {
            if (s.IndexOf('&') < 0) return s;
            var sb = new StringBuilder(s.Length);
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                if (c != '&') { sb.Append(c); continue; }
                int semi = s.IndexOf(';', i + 1);
                if (semi < 0 || semi - i > 10) { sb.Append(c); continue; }
                string ent = s.Substring(i + 1, semi - i - 1);
                switch (ent)
                {
                    case "amp": sb.Append('&'); break;
                    case "lt": sb.Append('<'); break;
                    case "gt": sb.Append('>'); break;
                    case "quot": sb.Append('"'); break;
                    case "apos": sb.Append('\''); break;
                    default:
                        int code;
                        if (ent.Length > 1 && ent[0] == '#' &&
                            ((ent[1] == 'x' || ent[1] == 'X')
                                ? int.TryParse(ent.Substring(2), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out code)
                                : int.TryParse(ent.Substring(1), NumberStyles.None, CultureInfo.InvariantCulture, out code)))
                        {
                            try { sb.Append(char.ConvertFromUtf32(code)); } catch { sb.Append('\uFFFD'); }
                        }
                        else { sb.Append(s, i, semi - i + 1); }
                        break;
                }
                i = semi;
            }
            return sb.ToString();
        }
    }

    // =====================================================================
    // XLS（BIFF8，Excel 97-2003）读取：CFB 复合文档 + BIFF 记录
    // =====================================================================
    internal static class XlsReader
    {
        internal static List<TableSheetData> Read(byte[] data, string[] onlySheets, int maxRows)
        {
            byte[] wb = Cfb.ReadStream(data, "Workbook") ?? Cfb.ReadStream(data, "Book");
            if (wb == null) throw new InvalidDataException("xls 文件中没有找到工作簿数据流");

            var sst = new List<string>();
            var formats = new Dictionary<int, string>();
            var xfFmt = new List<int>();
            var sheets = new List<KeyValuePair<string, int>>();
            bool date1904 = false;

            int pos = 0;
            int bofVersion = -1;
            // ---- 全局子流 ----
            while (pos + 4 <= wb.Length)
            {
                int type = MiniZip.U16(wb, pos), len = MiniZip.U16(wb, pos + 2);
                int body = pos + 4;
                if (body + len > wb.Length) break;
                switch (type)
                {
                    case 0x0809: if (bofVersion < 0) bofVersion = MiniZip.U16(wb, body); break;
                    case 0x002F: throw new NotSupportedException("该 xls 文件已加密，请在 Excel 中取消密码后再导入");
                    case 0x0022: date1904 = MiniZip.U16(wb, body) == 1; break;
                    case 0x041E:
                        {
                            int ifmt = MiniZip.U16(wb, body);
                            int p = body + 2;
                            formats[ifmt] = ReadUnicodeString(wb, ref p, true, body + len);
                        }
                        break;
                    case 0x00E0: xfFmt.Add(MiniZip.U16(wb, body + 2)); break;
                    case 0x0085:
                        {
                            int sheetPos = (int)MiniZip.U32(wb, body);
                            int sheetType = wb[body + 5];
                            int p = body + 6;
                            string name = ReadUnicodeString(wb, ref p, false, body + len);
                            if (sheetType == 0) sheets.Add(new KeyValuePair<string, int>(name, sheetPos));
                        }
                        break;
                    case 0x00FC: pos = ReadSst(wb, pos, sst); continue;
                }
                pos = body + len;
                if (type == 0x000A) break; // EOF of globals
            }
            if (bofVersion >= 0 && bofVersion != 0x0600)
                throw new NotSupportedException("仅支持 Excel 97-2003 (BIFF8) 格式的 xls，请另存为 .xlsx 后导入");

            var fmt = new CellFormatter(date1904, formats);
            var result = new List<TableSheetData>();
            foreach (var sh in sheets)
            {
                if (onlySheets != null && onlySheets.Length > 0 && Array.IndexOf(onlySheets, sh.Key) < 0) continue;
                var grid = new SheetGrid();
                ReadSheet(wb, sh.Value, grid, sst, xfFmt, fmt, maxRows);
                result.Add(new TableSheetData { name = sh.Key, rows = grid.ToArray(maxRows) });
            }
            return result;
        }

        private static void ReadSheet(byte[] wb, int start, SheetGrid grid, List<string> sst, List<int> xfFmt, CellFormatter fmt, int maxRows)
        {
            int pos = start;
            int pendingRow = -1, pendingCol = -1;
            int depth = 0;
            while (pos + 4 <= wb.Length)
            {
                int type = MiniZip.U16(wb, pos), len = MiniZip.U16(wb, pos + 2);
                int b = pos + 4;
                if (b + len > wb.Length) break;
                pos = b + len;
                if (type == 0x0809) { depth++; continue; }
                if (type == 0x000A) { depth--; if (depth <= 0) break; continue; }
                if (depth > 1) continue; // 嵌入图表等子流
                if (maxRows > 0 && grid.RowCount > maxRows + 1) break;
                switch (type)
                {
                    case 0x00FD: // LABELSST
                        {
                            int isst = (int)MiniZip.U32(wb, b + 6);
                            grid.Set(MiniZip.U16(wb, b), MiniZip.U16(wb, b + 2), isst >= 0 && isst < sst.Count ? sst[isst] : "");
                        }
                        break;
                    case 0x0204: // LABEL
                    case 0x00D6: // RSTRING
                        {
                            int p = b + 6;
                            grid.Set(MiniZip.U16(wb, b), MiniZip.U16(wb, b + 2), ReadUnicodeString(wb, ref p, true, b + len));
                        }
                        break;
                    case 0x0203: // NUMBER
                        grid.Set(MiniZip.U16(wb, b), MiniZip.U16(wb, b + 2), fmt.Format(BitConverter.ToDouble(wb, b + 6), XfToFmt(xfFmt, MiniZip.U16(wb, b + 4))));
                        break;
                    case 0x027E: // RK
                        grid.Set(MiniZip.U16(wb, b), MiniZip.U16(wb, b + 2), fmt.Format(DecodeRk((uint)MiniZip.U32(wb, b + 6)), XfToFmt(xfFmt, MiniZip.U16(wb, b + 4))));
                        break;
                    case 0x00BD: // MULRK
                        {
                            int row = MiniZip.U16(wb, b), col = MiniZip.U16(wb, b + 2);
                            int n = (len - 6) / 6;
                            for (int i = 0; i < n; i++)
                            {
                                int o = b + 4 + i * 6;
                                grid.Set(row, col + i, fmt.Format(DecodeRk((uint)MiniZip.U32(wb, o + 2)), XfToFmt(xfFmt, MiniZip.U16(wb, o))));
                            }
                        }
                        break;
                    case 0x0006: // FORMULA
                        {
                            int row = MiniZip.U16(wb, b), col = MiniZip.U16(wb, b + 2), xf = MiniZip.U16(wb, b + 4);
                            if (wb[b + 12] == 0xFF && wb[b + 13] == 0xFF)
                            {
                                int kind = wb[b + 6];
                                if (kind == 0) { pendingRow = row; pendingCol = col; }
                                else if (kind == 1) grid.Set(row, col, wb[b + 8] != 0 ? "TRUE" : "FALSE");
                                else if (kind == 2) grid.Set(row, col, ErrorText(wb[b + 8]));
                            }
                            else grid.Set(row, col, fmt.Format(BitConverter.ToDouble(wb, b + 6), XfToFmt(xfFmt, xf)));
                        }
                        break;
                    case 0x0207: // STRING（公式字符串结果）
                        if (pendingRow >= 0)
                        {
                            int p = b;
                            grid.Set(pendingRow, pendingCol, ReadUnicodeString(wb, ref p, true, b + len));
                            pendingRow = -1;
                        }
                        break;
                    case 0x0205: // BOOLERR
                        {
                            int v = wb[b + 6];
                            bool isErr = wb[b + 7] != 0;
                            grid.Set(MiniZip.U16(wb, b), MiniZip.U16(wb, b + 2), isErr ? ErrorText(v) : (v != 0 ? "TRUE" : "FALSE"));
                        }
                        break;
                }
            }
        }

        private static int XfToFmt(List<int> xfFmt, int xf) { return xf >= 0 && xf < xfFmt.Count ? xfFmt[xf] : 0; }

        private static string ErrorText(int code)
        {
            switch (code)
            {
                case 0x00: return "#NULL!";
                case 0x07: return "#DIV/0!";
                case 0x0F: return "#VALUE!";
                case 0x17: return "#REF!";
                case 0x1D: return "#NAME?";
                case 0x24: return "#NUM!";
                case 0x2A: return "#N/A";
                default: return "#ERR";
            }
        }

        private static double DecodeRk(uint rk)
        {
            double v;
            if ((rk & 2) != 0) v = (int)rk >> 2;
            else v = BitConverter.Int64BitsToDouble((long)(rk & 0xFFFFFFFC) << 32);
            if ((rk & 1) != 0) v /= 100.0;
            return v;
        }

        // XLUnicodeString（cch 16 位）或 ShortXLUnicodeString（cch 8 位）
        private static string ReadUnicodeString(byte[] d, ref int p, bool cch16, int limit)
        {
            if (p >= limit) return "";
            int cch = cch16 ? MiniZip.U16(d, p) : d[p];
            p += cch16 ? 2 : 1;
            if (p >= limit) return "";
            int flags = d[p++];
            bool wide = (flags & 1) != 0;
            int rich = 0, ext = 0;
            if ((flags & 8) != 0) { rich = MiniZip.U16(d, p); p += 2; }
            if ((flags & 4) != 0) { ext = (int)MiniZip.U32(d, p); p += 4; }
            int bytes = wide ? cch * 2 : cch;
            if (p + bytes > d.Length) bytes = Math.Max(0, d.Length - p);
            string s = wide ? Encoding.Unicode.GetString(d, p, bytes) : Latin1(d, p, bytes);
            p += bytes + rich * 4 + ext;
            return s;
        }

        private static string Latin1(byte[] d, int p, int n)
        {
            var c = new char[n];
            for (int i = 0; i < n; i++) c[i] = (char)d[p + i];
            return new string(c);
        }

        // SST 可能跨越多个 CONTINUE 记录；字符串在边界处会重新带一个 flags 字节
        private static int ReadSst(byte[] wb, int pos, List<string> sst)
        {
            var segs = new List<KeyValuePair<int, int>>(); // (start, len)
            int p = pos;
            while (p + 4 <= wb.Length)
            {
                int type = MiniZip.U16(wb, p), len = MiniZip.U16(wb, p + 2);
                if (p != pos && type != 0x003C) break;
                segs.Add(new KeyValuePair<int, int>(p + 4, len));
                p += 4 + len;
            }
            int endPos = p;
            int seg = 0, off = segs[0].Key + 8, segEnd = segs[0].Key + segs[0].Value;
            int unique = (int)MiniZip.U32(wb, segs[0].Key + 4);
            Func<bool> nextSeg = () =>
            {
                seg++;
                if (seg >= segs.Count) return false;
                off = segs[seg].Key; segEnd = off + segs[seg].Value;
                return true;
            };
            Func<int, int> readU = (n) =>
            {
                if (off + n > segEnd) { if (!nextSeg()) throw new EndOfStreamException(); }
                int v = n == 1 ? wb[off] : (n == 2 ? MiniZip.U16(wb, off) : (int)MiniZip.U32(wb, off));
                off += n;
                return v;
            };
            try
            {
                for (int i = 0; i < unique; i++)
                {
                    if (off >= segEnd && !nextSeg()) break;
                    int cch = readU(2);
                    int flags = readU(1);
                    bool wide = (flags & 1) != 0;
                    int rich = (flags & 8) != 0 ? readU(2) : 0;
                    int ext = (flags & 4) != 0 ? readU(4) : 0;
                    var sb = new StringBuilder(cch);
                    int remaining = cch;
                    while (remaining > 0)
                    {
                        if (off >= segEnd)
                        {
                            if (!nextSeg()) break;
                            wide = (wb[off++] & 1) != 0; // 续接记录的新 flags
                        }
                        int avail = wide ? (segEnd - off) / 2 : segEnd - off;
                        int take = Math.Min(avail, remaining);
                        if (wide) sb.Append(Encoding.Unicode.GetString(wb, off, take * 2));
                        else sb.Append(Latin1(wb, off, take));
                        off += wide ? take * 2 : take;
                        remaining -= take;
                        if (take == 0 && avail == 0 && off < segEnd) break;
                    }
                    sst.Add(sb.ToString());
                    // 跳过富文本格式与扩展数据（可能跨段）
                    int skip = rich * 4 + ext;
                    while (skip > 0)
                    {
                        if (off >= segEnd && !nextSeg()) break;
                        int t = Math.Min(skip, segEnd - off);
                        off += t; skip -= t;
                    }
                }
            }
            catch (EndOfStreamException) { }
            return endPos;
        }
    }

    // CFB（OLE2 复合文档）最小实现：按名称读取一个流
    internal static class Cfb
    {
        internal static byte[] ReadStream(byte[] d, string streamName)
        {
            if (d.Length < 512) return null;
            int secShift = MiniZip.U16(d, 0x1E), miniShift = MiniZip.U16(d, 0x20);
            int secSize = 1 << secShift, miniSize = 1 << miniShift;
            int numFat = (int)MiniZip.U32(d, 0x2C);
            int dirStart = (int)MiniZip.U32(d, 0x30);
            long miniCutoff = MiniZip.U32(d, 0x38);
            int miniFatStart = (int)MiniZip.U32(d, 0x3C);
            int difatStart = (int)MiniZip.U32(d, 0x44);
            int numDifat = (int)MiniZip.U32(d, 0x48);

            Func<int, int> secOff = s => 512 + s * secSize;

            // DIFAT -> FAT 扇区列表
            var fatSecs = new List<int>();
            for (int i = 0; i < 109 && fatSecs.Count < numFat; i++)
            {
                int s = (int)MiniZip.U32(d, 0x4C + i * 4);
                if (s >= 0 && s < 0x7FFFFFF0) fatSecs.Add(s);
            }
            int ds = difatStart;
            for (int n = 0; n < numDifat && ds >= 0 && ds < 0x7FFFFFF0 && fatSecs.Count < numFat; n++)
            {
                int o = secOff(ds);
                int per = secSize / 4 - 1;
                for (int i = 0; i < per && fatSecs.Count < numFat; i++)
                {
                    int s = (int)MiniZip.U32(d, o + i * 4);
                    if (s >= 0 && s < 0x7FFFFFF0) fatSecs.Add(s);
                }
                ds = (int)MiniZip.U32(d, o + per * 4);
            }
            var fat = new List<int>();
            foreach (int s in fatSecs)
            {
                int o = secOff(s);
                for (int i = 0; i < secSize / 4 && o + i * 4 + 4 <= d.Length; i++) fat.Add((int)MiniZip.U32(d, o + i * 4));
            }

            Func<int, long, byte[]> readChain = (start, size) =>
            {
                var ms = new MemoryStream();
                int s = start, guard = 0;
                while (s >= 0 && s < 0x7FFFFFF0 && s < fat.Count && guard++ < 10000000)
                {
                    int o = secOff(s);
                    int n = Math.Min(secSize, d.Length - o);
                    if (n <= 0) break;
                    ms.Write(d, o, n);
                    if (size >= 0 && ms.Length >= size) break;
                    s = fat[s];
                }
                var arr = ms.ToArray();
                if (size >= 0 && arr.Length > size) Array.Resize(ref arr, (int)size);
                return arr;
            };

            byte[] dir = readChain(dirStart, -1);
            int rootStart = -1; long rootSize = 0;
            int foundStart = -1; long foundSize = -1;
            for (int e = 0; e + 128 <= dir.Length; e += 128)
            {
                int nameLen = MiniZip.U16(dir, e + 0x40);
                int type = dir[e + 0x42];
                if (type == 0 || nameLen < 2) continue;
                string name = Encoding.Unicode.GetString(dir, e, Math.Min(64, nameLen) - 2);
                int start = (int)MiniZip.U32(dir, e + 0x74);
                long size = MiniZip.U32(dir, e + 0x78);
                if (type == 5) { rootStart = start; rootSize = size; }
                else if (type == 2 && string.Equals(name, streamName, StringComparison.OrdinalIgnoreCase)) { foundStart = start; foundSize = size; }
            }
            if (foundStart < 0) return null;
            if (foundSize >= miniCutoff) return readChain(foundStart, foundSize);

            // 小于阈值：位于 mini stream
            byte[] miniStream = readChain(rootStart, rootSize);
            byte[] miniFatBytes = readChain(miniFatStart, -1);
            var miniFat = new List<int>();
            for (int i = 0; i + 4 <= miniFatBytes.Length; i += 4) miniFat.Add((int)MiniZip.U32(miniFatBytes, i));
            var res = new MemoryStream();
            int m = foundStart, g = 0;
            while (m >= 0 && m < 0x7FFFFFF0 && m < miniFat.Count && res.Length < foundSize && g++ < 10000000)
            {
                int o = m * miniSize;
                if (o >= miniStream.Length) break;
                res.Write(miniStream, o, Math.Min(miniSize, miniStream.Length - o));
                m = miniFat[m];
            }
            var outArr = res.ToArray();
            if (outArr.Length > foundSize) Array.Resize(ref outArr, (int)foundSize);
            return outArr;
        }
    }

    // =====================================================================
    // 单元格数字格式 → 显示文本（覆盖常用内置格式、中文日期格式与自定义格式）
    // =====================================================================
    internal sealed class CellFormatter
    {
        private readonly bool date1904;
        private readonly Dictionary<int, string> custom;
        private readonly Dictionary<string, bool> isDateCache = new Dictionary<string, bool>();
        private readonly Dictionary<string, List<string>> sectionCache = new Dictionary<string, List<string>>();
        private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

        private static readonly Dictionary<int, string> Builtin = new Dictionary<int, string>
        {
            {0,"General"},{1,"0"},{2,"0.00"},{3,"#,##0"},{4,"#,##0.00"},
            {9,"0%"},{10,"0.00%"},{11,"0.00E+00"},{12,"# ?/?"},{13,"# ??/??"},
            {14,"yyyy/m/d"},{15,"d-mmm-yy"},{16,"d-mmm"},{17,"mmm-yy"},
            {18,"h:mm AM/PM"},{19,"h:mm:ss AM/PM"},{20,"h:mm"},{21,"h:mm:ss"},{22,"yyyy/m/d h:mm"},
            {41,"_(* #,##0_);_(* \\(#,##0\\);_(* \"-\"_);_(@_)"},{42,"_(\"$\"* #,##0_);_(\"$\"* \\(#,##0\\);_(\"$\"* \"-\"_);_(@_)"},
            {43,"_(* #,##0.00_);_(* \\(#,##0.00\\);_(* \"-\"??_);_(@_)"},{44,"_(\"$\"* #,##0.00_);_(\"$\"* \\(#,##0.00\\);_(\"$\"* \"-\"??_);_(@_)"},
            {37,"#,##0 ;(#,##0)"},{38,"#,##0 ;[Red](#,##0)"},{39,"#,##0.00;(#,##0.00)"},{40,"#,##0.00;[Red](#,##0.00)"},
            {45,"mm:ss"},{46,"[h]:mm:ss"},{47,"mmss.0"},{48,"##0.0E+0"},{49,"@"},
            // 中文区域内置格式
            {27,"yyyy\"年\"m\"月\""},{28,"m\"月\"d\"日\""},{29,"m\"月\"d\"日\""},{30,"m-d-yy"},{31,"yyyy\"年\"m\"月\"d\"日\""},
            {32,"h\"时\"mm\"分\""},{33,"h\"时\"mm\"分\"ss\"秒\""},{34,"上午/下午h\"时\"mm\"分\""},{35,"上午/下午h\"时\"mm\"分\"ss\"秒\""},
            {36,"yyyy\"年\"m\"月\""},{50,"yyyy\"年\"m\"月\""},{51,"m\"月\"d\"日\""},{52,"yyyy\"年\"m\"月\""},{53,"m\"月\"d\"日\""},
            {54,"m\"月\"d\"日\""},{55,"上午/下午h\"时\"mm\"分\""},{56,"上午/下午h\"时\"mm\"分\"ss\"秒\""},{57,"yyyy\"年\"m\"月\""},{58,"m\"月\"d\"日\""}
        };

        internal CellFormatter(bool date1904, Dictionary<int, string> custom)
        {
            this.date1904 = date1904;
            this.custom = custom ?? new Dictionary<int, string>();
        }

        internal string Format(double v, int fmtId)
        {
            string code;
            if (!custom.TryGetValue(fmtId, out code) && !Builtin.TryGetValue(fmtId, out code)) code = "General";
            try { return FormatCode(v, code); }
            catch { return General(v); }
        }

        private string FormatCode(double v, string code)
        {
            if (string.IsNullOrEmpty(code) || code.Equals("General", StringComparison.OrdinalIgnoreCase)) return General(v);
            List<string> sections;
            if (!sectionCache.TryGetValue(code, out sections))
            {
                sections = SplitSections(code);
                for (int k = 0; k < sections.Count; k++) sections[k] = StripBrackets(sections[k]);
                sectionCache[code] = sections;
            }
            string sec;
            bool useAbs = false;
            if (v > 0 || sections.Count == 1) sec = sections[0];
            else if (v < 0) { sec = sections.Count > 1 ? sections[1] : sections[0]; useAbs = sections.Count > 1; }
            else sec = sections.Count > 2 ? sections[2] : sections[0];
            // 条件格式 [>=100] 等已在缓存时剔除，不做判断
            if (sec.Trim().Equals("General", StringComparison.OrdinalIgnoreCase)) return (useAbs ? "-" : "") + General(Math.Abs(v)) ;
            double val = useAbs ? Math.Abs(v) : v;
            if (sec.Trim() == "@" || sec.Trim() == "") return General(v);
            if (IsDateFormat(sec))
            {
                // 负数或超出 9999-12-31 的日期在 Excel 中显示为 ####，这里退回数值本身，避免输出错误日期
                bool elapsed = sec.IndexOf("[h", StringComparison.OrdinalIgnoreCase) >= 0 || sec.IndexOf("[m", StringComparison.OrdinalIgnoreCase) >= 0 || sec.IndexOf("[s", StringComparison.OrdinalIgnoreCase) >= 0;
                if ((val < 0 && !elapsed) || val > 2958465.99999) return General(v);
                return FormatDate(val, sec);
            }
            return FormatNumber(val, sec);
        }

        internal static string General(double v)
        {
            if (double.IsNaN(v) || double.IsInfinity(v)) return "#NUM!";
            if (v == 0) return "0";
            double a = Math.Abs(v);
            // 整数（如 13 位商品条码）完整输出，避免被显示成 1.23457E+12
            if (a < 1e15 && Math.Abs(v - Math.Round(v)) < 1e-9) return Math.Round(v).ToString("0", Inv);
            if (a >= 1e11 || a < 1e-9) return v.ToString("0.#####E+00", Inv);
            int intDigits = a >= 1 ? (int)Math.Floor(Math.Log10(a)) + 1 : 0;
            int decimals = Math.Max(0, Math.Min(10, 10 - intDigits));
            return Math.Round(v, decimals, MidpointRounding.AwayFromZero).ToString("0.##########", Inv);
        }

        private static List<string> SplitSections(string code)
        {
            var list = new List<string>();
            var sb = new StringBuilder();
            bool q = false;
            for (int i = 0; i < code.Length; i++)
            {
                char c = code[i];
                if (c == '"') q = !q;
                if (c == '\\' && i + 1 < code.Length && !q) { sb.Append(c).Append(code[++i]); continue; }
                if (c == ';' && !q) { list.Add(sb.ToString()); sb.Clear(); continue; }
                sb.Append(c);
            }
            list.Add(sb.ToString());
            return list;
        }

        // 去掉 [Red] [Color10] [>=100] [$-804]；保留 [$¥-804] 中的货币符号与 [h] [mm] [ss] 时长
        private static string StripBrackets(string s)
        {
            var sb = new StringBuilder();
            bool q = false;
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                if (c == '"') { q = !q; sb.Append(c); continue; }
                if (!q && c == '[')
                {
                    int end = s.IndexOf(']', i);
                    if (end < 0) break;
                    string inner = s.Substring(i + 1, end - i - 1);
                    string low = inner.ToLowerInvariant();
                    if (low == "h" || low == "hh" || low == "m" || low == "mm" || low == "s" || low == "ss") sb.Append('[').Append(inner).Append(']');
                    else if (inner.StartsWith("$"))
                    {
                        int dash = inner.IndexOf('-');
                        string sym = dash >= 0 ? inner.Substring(1, dash - 1) : inner.Substring(1);
                        if (sym.Length > 0) sb.Append('"').Append(sym.Replace("\"", "")).Append('"');
                    }
                    i = end;
                    continue;
                }
                sb.Append(c);
            }
            return sb.ToString();
        }

        private bool IsDateFormat(string sec)
        {
            bool cached;
            if (isDateCache.TryGetValue(sec, out cached)) return cached;
            bool q = false, found = false;
            for (int i = 0; i < sec.Length && !found; i++)
            {
                char c = sec[i];
                if (c == '"') { q = !q; continue; }
                if (q) continue;
                if (c == '\\' || c == '_' || c == '*') { i++; continue; }
                char l = char.ToLowerInvariant(c);
                if (l == 'y' || l == 'd' || l == 'h' || l == 's' || l == 'm' || l == 'e') found = true;
                if (c == '0' || c == '#' || c == '?') break;
            }
            // "上午/下午" 也视为时间
            if (!found && sec.Contains("上午/下午")) found = true;
            isDateCache[sec] = found;
            return found;
        }

        private DateTime ToDate(double serial)
        {
            if (date1904) return DateTime.FromOADate(serial + 1462);
            if (serial < 60) return new DateTime(1899, 12, 31).AddDays(serial);
            if (serial < 61) return new DateTime(1900, 2, 28).AddDays(serial - 59); // Excel 的 1900-02-29 伪日期
            return DateTime.FromOADate(serial);
        }

        private sealed class DateTokens { public List<string> Tokens; public bool[] IsMinute; public bool HasAmPm; }
        private readonly Dictionary<string, DateTokens> dateTokenCache = new Dictionary<string, DateTokens>();

        private static DateTokens TokenizeDate(string sec)
        {
            var tokens = new List<string>();
            int n = sec.Length;
            for (int i = 0; i < n;)
            {
                char c = sec[i];
                if (c == '"')
                {
                    int end = sec.IndexOf('"', i + 1);
                    if (end < 0) end = n;
                    tokens.Add("\u0001" + sec.Substring(i + 1, Math.Max(0, end - i - 1)));
                    i = end + 1; continue;
                }
                if (c == '\\' && i + 1 < n) { tokens.Add("\u0001" + sec[i + 1]); i += 2; continue; }
                if (c == '_' && i + 1 < n) { i += 2; continue; } // 对齐占位，不输出
                if (c == '*' && i + 1 < n) { i += 2; continue; }
                if (c == '[')
                {
                    int end = sec.IndexOf(']', i);
                    if (end > 0) { tokens.Add(sec.Substring(i, end - i + 1).ToLowerInvariant()); i = end + 1; continue; }
                }
                if (string.Compare(sec, i, "AM/PM", 0, 5, StringComparison.OrdinalIgnoreCase) == 0) { tokens.Add("ampm"); i += 5; continue; }
                if (string.Compare(sec, i, "A/P", 0, 3, StringComparison.OrdinalIgnoreCase) == 0) { tokens.Add("ap"); i += 3; continue; }
                if (string.Compare(sec, i, "上午/下午", 0, 5, StringComparison.Ordinal) == 0) { tokens.Add("cnampm"); i += 5; continue; }
                char l = char.ToLowerInvariant(c);
                if ("ymdhseagb".IndexOf(l) >= 0)
                {
                    int j = i;
                    while (j < n && char.ToLowerInvariant(sec[j]) == l) j++;
                    tokens.Add(sec.Substring(i, j - i).ToLowerInvariant());
                    i = j; continue;
                }
                if (c == '.' && i + 1 < n && sec[i + 1] == '0')
                {
                    int j = i + 1;
                    while (j < n && sec[j] == '0') j++;
                    tokens.Add("frac" + (j - i - 1));
                    i = j; continue;
                }
                tokens.Add("\u0001" + c);
                i++;
            }

            bool hasAmPm = tokens.Contains("ampm") || tokens.Contains("ap") || tokens.Contains("cnampm");
            // m/mm 歧义：位于 h 之后或 s 之前时表示分钟
            var isMinute = new bool[tokens.Count];
            for (int i = 0; i < tokens.Count; i++)
            {
                if (tokens[i] != "m" && tokens[i] != "mm") continue;
                for (int k = i - 1; k >= 0; k--)
                {
                    string t = tokens[k];
                    if (t.StartsWith("\u0001", StringComparison.Ordinal)) continue;
                    if (t.StartsWith("h", StringComparison.Ordinal) || t == "[h]" || t == "[hh]") isMinute[i] = true;
                    break;
                }
                if (!isMinute[i])
                {
                    for (int k = i + 1; k < tokens.Count; k++)
                    {
                        string t = tokens[k];
                        if (t.StartsWith("\u0001", StringComparison.Ordinal)) continue;
                        if (t.StartsWith("s", StringComparison.Ordinal) || t == "[s]" || t == "[ss]") isMinute[i] = true;
                        break;
                    }
                }
            }

            return new DateTokens { Tokens = tokens, IsMinute = isMinute, HasAmPm = hasAmPm };
        }

        private string FormatDate(double v, string sec)
        {
            bool hasFrac = sec.Contains("s.0") || sec.Contains("ss.0");
            double secs = v * 86400.0;
            double rounded = hasFrac ? Math.Round(secs * 1000) / 1000 : Math.Round(secs);
            DateTime dt;
            try { dt = ToDate(rounded / 86400.0); } catch { return General(v); }

            DateTokens dtk;
            if (!dateTokenCache.TryGetValue(sec, out dtk)) { dtk = TokenizeDate(sec); dateTokenCache[sec] = dtk; }
            var tokens = dtk.Tokens;
            var isMinute = dtk.IsMinute;
            bool hasAmPm = dtk.HasAmPm;

            double totalDays = rounded / 86400.0;
            var sb = new StringBuilder();
            string[] cnWeek = { "星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六" };
            string[] cnWeekShort = { "日", "一", "二", "三", "四", "五", "六" };
            for (int i = 0; i < tokens.Count; i++)
            {
                string t = tokens[i];
                if (t.StartsWith("\u0001", StringComparison.Ordinal)) { sb.Append(t.Substring(1)); continue; }
                int hour12 = dt.Hour % 12 == 0 ? 12 : dt.Hour % 12;
                switch (t)
                {
                    case "yy": sb.Append((dt.Year % 100).ToString("00")); break;
                    case "y": sb.Append((dt.Year % 100).ToString("00")); break;
                    case "e": case "ee": case "eee": case "eeee":
                    case "yyy": case "yyyy": case "yyyyy": sb.Append(dt.Year.ToString("0000")); break;
                    case "m": sb.Append(isMinute[i] ? dt.Minute.ToString() : dt.Month.ToString()); break;
                    case "mm": sb.Append(isMinute[i] ? dt.Minute.ToString("00") : dt.Month.ToString("00")); break;
                    case "mmm": sb.Append(Inv.DateTimeFormat.GetAbbreviatedMonthName(dt.Month)); break;
                    case "mmmm": sb.Append(Inv.DateTimeFormat.GetMonthName(dt.Month)); break;
                    case "mmmmm": sb.Append(Inv.DateTimeFormat.GetMonthName(dt.Month).Substring(0, 1)); break;
                    case "d": sb.Append(dt.Day); break;
                    case "dd": sb.Append(dt.Day.ToString("00")); break;
                    case "ddd": sb.Append(Inv.DateTimeFormat.GetAbbreviatedDayName(dt.DayOfWeek)); break;
                    case "dddd": sb.Append(Inv.DateTimeFormat.GetDayName(dt.DayOfWeek)); break;
                    case "aaa": sb.Append(cnWeekShort[(int)dt.DayOfWeek]); break;
                    case "aaaa": sb.Append(cnWeek[(int)dt.DayOfWeek]); break;
                    case "h": sb.Append(hasAmPm ? hour12 : dt.Hour); break;
                    case "hh": sb.Append((hasAmPm ? hour12 : dt.Hour).ToString("00")); break;
                    case "s": sb.Append(dt.Second); break;
                    case "ss": sb.Append(dt.Second.ToString("00")); break;
                    case "[h]": case "[hh]": sb.Append(((long)Math.Floor(totalDays * 24)).ToString(t == "[hh]" ? "00" : "0")); break;
                    case "[m]": case "[mm]": sb.Append(((long)Math.Floor(totalDays * 1440)).ToString(t == "[mm]" ? "00" : "0")); break;
                    case "[s]": case "[ss]": sb.Append(((long)Math.Floor(totalDays * 86400)).ToString(t == "[ss]" ? "00" : "0")); break;
                    case "ampm": sb.Append(dt.Hour < 12 ? "AM" : "PM"); break;
                    case "ap": sb.Append(dt.Hour < 12 ? "A" : "P"); break;
                    case "cnampm": sb.Append(dt.Hour < 12 ? "上午" : "下午"); break;
                    default:
                        if (t.StartsWith("frac", StringComparison.Ordinal))
                        {
                            int digits = int.Parse(t.Substring(4));
                            double frac = rounded - Math.Floor(rounded);
                            string f = frac.ToString("F" + digits, Inv);
                            sb.Append(f.Substring(f.IndexOf('.')));
                        }
                        else if (t == "b" || t == "bb" || t == "bbbb") sb.Append(dt.Year + 543);
                        else if (t.StartsWith("g", StringComparison.Ordinal)) { }
                        else sb.Append(t);
                        break;
                }
            }
            return sb.ToString();
        }

        private string FormatNumber(double v, string sec)
        {
            // 拆出：前缀字面量 / 数字占位 / 后缀字面量
            var prefix = new StringBuilder();
            var suffix = new StringBuilder();
            var pattern = new StringBuilder();
            bool inPattern = false, patternDone = false, percent = false, q = false;
            for (int i = 0; i < sec.Length; i++)
            {
                char c = sec[i];
                StringBuilder lit = patternDone || inPattern ? suffix : prefix;
                if (c == '"')
                {
                    int end = sec.IndexOf('"', i + 1);
                    if (end < 0) end = sec.Length;
                    string s = sec.Substring(i + 1, Math.Max(0, end - i - 1));
                    if (inPattern) { patternDone = true; inPattern = false; }
                    (patternDone ? suffix : prefix).Append(s);
                    i = end; continue;
                }
                if (c == '\\' && i + 1 < sec.Length) { if (inPattern) { patternDone = true; inPattern = false; } (patternDone ? suffix : prefix).Append(sec[++i]); continue; }
                if (c == '_' && i + 1 < sec.Length) { i++; continue; } // 对齐占位，不输出
                if (c == '*' && i + 1 < sec.Length) { i++; continue; }
                if (c == '%') { percent = true; if (inPattern) { patternDone = true; inPattern = false; } (patternDone ? suffix : prefix).Append('%'); continue; }
                bool isPh = c == '0' || c == '#' || c == '?' || c == '.' || c == ',' ||
                            ((c == 'E' || c == 'e') && i + 1 < sec.Length && (sec[i + 1] == '+' || sec[i + 1] == '-')) ||
                            (pattern.Length > 0 && (c == '+' || c == '-') && (pattern[pattern.Length - 1] == 'E' || pattern[pattern.Length - 1] == 'e')) ||
                            (c == '/' && inPattern);
                if (isPh && !patternDone) { inPattern = true; pattern.Append(c); continue; }
                if (inPattern) { patternDone = true; inPattern = false; }
                (patternDone ? suffix : prefix).Append(c);
            }
            if (q) { }
            if (percent) v *= 100;
            string pat = pattern.ToString();
            if (pat.Length == 0) return prefix.ToString() + suffix.ToString();
            if (pat.Contains("/")) return prefix + General(v) + suffix; // 分数格式：退化为常规

            // 科学计数
            int ePos = pat.IndexOfAny(new[] { 'E', 'e' });
            if (ePos >= 0)
            {
                string mant = pat.Substring(0, ePos);
                int dot = mant.IndexOf('.');
                int dec = dot >= 0 ? mant.Length - dot - 1 : 0;
                string expPat = pat.Substring(ePos + 2);
                string s = v.ToString((dec > 0 ? "0." + new string('0', dec) : "0") + "E+" + new string('0', Math.Max(1, expPat.Length)), Inv);
                return prefix + s + suffix;
            }

            // 尾随逗号：按千缩放
            while (pat.EndsWith(",")) { v /= 1000.0; pat = pat.Substring(0, pat.Length - 1); }
            int dp = pat.IndexOf('.');
            string intPat = dp >= 0 ? pat.Substring(0, dp) : pat;
            string decPat = dp >= 0 ? pat.Substring(dp + 1).Replace(",", "") : "";
            bool thousands = intPat.Contains(",");
            intPat = intPat.Replace(",", "");
            int minInt = 0;
            foreach (char c in intPat) if (c == '0') minInt++;
            int maxDec = decPat.Length;
            int minDec = 0;
            foreach (char c in decPat) if (c == '0') minDec++; else break;

            double abs = Math.Abs(Math.Round(v, maxDec, MidpointRounding.AwayFromZero));
            bool neg = v < 0 && abs > 0;
            string fmtStr = (thousands ? "#,##" : "") + new string('0', Math.Max(1, minInt)) +
                            (maxDec > 0 ? "." + new string('0', minDec) + new string('#', maxDec - minDec) : "");
            if (minInt == 0)
            {
                fmtStr = (thousands ? "#,###" : "#") + (maxDec > 0 ? "." + new string('0', minDec) + new string('#', maxDec - minDec) : "");
            }
            string body = abs.ToString(fmtStr, Inv);
            // 与 Excel 一致：格式含小数点但小数位全为可选（如 #.##）时，整数值显示为 "1."
            if (dp >= 0 && maxDec > 0 && body.IndexOf('.') < 0) body += ".";
            if (body == "" && minInt == 0 && maxDec == 0) body = "";
            return (neg ? "-" : "") + prefix + body + suffix;
        }
    }

    // =====================================================================
    // CSV 读写
    // =====================================================================
    internal static class CsvCodec
    {
        internal static List<TableSheetData> Read(byte[] data, string encodingName, char forcedDelim, int maxRows)
        {
            string text = Decode(data, encodingName);
            char delim = forcedDelim != '\0' ? forcedDelim : DetectDelimiter(text);
            var grid = new List<string[]>();
            var row = new List<string>();
            var cell = new StringBuilder();
            bool inQ = false, cellStarted = false;
            int i = 0, n = text.Length;
            while (i < n)
            {
                char c = text[i];
                if (inQ)
                {
                    if (c == '"')
                    {
                        if (i + 1 < n && text[i + 1] == '"') { cell.Append('"'); i += 2; continue; }
                        inQ = false; i++; continue;
                    }
                    cell.Append(c); i++; continue;
                }
                if (c == '"' && !cellStarted) { inQ = true; cellStarted = true; i++; continue; }
                if (c == delim) { row.Add(cell.ToString()); cell.Clear(); cellStarted = false; i++; continue; }
                if (c == '\r' || c == '\n')
                {
                    row.Add(cell.ToString()); cell.Clear(); cellStarted = false;
                    grid.Add(row.ToArray()); row.Clear();
                    if (c == '\r' && i + 1 < n && text[i + 1] == '\n') i++;
                    i++;
                    if (maxRows > 0 && grid.Count > maxRows) break;
                    continue;
                }
                cell.Append(c); cellStarted = true; i++;
            }
            if (cell.Length > 0 || row.Count > 0) { row.Add(cell.ToString()); grid.Add(row.ToArray()); }
            // 去掉尾部空行
            while (grid.Count > 0 && IsEmptyRow(grid[grid.Count - 1])) grid.RemoveAt(grid.Count - 1);
            return new List<TableSheetData> { new TableSheetData { name = "Sheet1", rows = grid.ToArray() } };
        }

        private static bool IsEmptyRow(string[] r)
        {
            foreach (var s in r) if (!string.IsNullOrEmpty(s)) return false;
            return true;
        }

        internal static string Decode(byte[] data, string encodingName)
        {
            if (!string.IsNullOrWhiteSpace(encodingName) && !encodingName.Equals("auto", StringComparison.OrdinalIgnoreCase))
            {
                var enc = Encoding.GetEncoding(encodingName.Trim());
                return StripBom(enc.GetString(data));
            }
            if (data.Length >= 3 && data[0] == 0xEF && data[1] == 0xBB && data[2] == 0xBF) return Encoding.UTF8.GetString(data, 3, data.Length - 3);
            if (data.Length >= 2 && data[0] == 0xFF && data[1] == 0xFE) return Encoding.Unicode.GetString(data, 2, data.Length - 2);
            if (data.Length >= 2 && data[0] == 0xFE && data[1] == 0xFF) return Encoding.BigEndianUnicode.GetString(data, 2, data.Length - 2);
            try { return new UTF8Encoding(false, true).GetString(data); }
            catch (DecoderFallbackException) { return Encoding.GetEncoding(54936).GetString(data); } // GB18030 兼容 GBK
        }

        private static string StripBom(string s) { return s.Length > 0 && s[0] == '\uFEFF' ? s.Substring(1) : s; }

        private static char DetectDelimiter(string text)
        {
            int end = text.IndexOfAny(new[] { '\r', '\n' });
            string line = end >= 0 ? text.Substring(0, end) : text;
            char[] cands = { ',', '\t', ';', '|' };
            char best = ',';
            int bestCount = 0;
            foreach (char d in cands)
            {
                int cnt = 0; bool q = false;
                foreach (char c in line) { if (c == '"') q = !q; else if (c == d && !q) cnt++; }
                if (cnt > bestCount) { bestCount = cnt; best = d; }
            }
            return best;
        }

        internal static byte[] Write(string[][] rows, char delim, bool bom)
        {
            var sb = new StringBuilder();
            if (rows != null)
            {
                foreach (var r in rows)
                {
                    if (r != null)
                    {
                        for (int i = 0; i < r.Length; i++)
                        {
                            if (i > 0) sb.Append(delim);
                            string v = r[i] ?? "";
                            bool needQ = v.IndexOf(delim) >= 0 || v.IndexOf('"') >= 0 || v.IndexOf('\n') >= 0 || v.IndexOf('\r') >= 0 ||
                                         (v.Length > 0 && (v[0] == ' ' || v[v.Length - 1] == ' '));
                            sb.Append(needQ ? "\"" + v.Replace("\"", "\"\"") + "\"" : v);
                        }
                    }
                    sb.Append("\r\n");
                }
            }
            var enc = new UTF8Encoding(bom);
            var pre = enc.GetPreamble();
            var body = enc.GetBytes(sb.ToString());
            var all = new byte[pre.Length + body.Length];
            Buffer.BlockCopy(pre, 0, all, 0, pre.Length);
            Buffer.BlockCopy(body, 0, all, pre.Length, body.Length);
            return all;
        }
    }

    // =====================================================================
    // XLSX 写入（内联字符串，无共享字符串表；最小合规包）
    // =====================================================================
    internal static class XlsxWriter
    {
        internal static byte[] Write(TableSheetData[] sheets, bool numbersAsNumbers)
        {
            var entries = new List<KeyValuePair<string, byte[]>>();
            var utf8 = new UTF8Encoding(false);
            var ct = new StringBuilder();
            ct.Append("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>");
            ct.Append("<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">");
            ct.Append("<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>");
            ct.Append("<Default Extension=\"xml\" ContentType=\"application/xml\"/>");
            ct.Append("<Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>");
            ct.Append("<Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/>");
            for (int i = 0; i < sheets.Length; i++)
                ct.Append("<Override PartName=\"/xl/worksheets/sheet" + (i + 1) + ".xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>");
            ct.Append("</Types>");
            entries.Add(new KeyValuePair<string, byte[]>("[Content_Types].xml", utf8.GetBytes(ct.ToString())));

            entries.Add(new KeyValuePair<string, byte[]>("_rels/.rels", utf8.GetBytes(
                "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">" +
                "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>")));

            var wb = new StringBuilder();
            var wbRels = new StringBuilder();
            wb.Append("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets>");
            wbRels.Append("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">");
            var usedNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            for (int i = 0; i < sheets.Length; i++)
            {
                string name = SanitizeSheetName(sheets[i].name, i + 1);
                string unique = name; int k = 2;
                while (!usedNames.Add(unique)) { string suf = "(" + k++ + ")"; unique = (name.Length + suf.Length > 31 ? name.Substring(0, 31 - suf.Length) : name) + suf; }
                wb.Append("<sheet name=\"" + Esc(unique) + "\" sheetId=\"" + (i + 1) + "\" r:id=\"rId" + (i + 1) + "\"/>");
                wbRels.Append("<Relationship Id=\"rId" + (i + 1) + "\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet" + (i + 1) + ".xml\"/>");
                entries.Add(new KeyValuePair<string, byte[]>("xl/worksheets/sheet" + (i + 1) + ".xml", utf8.GetBytes(SheetXml(sheets[i].rows, numbersAsNumbers))));
            }
            wb.Append("</sheets></workbook>");
            wbRels.Append("<Relationship Id=\"rId" + (sheets.Length + 1) + "\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/></Relationships>");
            entries.Add(new KeyValuePair<string, byte[]>("xl/workbook.xml", utf8.GetBytes(wb.ToString())));
            entries.Add(new KeyValuePair<string, byte[]>("xl/_rels/workbook.xml.rels", utf8.GetBytes(wbRels.ToString())));
            entries.Add(new KeyValuePair<string, byte[]>("xl/styles.xml", utf8.GetBytes(
                "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">" +
                "<fonts count=\"1\"><font><sz val=\"11\"/><name val=\"等线\"/><family val=\"2\"/><charset val=\"134\"/></font></fonts>" +
                "<fills count=\"2\"><fill><patternFill patternType=\"none\"/></fill><fill><patternFill patternType=\"gray125\"/></fill></fills>" +
                "<borders count=\"1\"><border><left/><right/><top/><bottom/><diagonal/></border></borders>" +
                "<cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/></cellStyleXfs>" +
                "<cellXfs count=\"2\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/><xf numFmtId=\"49\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\" applyNumberFormat=\"1\"/></cellXfs>" +
                "<cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles></styleSheet>")));
            return MiniZip.Write(entries);
        }

        private static string SheetXml(string[][] rows, bool numbersAsNumbers)
        {
            var sb = new StringBuilder();
            sb.Append("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><sheetData>");
            if (rows != null)
            {
                for (int r = 0; r < rows.Length; r++)
                {
                    var row = rows[r];
                    if (row == null || row.Length == 0) continue;
                    sb.Append("<row r=\"").Append(r + 1).Append("\">");
                    for (int c = 0; c < row.Length; c++)
                    {
                        string v = row[c];
                        if (string.IsNullOrEmpty(v)) continue;
                        string reference = ColName(c) + (r + 1);
                        double d;
                        if (numbersAsNumbers && IsPlainNumber(v) && double.TryParse(v, NumberStyles.Float, CultureInfo.InvariantCulture, out d))
                            sb.Append("<c r=\"").Append(reference).Append("\"><v>").Append(d.ToString("R", CultureInfo.InvariantCulture)).Append("</v></c>");
                        else
                            sb.Append("<c r=\"").Append(reference).Append("\" t=\"inlineStr\" s=\"1\"><is><t xml:space=\"preserve\">").Append(Esc(v)).Append("</t></is></c>");
                    }
                    sb.Append("</row>");
                }
            }
            sb.Append("</sheetData></worksheet>");
            return sb.ToString();
        }

        private static bool IsPlainNumber(string v)
        {
            // 不把 "001"、长编号、身份证号等写成数值，避免丢失前导零与精度
            if (v.Length == 0 || v.Length > 15) return false;
            int start = v[0] == '-' ? 1 : 0;
            if (start >= v.Length) return false;
            if (v.Length - start > 1 && v[start] == '0' && v[start + 1] != '.') return false;
            bool dot = false;
            for (int i = start; i < v.Length; i++)
            {
                if (v[i] == '.') { if (dot) return false; dot = true; continue; }
                if (v[i] < '0' || v[i] > '9') return false;
            }
            return v[v.Length - 1] != '.';
        }

        internal static string ColName(int c)
        {
            var sb = new StringBuilder();
            c++;
            while (c > 0) { int m = (c - 1) % 26; sb.Insert(0, (char)('A' + m)); c = (c - 1) / 26; }
            return sb.ToString();
        }

        private static string SanitizeSheetName(string name, int idx)
        {
            string s = string.IsNullOrWhiteSpace(name) ? "Sheet" + idx : name.Trim();
            foreach (char ch in new[] { '\\', '/', '?', '*', '[', ']', ':' }) s = s.Replace(ch, '_');
            if (s.Length > 31) s = s.Substring(0, 31);
            return s;
        }

        private static string Esc(string s)
        {
            var sb = new StringBuilder(s.Length + 8);
            foreach (char c in s)
            {
                switch (c)
                {
                    case '<': sb.Append("&lt;"); break;
                    case '>': sb.Append("&gt;"); break;
                    case '&': sb.Append("&amp;"); break;
                    case '"': sb.Append("&quot;"); break;
                    default:
                        if (c < 0x20 && c != '\t' && c != '\n' && c != '\r') continue; // XML 非法控制字符
                        sb.Append(c); break;
                }
            }
            return sb.ToString();
        }
    }
}
