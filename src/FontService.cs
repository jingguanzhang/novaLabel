using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.Serialization;
using System.Text;
using Microsoft.Win32;

namespace WebView2FastTemplate
{
    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class SystemFontInfo
    {
        [DataMember(Name = "name")] public string name;
        [DataMember(Name = "value")] public string value;
        [DataMember(Name = "family")] public string family;
        [DataMember(Name = "familyEn")] public string familyEn;
        [DataMember(Name = "fullName")] public string fullName;
        [DataMember(Name = "fullNameEn")] public string fullNameEn;
        [DataMember(Name = "postscriptName")] public string postscriptName;
        [DataMember(Name = "style")] public string style;
        [DataMember(Name = "isTtc")] public bool isTtc;
        [DataMember(Name = "faceIndex")] public int faceIndex;
    }

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class FontListResult
    {
        [DataMember(Name = "fonts")] public SystemFontInfo[] fonts;
        [DataMember(Name = "count")] public int count;
    }

#pragma warning disable 0649
    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class FontListRequest
    {
        [DataMember(Name = "refresh")] public bool refresh;
    }

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class FontDataRequest
    {
        [DataMember(Name = "value")] public string value;
        [DataMember(Name = "postscriptName")] public string postscriptName;
    }
#pragma warning restore 0649

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class FontDataResult
    {
        [DataMember(Name = "ok")] public bool ok;
        [DataMember(Name = "value")] public string value;
        [DataMember(Name = "dataBase64")] public string dataBase64;
    }

    /// <summary>
    /// Native Windows font enumerator & OpenType/TrueType/TTC name-table parser:
    /// - Scans both system (C:\Windows\Fonts / HKLM) and per-user (%LOCALAPPDATA%\Microsoft\Windows\Fonts / HKCU) fonts
    /// - Expands every face inside .ttc/.otc TrueType Collections (e.g. SimSun + NSimSun, Microsoft YaHei + UI)
    /// - Preserves every weight/style in multi-weight families (e.g. DengXian Regular / Bold / Light)
    /// - Extracts localized display names (zh-CN / current Windows UI LCID) matching Microsoft Word
    /// - Extracts standalone single-face TTF/OTF bytes (including from TTC) for barcode engines (bwip-js)
    /// </summary>
    internal static class FontService
    {
        private sealed class FontSourceEntry
        {
            public string FilePath;
            public int FaceIndex;
            public bool IsTtc;
        }

        internal sealed class GdiFontRecord
        {
            public string[] GdiFamilyCandidates;
            public int IntrinsicWeight;
            public bool IntrinsicBold;
            public bool IntrinsicItalic;
            public string FilePath;
            public int FaceIndex;
            public bool IsTtc;
        }

        private static readonly object CacheLock = new object();
        private static SystemFontInfo[] CachedFonts;
        private static Dictionary<string, FontSourceEntry> FontLookup =
            new Dictionary<string, FontSourceEntry>(StringComparer.OrdinalIgnoreCase);
        private static Dictionary<string, GdiFontRecord> GdiFontLookup =
            new Dictionary<string, GdiFontRecord>(StringComparer.OrdinalIgnoreCase);
        private static Dictionary<string, GdiFontRecord> GdiFontFallbackLookup =
            new Dictionary<string, GdiFontRecord>(StringComparer.OrdinalIgnoreCase);

        private const uint TAG_TTCF = 0x74746366; // "ttcf"
        private const uint TAG_NAME = 0x6E616D65; // "name"
        private const uint TAG_OS2 = 0x4F532F32;  // "OS/2"
        private const uint TAG_OTTO = 0x4F54544F; // "OTTO"
        private const uint TAG_TRUE = 0x74727565; // "true"
        private const uint TAG_SFNT_TTF = 0x00010000;

        internal static FontListResult ListFonts(bool forceRefresh)
        {
            lock (CacheLock)
            {
                if (!forceRefresh && CachedFonts != null)
                {
                    return new FontListResult
                    {
                        fonts = CachedFonts,
                        count = CachedFonts.Length
                    };
                }
            }

            var filePaths = CollectInstalledFontFiles();
            var fonts = new List<SystemFontInfo>(filePaths.Count);
            var lookup = new Dictionary<string, FontSourceEntry>(StringComparer.OrdinalIgnoreCase);
            var gdiLookup = new Dictionary<string, GdiFontRecord>(StringComparer.OrdinalIgnoreCase);
            var gdiFallback = new Dictionary<string, GdiFontRecord>(StringComparer.OrdinalIgnoreCase);
            var seenValues = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            int uiLcid = CultureInfo.CurrentUICulture.LCID;

            foreach (string path in filePaths)
            {
                try
                {
                    ParseFontFile(path, uiLcid, fonts, lookup, gdiLookup, gdiFallback, seenValues);
                }
                catch { }
            }

            // Sort: Chinese-named fonts first (zh-CN collation), then Latin/other fonts (alphabetical)
            var zhCompare = new CultureInfo("zh-CN").CompareInfo;
            fonts.Sort((a, b) =>
            {
                bool aCjk = ContainsCjk(a.name);
                bool bCjk = ContainsCjk(b.name);
                if (aCjk != bCjk) return aCjk ? -1 : 1;
                if (aCjk)
                {
                    int cmp = zhCompare.Compare(a.name, b.name, CompareOptions.IgnoreCase);
                    if (cmp != 0) return cmp;
                }
                return string.Compare(a.name, b.name, StringComparison.OrdinalIgnoreCase);
            });

            var arr = fonts.ToArray();
            lock (CacheLock)
            {
                CachedFonts = arr;
                FontLookup = lookup;
                GdiFontLookup = gdiLookup;
                GdiFontFallbackLookup = gdiFallback;
            }
            if (forceRefresh)
            {
                PrinterVectorRenderer.InvalidateFontCache();
            }

            return new FontListResult
            {
                fonts = arr,
                count = arr.Length
            };
        }

        internal static bool TryResolveGdiFont(string fontKey, out GdiFontRecord record)
        {
            record = null;
            if (string.IsNullOrWhiteSpace(fontKey)) return false;
            string key = fontKey.Trim();

            bool needInit = false;
            lock (CacheLock)
            {
                if (CachedFonts == null)
                {
                    needInit = true;
                }
                else if (GdiFontLookup.TryGetValue(key, out record) ||
                         GdiFontFallbackLookup.TryGetValue(key, out record))
                {
                    return record != null;
                }
            }

            if (needInit)
            {
                ListFonts(false);
                lock (CacheLock)
                {
                    if (GdiFontLookup.TryGetValue(key, out record) ||
                        GdiFontFallbackLookup.TryGetValue(key, out record))
                    {
                        return record != null;
                    }
                }
            }

            return false;
        }

        internal static FontDataResult GetFontData(FontDataRequest req)
        {
            string key = req != null
                ? (!string.IsNullOrWhiteSpace(req.value) ? req.value.Trim() : (req.postscriptName ?? "").Trim())
                : "";
            if (string.IsNullOrEmpty(key))
            {
                return new FontDataResult { ok = false, value = "", dataBase64 = "" };
            }

            // Ensure font index is populated
            FontSourceEntry entry = null;
            lock (CacheLock)
            {
                if (CachedFonts != null) FontLookup.TryGetValue(key, out entry);
            }
            if (entry == null)
            {
                ListFonts(false);
                lock (CacheLock)
                {
                    FontLookup.TryGetValue(key, out entry);
                }
            }

            if (entry == null || string.IsNullOrEmpty(entry.FilePath) || !File.Exists(entry.FilePath))
            {
                return new FontDataResult { ok = false, value = key, dataBase64 = "" };
            }

            byte[] bytes;
            if (entry.IsTtc)
            {
                bytes = ExtractTtcFaceAsStandaloneTtf(entry.FilePath, entry.FaceIndex);
            }
            else
            {
                bytes = File.ReadAllBytes(entry.FilePath);
            }

            if (bytes == null || bytes.Length == 0)
            {
                return new FontDataResult { ok = false, value = key, dataBase64 = "" };
            }

            return new FontDataResult
            {
                ok = true,
                value = key,
                dataBase64 = Convert.ToBase64String(bytes)
            };
        }

        private static List<string> CollectInstalledFontFiles()
        {
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var list = new List<string>();
            string winFontsDir = Environment.GetFolderPath(Environment.SpecialFolder.Fonts);
            string localFontsDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Microsoft", "Windows", "Fonts");

            Action<string> addFile = (p) =>
            {
                if (string.IsNullOrWhiteSpace(p)) return;
                string ext = Path.GetExtension(p);
                if (!IsSupportedFontExtension(ext)) return;
                try
                {
                    string full = Path.GetFullPath(p);
                    if (File.Exists(full) && seen.Add(full))
                    {
                        list.Add(full);
                    }
                }
                catch { }
            };

            // 1. Registry HKLM & HKCU installed fonts
            ScanRegistryFonts(Registry.LocalMachine, @"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts", winFontsDir, addFile);
            ScanRegistryFonts(Registry.CurrentUser, @"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts", localFontsDir, addFile);

            // 2. Direct folder scan (catches any font file present in system/user font dirs)
            ScanFontDirectory(winFontsDir, addFile);
            ScanFontDirectory(localFontsDir, addFile);

            return list;
        }

        private static void ScanRegistryFonts(RegistryKey root, string subKeyPath, string defaultDir, Action<string> addFile)
        {
            try
            {
                using (var key = root.OpenSubKey(subKeyPath, false))
                {
                    if (key == null) return;
                    foreach (string valName in key.GetValueNames())
                    {
                        string raw = key.GetValue(valName) as string;
                        if (string.IsNullOrWhiteSpace(raw)) continue;
                        raw = raw.Trim();
                        string resolved = Path.IsPathRooted(raw) ? raw : Path.Combine(defaultDir, raw);
                        addFile(resolved);
                    }
                }
            }
            catch { }
        }

        private static void ScanFontDirectory(string dir, Action<string> addFile)
        {
            try
            {
                if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) return;
                foreach (string file in Directory.GetFiles(dir))
                {
                    addFile(file);
                }
            }
            catch { }
        }

        private static bool IsSupportedFontExtension(string ext)
        {
            if (string.IsNullOrEmpty(ext)) return false;
            return ext.Equals(".ttf", StringComparison.OrdinalIgnoreCase) ||
                   ext.Equals(".otf", StringComparison.OrdinalIgnoreCase) ||
                   ext.Equals(".ttc", StringComparison.OrdinalIgnoreCase) ||
                   ext.Equals(".otc", StringComparison.OrdinalIgnoreCase);
        }

        private static void ParseFontFile(
            string filePath, int uiLcid,
            List<SystemFontInfo> output,
            Dictionary<string, FontSourceEntry> lookup,
            Dictionary<string, GdiFontRecord> gdiLookup,
            Dictionary<string, GdiFontRecord> gdiFallback,
            HashSet<string> seenValues)
        {
            using (var fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            {
                if (fs.Length < 12) return;
                byte[] header = new byte[12];
                if (ReadExact(fs, header, 0, 12) < 12) return;

                uint magic = ReadUInt32BE(header, 0);
                if (magic == TAG_TTCF)
                {
                    int numFonts = (int)ReadUInt32BE(header, 8);
                    if (numFonts <= 0 || numFonts > 128) return;
                    byte[] offBuf = new byte[numFonts * 4];
                    if (ReadExact(fs, offBuf, 0, offBuf.Length) < offBuf.Length) return;

                    for (int faceIdx = 0; faceIdx < numFonts; faceIdx++)
                    {
                        uint sfntOffset = ReadUInt32BE(offBuf, faceIdx * 4);
                        ParseSingleFace(fs, filePath, sfntOffset, true, faceIdx, uiLcid, output, lookup, gdiLookup, gdiFallback, seenValues);
                    }
                }
                else if (magic == TAG_SFNT_TTF || magic == TAG_OTTO || magic == TAG_TRUE)
                {
                    ParseSingleFace(fs, filePath, 0, false, 0, uiLcid, output, lookup, gdiLookup, gdiFallback, seenValues);
                }
            }
        }

        private static void ParseSingleFace(
            FileStream fs, string filePath, long sfntOffset, bool isTtc, int faceIndex, int uiLcid,
            List<SystemFontInfo> output,
            Dictionary<string, FontSourceEntry> lookup,
            Dictionary<string, GdiFontRecord> gdiLookup,
            Dictionary<string, GdiFontRecord> gdiFallback,
            HashSet<string> seenValues)
        {
            if (sfntOffset < 0 || sfntOffset + 12 > fs.Length) return;
            fs.Seek(sfntOffset, SeekOrigin.Begin);
            byte[] sfntHdr = new byte[12];
            if (ReadExact(fs, sfntHdr, 0, 12) < 12) return;

            uint sfntVer = ReadUInt32BE(sfntHdr, 0);
            if (sfntVer != TAG_SFNT_TTF && sfntVer != TAG_OTTO && sfntVer != TAG_TRUE) return;

            int numTables = ReadUInt16BE(sfntHdr, 4);
            if (numTables <= 0 || numTables > 512) return;

            byte[] dirBuf = new byte[numTables * 16];
            if (ReadExact(fs, dirBuf, 0, dirBuf.Length) < dirBuf.Length) return;

            uint nameOffset = 0;
            uint nameLength = 0;
            uint os2Offset = 0;
            uint os2Length = 0;
            for (int i = 0; i < numTables; i++)
            {
                int off = i * 16;
                uint tag = ReadUInt32BE(dirBuf, off);
                if (tag == TAG_NAME)
                {
                    nameOffset = ReadUInt32BE(dirBuf, off + 8);
                    nameLength = ReadUInt32BE(dirBuf, off + 12);
                }
                else if (tag == TAG_OS2)
                {
                    os2Offset = ReadUInt32BE(dirBuf, off + 8);
                    os2Length = ReadUInt32BE(dirBuf, off + 12);
                }
            }

            if (nameOffset == 0 || nameLength < 6 || nameLength > 2 * 1024 * 1024) return;
            if ((long)nameOffset + nameLength > fs.Length) return;

            bool hasOs2Selection = false;
            ushort os2FsSelection = 0;
            int os2WeightClass = 0;
            if (os2Offset > 0 && os2Length >= 64 && (long)os2Offset + 64 <= fs.Length)
            {
                fs.Seek((long)os2Offset, SeekOrigin.Begin);
                byte[] os2Buf = new byte[64];
                if (ReadExact(fs, os2Buf, 0, 64) == 64)
                {
                    os2WeightClass = ReadUInt16BE(os2Buf, 4);
                    os2FsSelection = ReadUInt16BE(os2Buf, 62);
                    hasOs2Selection = true;
                }
            }

            fs.Seek(nameOffset, SeekOrigin.Begin);
            byte[] nameTable = new byte[nameLength];
            if (ReadExact(fs, nameTable, 0, (int)nameLength) < 6) return;

            int count = ReadUInt16BE(nameTable, 2);
            int stringOffset = ReadUInt16BE(nameTable, 4);
            if (count <= 0 || stringOffset >= nameTable.Length) return;

            var localNames = new Dictionary<int, string>();
            var localScores = new Dictionary<int, int>();
            var enNames = new Dictionary<int, string>();
            var enScores = new Dictionary<int, int>();
            var allName1 = new List<string>();
            var allName4 = new List<string>();
            var allName16 = new List<string>();

            for (int i = 0; i < count; i++)
            {
                int recOff = 6 + i * 12;
                if (recOff + 12 > nameTable.Length) break;

                int platformId = ReadUInt16BE(nameTable, recOff);
                int encodingId = ReadUInt16BE(nameTable, recOff + 2);
                int langId = ReadUInt16BE(nameTable, recOff + 4);
                int nameId = ReadUInt16BE(nameTable, recOff + 6);
                int strLen = ReadUInt16BE(nameTable, recOff + 8);
                int strOff = ReadUInt16BE(nameTable, recOff + 10);

                if (nameId != 1 && nameId != 2 && nameId != 4 && nameId != 6 && nameId != 16 && nameId != 17)
                    continue;
                if (strLen <= 0) continue;

                int absOff = stringOffset + strOff;
                if (absOff < 0 || absOff + strLen > nameTable.Length) continue;

                string decoded = DecodeNameRecord(nameTable, absOff, strLen, platformId, encodingId);
                if (string.IsNullOrWhiteSpace(decoded)) continue;
                decoded = decoded.Trim('\0', ' ', '\t', '\r', '\n');
                if (string.IsNullOrEmpty(decoded)) continue;

                if (!decoded.StartsWith("@"))
                {
                    if (nameId == 1) allName1.Add(decoded);
                    else if (nameId == 4) allName4.Add(decoded);
                    else if (nameId == 16) allName16.Add(decoded);
                }

                int locScore = ScoreLocalizedName(platformId, encodingId, langId, uiLcid);
                int prevLocScore;
                if (locScore > 0 && (!localScores.TryGetValue(nameId, out prevLocScore) || locScore > prevLocScore))
                {
                    localScores[nameId] = locScore;
                    localNames[nameId] = decoded;
                }

                int eScore = ScoreEnglishName(platformId, encodingId, langId);
                int prevEnScore;
                if (eScore > 0 && (!enScores.TryGetValue(nameId, out prevEnScore) || eScore > prevEnScore))
                {
                    enScores[nameId] = eScore;
                    enNames[nameId] = decoded;
                }
            }

            string fam1Local = GetDict(localNames, 1);
            string fam16Local = GetDict(localNames, 16);
            string fam1En = GetDict(enNames, 1);
            string fam16En = GetDict(enNames, 16);

            string sub2Local = GetDict(localNames, 2);
            string sub17Local = GetDict(localNames, 17);
            string sub2En = GetDict(enNames, 2);
            string sub17En = GetDict(enNames, 17);

            string full4Local = GetDict(localNames, 4);
            string full4En = GetDict(enNames, 4);
            string psName = GetDict(enNames, 6);
            if (string.IsNullOrEmpty(psName)) psName = GetDict(localNames, 6);

            string familyLocal = !string.IsNullOrEmpty(fam16Local) ? fam16Local : (!string.IsNullOrEmpty(fam1Local) ? fam1Local : (!string.IsNullOrEmpty(fam16En) ? fam16En : fam1En));
            string familyEn = !string.IsNullOrEmpty(fam16En) ? fam16En : (!string.IsNullOrEmpty(fam1En) ? fam1En : familyLocal);
            string styleLocal = !string.IsNullOrEmpty(sub17Local) ? sub17Local : (!string.IsNullOrEmpty(sub2Local) ? sub2Local : (!string.IsNullOrEmpty(sub17En) ? sub17En : sub2En));
            string styleEn = !string.IsNullOrEmpty(sub17En) ? sub17En : (!string.IsNullOrEmpty(sub2En) ? sub2En : styleLocal);

            // Skip GDI vertical-writing '@' aliases
            if ((!string.IsNullOrEmpty(familyLocal) && familyLocal.StartsWith("@")) ||
                (!string.IsNullOrEmpty(familyEn) && familyEn.StartsWith("@")) ||
                (!string.IsNullOrEmpty(full4Local) && full4Local.StartsWith("@")))
            {
                return;
            }

            // Build Word-accurate localized display name:
            // - If full4Local is localized (contains CJK when familyLocal contains CJK), use full4Local
            // - If font only localized familyLocal (nameID 1/16) into CJK while nameID 4 stayed English,
            //   synthesize "<familyLocal>" or "<familyLocal> <style>" so it matches Microsoft Word!
            string displayName = BuildDisplayName(familyLocal, styleLocal, styleEn, full4Local, full4En);
            if (string.IsNullOrWhiteSpace(displayName)) return;

            string fullEn = !string.IsNullOrEmpty(full4En) ? full4En : BuildDisplayName(familyEn, styleEn, styleEn, "", "");
            bool validPs = !string.IsNullOrEmpty(psName) && !psName.StartsWith("-") && !IsRegularStyle(psName);
            string stableValue = validPs ? psName : (!string.IsNullOrEmpty(fullEn) ? fullEn : (!string.IsNullOrEmpty(familyEn) ? familyEn : displayName));

            // Deduplicate per face (never collapse distinct weights or TTC sub-fonts)
            if (!seenValues.Add(stableValue))
            {
                return;
            }

            var info = new SystemFontInfo
            {
                name = displayName,
                value = stableValue,
                family = familyLocal ?? displayName,
                familyEn = familyEn ?? displayName,
                fullName = !string.IsNullOrEmpty(full4Local) ? full4Local : displayName,
                fullNameEn = fullEn ?? displayName,
                postscriptName = psName ?? "",
                style = styleLocal ?? "Regular",
                isTtc = isTtc,
                faceIndex = faceIndex
            };
            output.Add(info);

            var srcEntry = new FontSourceEntry
            {
                FilePath = filePath,
                FaceIndex = faceIndex,
                IsTtc = isTtc
            };

            RegisterLookup(lookup, stableValue, srcEntry);
            RegisterLookup(lookup, psName, srcEntry);
            RegisterLookup(lookup, fullEn, srcEntry);
            RegisterLookup(lookup, displayName, srcEntry);
            if (IsRegularStyle(styleEn) || IsRegularStyle(styleLocal))
            {
                RegisterLookup(lookup, familyEn, srcEntry);
                RegisterLookup(lookup, familyLocal, srcEntry);
                RegisterLookup(lookup, fam1En, srcEntry);
                RegisterLookup(lookup, fam1Local, srcEntry);
            }

            // Build GDI+ font resolution record:
            // Windows GDI+ FontFamily uses OpenType nameID 1 (legacy GDI family) + OS/2 fsSelection (Bold/Italic)
            // rather than PostScript name (nameID 6) or Typographic family (nameID 16).
            bool intrinsicBold = hasOs2Selection
                ? (os2FsSelection & 0x0020) != 0
                : (IsGdiBoldSubfamily(sub2En) || IsGdiBoldSubfamily(sub2Local));
            bool intrinsicItalic = hasOs2Selection
                ? (os2FsSelection & 0x0001) != 0
                : (IsGdiItalicSubfamily(sub2En) || IsGdiItalicSubfamily(sub2Local));

            var candList = new List<string>();
            var candSeen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            Action<string> addCand = (s) =>
            {
                if (string.IsNullOrWhiteSpace(s)) return;
                string t = s.Trim();
                if (t.StartsWith("@")) return;
                if (candSeen.Add(t)) candList.Add(t);
            };
            addCand(fam1Local);
            addCand(fam1En);
            for (int i = 0; i < allName1.Count; i++) addCand(allName1[i]);
            addCand(full4Local);
            addCand(full4En);
            addCand(displayName);
            addCand(familyLocal);
            addCand(familyEn);

            int intrinsicWeight = (os2WeightClass >= 100 && os2WeightClass <= 950)
                ? Math.Min(900, Math.Max(100, os2WeightClass))
                : (intrinsicBold ? 700 : 400);

            var gdiRec = new GdiFontRecord
            {
                GdiFamilyCandidates = candList.ToArray(),
                IntrinsicWeight = intrinsicWeight,
                IntrinsicBold = intrinsicBold,
                IntrinsicItalic = intrinsicItalic,
                FilePath = filePath,
                FaceIndex = faceIndex,
                IsTtc = isTtc
            };

            RegisterLookup(gdiLookup, stableValue, gdiRec);
            RegisterLookup(gdiLookup, psName, gdiRec);
            RegisterLookup(gdiLookup, fullEn, gdiRec);
            RegisterLookup(gdiLookup, full4Local, gdiRec);
            RegisterLookup(gdiLookup, full4En, gdiRec);
            RegisterLookup(gdiLookup, displayName, gdiRec);
            for (int i = 0; i < allName4.Count; i++) RegisterLookup(gdiLookup, allName4[i], gdiRec);

            bool isRegularFace = !intrinsicBold && !intrinsicItalic &&
                (IsRegularStyle(sub2En) || IsRegularStyle(sub2Local) || IsRegularStyle(styleEn) || IsRegularStyle(styleLocal));
            var famTarget = isRegularFace ? gdiLookup : gdiFallback;
            RegisterLookup(famTarget, fam1Local, gdiRec);
            RegisterLookup(famTarget, fam1En, gdiRec);
            RegisterLookup(famTarget, familyLocal, gdiRec);
            RegisterLookup(famTarget, familyEn, gdiRec);
            for (int i = 0; i < allName1.Count; i++) RegisterLookup(famTarget, allName1[i], gdiRec);
            for (int i = 0; i < allName16.Count; i++) RegisterLookup(famTarget, allName16[i], gdiRec);
        }

        private static bool IsGdiBoldSubfamily(string sub)
        {
            if (string.IsNullOrWhiteSpace(sub)) return false;
            string s = sub.Trim();
            return s.Equals("Bold", StringComparison.OrdinalIgnoreCase) ||
                   s.Equals("Bold Italic", StringComparison.OrdinalIgnoreCase) ||
                   s.Equals("Bold Oblique", StringComparison.OrdinalIgnoreCase) ||
                   s.Equals("BoldItalic", StringComparison.OrdinalIgnoreCase) ||
                   s.Equals("BoldOblique", StringComparison.OrdinalIgnoreCase) ||
                   s.Equals("粗体", StringComparison.OrdinalIgnoreCase) ||
                   s.Equals("粗斜体", StringComparison.OrdinalIgnoreCase) ||
                   s.Equals("粗體", StringComparison.OrdinalIgnoreCase) ||
                   s.Equals("粗斜體", StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsGdiItalicSubfamily(string sub)
        {
            if (string.IsNullOrWhiteSpace(sub)) return false;
            string s = sub.Trim();
            return s.IndexOf("Italic", StringComparison.OrdinalIgnoreCase) >= 0 ||
                   s.IndexOf("Oblique", StringComparison.OrdinalIgnoreCase) >= 0 ||
                   s.IndexOf("斜体", StringComparison.OrdinalIgnoreCase) >= 0 ||
                   s.IndexOf("斜體", StringComparison.OrdinalIgnoreCase) >= 0;
        }

        private static void RegisterLookup<T>(Dictionary<string, T> lookup, string key, T entry)
        {
            if (string.IsNullOrWhiteSpace(key)) return;
            string k = key.Trim();
            if (!lookup.ContainsKey(k))
            {
                lookup[k] = entry;
            }
        }

        private static string BuildDisplayName(
            string familyLocal, string styleLocal, string styleEn, string full4Local, string full4En)
        {
            bool famHasCjk = ContainsCjk(familyLocal);
            bool full4HasCjk = ContainsCjk(full4Local);

            // If nameID 4 itself is localized in CJK (or family has no CJK), nameID 4 is usually the exact Word name
            if (!string.IsNullOrEmpty(full4Local) && (!famHasCjk || full4HasCjk))
            {
                // Strip redundant trailing " Regular" / " 常规" if full name equals family + Regular
                if (!string.IsNullOrEmpty(familyLocal) &&
                    (string.Equals(full4Local, familyLocal + " Regular", StringComparison.OrdinalIgnoreCase) ||
                     string.Equals(full4Local, familyLocal + " 常规", StringComparison.OrdinalIgnoreCase)))
                {
                    return familyLocal;
                }
                return full4Local;
            }

            // Font localized family (nameID 1/16) in CJK, but left nameID 4 in English -> combine localized family + style
            if (!string.IsNullOrEmpty(familyLocal))
            {
                string st = !string.IsNullOrEmpty(styleLocal) ? styleLocal : styleEn;
                if (string.IsNullOrEmpty(st) || IsRegularStyle(st))
                {
                    return familyLocal;
                }
                if (familyLocal.EndsWith(st, StringComparison.OrdinalIgnoreCase))
                {
                    return familyLocal;
                }
                return familyLocal + " " + st;
            }

            return !string.IsNullOrEmpty(full4Local) ? full4Local : full4En;
        }

        private static bool IsRegularStyle(string style)
        {
            if (string.IsNullOrWhiteSpace(style)) return true;
            string s = style.Trim();
            return s.Equals("Regular", StringComparison.OrdinalIgnoreCase) ||
                   s.Equals("Normal", StringComparison.OrdinalIgnoreCase) ||
                   s.Equals("Roman", StringComparison.OrdinalIgnoreCase) ||
                   s.Equals("Book", StringComparison.OrdinalIgnoreCase) ||
                   s.Equals("Plain", StringComparison.OrdinalIgnoreCase) ||
                   s.Equals("常规", StringComparison.OrdinalIgnoreCase) ||
                   s.Equals("标准", StringComparison.OrdinalIgnoreCase) ||
                   s.Equals("正常", StringComparison.OrdinalIgnoreCase);
        }

        private static int ScoreLocalizedName(int platformId, int encodingId, int langId, int uiLcid)
        {
            // Platform 3 = Windows, encodingId 1 = Unicode BMP, 10 = Unicode UCS-4
            if (platformId == 3 && (encodingId == 1 || encodingId == 10))
            {
                if (langId == uiLcid) return 1000;
                if (langId == 0x0804) return 950; // zh-CN
                if (langId == 0x1004) return 920; // zh-SG
                if (langId == 0x0404) return 900; // zh-TW
                if (langId == 0x0C04) return 890; // zh-HK
                if (langId == 0x1404) return 880; // zh-MO
                if (langId == 0x0409) return 500; // en-US
                if ((langId & 0xFF) == 0x09) return 450; // other English
                return 300;
            }
            if (platformId == 0) return 200; // Unicode
            if (platformId == 1 && encodingId == 0 && langId == 0) return 100; // Mac Roman English
            return 0;
        }

        private static int ScoreEnglishName(int platformId, int encodingId, int langId)
        {
            if (platformId == 3 && (encodingId == 1 || encodingId == 10))
            {
                if (langId == 0x0409) return 1000; // en-US
                if ((langId & 0xFF) == 0x09) return 900;
                return 200;
            }
            if (platformId == 0) return 150;
            if (platformId == 1 && encodingId == 0 && langId == 0) return 800; // Mac Roman English
            return 0;
        }

        private static string DecodeNameRecord(byte[] buf, int offset, int length, int platformId, int encodingId)
        {
            try
            {
                if (platformId == 3 || platformId == 0)
                {
                    if (length < 2) return null;
                    return Encoding.BigEndianUnicode.GetString(buf, offset, length);
                }
                if (platformId == 1 && encodingId == 0)
                {
                    return Encoding.GetEncoding(1252).GetString(buf, offset, length);
                }
            }
            catch { }
            return null;
        }

        private static bool ContainsCjk(string s)
        {
            if (string.IsNullOrEmpty(s)) return false;
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                if ((c >= 0x4E00 && c <= 0x9FFF) || (c >= 0x3400 && c <= 0x4DBF) || (c >= 0xF900 && c <= 0xFAFF))
                {
                    return true;
                }
            }
            return false;
        }

        /// <summary>
        /// Extracts a single standalone TTF/OTF font binary from a .ttc/.otc TrueType Collection at the given faceIndex.
        /// </summary>
        private static byte[] ExtractTtcFaceAsStandaloneTtf(string filePath, int faceIndex)
        {
            byte[] ttc = File.ReadAllBytes(filePath);
            if (ttc.Length < 16 || ReadUInt32BE(ttc, 0) != TAG_TTCF) return ttc;

            int numFonts = (int)ReadUInt32BE(ttc, 8);
            if (faceIndex < 0 || faceIndex >= numFonts) faceIndex = 0;
            int sfntOffset = (int)ReadUInt32BE(ttc, 12 + faceIndex * 4);
            if (sfntOffset < 0 || sfntOffset + 12 > ttc.Length) return null;

            int numTables = ReadUInt16BE(ttc, sfntOffset + 4);
            int headerSize = 12 + numTables * 16;
            if (sfntOffset + headerSize > ttc.Length) return null;

            using (var ms = new MemoryStream())
            {
                // Copy 12-byte sfnt header
                ms.Write(ttc, sfntOffset, 12);

                int nextDataOffset = (headerSize + 3) & ~3;
                var tableSlices = new List<KeyValuePair<int, int>>(numTables);
                byte[] dirEntry = new byte[16];

                for (int i = 0; i < numTables; i++)
                {
                    int srcEntryOff = sfntOffset + 12 + i * 16;
                    Buffer.BlockCopy(ttc, srcEntryOff, dirEntry, 0, 16);
                    int origOffset = (int)ReadUInt32BE(ttc, srcEntryOff + 8);
                    int tblLen = (int)ReadUInt32BE(ttc, srcEntryOff + 12);
                    if (origOffset < 0 || tblLen < 0 || origOffset + tblLen > ttc.Length)
                    {
                        return null;
                    }
                    WriteUInt32BE(dirEntry, 8, (uint)nextDataOffset);
                    ms.Write(dirEntry, 0, 16);
                    tableSlices.Add(new KeyValuePair<int, int>(origOffset, tblLen));
                    nextDataOffset += (tblLen + 3) & ~3;
                }

                // Pad header to 4-byte boundary if needed
                while ((ms.Length & 3) != 0) ms.WriteByte(0);

                // Write each table's data padded to 4-byte boundary
                for (int i = 0; i < tableSlices.Count; i++)
                {
                    int origOff = tableSlices[i].Key;
                    int tblLen = tableSlices[i].Value;
                    ms.Write(ttc, origOff, tblLen);
                    int pad = ((tblLen + 3) & ~3) - tblLen;
                    for (int p = 0; p < pad; p++) ms.WriteByte(0);
                }

                return ms.ToArray();
            }
        }

        private static string GetDict(Dictionary<int, string> dict, int key)
        {
            string val;
            return dict.TryGetValue(key, out val) ? val : "";
        }

        private static int ReadExact(Stream s, byte[] buffer, int offset, int count)
        {
            int total = 0;
            while (total < count)
            {
                int n = s.Read(buffer, offset + total, count - total);
                if (n <= 0) break;
                total += n;
            }
            return total;
        }

        private static ushort ReadUInt16BE(byte[] b, int offset)
        {
            return (ushort)((b[offset] << 8) | b[offset + 1]);
        }

        private static uint ReadUInt32BE(byte[] b, int offset)
        {
            return ((uint)b[offset] << 24) | ((uint)b[offset + 1] << 16) | ((uint)b[offset + 2] << 8) | b[offset + 3];
        }

        private static void WriteUInt32BE(byte[] b, int offset, uint val)
        {
            b[offset] = (byte)((val >> 24) & 0xFF);
            b[offset + 1] = (byte)((val >> 16) & 0xFF);
            b[offset + 2] = (byte)((val >> 8) & 0xFF);
            b[offset + 3] = (byte)(val & 0xFF);
        }
    }
}
