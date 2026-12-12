using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Printing;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.Serialization;
using System.Text;

namespace WebView2FastTemplate
{
    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class PrinterLanguageInfo
    {
        [DataMember(Name = "id")] public string id;
        [DataMember(Name = "name")] public string name;
        [DataMember(Name = "description")] public string description;
        [DataMember(Name = "isRaw")] public bool isRaw;
    }

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class PrinterPaperSizeInfo
    {
        [DataMember(Name = "name")] public string name;
        [DataMember(Name = "rawKind")] public int rawKind;
        [DataMember(Name = "widthMm")] public double widthMm;
        [DataMember(Name = "heightMm")] public double heightMm;
    }

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class PrinterPaperSourceInfo
    {
        [DataMember(Name = "name")] public string name;
        [DataMember(Name = "rawKind")] public int rawKind;
    }

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class PrinterDeviceInfo
    {
        [DataMember(Name = "name")] public string name;
        [DataMember(Name = "driverName")] public string driverName;
        [DataMember(Name = "portName")] public string portName;
        [DataMember(Name = "status")] public string status;
        [DataMember(Name = "statusText")] public string statusText;
        [DataMember(Name = "isDefault")] public bool isDefault;
        [DataMember(Name = "isOffline")] public bool isOffline;
        [DataMember(Name = "dpiX")] public int dpiX;
        [DataMember(Name = "dpiY")] public int dpiY;
        [DataMember(Name = "detectedLanguage")] public string detectedLanguage;
        [DataMember(Name = "detectedReason")] public string detectedReason;
        [DataMember(Name = "jobs")] public int jobs;
        [DataMember(Name = "paperSizes")] public PrinterPaperSizeInfo[] paperSizes;
        [DataMember(Name = "paperSources")] public PrinterPaperSourceInfo[] paperSources;
        [DataMember(Name = "canDuplex")] public bool canDuplex;
    }

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class PrinterListResult
    {
        [DataMember(Name = "printers")] public PrinterDeviceInfo[] printers;
        [DataMember(Name = "defaultPrinter")] public string defaultPrinter;
        [DataMember(Name = "languages")] public PrinterLanguageInfo[] languages;
    }

#pragma warning disable 0649
    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class PrintJobRequest
    {
        [DataMember(Name = "printerName")] public string printerName;
        [DataMember(Name = "language")] public string language;       // AUTO, TSPL, ZPL, CPCL, ESCPOS, EPL, GDI
        [DataMember(Name = "dpi")] public int dpi;                     // 0=auto, 203, 300, 600
        [DataMember(Name = "widthMm")] public double widthMm;
        [DataMember(Name = "heightMm")] public double heightMm;
        [DataMember(Name = "gapMm")] public double gapMm;
        [DataMember(Name = "paperType")] public string paperType;      // gap, blackmark, continuous
        [DataMember(Name = "paperName")] public string paperName;      // optional Windows driver PaperSize.PaperName
        [DataMember(Name = "paperRawKind")] public int paperRawKind;   // optional Windows driver PaperSize.RawKind (>0 = preset, <=0 = custom)
        [DataMember(Name = "paperSourceName")] public string paperSourceName; // optional Windows driver PaperSource.SourceName
        [DataMember(Name = "paperSourceRawKind")] public int paperSourceRawKind; // optional Windows driver PaperSource.RawKind (>0 = explicit tray)
        [DataMember(Name = "duplex")] public string duplex;            // optional: "", "simplex", "vertical", "horizontal"
        [DataMember(Name = "density")] public int density;             // 1..15 (default 8)
        [DataMember(Name = "speed")] public int speed;                 // 1..12 (default 4)
        [DataMember(Name = "dither")] public string dither;            // threshold, floyd
        [DataMember(Name = "threshold")] public int threshold;         // 1..254 (default 128)
        [DataMember(Name = "copies")] public int copies;               // >= 1
        [DataMember(Name = "cut")] public bool cut;                    // cut after print (ESC/POS / cutter)
        [DataMember(Name = "landscape")] public bool landscape;        // for GDI sheet orientation
        [DataMember(Name = "isRoll")] public bool isRoll;              // true = roll label, false = A4/sheet layout
        [DataMember(Name = "printToFile")] public bool printToFile;    // true = output driver/RAW PRN file instead of physical print
        [DataMember(Name = "outputFilePath")] public string outputFilePath;
        [DataMember(Name = "jobName")] public string jobName;
        [DataMember(Name = "pages")] public string[] pages;            // base64 PNG strings or data URLs
        [DataMember(Name = "pageCopies")] public int[] pageCopies;     // optional per-page copy counts aligned with pages[]
        [DataMember(Name = "vectorPages")] public VectorPageData[] vectorPages;   // optional GDI vector pages
        [DataMember(Name = "vectorAssets")] public VectorAssetItem[] vectorAssets; // deduplicated image assets for vectorPages
    }

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class PrintRawRequest
    {
        [DataMember(Name = "printerName")] public string printerName;
        [DataMember(Name = "data")] public string data;                // UTF-8 text or base64 if encoding=="base64"
        [DataMember(Name = "encoding")] public string encoding;        // "utf8" (default), "gbk", "ascii", "base64"
        [DataMember(Name = "jobName")] public string jobName;
    }

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class PrintTestRequest
    {
        [DataMember(Name = "printerName")] public string printerName;
        [DataMember(Name = "language")] public string language;
        [DataMember(Name = "dpi")] public int dpi;
        [DataMember(Name = "widthMm")] public double widthMm;
        [DataMember(Name = "heightMm")] public double heightMm;
        [DataMember(Name = "gapMm")] public double gapMm;
        [DataMember(Name = "paperType")] public string paperType;
        [DataMember(Name = "density")] public int density;
        [DataMember(Name = "speed")] public int speed;
        [DataMember(Name = "printToFile")] public bool printToFile;
        [DataMember(Name = "outputFilePath")] public string outputFilePath;
    }
#pragma warning restore 0649

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class PrintJobResult
    {
        [DataMember(Name = "ok")] public bool ok;
        [DataMember(Name = "cancelled")] public bool cancelled;
        [DataMember(Name = "printerName")] public string printerName;
        [DataMember(Name = "languageUsed")] public string languageUsed;
        [DataMember(Name = "dpiUsed")] public int dpiUsed;
        [DataMember(Name = "pagesPrinted")] public int pagesPrinted;
        [DataMember(Name = "bytesSent")] public long bytesSent;
        [DataMember(Name = "outputFilePath")] public string outputFilePath;
        [DataMember(Name = "message")] public string message;
    }

#pragma warning disable 0649
    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class PrintPreviewRequest
    {
        [DataMember(Name = "printerName")] public string printerName;
        [DataMember(Name = "language")] public string language;
        [DataMember(Name = "dpi")] public int dpi;
        [DataMember(Name = "widthMm")] public double widthMm;
        [DataMember(Name = "heightMm")] public double heightMm;
        [DataMember(Name = "paperName")] public string paperName;
        [DataMember(Name = "paperRawKind")] public int paperRawKind;
        [DataMember(Name = "paperSourceName")] public string paperSourceName;
        [DataMember(Name = "paperSourceRawKind")] public int paperSourceRawKind;
        [DataMember(Name = "canDuplex")] public bool canDuplex;
        [DataMember(Name = "duplex")] public string duplex;
        [DataMember(Name = "landscape")] public bool landscape;
        [DataMember(Name = "isRoll")] public bool isRoll;
        [DataMember(Name = "dither")] public string dither;
        [DataMember(Name = "threshold")] public int threshold;
        [DataMember(Name = "showGuides")] public bool showGuides;
        [DataMember(Name = "metricsOnly")] public bool metricsOnly;
        [DataMember(Name = "hasContentBounds")] public bool hasContentBounds;
        [DataMember(Name = "contentMinXMm")] public double contentMinXMm;
        [DataMember(Name = "contentMinYMm")] public double contentMinYMm;
        [DataMember(Name = "contentMaxXMm")] public double contentMaxXMm;
        [DataMember(Name = "contentMaxYMm")] public double contentMaxYMm;
        [DataMember(Name = "page")] public string page;
        [DataMember(Name = "vectorPage")] public VectorPageData vectorPage;
        [DataMember(Name = "vectorAssets")] public VectorAssetItem[] vectorAssets;
    }
#pragma warning restore 0649

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class PrintPreviewResult
    {
        [DataMember(Name = "ok")] public bool ok;
        [DataMember(Name = "mode")] public string mode;
        [DataMember(Name = "printerName")] public string printerName;
        [DataMember(Name = "languageUsed")] public string languageUsed;
        [DataMember(Name = "dpiX")] public int dpiX;
        [DataMember(Name = "dpiY")] public int dpiY;
        [DataMember(Name = "driverPaperName")] public string driverPaperName;
        [DataMember(Name = "driverPaperWidthMm")] public double driverPaperWidthMm;
        [DataMember(Name = "driverPaperHeightMm")] public double driverPaperHeightMm;
        [DataMember(Name = "driverLandscape")] public bool driverLandscape;
        [DataMember(Name = "hardMarginLeftMm")] public double hardMarginLeftMm;
        [DataMember(Name = "hardMarginTopMm")] public double hardMarginTopMm;
        [DataMember(Name = "hardMarginRightMm")] public double hardMarginRightMm;
        [DataMember(Name = "hardMarginBottomMm")] public double hardMarginBottomMm;
        [DataMember(Name = "printableWidthMm")] public double printableWidthMm;
        [DataMember(Name = "printableHeightMm")] public double printableHeightMm;
        [DataMember(Name = "requestedWidthMm")] public double requestedWidthMm;
        [DataMember(Name = "requestedHeightMm")] public double requestedHeightMm;
        [DataMember(Name = "clampedByPrinterMax")] public bool clampedByPrinterMax;
        [DataMember(Name = "imageDataUrl")] public string imageDataUrl;
        [DataMember(Name = "pixelWidth")] public int pixelWidth;
        [DataMember(Name = "pixelHeight")] public int pixelHeight;
        [DataMember(Name = "warnings")] public string[] warnings;
        [DataMember(Name = "summary")] public string summary;
    }

#pragma warning disable 0649
    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class PrinterPropertiesRequest
    {
        [DataMember(Name = "printerName")] public string printerName;
        [DataMember(Name = "widthMm")] public double widthMm;
        [DataMember(Name = "heightMm")] public double heightMm;
        [DataMember(Name = "paperName")] public string paperName;
        [DataMember(Name = "paperRawKind")] public int paperRawKind;
        [DataMember(Name = "paperSourceName")] public string paperSourceName;
        [DataMember(Name = "paperSourceRawKind")] public int paperSourceRawKind;
        [DataMember(Name = "duplex")] public string duplex;
        [DataMember(Name = "copies")] public int copies;
        [DataMember(Name = "landscape")] public bool landscape;
        [DataMember(Name = "isRoll")] public bool isRoll;
    }
#pragma warning restore 0649

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class PrinterPropertiesResult
    {
        [DataMember(Name = "ok")] public bool ok;
        [DataMember(Name = "cancelled")] public bool cancelled;
        [DataMember(Name = "printerName")] public string printerName;
        [DataMember(Name = "paperName")] public string paperName;
        [DataMember(Name = "paperRawKind")] public int paperRawKind;
        [DataMember(Name = "paperWidthMm")] public double paperWidthMm;
        [DataMember(Name = "paperHeightMm")] public double paperHeightMm;
        [DataMember(Name = "paperSourceName")] public string paperSourceName;
        [DataMember(Name = "paperSourceRawKind")] public int paperSourceRawKind;
        [DataMember(Name = "canDuplex")] public bool canDuplex;
        [DataMember(Name = "duplex")] public string duplex;
        [DataMember(Name = "landscape")] public bool landscape;
        [DataMember(Name = "copies")] public int copies;
        [DataMember(Name = "dpiX")] public int dpiX;
        [DataMember(Name = "dpiY")] public int dpiY;
        [DataMember(Name = "hasCustomDevMode")] public bool hasCustomDevMode;
        [DataMember(Name = "paperSizes")] public PrinterPaperSizeInfo[] paperSizes;
        [DataMember(Name = "paperSources")] public PrinterPaperSourceInfo[] paperSources;
        [DataMember(Name = "message")] public string message;
    }

    /// <summary>
    /// Commercial-grade native Windows printing engine supporting:
    /// - Automatic printer enumeration (Win32 winspool.drv) with driver/port/status/DPI inspection
    /// - Intelligent command-set detection across major thermal & office printer brands
    /// - Direct RAW command spooling for TSPL/TSPL2, ZPL II, CPCL, ESC/POS, and EPL2
    /// - Silent Windows GDI driver printing (with native DEVMODE paper sizing & Print-to-PRN file output)
    /// - High-precision 1-bit monochrome conversion (Threshold & Floyd-Steinberg dithering)
    /// </summary>
    internal static class PrinterService
    {
        private const int PRINTER_ENUM_LOCAL = 0x00000002;
        private const int PRINTER_ENUM_CONNECTIONS = 0x00000004;
        private const int PRINTER_ATTRIBUTE_WORK_OFFLINE = 0x00000400;
        private const int DM_OUT_BUFFER = 2;
        private const int DM_IN_PROMPT = 4;
        private const int DM_IN_BUFFER = 8;
        private const int IDOK = 1;
        private const int DM_ORIENTATION = 0x00000001;
        private const int DM_PAPERSIZE = 0x00000002;
        private const int DM_PAPERLENGTH = 0x00000004;
        private const int DM_PAPERWIDTH = 0x00000008;
        private const int DM_COPIES = 0x00000100;
        private const int DM_DEFAULTSOURCE = 0x00000200;
        private const int DM_DUPLEX = 0x00001000;
        private const short DC_PAPERS = 2;
        private const short DC_PAPERSIZE = 3;
        private const short DC_BINS = 6;
        private const short DC_DUPLEX = 7;
        private const short DC_BINNAMES = 12;
        private const short DC_PAPERNAMES = 16;
        private const short DMPAPER_USER = 256;
        private const short DMDUP_SIMPLEX = 1;
        private const short DMDUP_VERTICAL = 2;
        private const short DMDUP_HORIZONTAL = 3;
        private const uint GMEM_MOVEABLE = 0x0002;
        private const int HORZRES = 8;
        private const int VERTRES = 10;
        private const int LOGPIXELSX = 88;
        private const int LOGPIXELSY = 90;
        private const int PHYSICALWIDTH = 110;
        private const int PHYSICALHEIGHT = 111;
        private const int PHYSICALOFFSETX = 112;
        private const int PHYSICALOFFSETY = 113;

        // Per-printer binary DEVMODE cache (includes vendor-private dmDriverExtra settings edited via native dialog)
        private static readonly object CustomDevModeLock = new object();
        private static readonly Dictionary<string, byte[]> CustomDevModes =
            new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
        private static readonly object PrinterListCacheLock = new object();
        private static PrinterDeviceInfo[] CachedPrinters;
        // Per-printer serialization lock so concurrent metrics/preview queries never re-enter
        // non-thread-safe vendor DocumentProperties / CreateIC driver DLLs simultaneously.
        private static readonly object PrinterDriverLocksGuard = new object();
        private static readonly Dictionary<string, object> PrinterDriverLocks =
            new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);

        private static object GetPrinterDriverLock(string printerName)
        {
            string key = printerName ?? "";
            lock (PrinterDriverLocksGuard)
            {
                object gate;
                if (!PrinterDriverLocks.TryGetValue(key, out gate))
                {
                    gate = new object();
                    PrinterDriverLocks[key] = gate;
                }
                return gate;
            }
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct PRINTER_INFO_2
        {
            public string pServerName;
            public string pPrinterName;
            public string pShareName;
            public string pPortName;
            public string pDriverName;
            public string pComment;
            public string pLocation;
            public IntPtr pDevMode;
            public string pSepFile;
            public string pPrintProcessor;
            public string pDatatype;
            public string pParameters;
            public IntPtr pSecurityDescriptor;
            public uint Attributes;
            public uint Priority;
            public uint DefaultPriority;
            public uint StartTime;
            public uint UntilTime;
            public uint Status;
            public uint cJobs;
            public uint AveragePPM;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct DOC_INFO_1W
        {
            [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
            [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
            [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
        }

        [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool EnumPrinters(
            int flags, string name, uint level, IntPtr pPrinterEnum, uint cbBuf,
            out uint pcbNeeded, out uint pcReturned);

        [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool GetDefaultPrinter(StringBuilder pszBuffer, ref int pcchBuffer);

        [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);

        [DllImport("winspool.drv", SetLastError = true)]
        private static extern bool ClosePrinter(IntPtr hPrinter);

        [StructLayout(LayoutKind.Sequential)]
        private struct DEVMODE_POINT
        {
            public int X;
            public int Y;
        }

        [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern int DeviceCapabilities(
            string pDevice, string pPort, short fwCapability, IntPtr pOutput, IntPtr pDevMode);

        [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern int DocumentProperties(
            IntPtr hwnd, IntPtr hPrinter, string pDeviceName,
            IntPtr pDevModeOutput, IntPtr pDevModeInput, int fMode);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr GlobalAlloc(uint uFlags, UIntPtr dwBytes);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr GlobalLock(IntPtr hMem);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GlobalUnlock(IntPtr hMem);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr GlobalFree(IntPtr hMem);

        [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern int StartDocPrinter(IntPtr hPrinter, int level, ref DOC_INFO_1W di);

        [DllImport("winspool.drv", SetLastError = true)]
        private static extern bool EndDocPrinter(IntPtr hPrinter);

        [DllImport("winspool.drv", SetLastError = true)]
        private static extern bool StartPagePrinter(IntPtr hPrinter);

        [DllImport("winspool.drv", SetLastError = true)]
        private static extern bool EndPagePrinter(IntPtr hPrinter);

        [DllImport("winspool.drv", SetLastError = true)]
        private static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

        [DllImport("gdi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr CreateIC(string lpszDriver, string lpszDevice, string lpszOutput, IntPtr lpdvmInit);

        [DllImport("gdi32.dll", SetLastError = true)]
        private static extern bool DeleteDC(IntPtr hdc);

        [DllImport("gdi32.dll")]
        private static extern int GetDeviceCaps(IntPtr hdc, int nIndex);

        internal static PrinterLanguageInfo[] GetSupportedLanguages()
        {
            return new PrinterLanguageInfo[]
            {
                new PrinterLanguageInfo { id = "AUTO", name = "自动识别 (推荐)", description = "已安装厂商驱动时优先走 Windows 驱动直打 (GDI)；纯文本/网口 RAW 驱动自动匹配热敏指令集", isRaw = false },
                new PrinterLanguageInfo { id = "GDI", name = "Windows 厂商驱动直打 (通用)", description = "静默无预览打印，由打印机厂商驱动生成硬件指令，兼容性最高", isRaw = false },
                new PrinterLanguageInfo { id = "TSPL", name = "TSPL / TSPL2 (RAW)", description = "手动生成 TSPL 指令：佳博、芯烨、TSC、汉印、启锐、得力等标签机", isRaw = true },
                new PrinterLanguageInfo { id = "ZPL", name = "ZPL II (RAW)", description = "手动生成 ZPL II 指令：斑马(Zebra)、霍尼韦尔等工业条码机", isRaw = true },
                new PrinterLanguageInfo { id = "CPCL", name = "CPCL (RAW)", description = "手动生成 CPCL 指令：汉印便携机、芝柯、便携面单打印机", isRaw = true },
                new PrinterLanguageInfo { id = "ESCPOS", name = "ESC/POS (RAW)", description = "手动生成 ESC/POS 指令：58/80mm 热敏小票机及便携机", isRaw = true },
                new PrinterLanguageInfo { id = "EPL", name = "EPL2 (RAW)", description = "手动生成 EPL2 指令：老款斑马 LP/TLP 2844、GK888t 等兼容机型", isRaw = true }
            };
        }

        internal static PrinterListResult ListPrinters()
        {
            string defaultName = GetDefaultPrinterName();
            var devices = new List<PrinterDeviceInfo>();

            if (!TryEnumPrintersWin32(devices, defaultName))
            {
                // Fallback to System.Drawing.Printing.PrinterSettings
                try
                {
                    foreach (string name in PrinterSettings.InstalledPrinters)
                    {
                        var info = BuildDeviceFromName(name, "", "", 0, 0, 0, defaultName);
                        devices.Add(info);
                    }
                }
                catch { }
            }

            // Sort: default printer first, then online printers, then alphabetical
            devices.Sort((a, b) =>
            {
                if (a.isDefault != b.isDefault) return a.isDefault ? -1 : 1;
                if (a.isOffline != b.isOffline) return a.isOffline ? 1 : -1;
                return string.Compare(a.name, b.name, StringComparison.OrdinalIgnoreCase);
            });

            if (string.IsNullOrEmpty(defaultName) && devices.Count > 0)
            {
                defaultName = devices[0].name;
            }

            var arr = devices.ToArray();
            lock (PrinterListCacheLock)
            {
                CachedPrinters = arr;
            }

            return new PrinterListResult
            {
                printers = arr,
                defaultPrinter = defaultName ?? "",
                languages = GetSupportedLanguages()
            };
        }

        private static string GetDefaultPrinterName()
        {
            try
            {
                int size = 0;
                GetDefaultPrinter(null, ref size);
                if (size > 0)
                {
                    var sb = new StringBuilder(size);
                    if (GetDefaultPrinter(sb, ref size))
                    {
                        return sb.ToString();
                    }
                }
            }
            catch { }

            try
            {
                var ps = new PrinterSettings();
                if (ps.IsValid) return ps.PrinterName;
            }
            catch { }
            return "";
        }

        private static bool TryEnumPrintersWin32(List<PrinterDeviceInfo> list, string defaultName)
        {
            uint cbNeeded = 0;
            uint cReturned = 0;
            int flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
            EnumPrinters(flags, null, 2, IntPtr.Zero, 0, out cbNeeded, out cReturned);
            if (cbNeeded == 0) return false;

            IntPtr pAddr = Marshal.AllocHGlobal((int)cbNeeded);
            try
            {
                if (!EnumPrinters(flags, null, 2, pAddr, cbNeeded, out cbNeeded, out cReturned))
                {
                    return false;
                }

                int structSize = Marshal.SizeOf(typeof(PRINTER_INFO_2));
                long offset = pAddr.ToInt64();
                var rawInfos = new List<PRINTER_INFO_2>((int)cReturned);
                for (uint i = 0; i < cReturned; i++)
                {
                    var pi = (PRINTER_INFO_2)Marshal.PtrToStructure(new IntPtr(offset), typeof(PRINTER_INFO_2));
                    offset += structSize;
                    if (string.IsNullOrWhiteSpace(pi.pPrinterName)) continue;
                    rawInfos.Add(pi);
                }
                if (rawInfos.Count == 0) return true;

                // Query per-printer driver capabilities with bounded parallelism so multiple local/network drivers
                // don't stack serially while preventing ThreadPool starvation on hosts with many network printers.
                var built = new PrinterDeviceInfo[rawInfos.Count];
                var parallelOpts = new System.Threading.Tasks.ParallelOptions
                {
                    MaxDegreeOfParallelism = Math.Max(1, Math.Min(4, rawInfos.Count))
                };
                System.Threading.Tasks.Parallel.For(0, rawInfos.Count, parallelOpts, i =>
                {
                    var pi = rawInfos[i];
                    built[i] = BuildDeviceFromName(
                        pi.pPrinterName,
                        pi.pDriverName ?? "",
                        pi.pPortName ?? "",
                        pi.Status,
                        pi.Attributes,
                        (int)pi.cJobs,
                        defaultName);
                });
                for (int i = 0; i < built.Length; i++)
                {
                    if (built[i] != null) list.Add(built[i]);
                }
                return true;
            }
            catch
            {
                return false;
            }
            finally
            {
                Marshal.FreeHGlobal(pAddr);
            }
        }

        private static PrinterDeviceInfo BuildDeviceFromName(
            string name, string driverName, string portName,
            uint statusFlags, uint attributes, int jobs, string defaultName)
        {
            bool isOffline = (attributes & PRINTER_ATTRIBUTE_WORK_OFFLINE) != 0 || (statusFlags & 0x00000080) != 0;
            string statusCode;
            string statusText;
            DecodePrinterStatus(statusFlags, isOffline, out statusCode, out statusText);

            int dpiX = 203;
            int dpiY = 203;
            PrinterPaperSizeInfo[] paperSizes;
            PrinterPaperSourceInfo[] paperSources;
            bool canDuplex;
            QueryPrinterCapabilities(name, ref dpiX, ref dpiY, out paperSizes, out paperSources, out canDuplex);

            string detectedLang;
            string reason;
            DetectPrinterLanguage(name, driverName, portName, out detectedLang, out reason);

            return new PrinterDeviceInfo
            {
                name = name,
                driverName = driverName ?? "",
                portName = portName ?? "",
                status = statusCode,
                statusText = statusText,
                isDefault = string.Equals(name, defaultName, StringComparison.OrdinalIgnoreCase),
                isOffline = isOffline,
                dpiX = dpiX,
                dpiY = dpiY,
                detectedLanguage = detectedLang,
                detectedReason = reason,
                jobs = jobs,
                paperSizes = paperSizes ?? new PrinterPaperSizeInfo[0],
                paperSources = paperSources ?? new PrinterPaperSourceInfo[0],
                canDuplex = canDuplex
            };
        }

        private static void DecodePrinterStatus(uint status, bool isOffline, out string code, out string text)
        {
            if (isOffline) { code = "offline"; text = "脱机"; return; }
            if ((status & 0x00000002) != 0) { code = "error"; text = "错误"; return; }
            if ((status & 0x00000008) != 0) { code = "paper_jam"; text = "卡纸"; return; }
            if ((status & 0x00000010) != 0) { code = "paper_out"; text = "缺纸"; return; }
            if ((status & 0x00000001) != 0) { code = "paused"; text = "已暂停"; return; }
            if ((status & 0x00000400) != 0) { code = "printing"; text = "打印中"; return; }
            if ((status & 0x00000200) != 0) { code = "busy"; text = "繁忙"; return; }
            code = "ready";
            text = "就绪";
        }

        private static void QueryPrinterCapabilities(
            string printerName, ref int dpiX, ref int dpiY,
            out PrinterPaperSizeInfo[] paperSizes, out PrinterPaperSourceInfo[] paperSources,
            out bool canDuplex)
        {
            var papers = new List<PrinterPaperSizeInfo>();
            var sources = new List<PrinterPaperSourceInfo>();
            canDuplex = false;
            try
            {
                int dcDup = DeviceCapabilities(printerName, null, DC_DUPLEX, IntPtr.Zero, IntPtr.Zero);
                if (dcDup == 1) canDuplex = true;
            }
            catch { }
            try
            {
                var ps = new PrinterSettings { PrinterName = printerName };
                if (ps.IsValid)
                {
                    if (!canDuplex)
                    {
                        try { canDuplex = ps.CanDuplex; } catch { }
                    }
                    // 1. Resolution (DPI)
                    try
                    {
                        var defRes = ps.DefaultPageSettings.PrinterResolution;
                        if (defRes != null && defRes.X >= 72 && defRes.Y >= 72)
                        {
                            dpiX = defRes.X;
                            dpiY = defRes.Y;
                        }
                        else
                        {
                            foreach (PrinterResolution r in ps.PrinterResolutions)
                            {
                                if (r.X >= 72 && r.Y >= 72)
                                {
                                    dpiX = r.X;
                                    dpiY = r.Y;
                                    break;
                                }
                            }
                        }
                    }
                    catch { }

                    // 2. Driver paper size presets
                    // Prefer Win32 DeviceCapabilities (exact 0.1 mm units) to avoid .NET PaperSize 1/100 inch round-trip decimals
                    if (!TryQueryPaperSizesWin32(printerName, papers))
                    {
                        try
                        {
                            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                            foreach (PaperSize p in ps.PaperSizes)
                            {
                                if (p == null || p.Width <= 0 || p.Height <= 0) continue;
                                string pName = (p.PaperName ?? "").Trim();
                                if (string.IsNullOrEmpty(pName)) continue;
                                double wMm = Math.Round(p.Width * 25.4 / 100.0, 1);
                                double hMm = Math.Round(p.Height * 25.4 / 100.0, 1);
                                string dedupKey = pName + "|" + p.RawKind;
                                if (!seen.Add(dedupKey)) continue;
                                papers.Add(new PrinterPaperSizeInfo
                                {
                                    name = pName,
                                    rawKind = p.RawKind,
                                    widthMm = wMm,
                                    heightMm = hMm
                                });
                                if (papers.Count >= 120) break;
                            }
                        }
                        catch { }
                    }

                    // 3. Driver paper sources (trays / bins)
                    if (!TryQueryPaperSourcesWin32(printerName, sources))
                    {
                        try
                        {
                            var seenSrc = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                            foreach (PaperSource s in ps.PaperSources)
                            {
                                if (s == null) continue;
                                string sName = (s.SourceName ?? "").Trim();
                                if (string.IsNullOrEmpty(sName)) continue;
                                string dedupKey = sName + "|" + s.RawKind;
                                if (!seenSrc.Add(dedupKey)) continue;
                                sources.Add(new PrinterPaperSourceInfo
                                {
                                    name = sName,
                                    rawKind = s.RawKind
                                });
                                if (sources.Count >= 64) break;
                            }
                        }
                        catch { }
                    }
                }
            }
            catch { }
            paperSizes = papers.ToArray();
            paperSources = sources.ToArray();
        }

        private static bool TryQueryPaperSourcesWin32(string printerName, List<PrinterPaperSourceInfo> sources)
        {
            if (string.IsNullOrWhiteSpace(printerName) || sources == null) return false;
            IntPtr pNames = IntPtr.Zero;
            IntPtr pBins = IntPtr.Zero;
            try
            {
                int countNames = DeviceCapabilities(printerName, null, DC_BINNAMES, IntPtr.Zero, IntPtr.Zero);
                int countBins = DeviceCapabilities(printerName, null, DC_BINS, IntPtr.Zero, IntPtr.Zero);
                int count = Math.Min(countNames, countBins);
                if (count <= 0) return false;

                // Win32 DC_BINNAMES returns 24 WCHARs (48 bytes) per bin name; DC_BINS returns WORD (2 bytes) per bin ID
                pNames = Marshal.AllocHGlobal(count * 24 * 2);
                pBins = Marshal.AllocHGlobal(count * 2);

                int gotNames = DeviceCapabilities(printerName, null, DC_BINNAMES, pNames, IntPtr.Zero);
                int gotBins = DeviceCapabilities(printerName, null, DC_BINS, pBins, IntPtr.Zero);
                int n = Math.Min(count, Math.Min(gotNames, gotBins));
                if (n <= 0) return false;

                var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                for (int i = 0; i < n; i++)
                {
                    string sName = Marshal.PtrToStringUni(IntPtr.Add(pNames, i * 24 * 2), 24) ?? "";
                    int nul = sName.IndexOf('\0');
                    if (nul >= 0) sName = sName.Substring(0, nul);
                    sName = sName.Trim();
                    if (string.IsNullOrEmpty(sName)) continue;

                    int rawKind = (ushort)Marshal.ReadInt16(pBins, i * 2);
                    string dedupKey = sName + "|" + rawKind;
                    if (!seen.Add(dedupKey)) continue;

                    sources.Add(new PrinterPaperSourceInfo
                    {
                        name = sName,
                        rawKind = rawKind
                    });
                    if (sources.Count >= 64) break;
                }
                return sources.Count > 0;
            }
            catch
            {
                return false;
            }
            finally
            {
                if (pBins != IntPtr.Zero) Marshal.FreeHGlobal(pBins);
                if (pNames != IntPtr.Zero) Marshal.FreeHGlobal(pNames);
            }
        }

        private static bool TryQueryPaperSizesWin32(string printerName, List<PrinterPaperSizeInfo> papers)
        {
            if (string.IsNullOrWhiteSpace(printerName) || papers == null) return false;
            IntPtr pNames = IntPtr.Zero;
            IntPtr pPapers = IntPtr.Zero;
            IntPtr pSizes = IntPtr.Zero;
            try
            {
                int countNames = DeviceCapabilities(printerName, null, DC_PAPERNAMES, IntPtr.Zero, IntPtr.Zero);
                int countPapers = DeviceCapabilities(printerName, null, DC_PAPERS, IntPtr.Zero, IntPtr.Zero);
                int countSizes = DeviceCapabilities(printerName, null, DC_PAPERSIZE, IntPtr.Zero, IntPtr.Zero);
                int count = Math.Min(countNames, Math.Min(countPapers, countSizes));
                if (count <= 0) return false;

                pNames = Marshal.AllocHGlobal(count * 64 * 2);
                pPapers = Marshal.AllocHGlobal(count * 2);
                pSizes = Marshal.AllocHGlobal(count * Marshal.SizeOf(typeof(DEVMODE_POINT)));

                int gotNames = DeviceCapabilities(printerName, null, DC_PAPERNAMES, pNames, IntPtr.Zero);
                int gotPapers = DeviceCapabilities(printerName, null, DC_PAPERS, pPapers, IntPtr.Zero);
                int gotSizes = DeviceCapabilities(printerName, null, DC_PAPERSIZE, pSizes, IntPtr.Zero);
                int n = Math.Min(count, Math.Min(gotNames, Math.Min(gotPapers, gotSizes)));
                if (n <= 0) return false;

                var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                int pointSize = Marshal.SizeOf(typeof(DEVMODE_POINT));
                for (int i = 0; i < n; i++)
                {
                    string pName = Marshal.PtrToStringUni(IntPtr.Add(pNames, i * 64 * 2), 64) ?? "";
                    int nul = pName.IndexOf('\0');
                    if (nul >= 0) pName = pName.Substring(0, nul);
                    pName = pName.Trim();
                    if (string.IsNullOrEmpty(pName)) continue;

                    int rawKind = (ushort)Marshal.ReadInt16(pPapers, i * 2);
                    var pt = (DEVMODE_POINT)Marshal.PtrToStructure(IntPtr.Add(pSizes, i * pointSize), typeof(DEVMODE_POINT));
                    if (pt.X <= 0 || pt.Y <= 0) continue;

                    double wMm = Math.Round(pt.X / 10.0, 1);
                    double hMm = Math.Round(pt.Y / 10.0, 1);
                    string dedupKey = pName + "|" + rawKind;
                    if (!seen.Add(dedupKey)) continue;

                    papers.Add(new PrinterPaperSizeInfo
                    {
                        name = pName,
                        rawKind = rawKind,
                        widthMm = wMm,
                        heightMm = hMm
                    });
                    if (papers.Count >= 120) break;
                }
                return papers.Count > 0;
            }
            catch
            {
                return false;
            }
            finally
            {
                if (pSizes != IntPtr.Zero) Marshal.FreeHGlobal(pSizes);
                if (pPapers != IntPtr.Zero) Marshal.FreeHGlobal(pPapers);
                if (pNames != IntPtr.Zero) Marshal.FreeHGlobal(pNames);
            }
        }

        internal static void DetectPrinterLanguage(
            string printerName, string driverName, string portName,
            out string language, out string reason)
        {
            string combined = ((printerName ?? "") + " " + (driverName ?? "")).ToLowerInvariant();
            string drv = (driverName ?? "").Trim().ToLowerInvariant();
            string port = (portName ?? "").ToLowerInvariant();

            // 1. Real vendor Windows driver installed -> prefer Windows GDI driver printing so the vendor
            //    driver generates 100% hardware-accurate native commands (commercial-software best practice).
            //    Only passthrough drivers ("Generic / Text Only" or empty) default to manual RAW PDL generation.
            bool isRawPassthroughDriver =
                string.IsNullOrEmpty(drv) ||
                drv.Contains("generic / text") ||
                drv.Contains("generic/text") ||
                drv == "raw";

            if (!isRawPassthroughDriver)
            {
                language = "GDI";
                reason = "Windows 厂商驱动直打 (" + driverName + ")";
                return;
            }

            // 2. Virtual / office printers -> GDI
            if (ContainsAny(combined,
                "microsoft print to pdf", "microsoft xps", "onenote", "fax", "adobe pdf", "foxit", "wps",
                "anydesk", "send to", "hp laserjet", "hp deskjet", "hp officejet", "hp color", "hp smart",
                "canon ", "ricoh", "xerox", "kyocera", "pantum", "奔图", "lenovo", "fuji", "konica", "sharp",
                "brother hl", "brother dcp", "brother mfc", "brother pt", "brother ql", "brother td",
                "dymo", "niimbot", "精臣", "supvan", "硕方"))
            {
                language = "GDI";
                reason = "办公/专用驱动打印机";
                return;
            }

            // 3. Explicit RAW thermal protocol keywords for Generic/Text-Only or port-passthrough printers
            if (ContainsAny(combined, "epl2", "(epl)", " epl", "eltron", "lp2844", "tlp2844", "lp 2844", "tlp 2844"))
            {
                language = "EPL";
                reason = "RAW 透传标识 EPL/Eltron";
                return;
            }
            if (ContainsAny(combined, "zpl", "zdesigner", "zebra", "斑马", "zt2", "zt4", "zt5", "zt6", "zd2", "zd4", "zd6",
                "gk420", "gx420", "gx430", "gk888", "gt800", "zm400", "zm600", "105sl", "xi4", "honeywell pc42", "pm43", "pd43"))
            {
                language = "ZPL";
                reason = "RAW 透传斑马/ZPL 条码机";
                return;
            }
            if (ContainsAny(combined, "cpcl", "hm-a300", "hm-t300", "mt800", "zicox", "芝柯", "cc3", "cs3", "spp-r", "mpt-"))
            {
                language = "CPCL";
                reason = "RAW 透传 CPCL 便携/面单机";
                return;
            }
            if (ContainsAny(combined, "esc/pos", "escpos", "epson tm", "tm-t", "tm-m", "pos-58", "pos-80", "pos58", "pos80",
                "xp-58", "xp-80", "xp-q", "gp-58", "gp-80", "gp-c80", "receipt", "小票", "58mm", "80mm"))
            {
                language = "ESCPOS";
                reason = "RAW 透传热敏小票/ESC-POS 机型";
                return;
            }
            if (ContainsAny(combined, "tspl", "tsc ", "ttp-", "te2", "te3", "ta2", "ta3", "da2", "da3", "mh2", "mh3",
                "gprinter", "佳博", "gp-", "gainscha", "xprinter", "芯烨", "xp-3", "xp-4", "xp-2", "xp-d", "xp-t", "xp-h",
                "hprt", "汉印", "n41", "d45", "d35", "sl41", "sl42", "ht100", "ht300",
                "qirui", "启锐", "qr-", "deli", "得力", "dl-7", "dl-8", "dl-9",
                "kuaimai", "快麦", "km-", "cainiao", "菜鸟", "rongta", "容大", "rp4", "rp3",
                "4barcode", "barcod", "godex", "科诚", "postek", "博思得", "argox", "立象",
                "sbarco", "bixolon", "label printer", "thermal label", "标签打印机", "热敏标签"))
            {
                language = "TSPL";
                reason = "RAW 透传主流 TSPL 标签机";
                return;
            }

            // 4. Default fallback: Windows GDI
            language = "GDI";
            reason = string.IsNullOrEmpty(port) ? "通用 Windows 驱动" : ("通用驱动 (" + portName + ")");
        }

        private static bool ContainsAny(string haystack, params string[] needles)
        {
            for (int i = 0; i < needles.Length; i++)
            {
                if (haystack.IndexOf(needles[i], StringComparison.Ordinal) >= 0) return true;
            }
            return false;
        }

        internal static PrintJobResult ExecutePrintJob(PrintJobRequest req)
        {
            if (req == null) throw new ArgumentNullException("req");
            string printerName = ResolvePrinterName(req.printerName);
            if (string.IsNullOrEmpty(printerName))
            {
                throw new InvalidOperationException("未找到可用的 Windows 打印机，请检查打印机连接与驱动。");
            }
            bool hasVectorPages = req.vectorPages != null && req.vectorPages.Length > 0;
            bool hasRasterPages = req.pages != null && req.pages.Length > 0;
            if (!hasVectorPages && !hasRasterPages)
            {
                throw new ArgumentException("打印内容为空，没有可打印的页面。");
            }

            bool printToFile = req.printToFile;
            string outputFilePath = printToFile && !string.IsNullOrWhiteSpace(req.outputFilePath)
                ? Path.GetFullPath(req.outputFilePath.Trim())
                : null;
            if (printToFile && string.IsNullOrEmpty(outputFilePath))
            {
                throw new ArgumentException("已启用打印到文件，但未指定输出 .prn 文件路径。");
            }

            // Determine language & DPI
            string lang = (req.language ?? "AUTO").Trim().ToUpperInvariant();
            PrinterDeviceInfo devInfo = (lang == "AUTO" || string.IsNullOrEmpty(lang) || req.dpi <= 0)
                ? FindPrinterInfo(printerName)
                : null;
            if (lang == "AUTO" || string.IsNullOrEmpty(lang))
            {
                lang = devInfo != null ? devInfo.detectedLanguage : "GDI";
            }

            int dpi = req.dpi;
            if (dpi <= 0)
            {
                if (lang == "GDI")
                {
                    dpi = devInfo != null && devInfo.dpiX >= 150 ? Math.Min(devInfo.dpiX, 600) : 300;
                }
                else
                {
                    // Thermal printers are almost always 203 or 300 DPI
                    if (devInfo != null && devInfo.dpiX >= 280 && devInfo.dpiX <= 320) dpi = 300;
                    else if (devInfo != null && devInfo.dpiX >= 580 && devInfo.dpiX <= 620) dpi = 600;
                    else dpi = 203;
                }
            }

            double widthMm = req.widthMm > 0 ? req.widthMm : 40.0;
            double heightMm = req.heightMm > 0 ? req.heightMm : 30.0;
            double gapMm = req.gapMm >= 0 ? req.gapMm : 2.0;
            string paperType = string.IsNullOrEmpty(req.paperType) ? "gap" : req.paperType.Trim().ToLowerInvariant();
            int density = Clamp(req.density > 0 ? req.density : 8, 1, 15);
            int speed = Clamp(req.speed > 0 ? req.speed : 4, 1, 12);
            int copies = Math.Max(1, req.copies);
            bool useFloyd = string.Equals(req.dither, "floyd", StringComparison.OrdinalIgnoreCase);
            int threshold = Clamp(req.threshold > 0 ? req.threshold : 128, 1, 254);
            string jobName = string.IsNullOrEmpty(req.jobName) ? "WebView2 Print Job" : req.jobName;

            // Vector GDI fast path: direct GDI+ vector primitives (text / paths / lines / shapes + embedded images)
            if (lang == "GDI" && hasVectorPages)
            {
                var vecPageList = new List<VectorPageData>();
                int vecPageUnits = 0;
                int vecCopies;
                if (req.vectorPages.Length == 1)
                {
                    int c0 = (req.pageCopies != null && req.pageCopies.Length > 0 && req.pageCopies[0] > 0)
                        ? req.pageCopies[0]
                        : 1;
                    vecPageUnits = c0;
                    vecPageList.Add(req.vectorPages[0]);
                    vecCopies = Math.Max(1, copies * c0);
                }
                else
                {
                    for (int i = 0; i < req.vectorPages.Length; i++)
                    {
                        int itemCopies = (req.pageCopies != null && i < req.pageCopies.Length && req.pageCopies[i] > 0)
                            ? req.pageCopies[i]
                            : 1;
                        vecPageUnits += itemCopies;
                        for (int c = 0; c < itemCopies; c++) vecPageList.Add(req.vectorPages[i]);
                    }
                    vecCopies = copies;
                }
                int vecTotalLogicalPages = Math.Max(1, vecPageUnits * copies);

                Dictionary<string, Bitmap> assetMap = DecodeVectorAssets(req.vectorAssets);
                try
                {
                    long writtenBytes = PrintViaGdiVector(
                        printerName, vecPageList, assetMap, widthMm, heightMm, vecCopies,
                        req.landscape, req.isRoll, jobName, outputFilePath, req.paperName, req.paperRawKind,
                        req.paperSourceName, req.paperSourceRawKind, req.duplex);
                    string msg = !string.IsNullOrEmpty(outputFilePath)
                        ? string.Format("已通过厂商驱动「{0}」输出矢量 PRN 文件 ({1:N0} 字节)：{2}", printerName, writtenBytes, Path.GetFileName(outputFilePath))
                        : string.Format("已通过 Windows 驱动矢量静默发送 {0} 页至 {1}", vecTotalLogicalPages, printerName);
                    return new PrintJobResult
                    {
                        ok = true,
                        printerName = printerName,
                        languageUsed = "GDI",
                        dpiUsed = dpi,
                        pagesPrinted = vecTotalLogicalPages,
                        bytesSent = writtenBytes,
                        outputFilePath = outputFilePath ?? "",
                        message = msg
                    };
                }
                finally
                {
                    DisposeBitmapDictionary(assetMap);
                }
            }

            if (!hasRasterPages)
            {
                throw new ArgumentException("当前非 GDI 打印模式需要位图页面数据。");
            }

            // Coalesce consecutive identical pages (honoring optional per-page pageCopies) so multi-copy labels send 1 bitmap + hardware copies
            var pageGroups = new List<KeyValuePair<string, int>>();
            int totalPageUnits = 0;
            for (int i = 0; i < req.pages.Length; i++)
            {
                string cur = req.pages[i];
                int itemCopies = (req.pageCopies != null && i < req.pageCopies.Length && req.pageCopies[i] > 0)
                    ? req.pageCopies[i]
                    : 1;
                totalPageUnits += itemCopies;
                if (pageGroups.Count > 0 && string.Equals(pageGroups[pageGroups.Count - 1].Key, cur, StringComparison.Ordinal))
                {
                    var last = pageGroups[pageGroups.Count - 1];
                    pageGroups[pageGroups.Count - 1] = new KeyValuePair<string, int>(last.Key, last.Value + itemCopies);
                }
                else
                {
                    pageGroups.Add(new KeyValuePair<string, int>(cur, itemCopies));
                }
            }
            int totalLogicalPages = Math.Max(1, totalPageUnits * copies);

            var uniqueBitmaps = new List<Bitmap>(pageGroups.Count);
            try
            {
                for (int i = 0; i < pageGroups.Count; i++)
                {
                    uniqueBitmaps.Add(DecodeBase64Bitmap(pageGroups[i].Key));
                }

                if (lang == "GDI")
                {
                    List<Bitmap> gdiPages;
                    int gdiCopies;
                    if (pageGroups.Count == 1)
                    {
                        // Single unique template: send 1 page + driver-level Copies so printer driver uses hardware repeat
                        gdiPages = new List<Bitmap>(1) { uniqueBitmaps[0] };
                        gdiCopies = Math.Max(1, copies * pageGroups[0].Value);
                    }
                    else
                    {
                        gdiPages = new List<Bitmap>(totalPageUnits);
                        for (int i = 0; i < pageGroups.Count; i++)
                        {
                            for (int c = 0; c < pageGroups[i].Value; c++) gdiPages.Add(uniqueBitmaps[i]);
                        }
                        gdiCopies = copies;
                    }
                    long writtenBytes = PrintViaGdi(printerName, gdiPages, widthMm, heightMm, gdiCopies, req.landscape, req.isRoll, jobName, outputFilePath, req.paperName, req.paperRawKind, req.paperSourceName, req.paperSourceRawKind, req.duplex);
                    string msg = !string.IsNullOrEmpty(outputFilePath)
                        ? string.Format("已通过厂商驱动「{0}」输出 PRN 文件 ({1:N0} 字节)：{2}", printerName, writtenBytes, Path.GetFileName(outputFilePath))
                        : string.Format("已通过 Windows 驱动静默发送 {0} 页至 {1}", totalLogicalPages, printerName);
                    return new PrintJobResult
                    {
                        ok = true,
                        printerName = printerName,
                        languageUsed = "GDI",
                        dpiUsed = dpi,
                        pagesPrinted = totalLogicalPages,
                        bytesSent = writtenBytes,
                        outputFilePath = outputFilePath ?? "",
                        message = msg
                    };
                }

                // Thermal RAW command generation: exact physical dot dimensions (do not stretch to multiple of 8)
                int targetW = Math.Max(8, (int)Math.Round(widthMm * dpi / 25.4));
                int targetH = Math.Max(8, (int)Math.Round(heightMm * dpi / 25.4));

                byte[] payload;
                using (var ms = new MemoryStream())
                {
                    for (int i = 0; i < pageGroups.Count; i++)
                    {
                        int effectiveCopies = Math.Max(1, copies * pageGroups[i].Value);
                        byte[] pageCmd = BuildThermalPageCommand(
                            lang, uniqueBitmaps[i], targetW, targetH, widthMm, heightMm,
                            gapMm, paperType, dpi, density, speed, effectiveCopies, req.cut, useFloyd, threshold, i == 0);
                        ms.Write(pageCmd, 0, pageCmd.Length);
                    }
                    payload = ms.ToArray();
                }

                if (!string.IsNullOrEmpty(outputFilePath))
                {
                    string dir = Path.GetDirectoryName(outputFilePath);
                    if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);
                    File.WriteAllBytes(outputFilePath, payload);
                }
                else
                {
                    SendRawBytesToPrinter(printerName, payload, jobName);
                }

                string rawMsg = !string.IsNullOrEmpty(outputFilePath)
                    ? string.Format("已输出 {0} 指令 PRN 文件 ({1} 页, {2} DPI, {3:N0} 字节)：{4}",
                        lang, totalLogicalPages, dpi, payload.Length, Path.GetFileName(outputFilePath))
                    : string.Format("已发送 {0} 指令 ({1} 页, {2} DPI, {3:N0} 字节) 至 {4}",
                        lang, totalLogicalPages, dpi, payload.Length, printerName);

                return new PrintJobResult
                {
                    ok = true,
                    printerName = printerName,
                    languageUsed = lang,
                    dpiUsed = dpi,
                    pagesPrinted = totalLogicalPages,
                    bytesSent = payload.Length,
                    outputFilePath = outputFilePath ?? "",
                    message = rawMsg
                };
            }
            finally
            {
                for (int i = 0; i < uniqueBitmaps.Count; i++)
                {
                    if (uniqueBitmaps[i] != null) uniqueBitmaps[i].Dispose();
                }
            }
        }

        internal static PrintJobResult PrintRaw(PrintRawRequest req)
        {
            if (req == null) throw new ArgumentNullException("req");
            string printerName = ResolvePrinterName(req.printerName);
            if (string.IsNullOrEmpty(printerName))
            {
                throw new InvalidOperationException("未指定或未找到可用打印机。");
            }
            if (string.IsNullOrEmpty(req.data))
            {
                throw new ArgumentException("RAW 指令数据为空。");
            }

            byte[] bytes;
            string enc = (req.encoding ?? "utf8").Trim().ToLowerInvariant();
            if (enc == "base64")
            {
                bytes = Convert.FromBase64String(req.data);
            }
            else if (enc == "ascii")
            {
                bytes = Encoding.ASCII.GetBytes(req.data);
            }
            else if (enc == "gbk" || enc == "gb18030")
            {
                bytes = Encoding.GetEncoding("GB18030").GetBytes(req.data);
            }
            else
            {
                bytes = Encoding.UTF8.GetBytes(req.data);
            }

            string jobName = string.IsNullOrEmpty(req.jobName) ? "NovaLabel RAW" : req.jobName;
            SendRawBytesToPrinter(printerName, bytes, jobName);

            return new PrintJobResult
            {
                ok = true,
                printerName = printerName,
                languageUsed = "RAW",
                dpiUsed = 0,
                pagesPrinted = 1,
                bytesSent = bytes.Length,
                message = string.Format("已发送 {0:N0} 字节原始指令至 {1}", bytes.Length, printerName)
            };
        }

        internal static PrintJobResult PrintTestPage(PrintTestRequest req)
        {
            if (req == null) req = new PrintTestRequest();
            string printerName = ResolvePrinterName(req.printerName);
            if (string.IsNullOrEmpty(printerName))
            {
                throw new InvalidOperationException("未找到可用打印机。");
            }

            double wMm = req.widthMm > 0 ? req.widthMm : 40.0;
            double hMm = req.heightMm > 0 ? req.heightMm : 30.0;
            int dpi = req.dpi > 0 ? req.dpi : 203;
            int pxW = Math.Max(120, (int)Math.Round(wMm * dpi / 25.4));
            int pxH = Math.Max(90, (int)Math.Round(hMm * dpi / 25.4));

            string base64Png;
            using (var bmp = new Bitmap(pxW, pxH, PixelFormat.Format32bppArgb))
            using (var g = Graphics.FromImage(bmp))
            {
                g.Clear(Color.White);
                g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.SingleBitPerPixelGridFit;
                using (var pen = new Pen(Color.Black, Math.Max(2, pxW / 160)))
                {
                    g.DrawRectangle(pen, 4, 4, pxW - 9, pxH - 9);
                }
                float titleSize = Math.Max(10f, pxH * 0.14f);
                float subSize = Math.Max(8f, pxH * 0.09f);
                using (var fTitle = new Font("Microsoft YaHei", titleSize, FontStyle.Bold, GraphicsUnit.Pixel))
                using (var fSub = new Font("Consolas", subSize, FontStyle.Regular, GraphicsUnit.Pixel))
                {
                    g.DrawString("打印测试页", fTitle, Brushes.Black, 12, pxH * 0.12f);
                    string langLabel = string.IsNullOrEmpty(req.language) ? "AUTO" : req.language.ToUpperInvariant();
                    g.DrawString(string.Format("Mode: {0} | {1} DPI", langLabel, dpi), fSub, Brushes.Black, 12, pxH * 0.42f);
                    g.DrawString(string.Format("Size: {0:0.#}x{1:0.#} mm", wMm, hMm), fSub, Brushes.Black, 12, pxH * 0.62f);
                    g.DrawString(DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"), fSub, Brushes.Black, 12, pxH * 0.80f);
                }
                using (var ms = new MemoryStream())
                {
                    bmp.Save(ms, ImageFormat.Png);
                    base64Png = Convert.ToBase64String(ms.ToArray());
                }
            }

            return ExecutePrintJob(new PrintJobRequest
            {
                printerName = printerName,
                language = req.language,
                dpi = req.dpi,
                widthMm = wMm,
                heightMm = hMm,
                gapMm = req.gapMm > 0 ? req.gapMm : 2.0,
                paperType = string.IsNullOrEmpty(req.paperType) ? "gap" : req.paperType,
                density = req.density > 0 ? req.density : 8,
                speed = req.speed > 0 ? req.speed : 4,
                dither = "threshold",
                threshold = 128,
                copies = 1,
                isRoll = true,
                printToFile = req.printToFile,
                outputFilePath = req.outputFilePath,
                jobName = "Printer Test Page",
                pages = new string[] { base64Png }
            });
        }

        // =========================================================================
        // Thermal PDL Builders (TSPL / ZPL / CPCL / ESC-POS / EPL)
        // =========================================================================

        private static byte[] BuildThermalPageCommand(
            string lang, Bitmap source, int widthDots, int heightDots,
            double widthMm, double heightMm, double gapMm, string paperType,
            int dpi, int density, int speed, int copies, bool cut,
            bool useFloyd, int threshold, bool includeJobHeader = true)
        {
            // TSPL & EPL use 0=black, 1=white; ZPL, CPCL, ESCPOS use 1=black, 0=white
            bool blackIsOne = (lang == "ZPL" || lang == "CPCL" || lang == "ESCPOS");
            int bytesPerRow;
            byte[] mono = ConvertToMonochromeBytes(source, widthDots, heightDots, blackIsOne, useFloyd, threshold, out bytesPerRow);

            switch (lang)
            {
                case "TSPL":
                    return BuildTspl(mono, bytesPerRow, heightDots, widthMm, heightMm, gapMm, paperType, density, speed, copies, cut, includeJobHeader);
                case "ZPL":
                    return BuildZpl(mono, bytesPerRow, widthDots, heightDots, paperType, density, speed, copies, cut, includeJobHeader);
                case "CPCL":
                    return BuildCpcl(mono, bytesPerRow, widthDots, heightDots, dpi, paperType, density, speed, copies);
                case "ESCPOS":
                    return BuildEscPos(mono, bytesPerRow, heightDots, copies, cut);
                case "EPL":
                    return BuildEpl(mono, bytesPerRow, widthDots, heightDots, gapMm, paperType, dpi, density, speed, copies);
                default:
                    throw new NotSupportedException("不支持的打印指令集: " + lang);
            }
        }

        private static byte[] BuildTspl(
            byte[] mono, int bytesPerRow, int heightDots,
            double widthMm, double heightMm, double gapMm, string paperType,
            int density, int speed, int copies, bool cut, bool includeJobHeader = true)
        {
            var inv = CultureInfo.InvariantCulture;
            var header = new StringBuilder();
            if (includeJobHeader)
            {
                header.AppendFormat(inv, "SIZE {0:0.##} mm,{1:0.##} mm\r\n", widthMm, heightMm);
                if (paperType == "continuous")
                {
                    header.Append("GAP 0 mm,0 mm\r\n");
                }
                else if (paperType == "blackmark")
                {
                    header.AppendFormat(inv, "BLINE {0:0.##} mm,0 mm\r\n", Math.Max(1.0, gapMm));
                }
                else
                {
                    header.AppendFormat(inv, "GAP {0:0.##} mm,0 mm\r\n", Math.Max(0.5, gapMm));
                }
                header.AppendFormat(inv, "SPEED {0}\r\n", Clamp(speed, 1, 12));
                header.AppendFormat(inv, "DENSITY {0}\r\n", Clamp(density, 0, 15));
                header.Append("DIRECTION 1\r\n");
                header.Append("REFERENCE 0,0\r\n");
                header.Append("OFFSET 0 mm\r\n");
                if (cut) header.Append("SET CUTTER 1\r\n");
                else header.Append("SET TEAR ON\r\n");
            }
            header.Append("CLS\r\n");
            header.AppendFormat(inv, "BITMAP 0,0,{0},{1},0,", bytesPerRow, heightDots);

            string footer = string.Format(inv, "\r\nPRINT 1,{0}\r\n", Math.Max(1, copies));

            byte[] hBytes = Encoding.ASCII.GetBytes(header.ToString());
            byte[] fBytes = Encoding.ASCII.GetBytes(footer);
            byte[] result = new byte[hBytes.Length + mono.Length + fBytes.Length];
            Buffer.BlockCopy(hBytes, 0, result, 0, hBytes.Length);
            Buffer.BlockCopy(mono, 0, result, hBytes.Length, mono.Length);
            Buffer.BlockCopy(fBytes, 0, result, hBytes.Length + mono.Length, fBytes.Length);
            return result;
        }

        private static byte[] BuildZpl(
            byte[] mono, int bytesPerRow, int widthDots, int heightDots,
            string paperType, int density, int speed, int copies, bool cut, bool includeJobHeader = true)
        {
            var inv = CultureInfo.InvariantCulture;
            int totalBytes = bytesPerRow * heightDots;
            int zplDarkness = Clamp(density * 2, 1, 30);
            int zplSpeed = Clamp(speed, 2, 14);

            string compressed = CompressZplHex(mono, bytesPerRow, heightDots);

            var sb = new StringBuilder(compressed.Length + 256);
            if (includeJobHeader)
            {
                sb.AppendFormat(inv, "~SD{0:D2}\r\n", zplDarkness);
            }
            sb.Append("^XA\r\n");
            if (includeJobHeader)
            {
                sb.Append("^CI28\r\n");
            }
            sb.AppendFormat(inv, "^PW{0}\r\n", widthDots);
            sb.AppendFormat(inv, "^LL{0}\r\n", heightDots);
            sb.Append("^LH0,0\r\n");
            if (includeJobHeader)
            {
                if (paperType == "continuous") sb.Append("^MNN\r\n");
                else if (paperType == "blackmark") sb.Append("^MNM\r\n");
                else sb.Append("^MNY\r\n");
                if (cut) sb.Append("^MMC\r\n");
                sb.AppendFormat(inv, "^PR{0}\r\n", zplSpeed);
            }
            sb.AppendFormat(inv, "^FO0,0^GFA,{0},{0},{1},{2}^FS\r\n", totalBytes, bytesPerRow, compressed);
            sb.AppendFormat(inv, "^PQ{0},0,1,Y\r\n", Math.Max(1, copies));
            sb.Append("^XZ\r\n");

            return Encoding.ASCII.GetBytes(sb.ToString());
        }

        /// <summary>
        /// Standard ZPL II ASCII Hex compression (supported by all Zebra/ZPL II printers):
        /// - ':' repeats previous row
        /// - ',' fills rest of row with 0x00
        /// - '!' fills rest of row with 0xFF
        /// - 'G'-'Y' (1-19) & 'g'-'z' (20-400) run-length encodes repeated hex nibbles
        /// </summary>
        private static string CompressZplHex(byte[] mono, int bytesPerRow, int heightDots)
        {
            const string hexChars = "0123456789ABCDEF";
            var sb = new StringBuilder(mono.Length);
            char[] prevRow = null;
            char[] curRow = new char[bytesPerRow * 2];

            for (int y = 0; y < heightDots; y++)
            {
                int rowStart = y * bytesPerRow;
                for (int x = 0; x < bytesPerRow; x++)
                {
                    byte b = mono[rowStart + x];
                    curRow[x * 2] = hexChars[b >> 4];
                    curRow[x * 2 + 1] = hexChars[b & 0x0F];
                }

                // Check identical to previous row
                if (prevRow != null && AreCharsEqual(prevRow, curRow))
                {
                    sb.Append(':');
                    continue;
                }

                // Find trailing zeros or trailing Fs
                int len = curRow.Length;
                int end = len;
                char tailChar = curRow[len - 1];
                if (tailChar == '0' || tailChar == 'F')
                {
                    while (end > 0 && curRow[end - 1] == tailChar) end--;
                }

                // Run-length encode [0..end)
                int i = 0;
                while (i < end)
                {
                    char c = curRow[i];
                    int run = 1;
                    while (i + run < end && curRow[i + run] == c) run++;
                    AppendZplRun(sb, c, run);
                    i += run;
                }

                if (end < len)
                {
                    sb.Append(tailChar == '0' ? ',' : '!');
                }

                if (prevRow == null) prevRow = new char[curRow.Length];
                Array.Copy(curRow, prevRow, curRow.Length);
            }
            return sb.ToString();
        }

        private static bool AreCharsEqual(char[] a, char[] b)
        {
            if (a.Length != b.Length) return false;
            for (int i = 0; i < a.Length; i++)
            {
                if (a[i] != b[i]) return false;
            }
            return true;
        }

        private static void AppendZplRun(StringBuilder sb, char hexChar, int count)
        {
            // Emit each repeat token with an explicit hex digit immediately following the multiplier.
            // This avoids firmware quirks with chained multipliers (e.g., "zz0" or "zg0") and guarantees exact length.
            while (count >= 400)
            {
                sb.Append('z');
                sb.Append(hexChar);
                count -= 400;
            }
            if (count >= 20)
            {
                int twenties = count / 20; // 1..19 -> 'g'..'y'
                sb.Append((char)('g' + twenties - 1));
                sb.Append(hexChar);
                count -= twenties * 20;
            }
            if (count > 1)
            {
                sb.Append((char)('G' + count - 1)); // 2..19 -> 'H'..'Y'
                sb.Append(hexChar);
            }
            else if (count == 1)
            {
                sb.Append(hexChar);
            }
        }

        private static byte[] BuildCpcl(
            byte[] mono, int bytesPerRow, int widthDots, int heightDots,
            int dpi, string paperType, int density, int speed, int copies)
        {
            var inv = CultureInfo.InvariantCulture;
            int cpclDpi = (dpi >= 580) ? 600 : ((dpi >= 280) ? 300 : 200);
            int cpclSpeed = Clamp(speed, 0, 5);
            // CPCL TONE range is -99..200 with 0 as nominal default (maps density 8 -> TONE 0)
            int cpclTone = Clamp((density - 8) * 15, -99, 200);

            var header = new StringBuilder();
            header.AppendFormat(inv, "! 0 {0} {0} {1} {2}\r\n", cpclDpi, heightDots, Math.Max(1, copies));
            header.AppendFormat(inv, "PW {0}\r\n", widthDots);
            if (paperType == "blackmark") header.Append("BAR-SENSE\r\n");
            else if (paperType != "continuous") header.Append("GAP-SENSE\r\n");
            header.AppendFormat(inv, "SPEED {0}\r\n", cpclSpeed);
            header.AppendFormat(inv, "TONE {0}\r\n", cpclTone);
            header.AppendFormat(inv, "CG {0} {1} 0 0 ", bytesPerRow, heightDots);

            var footer = new StringBuilder();
            footer.Append("\r\n");
            if (paperType != "continuous") footer.Append("FORM\r\n");
            footer.Append("PRINT\r\n");

            byte[] hBytes = Encoding.ASCII.GetBytes(header.ToString());
            byte[] fBytes = Encoding.ASCII.GetBytes(footer.ToString());
            byte[] result = new byte[hBytes.Length + mono.Length + fBytes.Length];
            Buffer.BlockCopy(hBytes, 0, result, 0, hBytes.Length);
            Buffer.BlockCopy(mono, 0, result, hBytes.Length, mono.Length);
            Buffer.BlockCopy(fBytes, 0, result, hBytes.Length + mono.Length, fBytes.Length);
            return result;
        }

        private static byte[] BuildEscPos(byte[] mono, int bytesPerRow, int heightDots, int copies, bool cut)
        {
            using (var ms = new MemoryStream())
            {
                int totalCopies = Math.Max(1, copies);
                const int bandHeight = 256; // Slice into bands to avoid printer RAM overflow

                for (int c = 0; c < totalCopies; c++)
                {
                    // ESC @ (Initialize)
                    ms.WriteByte(0x1B);
                    ms.WriteByte(0x40);

                    int y = 0;
                    while (y < heightDots)
                    {
                        int h = Math.Min(bandHeight, heightDots - y);
                        // GS v 0 m xL xH yL yH
                        ms.WriteByte(0x1D);
                        ms.WriteByte(0x76);
                        ms.WriteByte(0x30);
                        ms.WriteByte(0x00); // Normal mode
                        ms.WriteByte((byte)(bytesPerRow & 0xFF));
                        ms.WriteByte((byte)((bytesPerRow >> 8) & 0xFF));
                        ms.WriteByte((byte)(h & 0xFF));
                        ms.WriteByte((byte)((h >> 8) & 0xFF));
                        ms.Write(mono, y * bytesPerRow, h * bytesPerRow);
                        y += h;
                    }

                    // ESC d 3 (Feed 3 lines)
                    ms.WriteByte(0x1B);
                    ms.WriteByte(0x64);
                    ms.WriteByte(0x03);

                    if (cut)
                    {
                        // GS V 66 0 (Feed and partial cut)
                        ms.WriteByte(0x1D);
                        ms.WriteByte(0x56);
                        ms.WriteByte(0x42);
                        ms.WriteByte(0x00);
                    }
                }
                return ms.ToArray();
            }
        }

        private static byte[] BuildEpl(
            byte[] mono, int bytesPerRow, int widthDots, int heightDots,
            double gapMm, string paperType, int dpi, int density, int speed, int copies)
        {
            var inv = CultureInfo.InvariantCulture;
            int gapDots = Math.Max(0, (int)Math.Round(gapMm * dpi / 25.4));

            var header = new StringBuilder();
            header.Append("\nN\n");
            header.AppendFormat(inv, "q{0}\n", widthDots);
            if (paperType == "continuous")
            {
                header.AppendFormat(inv, "Q{0},0\n", heightDots);
            }
            else if (paperType == "blackmark")
            {
                header.AppendFormat(inv, "Q{0},B{1}+0\n", heightDots, Math.Max(8, gapDots));
            }
            else
            {
                header.AppendFormat(inv, "Q{0},{1}\n", heightDots, Math.Max(8, gapDots));
            }
            header.AppendFormat(inv, "S{0}\n", Clamp(speed, 1, 6));
            header.AppendFormat(inv, "D{0}\n", Clamp(density, 0, 15));
            header.Append("ZT\n");
            header.AppendFormat(inv, "GW0,0,{0},{1},", bytesPerRow, heightDots);

            string footer = string.Format(inv, "\nP{0}\n", Math.Max(1, copies));

            byte[] hBytes = Encoding.ASCII.GetBytes(header.ToString());
            byte[] fBytes = Encoding.ASCII.GetBytes(footer);
            byte[] result = new byte[hBytes.Length + mono.Length + fBytes.Length];
            Buffer.BlockCopy(hBytes, 0, result, 0, hBytes.Length);
            Buffer.BlockCopy(mono, 0, result, hBytes.Length, mono.Length);
            Buffer.BlockCopy(fBytes, 0, result, hBytes.Length + mono.Length, fBytes.Length);
            return result;
        }

        // =========================================================================
        // Driver-Level Print Preview (GDI PreviewPrintController & RAW 1-bit Dots)
        // =========================================================================

        internal static PrintPreviewResult RenderDriverPreview(PrintPreviewRequest req)
        {
            if (req == null) throw new ArgumentNullException("req");
            bool hasVector = req.vectorPage != null;
            bool hasRaster = !string.IsNullOrEmpty(req.page);
            if (!req.metricsOnly && !hasVector && !hasRaster) throw new ArgumentException("没有可预览的页面图像。");

            string printerName = ResolvePrinterName(req.printerName);
            if (string.IsNullOrEmpty(printerName))
            {
                throw new InvalidOperationException("未指定或未找到可用打印机，请先安装并选择打印机。");
            }

            string lang = (req.language ?? "AUTO").Trim().ToUpperInvariant();
            PrinterDeviceInfo devInfo = (lang == "AUTO" || string.IsNullOrEmpty(lang) || req.dpi <= 0)
                ? FindPrinterInfo(printerName)
                : null;
            if (lang == "AUTO" || string.IsNullOrEmpty(lang))
            {
                lang = devInfo != null ? devInfo.detectedLanguage : "GDI";
            }

            int dpi = req.dpi;
            if (dpi <= 0)
            {
                if (lang == "GDI")
                {
                    dpi = devInfo != null && devInfo.dpiX >= 150 ? Math.Min(devInfo.dpiX, 600) : 300;
                }
                else
                {
                    if (devInfo != null && devInfo.dpiX >= 280 && devInfo.dpiX <= 320) dpi = 300;
                    else if (devInfo != null && devInfo.dpiX >= 580 && devInfo.dpiX <= 620) dpi = 600;
                    else dpi = 203;
                }
            }

            double widthMm = req.widthMm > 0 ? req.widthMm : 40.0;
            double heightMm = req.heightMm > 0 ? req.heightMm : 30.0;
            bool useFloyd = string.Equals(req.dither, "floyd", StringComparison.OrdinalIgnoreCase);
            int threshold = Clamp(req.threshold > 0 ? req.threshold : 128, 1, 254);

            if (req.metricsOnly)
            {
                if (lang == "GDI")
                {
                    return QueryGdiPaperMetrics(
                        printerName, widthMm, heightMm,
                        req.landscape, req.isRoll, req.paperName, req.paperRawKind,
                        req.paperSourceName, req.paperSourceRawKind, dpi);
                }
                int targetW = Math.Max(8, (int)Math.Round(widthMm * dpi / 25.4));
                int targetH = Math.Max(8, (int)Math.Round(heightMm * dpi / 25.4));
                return new PrintPreviewResult
                {
                    ok = true,
                    mode = "RAW_1BIT",
                    printerName = printerName,
                    languageUsed = lang,
                    dpiX = dpi,
                    dpiY = dpi,
                    driverPaperName = string.Format("{0} 热敏点阵 ({1}×{2} dots)", lang, targetW, targetH),
                    driverPaperWidthMm = Math.Round(widthMm, 2),
                    driverPaperHeightMm = Math.Round(heightMm, 2),
                    driverLandscape = false,
                    hardMarginLeftMm = 0,
                    hardMarginTopMm = 0,
                    hardMarginRightMm = 0,
                    hardMarginBottomMm = 0,
                    printableWidthMm = Math.Round(widthMm, 2),
                    printableHeightMm = Math.Round(heightMm, 2),
                    requestedWidthMm = Math.Round(widthMm, 2),
                    requestedHeightMm = Math.Round(heightMm, 2),
                    clampedByPrinterMax = false,
                    imageDataUrl = "",
                    pixelWidth = targetW,
                    pixelHeight = targetH,
                    warnings = new string[0],
                    summary = ""
                };
            }

            if (lang == "GDI" && hasVector)
            {
                Dictionary<string, Bitmap> assetMap = DecodeVectorAssets(req.vectorAssets);
                try
                {
                    return RenderGdiDriverPreview(
                        printerName, null, widthMm, heightMm,
                        req.landscape, req.isRoll, req.paperName, req.paperRawKind, req.paperSourceName, req.paperSourceRawKind,
                        req.showGuides, dpi,
                        req.vectorPage, assetMap,
                        req.hasContentBounds, req.contentMinXMm, req.contentMinYMm, req.contentMaxXMm, req.contentMaxYMm);
                }
                finally
                {
                    DisposeBitmapDictionary(assetMap);
                }
            }

            using (Bitmap sourceBmp = DecodeBase64Bitmap(req.page))
            {
                if (lang == "GDI")
                {
                    return RenderGdiDriverPreview(
                        printerName, sourceBmp, widthMm, heightMm,
                        req.landscape, req.isRoll, req.paperName, req.paperRawKind, req.paperSourceName, req.paperSourceRawKind,
                        req.showGuides, dpi,
                        null, null,
                        req.hasContentBounds, req.contentMinXMm, req.contentMinYMm, req.contentMaxXMm, req.contentMaxYMm);
                }
                return RenderRaw1BitPreview(
                    printerName, lang, sourceBmp, widthMm, heightMm, dpi, useFloyd, threshold);
            }
        }

        private static PrintPreviewResult QueryGdiPaperMetrics(
            string printerName, double widthMm, double heightMm, bool landscape, bool isRoll,
            string paperName, int paperRawKind, string paperSourceName, int paperSourceRawKind,
            int fallbackDpi)
        {
            int presetRawKind;
            bool useLandscape;
            string userCustomPaperName;
            ResolveGdiPaperSelection(printerName, widthMm, heightMm, landscape, isRoll, paperName, paperRawKind,
                out presetRawKind, out useLandscape, out userCustomPaperName);

            byte[] devModeBytes;
            short finalPaperSize, finalPaperW10, finalPaperL10;
            bool customAccepted;
            double exactPaperWmm, exactPaperHmm;

            double actualPaperWmm = widthMm;
            double actualPaperHmm = heightMm;
            double hardLeftMm = 0;
            double hardTopMm = 0;
            double hardRightMm = 0;
            double hardBottomMm = 0;
            double printableWmm = widthMm;
            double printableHmm = heightMm;
            int actualDpiX = fallbackDpi > 0 ? fallbackDpi : 300;
            int actualDpiY = actualDpiX;
            bool actualLandscape = useLandscape;
            string actualPaperName = !string.IsNullOrWhiteSpace(paperName) ? paperName : (userCustomPaperName ?? "");

            lock (GetPrinterDriverLock(printerName))
            {
                bool built = BuildValidatedDevMode(printerName, widthMm, heightMm, useLandscape, presetRawKind,
                    paperSourceRawKind,
                    out devModeBytes, out finalPaperSize, out finalPaperW10, out finalPaperL10,
                    out customAccepted, out exactPaperWmm, out exactPaperHmm);

                if (built && devModeBytes != null && devModeBytes.Length >= 92)
                {
                    short dmOrient = BitConverter.ToInt16(devModeBytes, 76);
                    if (dmOrient == 1 || dmOrient == 2) actualLandscape = (dmOrient == 2);

                    IntPtr pDm = Marshal.AllocHGlobal(devModeBytes.Length);
                    IntPtr hIc = IntPtr.Zero;
                    try
                    {
                        Marshal.Copy(devModeBytes, 0, pDm, devModeBytes.Length);
                        hIc = CreateIC("WINSPOOL", printerName, null, pDm);
                        if (hIc != IntPtr.Zero)
                        {
                            int capDpiX = GetDeviceCaps(hIc, LOGPIXELSX);
                            int capDpiY = GetDeviceCaps(hIc, LOGPIXELSY);
                            if (capDpiX >= 50) actualDpiX = capDpiX;
                            if (capDpiY >= 50) actualDpiY = capDpiY;

                            int physW = GetDeviceCaps(hIc, PHYSICALWIDTH);
                            int physH = GetDeviceCaps(hIc, PHYSICALHEIGHT);
                            int offX = GetDeviceCaps(hIc, PHYSICALOFFSETX);
                            int offY = GetDeviceCaps(hIc, PHYSICALOFFSETY);
                            int horz = GetDeviceCaps(hIc, HORZRES);
                            int vert = GetDeviceCaps(hIc, VERTRES);

                            if (physW > 0 && physH > 0)
                            {
                                actualPaperWmm = physW * 25.4 / actualDpiX;
                                actualPaperHmm = physH * 25.4 / actualDpiY;
                                hardLeftMm = Math.Max(0.0, offX * 25.4 / actualDpiX);
                                hardTopMm = Math.Max(0.0, offY * 25.4 / actualDpiY);
                                printableWmm = horz > 0 ? (horz * 25.4 / actualDpiX) : actualPaperWmm;
                                printableHmm = vert > 0 ? (vert * 25.4 / actualDpiY) : actualPaperHmm;
                            }
                        }
                    }
                    finally
                    {
                        if (hIc != IntPtr.Zero) { try { DeleteDC(hIc); } catch { } }
                        Marshal.FreeHGlobal(pDm);
                    }
                }
            }

            if (exactPaperWmm > 0 && exactPaperHmm > 0)
            {
                double expW = actualLandscape ? exactPaperHmm : exactPaperWmm;
                double expH = actualLandscape ? exactPaperWmm : exactPaperHmm;
                if (Math.Abs(actualPaperWmm - expW) <= 0.35 && Math.Abs(actualPaperHmm - expH) <= 0.35)
                {
                    actualPaperWmm = expW;
                    actualPaperHmm = expH;
                }
                else if (Math.Abs(actualPaperWmm - exactPaperWmm) <= 0.35 && Math.Abs(actualPaperHmm - exactPaperHmm) <= 0.35)
                {
                    actualPaperWmm = exactPaperWmm;
                    actualPaperHmm = exactPaperHmm;
                }
            }

            if (printableWmm <= 1.0 || printableWmm > actualPaperWmm + 0.5)
            {
                printableWmm = Math.Max(1.0, actualPaperWmm - hardLeftMm * 2.0);
            }
            if (printableHmm <= 1.0 || printableHmm > actualPaperHmm + 0.5)
            {
                printableHmm = Math.Max(1.0, actualPaperHmm - hardTopMm * 2.0);
            }
            if (hardLeftMm <= 0.05 && Math.Abs(printableWmm - actualPaperWmm) <= 0.35)
            {
                printableWmm = actualPaperWmm;
            }
            if (hardTopMm <= 0.05 && Math.Abs(printableHmm - actualPaperHmm) <= 0.35)
            {
                printableHmm = actualPaperHmm;
            }
            hardRightMm = Math.Max(0.0, actualPaperWmm - hardLeftMm - printableWmm);
            hardBottomMm = Math.Max(0.0, actualPaperHmm - hardTopMm - printableHmm);

            bool clippedByPaper = (widthMm > actualPaperWmm + 0.8) || (heightMm > actualPaperHmm + 0.8);
            bool hasExplicitPreset = paperRawKind > 0 || !string.IsNullOrWhiteSpace(paperName);
            bool clampedByPrinterMax = clippedByPaper && !hasExplicitPreset;

            var warnings = new List<string>();
            if (clippedByPaper)
            {
                string prefix = clampedByPrinterMax ? "内容超出打印机最大纸张" : "内容超出所选纸张";
                warnings.Add(string.Format(CultureInfo.InvariantCulture,
                    "{0} ({1:0.#}×{2:0.#} > {3:0.#}×{4:0.#}mm)",
                    prefix, widthMm, heightMm, actualPaperWmm, actualPaperHmm));
            }

            string summary = string.Format(CultureInfo.InvariantCulture,
                "驱动纸张 {0:0.#}×{1:0.#}mm{2} · {3}×{4} DPI",
                actualPaperWmm, actualPaperHmm,
                string.IsNullOrEmpty(actualPaperName) ? "" : (" (" + actualPaperName + ")"),
                actualDpiX, actualDpiY);

            return new PrintPreviewResult
            {
                ok = true,
                mode = "GDI_DRIVER",
                printerName = printerName,
                languageUsed = "GDI",
                dpiX = actualDpiX,
                dpiY = actualDpiY,
                driverPaperName = actualPaperName,
                driverPaperWidthMm = Math.Round(actualPaperWmm, 2),
                driverPaperHeightMm = Math.Round(actualPaperHmm, 2),
                driverLandscape = actualLandscape,
                hardMarginLeftMm = Math.Round(hardLeftMm, 2),
                hardMarginTopMm = Math.Round(hardTopMm, 2),
                hardMarginRightMm = Math.Round(hardRightMm, 2),
                hardMarginBottomMm = Math.Round(hardBottomMm, 2),
                printableWidthMm = Math.Round(printableWmm, 2),
                printableHeightMm = Math.Round(printableHmm, 2),
                requestedWidthMm = Math.Round(widthMm, 2),
                requestedHeightMm = Math.Round(heightMm, 2),
                clampedByPrinterMax = clampedByPrinterMax,
                imageDataUrl = "",
                pixelWidth = 0,
                pixelHeight = 0,
                warnings = warnings.ToArray(),
                summary = summary
            };
        }

        private static PrintPreviewResult RenderGdiDriverPreview(
            string printerName, Bitmap sourceBmp,
            double widthMm, double heightMm, bool landscape, bool isRoll,
            string paperName, int paperRawKind, string paperSourceName, int paperSourceRawKind,
            bool showGuides, int fallbackDpi,
            VectorPageData vectorPage = null, Dictionary<string, Bitmap> vectorAssets = null,
            bool hasContentBounds = false, double contentMinXMm = 0, double contentMinYMm = 0,
            double contentMaxXMm = 0, double contentMaxYMm = 0)
        {
            using (var doc = new PrintDocument())
            {
                doc.DocumentName = "Driver Preview";
                doc.PrinterSettings.PrinterName = printerName;
                if (!doc.PrinterSettings.IsValid)
                {
                    throw new InvalidOperationException("无效的 Windows 打印机: " + printerName);
                }

                double exactPaperWmm, exactPaperHmm;
                ConfigureGdiDocument(doc, printerName, widthMm, heightMm, landscape, isRoll, paperName, paperRawKind,
                    paperSourceName, paperSourceRawKind, out exactPaperWmm, out exactPaperHmm);

                var previewController = new PreviewPrintController();
                previewController.UseAntiAlias = true;
                doc.PrintController = previewController;

                double actualPaperWmm = widthMm;
                double actualPaperHmm = heightMm;
                double hardLeftMm = 0;
                double hardTopMm = 0;
                double hardRightMm = 0;
                double hardBottomMm = 0;
                double printableWmm = widthMm;
                double printableHmm = heightMm;
                string actualPaperName = "";
                bool actualLandscape = false;
                int actualDpiX = fallbackDpi;
                int actualDpiY = fallbackDpi;

                doc.PrintPage += (sender, e) =>
                {
                    actualPaperWmm = Math.Max(1.0, e.PageBounds.Width * 25.4 / 100.0);
                    actualPaperHmm = Math.Max(1.0, e.PageBounds.Height * 25.4 / 100.0);
                    actualLandscape = e.PageSettings.Landscape;
                    if (exactPaperWmm > 0 && exactPaperHmm > 0)
                    {
                        double expW = actualLandscape ? exactPaperHmm : exactPaperWmm;
                        double expH = actualLandscape ? exactPaperWmm : exactPaperHmm;
                        if (Math.Abs(actualPaperWmm - expW) <= 0.35 && Math.Abs(actualPaperHmm - expH) <= 0.35)
                        {
                            actualPaperWmm = expW;
                            actualPaperHmm = expH;
                        }
                        else if (Math.Abs(actualPaperWmm - exactPaperWmm) <= 0.35 && Math.Abs(actualPaperHmm - exactPaperHmm) <= 0.35)
                        {
                            actualPaperWmm = exactPaperWmm;
                            actualPaperHmm = exactPaperHmm;
                        }
                    }
                    if (e.PageSettings.PaperSize != null)
                    {
                        actualPaperName = e.PageSettings.PaperSize.PaperName ?? "";
                    }

                    hardLeftMm = Math.Max(0.0, e.PageSettings.HardMarginX * 25.4 / 100.0);
                    hardTopMm = Math.Max(0.0, e.PageSettings.HardMarginY * 25.4 / 100.0);

                    RectangleF pa = e.PageSettings.PrintableArea;
                    double rawPaW = pa.Width * 25.4 / 100.0;
                    double rawPaH = pa.Height * 25.4 / 100.0;
                    printableWmm = rawPaW;
                    printableHmm = rawPaH;
                    if (actualLandscape && actualPaperWmm > actualPaperHmm && rawPaW < rawPaH)
                    {
                        printableWmm = rawPaH;
                        printableHmm = rawPaW;
                    }
                    else if (!actualLandscape && actualPaperWmm < actualPaperHmm && rawPaW > rawPaH)
                    {
                        printableWmm = rawPaH;
                        printableHmm = rawPaW;
                    }
                    if (printableWmm <= 1.0 || printableWmm > actualPaperWmm + 0.5)
                    {
                        printableWmm = Math.Max(1.0, actualPaperWmm - hardLeftMm * 2.0);
                    }
                    if (printableHmm <= 1.0 || printableHmm > actualPaperHmm + 0.5)
                    {
                        printableHmm = Math.Max(1.0, actualPaperHmm - hardTopMm * 2.0);
                    }
                    if (hardLeftMm <= 0.05 && Math.Abs(printableWmm - actualPaperWmm) <= 0.35)
                    {
                        printableWmm = actualPaperWmm;
                    }
                    if (hardTopMm <= 0.05 && Math.Abs(printableHmm - actualPaperHmm) <= 0.35)
                    {
                        printableHmm = actualPaperHmm;
                    }

                    hardRightMm = Math.Max(0.0, actualPaperWmm - hardLeftMm - printableWmm);
                    hardBottomMm = Math.Max(0.0, actualPaperHmm - hardTopMm - printableHmm);

                    if (e.Graphics.DpiX >= 50) actualDpiX = (int)Math.Round(e.Graphics.DpiX);
                    if (e.Graphics.DpiY >= 50) actualDpiY = (int)Math.Round(e.Graphics.DpiY);
                    if (actualDpiX <= 0 && e.PageSettings.PrinterResolution != null && e.PageSettings.PrinterResolution.X > 0)
                    {
                        actualDpiX = e.PageSettings.PrinterResolution.X;
                    }
                    if (actualDpiY <= 0 && e.PageSettings.PrinterResolution != null && e.PageSettings.PrinterResolution.Y > 0)
                    {
                        actualDpiY = e.PageSettings.PrinterResolution.Y;
                    }

                    e.Graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    e.Graphics.SmoothingMode = SmoothingMode.HighQuality;
                    e.Graphics.PixelOffsetMode = PixelOffsetMode.Half;
                    e.Graphics.CompositingQuality = CompositingQuality.HighQuality;
                    e.Graphics.PageUnit = GraphicsUnit.Millimeter;

                    // Mirror physical printer DC behavior: clip to real driver PrintableArea and apply exact PrintViaGdi draw rect
                    if (vectorPage != null)
                    {
                        PrinterVectorRenderer.RenderPage(
                            e.Graphics, vectorPage, vectorAssets,
                            hardLeftMm, hardTopMm, true, printableWmm, printableHmm);
                    }
                    else
                    {
                        var state = e.Graphics.Save();
                        try
                        {
                            if (printableWmm > 1.0 && printableHmm > 1.0)
                            {
                                e.Graphics.SetClip(new RectangleF((float)hardLeftMm, (float)hardTopMm, (float)printableWmm, (float)printableHmm));
                            }
                            e.Graphics.TranslateTransform((float)hardLeftMm, (float)hardTopMm);
                            var destRect = new RectangleF(-(float)hardLeftMm, -(float)hardTopMm, (float)widthMm, (float)heightMm);
                            e.Graphics.DrawImage(sourceBmp, destRect);
                        }
                        finally
                        {
                            e.Graphics.Restore(state);
                        }
                    }

                    e.HasMorePages = false;
                };

                doc.Print();

                PreviewPageInfo[] pageInfos = previewController.GetPreviewPageInfo();
                if (pageInfos == null || pageInfos.Length == 0 || pageInfos[0] == null || pageInfos[0].Image == null)
                {
                    throw new InvalidOperationException("打印机驱动未返回预览画面，请检查打印机驱动状态。");
                }

                try
                {
                    double aspect = actualPaperWmm / Math.Max(1.0, actualPaperHmm);
                    const int MaxPreviewDim = 720;
                    int outW, outH;
                    if (aspect >= 1.0)
                    {
                        outW = MaxPreviewDim;
                        outH = Math.Max(24, (int)Math.Round(MaxPreviewDim / aspect));
                    }
                    else
                    {
                        outH = MaxPreviewDim;
                        outW = Math.Max(24, (int)Math.Round(MaxPreviewDim * aspect));
                    }

                    bool clippedByPaper = (widthMm > actualPaperWmm + 0.8) || (heightMm > actualPaperHmm + 0.8);
                    bool hasHardMargin = (hardLeftMm > 0.3 || hardTopMm > 0.3 || hardRightMm > 0.3 || hardBottomMm > 0.3);
                    bool contentHitsHardMargin = false;
                    if (hasHardMargin && hasContentBounds)
                    {
                        bool hitLeft = hardLeftMm > 0.3 && contentMinXMm < hardLeftMm - 0.15;
                        bool hitTop = hardTopMm > 0.3 && contentMinYMm < hardTopMm - 0.15;
                        bool hitRight = hardRightMm > 0.3 && !(widthMm > actualPaperWmm + 0.8) && contentMaxXMm > actualPaperWmm - hardRightMm + 0.15;
                        bool hitBottom = hardBottomMm > 0.3 && !(heightMm > actualPaperHmm + 0.8) && contentMaxYMm > actualPaperHmm - hardBottomMm + 0.15;
                        contentHitsHardMargin = hitLeft || hitTop || hitRight || hitBottom;
                    }

                    string dataUrl;
                    using (var outBmp = new Bitmap(outW, outH, PixelFormat.Format24bppRgb))
                    {
                        using (var g = Graphics.FromImage(outBmp))
                        {
                            g.Clear(Color.White);
                            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                            g.SmoothingMode = SmoothingMode.HighQuality;
                            g.PixelOffsetMode = PixelOffsetMode.Half;
                            g.CompositingQuality = CompositingQuality.HighQuality;
                            g.DrawImage(pageInfos[0].Image, new Rectangle(0, 0, outW, outH));

                            if (showGuides && (clippedByPaper || contentHitsHardMargin))
                            {
                                DrawDriverPreviewGuides(
                                    g, outW, outH,
                                    actualPaperWmm, actualPaperHmm,
                                    widthMm, heightMm,
                                    hardLeftMm, hardTopMm, hardRightMm, hardBottomMm,
                                    printableWmm, printableHmm,
                                    contentHitsHardMargin);
                            }
                        }
                        dataUrl = EncodeBitmapToJpegDataUrl(outBmp, 92L);
                    }

                    bool hasExplicitPreset = paperRawKind > 0 || !string.IsNullOrWhiteSpace(paperName);
                    bool clampedByPrinterMax = clippedByPaper && !hasExplicitPreset;
                    var warnings = new List<string>();
                    if (clippedByPaper)
                    {
                        string prefix = clampedByPrinterMax ? "内容超出打印机最大纸张" : "内容超出所选纸张";
                        warnings.Add(string.Format(CultureInfo.InvariantCulture,
                            "{0} ({1:0.#}×{2:0.#} > {3:0.#}×{4:0.#}mm)",
                            prefix, widthMm, heightMm, actualPaperWmm, actualPaperHmm));
                    }
                    if (contentHitsHardMargin)
                    {
                        warnings.Add("部分内容进入不可打印边距");
                    }

                    string summary = string.Format(CultureInfo.InvariantCulture,
                        "驱动纸张 {0:0.#}×{1:0.#}mm{2} · {3}×{4} DPI",
                        actualPaperWmm, actualPaperHmm,
                        string.IsNullOrEmpty(actualPaperName) ? "" : (" (" + actualPaperName + ")"),
                        actualDpiX, actualDpiY);

                    return new PrintPreviewResult
                    {
                        ok = true,
                        mode = "GDI_DRIVER",
                        printerName = printerName,
                        languageUsed = "GDI",
                        dpiX = actualDpiX,
                        dpiY = actualDpiY,
                        driverPaperName = actualPaperName,
                        driverPaperWidthMm = Math.Round(actualPaperWmm, 2),
                        driverPaperHeightMm = Math.Round(actualPaperHmm, 2),
                        driverLandscape = actualLandscape,
                        hardMarginLeftMm = Math.Round(hardLeftMm, 2),
                        hardMarginTopMm = Math.Round(hardTopMm, 2),
                        hardMarginRightMm = Math.Round(hardRightMm, 2),
                        hardMarginBottomMm = Math.Round(hardBottomMm, 2),
                        printableWidthMm = Math.Round(printableWmm, 2),
                        printableHeightMm = Math.Round(printableHmm, 2),
                        requestedWidthMm = Math.Round(widthMm, 2),
                        requestedHeightMm = Math.Round(heightMm, 2),
                        clampedByPrinterMax = clampedByPrinterMax,
                        imageDataUrl = dataUrl,
                        pixelWidth = outW,
                        pixelHeight = outH,
                        warnings = warnings.ToArray(),
                        summary = summary
                    };
                }
                finally
                {
                    for (int i = 0; i < pageInfos.Length; i++)
                    {
                        if (pageInfos[i] != null && pageInfos[i].Image != null)
                        {
                            try { pageInfos[i].Image.Dispose(); } catch { }
                        }
                    }
                }
            }
        }

        private static void DrawDriverPreviewGuides(
            Graphics g, int outW, int outH,
            double paperWmm, double paperHmm,
            double reqWmm, double reqHmm,
            double hardLeftMm, double hardTopMm, double hardRightMm, double hardBottomMm,
            double printableWmm, double printableHmm,
            bool drawHardMargin)
        {
            float pxPerMmX = (float)(outW / Math.Max(1.0, paperWmm));
            float pxPerMmY = (float)(outH / Math.Max(1.0, paperHmm));
            float scaleFactor = Math.Max(1.0f, Math.Max(outW, outH) / 480.0f);

            // 1. Highlight unprintable hard margins only when actual content enters them
            if (drawHardMargin && (hardLeftMm > 0.25 || hardTopMm > 0.25 || hardRightMm > 0.25 || hardBottomMm > 0.25))
            {
                float pl = (float)(hardLeftMm * pxPerMmX);
                float pt = (float)(hardTopMm * pxPerMmY);
                float pw = (float)(printableWmm * pxPerMmX);
                float ph = (float)(printableHmm * pxPerMmY);
                float pr = Math.Min(outW, pl + pw);
                float pb = Math.Min(outH, pt + ph);

                using (var shade = new SolidBrush(Color.FromArgb(48, 239, 68, 68)))
                {
                    if (pt > 0.5f) g.FillRectangle(shade, 0, 0, outW, pt);
                    if (pb < outH - 0.5f) g.FillRectangle(shade, 0, pb, outW, outH - pb);
                    if (pl > 0.5f) g.FillRectangle(shade, 0, pt, pl, Math.Max(0, pb - pt));
                    if (pr < outW - 0.5f) g.FillRectangle(shade, pr, pt, outW - pr, Math.Max(0, pb - pt));
                }

                float hardPenW = Math.Max(1.8f, 1.5f * scaleFactor);
                using (var pen = new Pen(Color.FromArgb(235, 220, 38, 38), hardPenW))
                {
                    pen.DashStyle = DashStyle.Custom;
                    pen.DashPattern = new float[] { 4.5f, 2.5f };
                    g.DrawRectangle(pen, pl, pt, Math.Max(1f, pr - pl - 1f), Math.Max(1f, pb - pt - 1f));
                }
            }

            // 2. Highlight clipped edge in solid red if requested page overflows driver paper
            if (reqWmm > paperWmm + 0.8 || reqHmm > paperHmm + 0.8)
            {
                float rw = (float)(reqWmm * pxPerMmX);
                float rh = (float)(reqHmm * pxPerMmY);
                float clipPenW = Math.Max(3.2f, 2.6f * scaleFactor);
                using (var clipPen = new Pen(Color.FromArgb(245, 220, 38, 38), clipPenW))
                {
                    if (reqWmm > paperWmm + 0.8) g.DrawLine(clipPen, outW - clipPenW / 2f, 0, outW - clipPenW / 2f, Math.Min(outH, rh));
                    if (reqHmm > paperHmm + 0.8) g.DrawLine(clipPen, 0, outH - clipPenW / 2f, Math.Min(outW, rw), outH - clipPenW / 2f);
                }
            }
        }

        private static PrintPreviewResult RenderRaw1BitPreview(
            string printerName, string lang, Bitmap sourceBmp,
            double widthMm, double heightMm, int dpi, bool useFloyd, int threshold)
        {
            int targetW = Math.Max(8, (int)Math.Round(widthMm * dpi / 25.4));
            int targetH = Math.Max(8, (int)Math.Round(heightMm * dpi / 25.4));
            int bytesPerRow;
            byte[] mono = ConvertToMonochromeBytes(sourceBmp, targetW, targetH, true, useFloyd, threshold, out bytesPerRow);

            string dataUrl;
            using (var dotBmp = new Bitmap(targetW, targetH, PixelFormat.Format24bppRgb))
            {
                var rect = new Rectangle(0, 0, targetW, targetH);
                BitmapData bd = dotBmp.LockBits(rect, ImageLockMode.WriteOnly, PixelFormat.Format24bppRgb);
                try
                {
                    int stride = bd.Stride;
                    byte[] rgb = new byte[stride * targetH];
                    for (int y = 0; y < targetH; y++)
                    {
                        int srcRow = y * bytesPerRow;
                        int dstRow = y * stride;
                        for (int x = 0; x < targetW; x++)
                        {
                            bool isBlack = (mono[srcRow + (x >> 3)] & (0x80 >> (x & 7))) != 0;
                            byte v = isBlack ? (byte)15 : (byte)255;
                            int idx = dstRow + x * 3;
                            rgb[idx] = v;
                            rgb[idx + 1] = v;
                            rgb[idx + 2] = v;
                        }
                    }
                    Marshal.Copy(rgb, 0, bd.Scan0, rgb.Length);
                }
                finally
                {
                    dotBmp.UnlockBits(bd);
                }
                dataUrl = EncodeBitmapToPngDataUrl(dotBmp);
            }

            string algoLabel = useFloyd ? "Floyd-Steinberg 抖动" : ("清晰阈值 " + threshold);
            return new PrintPreviewResult
            {
                ok = true,
                mode = "RAW_1BIT",
                printerName = printerName,
                languageUsed = lang,
                dpiX = dpi,
                dpiY = dpi,
                driverPaperName = string.Format("{0} 热敏点阵 ({1}×{2} dots)", lang, targetW, targetH),
                driverPaperWidthMm = Math.Round(widthMm, 2),
                driverPaperHeightMm = Math.Round(heightMm, 2),
                driverLandscape = false,
                hardMarginLeftMm = 0,
                hardMarginTopMm = 0,
                hardMarginRightMm = 0,
                hardMarginBottomMm = 0,
                printableWidthMm = Math.Round(widthMm, 2),
                printableHeightMm = Math.Round(heightMm, 2),
                requestedWidthMm = Math.Round(widthMm, 2),
                requestedHeightMm = Math.Round(heightMm, 2),
                imageDataUrl = dataUrl,
                pixelWidth = targetW,
                pixelHeight = targetH,
                warnings = new string[0],
                summary = string.Format(CultureInfo.InvariantCulture,
                    "{0} 1-bit 实际点阵 {1}×{2} px · {3} DPI · {4}",
                    lang, targetW, targetH, dpi, algoLabel)
            };
        }

        private static string EncodeBitmapToPngDataUrl(Bitmap bmp)
        {
            using (var ms = new MemoryStream())
            {
                bmp.Save(ms, ImageFormat.Png);
                return "data:image/png;base64," + Convert.ToBase64String(ms.ToArray());
            }
        }

        private static string EncodeBitmapToJpegDataUrl(Bitmap bmp, long quality)
        {
            try
            {
                ImageCodecInfo jpegCodec = null;
                ImageCodecInfo[] codecs = ImageCodecInfo.GetImageEncoders();
                for (int i = 0; i < codecs.Length; i++)
                {
                    if (codecs[i].FormatID == ImageFormat.Jpeg.Guid)
                    {
                        jpegCodec = codecs[i];
                        break;
                    }
                }
                if (jpegCodec != null)
                {
                    using (var ep = new EncoderParameters(1))
                    using (var ms = new MemoryStream())
                    {
                        ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, quality);
                        bmp.Save(ms, jpegCodec, ep);
                        return "data:image/jpeg;base64," + Convert.ToBase64String(ms.ToArray());
                    }
                }
            }
            catch { }
            return EncodeBitmapToPngDataUrl(bmp);
        }

        // =========================================================================
        // Native Windows Printer Preferences Dialog (DocumentProperties DM_IN_PROMPT)
        // =========================================================================

        internal static PrinterPropertiesResult ShowPrinterProperties(IntPtr ownerHwnd, PrinterPropertiesRequest req)
        {
            if (req == null) req = new PrinterPropertiesRequest();
            string printerName = ResolvePrinterName(req.printerName);
            if (string.IsNullOrEmpty(printerName))
            {
                throw new InvalidOperationException("未指定或未找到可用打印机，请先选择打印机。");
            }

            IntPtr hPrinter = IntPtr.Zero;
            IntPtr pDevModeIn = IntPtr.Zero;
            IntPtr pDevModeOut = IntPtr.Zero;
            try
            {
                if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero) || hPrinter == IntPtr.Zero)
                {
                    int err = Marshal.GetLastWin32Error();
                    throw new InvalidOperationException(string.Format("无法打开打印机「{0}」(错误码: {1})", printerName, err));
                }

                int devModeSize = DocumentProperties(ownerHwnd, hPrinter, printerName, IntPtr.Zero, IntPtr.Zero, 0);
                if (devModeSize <= 0)
                {
                    throw new InvalidOperationException("无法读取该打印机驱动的 DEVMODE 属性结构。");
                }

                pDevModeIn = Marshal.AllocHGlobal(devModeSize);
                pDevModeOut = Marshal.AllocHGlobal(devModeSize);

                short seedDuplex = ParseDuplexValue(req.duplex);
                int seedPresetRawKind;
                bool seedLandscape;
                string seedCustomPaperName;
                ResolveGdiPaperSelection(
                    printerName, req.widthMm, req.heightMm, req.landscape, req.isRoll,
                    req.paperName, req.paperRawKind,
                    out seedPresetRawKind, out seedLandscape, out seedCustomPaperName);

                byte[] validatedSeedBytes = null;
                short unusedPs, unusedW10, unusedL10;
                bool unusedAccepted;
                double unusedExactW, unusedExactH;
                bool hasValidSeed = (seedPresetRawKind > 0 || (req.widthMm > 0 && req.heightMm > 0)) &&
                    BuildValidatedDevMode(
                        printerName,
                        req.widthMm > 0 ? req.widthMm : 40.0,
                        req.heightMm > 0 ? req.heightMm : 30.0,
                        seedLandscape, seedPresetRawKind, req.paperSourceRawKind,
                        out validatedSeedBytes, out unusedPs, out unusedW10, out unusedL10,
                        out unusedAccepted, out unusedExactW, out unusedExactH, req.duplex) &&
                    validatedSeedBytes != null && validatedSeedBytes.Length == devModeSize;

                if (hasValidSeed)
                {
                    Marshal.Copy(validatedSeedBytes, 0, pDevModeIn, devModeSize);
                    if (req.copies > 0 && devModeSize >= 92)
                    {
                        short wantCopies = (short)Clamp(req.copies, 1, 9999);
                        short curCopies = Marshal.ReadInt16(pDevModeIn, 86);
                        if (curCopies != wantCopies)
                        {
                            int fields = Marshal.ReadInt32(pDevModeIn, 72) | DM_COPIES;
                            Marshal.WriteInt32(pDevModeIn, 72, fields);
                            Marshal.WriteInt16(pDevModeIn, 86, wantCopies);
                            DocumentProperties(IntPtr.Zero, hPrinter, printerName, pDevModeIn, pDevModeIn,
                                DM_IN_BUFFER | DM_OUT_BUFFER);
                        }
                    }
                }
                else
                {
                    byte[] cached = GetSavedCustomDevMode(printerName);
                    if (cached != null && cached.Length == devModeSize)
                    {
                        Marshal.Copy(cached, 0, pDevModeIn, devModeSize);
                    }
                    else
                    {
                        int initRet = DocumentProperties(ownerHwnd, hPrinter, printerName, pDevModeIn, IntPtr.Zero, DM_OUT_BUFFER);
                        if (initRet < 0)
                        {
                            throw new InvalidOperationException("无法初始化打印机驱动默认参数。");
                        }
                    }
                    if (devModeSize >= 92)
                    {
                        int fields = Marshal.ReadInt32(pDevModeIn, 72);
                        if (req.paperSourceRawKind > 0)
                        {
                            fields |= DM_DEFAULTSOURCE;
                            Marshal.WriteInt16(pDevModeIn, 88, (short)Clamp(req.paperSourceRawKind, 1, short.MaxValue));
                        }
                        if (seedDuplex > 0 && devModeSize >= 96)
                        {
                            fields |= DM_DUPLEX;
                            Marshal.WriteInt16(pDevModeIn, 94, seedDuplex);
                        }
                        if (req.copies > 0)
                        {
                            fields |= DM_COPIES;
                            Marshal.WriteInt16(pDevModeIn, 86, (short)Clamp(req.copies, 1, 9999));
                        }
                        Marshal.WriteInt32(pDevModeIn, 72, fields);
                        DocumentProperties(IntPtr.Zero, hPrinter, printerName, pDevModeIn, pDevModeIn,
                            DM_IN_BUFFER | DM_OUT_BUFFER);
                    }
                }

                int ret = DocumentProperties(ownerHwnd, hPrinter, printerName, pDevModeOut, pDevModeIn,
                    DM_IN_BUFFER | DM_OUT_BUFFER | DM_IN_PROMPT);
                if (ret != IDOK)
                {
                    return new PrinterPropertiesResult
                    {
                        ok = true,
                        cancelled = true,
                        printerName = printerName,
                        message = "已取消打印机设置"
                    };
                }

                byte[] savedBytes = new byte[devModeSize];
                Marshal.Copy(pDevModeOut, savedBytes, 0, devModeSize);
                SaveCustomDevMode(printerName, savedBytes);

                // Parse public DEVMODEW fields to synchronize back to UI
                int outFields = devModeSize >= 76 ? Marshal.ReadInt32(pDevModeOut, 72) : 0;
                short outOrient = devModeSize >= 78 ? Marshal.ReadInt16(pDevModeOut, 76) : (short)1;
                short outPaperSize = devModeSize >= 80 ? Marshal.ReadInt16(pDevModeOut, 78) : (short)0;
                short outPaperLen10 = devModeSize >= 82 ? Marshal.ReadInt16(pDevModeOut, 80) : (short)0;
                short outPaperWid10 = devModeSize >= 84 ? Marshal.ReadInt16(pDevModeOut, 82) : (short)0;
                short outCopies = devModeSize >= 88 ? Marshal.ReadInt16(pDevModeOut, 86) : (short)1;
                short outDefaultSource = devModeSize >= 90 ? Marshal.ReadInt16(pDevModeOut, 88) : (short)0;
                short outQuality = devModeSize >= 92 ? Marshal.ReadInt16(pDevModeOut, 90) : (short)0;
                short outDuplex = devModeSize >= 96 ? Marshal.ReadInt16(pDevModeOut, 94) : (short)0;
                short outYRes = devModeSize >= 98 ? Marshal.ReadInt16(pDevModeOut, 96) : (short)0;
                string outFormName = "";
                if (devModeSize >= 166)
                {
                    byte[] formBuf = new byte[64];
                    Marshal.Copy(IntPtr.Add(pDevModeOut, 102), formBuf, 0, 64);
                    outFormName = Encoding.Unicode.GetString(formBuf);
                    int nul = outFormName.IndexOf('\0');
                    if (nul >= 0) outFormName = outFormName.Substring(0, nul);
                    outFormName = outFormName.Trim();
                }

                // Re-query capabilities in case user added/modified label stock presets inside vendor dialog
                int capDpiX = 0, capDpiY = 0;
                PrinterPaperSizeInfo[] freshPapers;
                PrinterPaperSourceInfo[] freshSources;
                bool freshCanDuplex;
                QueryPrinterCapabilities(printerName, ref capDpiX, ref capDpiY, out freshPapers, out freshSources, out freshCanDuplex);
                UpdateCachedPrinterCapabilities(printerName, freshPapers, freshSources, capDpiX, capDpiY, freshCanDuplex);

                string syncedDuplex = freshCanDuplex && (outFields & DM_DUPLEX) != 0 ? FormatDuplexValue(outDuplex) : "";

                int syncedDpiX = outQuality > 0 ? outQuality : capDpiX;
                int syncedDpiY = outYRes > 0 ? outYRes : (syncedDpiX > 0 ? syncedDpiX : capDpiY);
                bool syncedLandscape = (outFields & DM_ORIENTATION) != 0 && outOrient == 2;
                int syncedCopies = (outFields & DM_COPIES) != 0 && outCopies > 0 ? outCopies : 0;

                string syncedPaperName = outFormName;
                int syncedPaperRawKind = (outFields & DM_PAPERSIZE) != 0 && outPaperSize > 0 ? outPaperSize : 0;
                double syncedPaperWmm = (outFields & DM_PAPERWIDTH) != 0 && outPaperWid10 > 0 ? Math.Round(outPaperWid10 / 10.0, 1) : 0;
                double syncedPaperHmm = (outFields & DM_PAPERLENGTH) != 0 && outPaperLen10 > 0 ? Math.Round(outPaperLen10 / 10.0, 1) : 0;

                int syncedSourceRawKind = (outFields & DM_DEFAULTSOURCE) != 0 && outDefaultSource > 0 ? outDefaultSource : 0;
                string syncedSourceName = "";
                if (syncedSourceRawKind > 0 && freshSources != null && freshSources.Length > 0)
                {
                    for (int i = 0; i < freshSources.Length; i++)
                    {
                        if (freshSources[i].rawKind == syncedSourceRawKind)
                        {
                            syncedSourceName = freshSources[i].name ?? "";
                            break;
                        }
                    }
                }

                if (freshPapers != null && freshPapers.Length > 0)
                {
                    PrinterPaperSizeInfo matched = null;
                    if (syncedPaperRawKind > 0)
                    {
                        for (int i = 0; i < freshPapers.Length; i++)
                        {
                            if (freshPapers[i].rawKind == syncedPaperRawKind)
                            {
                                matched = freshPapers[i];
                                break;
                            }
                        }
                    }
                    if (matched == null && !string.IsNullOrEmpty(outFormName))
                    {
                        for (int i = 0; i < freshPapers.Length; i++)
                        {
                            if (string.Equals(freshPapers[i].name, outFormName, StringComparison.OrdinalIgnoreCase))
                            {
                                matched = freshPapers[i];
                                break;
                            }
                        }
                    }
                    if (matched != null)
                    {
                        syncedPaperName = matched.name;
                        syncedPaperRawKind = matched.rawKind;
                        if (syncedPaperWmm <= 0) syncedPaperWmm = matched.widthMm;
                        if (syncedPaperHmm <= 0) syncedPaperHmm = matched.heightMm;
                    }
                }

                return new PrinterPropertiesResult
                {
                    ok = true,
                    cancelled = false,
                    printerName = printerName,
                    paperName = syncedPaperName ?? "",
                    paperRawKind = syncedPaperRawKind,
                    paperWidthMm = syncedPaperWmm,
                    paperHeightMm = syncedPaperHmm,
                    paperSourceName = syncedSourceName ?? "",
                    paperSourceRawKind = syncedSourceRawKind,
                    canDuplex = freshCanDuplex,
                    duplex = syncedDuplex ?? "",
                    landscape = syncedLandscape,
                    copies = syncedCopies,
                    dpiX = syncedDpiX,
                    dpiY = syncedDpiY,
                    hasCustomDevMode = true,
                    paperSizes = freshPapers ?? new PrinterPaperSizeInfo[0],
                    paperSources = freshSources ?? new PrinterPaperSourceInfo[0],
                    message = "已同步打印机原生驱动设置"
                };
            }
            finally
            {
                if (pDevModeOut != IntPtr.Zero) Marshal.FreeHGlobal(pDevModeOut);
                if (pDevModeIn != IntPtr.Zero) Marshal.FreeHGlobal(pDevModeIn);
                if (hPrinter != IntPtr.Zero) { try { ClosePrinter(hPrinter); } catch { } }
            }
        }

        private static byte[] GetSavedCustomDevMode(string printerName)
        {
            if (string.IsNullOrEmpty(printerName)) return null;
            lock (CustomDevModeLock)
            {
                byte[] bytes;
                return CustomDevModes.TryGetValue(printerName, out bytes) ? bytes : null;
            }
        }

        private static void SaveCustomDevMode(string printerName, byte[] devModeBytes)
        {
            if (string.IsNullOrEmpty(printerName) || devModeBytes == null || devModeBytes.Length == 0) return;
            lock (CustomDevModeLock)
            {
                CustomDevModes[printerName] = devModeBytes;
            }
        }

        // =========================================================================
        // Silent Windows Native GDI Driver Printing (Win32 CreateDC + Pure DEVMODE)
        // =========================================================================

        private static short ParseDuplexValue(string duplex)
        {
            if (string.IsNullOrWhiteSpace(duplex)) return 0;
            string s = duplex.Trim().ToLowerInvariant();
            if (s == "simplex" || s == "none" || s == "1") return DMDUP_SIMPLEX;
            if (s == "vertical" || s == "long" || s == "longedge" || s == "2") return DMDUP_VERTICAL;
            if (s == "horizontal" || s == "short" || s == "shortedge" || s == "3") return DMDUP_HORIZONTAL;
            return 0;
        }

        private static string FormatDuplexValue(short dmDuplex)
        {
            if (dmDuplex == DMDUP_SIMPLEX) return "simplex";
            if (dmDuplex == DMDUP_VERTICAL) return "vertical";
            if (dmDuplex == DMDUP_HORIZONTAL) return "horizontal";
            return "";
        }

        private static void UpdateCachedPrinterCapabilities(
            string printerName, PrinterPaperSizeInfo[] freshPapers, PrinterPaperSourceInfo[] freshSources,
            int dpiX, int dpiY, bool canDuplex)
        {
            if (string.IsNullOrEmpty(printerName)) return;
            lock (PrinterListCacheLock)
            {
                if (CachedPrinters == null) return;
                for (int i = 0; i < CachedPrinters.Length; i++)
                {
                    if (string.Equals(CachedPrinters[i].name, printerName, StringComparison.OrdinalIgnoreCase))
                    {
                        if (freshPapers != null) CachedPrinters[i].paperSizes = freshPapers;
                        if (freshSources != null) CachedPrinters[i].paperSources = freshSources;
                        if (dpiX >= 72) CachedPrinters[i].dpiX = dpiX;
                        if (dpiY >= 72) CachedPrinters[i].dpiY = dpiY;
                        CachedPrinters[i].canDuplex = canDuplex;
                        break;
                    }
                }
            }
        }

        private static bool TryGetCachedPaperSizes(string printerName, List<PrinterPaperSizeInfo> target)
        {
            if (string.IsNullOrEmpty(printerName) || target == null) return false;
            lock (PrinterListCacheLock)
            {
                if (CachedPrinters == null) return false;
                for (int i = 0; i < CachedPrinters.Length; i++)
                {
                    if (string.Equals(CachedPrinters[i].name, printerName, StringComparison.OrdinalIgnoreCase))
                    {
                        var arr = CachedPrinters[i].paperSizes;
                        if (arr != null && arr.Length > 0)
                        {
                            target.AddRange(arr);
                            return true;
                        }
                        break;
                    }
                }
            }
            return false;
        }

        private static void ResolveGdiPaperSelection(
            string printerName, double widthMm, double heightMm, bool landscape, bool isRoll,
            string paperName, int paperRawKind,
            out int presetRawKind, out bool useLandscape, out string userCustomPaperName)
        {
            presetRawKind = 0;
            useLandscape = false;
            userCustomPaperName = null;

            var winPapers = new List<PrinterPaperSizeInfo>();
            if (!TryGetCachedPaperSizes(printerName, winPapers) && !TryQueryPaperSizesWin32(printerName, winPapers))
            {
                try
                {
                    var ps = new PrinterSettings { PrinterName = printerName };
                    if (ps.IsValid)
                    {
                        foreach (PaperSize p in ps.PaperSizes)
                        {
                            if (p == null || p.Width <= 0 || p.Height <= 0) continue;
                            winPapers.Add(new PrinterPaperSizeInfo
                            {
                                name = (p.PaperName ?? "").Trim(),
                                rawKind = p.RawKind,
                                widthMm = Math.Round(p.Width * 25.4 / 100.0, 1),
                                heightMm = Math.Round(p.Height * 25.4 / 100.0, 1)
                            });
                        }
                    }
                }
                catch { }
            }

            PrinterPaperSizeInfo explicitPreset = null;
            PrinterPaperSizeInfo exactPortrait = null;
            PrinterPaperSizeInfo rotatedMatch = null;
            bool hasExplicitRequest = paperRawKind > 0 || !string.IsNullOrWhiteSpace(paperName);

            for (int i = 0; i < winPapers.Count; i++)
            {
                var p = winPapers[i];
                if (p.rawKind == DMPAPER_USER && userCustomPaperName == null && !string.IsNullOrWhiteSpace(p.name))
                {
                    userCustomPaperName = p.name.Trim();
                }
                if (hasExplicitRequest && explicitPreset == null)
                {
                    if (paperRawKind > 0 && p.rawKind == paperRawKind &&
                        (string.IsNullOrWhiteSpace(paperName) || string.Equals(p.name, paperName, StringComparison.OrdinalIgnoreCase)))
                    {
                        explicitPreset = p;
                    }
                    else if (!string.IsNullOrWhiteSpace(paperName) && string.Equals(p.name, paperName, StringComparison.OrdinalIgnoreCase))
                    {
                        explicitPreset = p;
                    }
                }
                // Skip DMPAPER_USER (256) when auto-matching fixed presets: its listed size is only a placeholder
                if (p.rawKind == DMPAPER_USER) continue;
                if (exactPortrait == null && Math.Abs(p.widthMm - widthMm) <= 0.3 && Math.Abs(p.heightMm - heightMm) <= 0.3)
                {
                    exactPortrait = p;
                }
                if (!isRoll && rotatedMatch == null && Math.Abs(p.widthMm - heightMm) <= 0.3 && Math.Abs(p.heightMm - widthMm) <= 0.3)
                {
                    rotatedMatch = p;
                }
            }

            if (explicitPreset != null && explicitPreset.rawKind != DMPAPER_USER)
            {
                presetRawKind = explicitPreset.rawKind;
                useLandscape = !isRoll && (landscape || (widthMm > heightMm && explicitPreset.heightMm > explicitPreset.widthMm));
            }
            else if (isRoll)
            {
                // Roll/label mode defaults to custom paper (DMPAPER_USER) with the exact label size,
                // unless the user explicitly selected another driver preset.
                presetRawKind = 0;
                useLandscape = false;
            }
            else if (!hasExplicitRequest && exactPortrait != null)
            {
                presetRawKind = exactPortrait.rawKind;
                useLandscape = false;
            }
            else if (!hasExplicitRequest && rotatedMatch != null)
            {
                presetRawKind = rotatedMatch.rawKind;
                useLandscape = true;
            }
            else
            {
                presetRawKind = 0;
                useLandscape = landscape || (widthMm > heightMm);
            }
        }

        private static bool BuildValidatedDevMode(
            string printerName, double widthMm, double heightMm, bool useLandscape, int presetRawKind,
            int paperSourceRawKind,
            out byte[] devModeBytes,
            out short finalPaperSize, out short finalPaperW10, out short finalPaperL10,
            out bool customAccepted, out double exactPaperWmm, out double exactPaperHmm,
            string duplex = null)
        {
            devModeBytes = null;
            finalPaperSize = 0;
            finalPaperW10 = 0;
            finalPaperL10 = 0;
            customAccepted = false;
            exactPaperWmm = 0;
            exactPaperHmm = 0;

            IntPtr hPrinter = IntPtr.Zero;
            IntPtr pDevMode = IntPtr.Zero;
            try
            {
                if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero) || hPrinter == IntPtr.Zero)
                {
                    return false;
                }

                int dmTotalSize = DocumentProperties(IntPtr.Zero, hPrinter, printerName, IntPtr.Zero, IntPtr.Zero, 0);
                if (dmTotalSize < 92) return false;

                pDevMode = Marshal.AllocHGlobal(dmTotalSize);

                // Start from user's saved Printer Properties DEVMODE (if any), or the printer's untouched default DEVMODE.
                // Never pass through .NET's GetHdevmode(PaperSize RawKind=0), which causes Epson/vendor drivers to reset dmDriverExtra!
                byte[] cached = GetSavedCustomDevMode(printerName);
                bool usedCachedDevMode = false;
                if (cached != null && cached.Length == dmTotalSize)
                {
                    Marshal.Copy(cached, 0, pDevMode, dmTotalSize);
                    usedCachedDevMode = true;
                }
                else
                {
                    int initRet = DocumentProperties(IntPtr.Zero, hPrinter, printerName, pDevMode, IntPtr.Zero, DM_OUT_BUFFER);
                    if (initRet < 0) return false;
                }

                // Win32 DEVMODEW ABI offsets: dmFields=72 (int), dmOrientation=76 (short), dmPaperSize=78 (short),
                // dmPaperLength=80 (short, 0.1mm), dmPaperWidth=82 (short, 0.1mm), dmDefaultSource=88 (short), dmDuplex=94 (short)
                // Only touch orientation, paper size, optional paper source & optional duplex; leave all other driver properties at defaults.
                int origFields = Marshal.ReadInt32(pDevMode, 72);
                int sourceFlag = paperSourceRawKind > 0 ? DM_DEFAULTSOURCE : 0;
                short sourceVal = paperSourceRawKind > 0 ? (short)Clamp(paperSourceRawKind, 1, short.MaxValue) : (short)0;
                short duplexVal = dmTotalSize >= 96 ? ParseDuplexValue(duplex) : (short)0;
                int duplexFlag = duplexVal > 0 ? DM_DUPLEX : 0;

                if (presetRawKind > 0)
                {
                    int fields = (origFields & ~(DM_PAPERWIDTH | DM_PAPERLENGTH)) | DM_ORIENTATION | DM_PAPERSIZE | sourceFlag | duplexFlag;
                    Marshal.WriteInt32(pDevMode, 72, fields);
                    Marshal.WriteInt16(pDevMode, 76, (short)(useLandscape ? 2 : 1));
                    Marshal.WriteInt16(pDevMode, 78, (short)Clamp(presetRawKind, 1, short.MaxValue));
                    if (sourceVal > 0) Marshal.WriteInt16(pDevMode, 88, sourceVal);
                    if (duplexVal > 0) Marshal.WriteInt16(pDevMode, 94, duplexVal);
                    DocumentProperties(IntPtr.Zero, hPrinter, printerName, pDevMode, pDevMode, DM_IN_BUFFER | DM_OUT_BUFFER);
                    finalPaperSize = Marshal.ReadInt16(pDevMode, 78);
                    finalPaperL10 = Marshal.ReadInt16(pDevMode, 80);
                    finalPaperW10 = Marshal.ReadInt16(pDevMode, 82);
                }
                else
                {
                    short reqW10 = (short)Clamp((int)Math.Round((useLandscape ? heightMm : widthMm) * 10.0), 50, 30000);
                    short reqL10 = (short)Clamp((int)Math.Round((useLandscape ? widthMm : heightMm) * 10.0), 50, 30000);

                    byte[] origBytes = new byte[dmTotalSize];
                    Marshal.Copy(pDevMode, origBytes, 0, dmTotalSize);

                    // Strategy 1: DMPAPER_USER (256) + DM_PAPERSIZE | DM_PAPERWIDTH | DM_PAPERLENGTH
                    // Preserves the driver's private dmDriverExtra (media type / sensor / cut mode) while applying custom size.
                    int fields1 = origFields | DM_ORIENTATION | DM_PAPERSIZE | DM_PAPERWIDTH | DM_PAPERLENGTH | sourceFlag | duplexFlag;
                    Marshal.WriteInt32(pDevMode, 72, fields1);
                    Marshal.WriteInt16(pDevMode, 76, (short)(useLandscape ? 2 : 1));
                    Marshal.WriteInt16(pDevMode, 78, DMPAPER_USER);
                    Marshal.WriteInt16(pDevMode, 80, reqL10);
                    Marshal.WriteInt16(pDevMode, 82, reqW10);
                    if (sourceVal > 0) Marshal.WriteInt16(pDevMode, 88, sourceVal);
                    if (duplexVal > 0) Marshal.WriteInt16(pDevMode, 94, duplexVal);
                    DocumentProperties(IntPtr.Zero, hPrinter, printerName, pDevMode, pDevMode, DM_IN_BUFFER | DM_OUT_BUFFER);

                    finalPaperSize = Marshal.ReadInt16(pDevMode, 78);
                    finalPaperL10 = Marshal.ReadInt16(pDevMode, 80);
                    finalPaperW10 = Marshal.ReadInt16(pDevMode, 82);
                    bool s1Both = finalPaperW10 > 0 && finalPaperL10 > 0 &&
                        Math.Abs(finalPaperW10 - reqW10) <= 15 && Math.Abs(finalPaperL10 - reqL10) <= 15;
                    bool s1Any = finalPaperW10 > 0 && finalPaperL10 > 0 &&
                        (Math.Abs(finalPaperW10 - reqW10) <= 15 || Math.Abs(finalPaperL10 - reqL10) <= 15);
                    customAccepted = s1Both || (finalPaperSize == DMPAPER_USER && s1Any);

                    // Strategy 2: Fallback for drivers that expect dmPaperSize=0 without DM_PAPERSIZE flag
                    if (!customAccepted)
                    {
                        byte[] s1Bytes = new byte[dmTotalSize];
                        Marshal.Copy(pDevMode, s1Bytes, 0, dmTotalSize);
                        short s1Ps = finalPaperSize;
                        short s1L10 = finalPaperL10;
                        short s1W10 = finalPaperW10;

                        Marshal.Copy(origBytes, 0, pDevMode, dmTotalSize);
                        int fields2 = (origFields & ~DM_PAPERSIZE) | DM_ORIENTATION | DM_PAPERWIDTH | DM_PAPERLENGTH | sourceFlag | duplexFlag;
                        Marshal.WriteInt32(pDevMode, 72, fields2);
                        Marshal.WriteInt16(pDevMode, 76, (short)(useLandscape ? 2 : 1));
                        Marshal.WriteInt16(pDevMode, 78, 0);
                        Marshal.WriteInt16(pDevMode, 80, reqL10);
                        Marshal.WriteInt16(pDevMode, 82, reqW10);
                        if (sourceVal > 0) Marshal.WriteInt16(pDevMode, 88, sourceVal);
                        if (duplexVal > 0) Marshal.WriteInt16(pDevMode, 94, duplexVal);
                        DocumentProperties(IntPtr.Zero, hPrinter, printerName, pDevMode, pDevMode, DM_IN_BUFFER | DM_OUT_BUFFER);

                        finalPaperSize = Marshal.ReadInt16(pDevMode, 78);
                        finalPaperL10 = Marshal.ReadInt16(pDevMode, 80);
                        finalPaperW10 = Marshal.ReadInt16(pDevMode, 82);
                        bool s2Both = finalPaperW10 > 0 && finalPaperL10 > 0 &&
                            Math.Abs(finalPaperW10 - reqW10) <= 15 && Math.Abs(finalPaperL10 - reqL10) <= 15;
                        bool s2Any = finalPaperW10 > 0 && finalPaperL10 > 0 &&
                            (Math.Abs(finalPaperW10 - reqW10) <= 15 || Math.Abs(finalPaperL10 - reqL10) <= 15);
                        customAccepted = s2Both || ((finalPaperSize == 0 || finalPaperSize == DMPAPER_USER) && s2Any);

                        // If Strategy 2 also did not accept, restore Strategy 1's valid DMPAPER_USER output (e.g. both axes clamped by driver)
                        if (!customAccepted && s1Ps == DMPAPER_USER && s1W10 > 0 && s1L10 > 0)
                        {
                            Marshal.Copy(s1Bytes, 0, pDevMode, dmTotalSize);
                            finalPaperSize = s1Ps;
                            finalPaperL10 = s1L10;
                            finalPaperW10 = s1W10;
                        }
                    }

                    // Strategy 3: If a cached Printer Properties DEVMODE locked custom dimensions (e.g. Epson die-cut dmDriverExtra),
                    // retry Strategy 1 on a fresh default DEVMODE so custom follow-label sizing succeeds accurately.
                    bool sizeMismatch = finalPaperW10 <= 0 || finalPaperL10 <= 0 ||
                        Math.Abs(finalPaperW10 - reqW10) > 15 || Math.Abs(finalPaperL10 - reqL10) > 15;
                    if (usedCachedDevMode && sizeMismatch)
                    {
                        IntPtr pFresh = Marshal.AllocHGlobal(dmTotalSize);
                        try
                        {
                            if (DocumentProperties(IntPtr.Zero, hPrinter, printerName, pFresh, IntPtr.Zero, DM_OUT_BUFFER) >= 0)
                            {
                                int freshFields = Marshal.ReadInt32(pFresh, 72) | DM_ORIENTATION | DM_PAPERSIZE | DM_PAPERWIDTH | DM_PAPERLENGTH | sourceFlag | duplexFlag;
                                Marshal.WriteInt32(pFresh, 72, freshFields);
                                Marshal.WriteInt16(pFresh, 76, (short)(useLandscape ? 2 : 1));
                                Marshal.WriteInt16(pFresh, 78, DMPAPER_USER);
                                Marshal.WriteInt16(pFresh, 80, reqL10);
                                Marshal.WriteInt16(pFresh, 82, reqW10);
                                if (sourceVal > 0) Marshal.WriteInt16(pFresh, 88, sourceVal);
                                if (duplexVal > 0) Marshal.WriteInt16(pFresh, 94, duplexVal);
                                DocumentProperties(IntPtr.Zero, hPrinter, printerName, pFresh, pFresh, DM_IN_BUFFER | DM_OUT_BUFFER);

                                short fPs = Marshal.ReadInt16(pFresh, 78);
                                short fL = Marshal.ReadInt16(pFresh, 80);
                                short fW = Marshal.ReadInt16(pFresh, 82);
                                if (fW > 0 && fL > 0 && Math.Abs(fW - reqW10) <= 15 && Math.Abs(fL - reqL10) <= 15)
                                {
                                    byte[] freshBytes = new byte[dmTotalSize];
                                    Marshal.Copy(pFresh, freshBytes, 0, dmTotalSize);
                                    Marshal.Copy(freshBytes, 0, pDevMode, dmTotalSize);
                                    finalPaperSize = fPs;
                                    finalPaperL10 = fL;
                                    finalPaperW10 = fW;
                                    customAccepted = true;
                                }
                            }
                        }
                        finally
                        {
                            Marshal.FreeHGlobal(pFresh);
                        }
                    }
                }

                devModeBytes = new byte[dmTotalSize];
                Marshal.Copy(pDevMode, devModeBytes, 0, dmTotalSize);

                if (finalPaperW10 > 0 && finalPaperL10 > 0)
                {
                    exactPaperWmm = Math.Round(finalPaperW10 / 10.0, 1);
                    exactPaperHmm = Math.Round(finalPaperL10 / 10.0, 1);
                }
                else if (finalPaperSize > 0)
                {
                    var winPapers = new List<PrinterPaperSizeInfo>();
                    if (TryGetCachedPaperSizes(printerName, winPapers) || TryQueryPaperSizesWin32(printerName, winPapers))
                    {
                        for (int i = 0; i < winPapers.Count; i++)
                        {
                            if (winPapers[i].rawKind == finalPaperSize)
                            {
                                exactPaperWmm = winPapers[i].widthMm;
                                exactPaperHmm = winPapers[i].heightMm;
                                break;
                            }
                        }
                    }
                }
                return true;
            }
            catch
            {
                return false;
            }
            finally
            {
                if (pDevMode != IntPtr.Zero) Marshal.FreeHGlobal(pDevMode);
                if (hPrinter != IntPtr.Zero) { try { ClosePrinter(hPrinter); } catch { } }
            }
        }

        private static PaperSource FindMatchingPaperSource(PrinterSettings ps, string paperSourceName, int paperSourceRawKind)
        {
            if (ps == null || (paperSourceRawKind <= 0 && string.IsNullOrWhiteSpace(paperSourceName))) return null;
            try
            {
                PaperSource byName = null;
                foreach (PaperSource s in ps.PaperSources)
                {
                    if (s == null) continue;
                    if (paperSourceRawKind > 0 && s.RawKind == paperSourceRawKind) return s;
                    if (byName == null && !string.IsNullOrWhiteSpace(paperSourceName) &&
                        string.Equals((s.SourceName ?? "").Trim(), paperSourceName.Trim(), StringComparison.OrdinalIgnoreCase))
                    {
                        byName = s;
                    }
                }
                return byName;
            }
            catch
            {
                return null;
            }
        }

        private static void ConfigureGdiDocument(
            PrintDocument doc, string printerName,
            double widthMm, double heightMm, bool landscape, bool isRoll,
            string paperName, int paperRawKind,
            string paperSourceName, int paperSourceRawKind,
            out double exactPaperWmm, out double exactPaperHmm,
            string duplex = null)
        {
            exactPaperWmm = 0;
            exactPaperHmm = 0;

            int presetRawKind;
            bool useLandscape;
            string userCustomPaperName;
            ResolveGdiPaperSelection(printerName, widthMm, heightMm, landscape, isRoll, paperName, paperRawKind,
                out presetRawKind, out useLandscape, out userCustomPaperName);

            PaperSource matchedSource = FindMatchingPaperSource(doc.PrinterSettings, paperSourceName, paperSourceRawKind);
            int effectiveSourceRawKind = paperSourceRawKind > 0 ? paperSourceRawKind : (matchedSource != null ? matchedSource.RawKind : 0);
            short duplexVal = ParseDuplexValue(duplex);

            doc.DefaultPageSettings.Margins = new Margins(0, 0, 0, 0);
            doc.OriginAtMargins = false;

            byte[] devModeBytes;
            short finalPaperSize, finalPaperW10, finalPaperL10;
            bool customAccepted;
            if (BuildValidatedDevMode(printerName, widthMm, heightMm, useLandscape, presetRawKind,
                effectiveSourceRawKind,
                out devModeBytes, out finalPaperSize, out finalPaperW10, out finalPaperL10,
                out customAccepted, out exactPaperWmm, out exactPaperHmm, duplex) && devModeBytes != null)
            {
                IntPtr hMem = IntPtr.Zero;
                try
                {
                    hMem = GlobalAlloc(GMEM_MOVEABLE, (UIntPtr)devModeBytes.Length);
                    if (hMem != IntPtr.Zero)
                    {
                        IntPtr ptr = GlobalLock(hMem);
                        if (ptr != IntPtr.Zero)
                        {
                            try { Marshal.Copy(devModeBytes, 0, ptr, devModeBytes.Length); }
                            finally { GlobalUnlock(hMem); }
                            doc.PrinterSettings.SetHdevmode(hMem);
                            doc.DefaultPageSettings.SetHdevmode(hMem);
                        }
                    }
                }
                catch { }
                finally
                {
                    if (hMem != IntPtr.Zero) { try { GlobalFree(hMem); } catch { } }
                }

                // .NET's PageSettings.SetHdevmode ignores dmPaperWidth/dmPaperLength when dmPaperSize == DMPAPER_USER (256).
                // Re-apply the driver-accepted custom dimensions AFTER SetHdevmode so PreviewPrintController uses exact bounds.
                if (presetRawKind <= 0 && customAccepted && finalPaperW10 > 0 && finalPaperL10 > 0)
                {
                    int accW100 = Math.Max(10, (int)Math.Round(finalPaperW10 / 254.0 * 100.0));
                    int accH100 = Math.Max(10, (int)Math.Round(finalPaperL10 / 254.0 * 100.0));
                    string customName = string.IsNullOrWhiteSpace(userCustomPaperName) ? "自定义" : userCustomPaperName;
                    var customPaper = new PaperSize(customName, accW100, accH100);
                    if (finalPaperSize > 0) customPaper.RawKind = finalPaperSize;
                    doc.DefaultPageSettings.PaperSize = customPaper;
                }
                if (matchedSource != null)
                {
                    try { doc.DefaultPageSettings.PaperSource = matchedSource; } catch { }
                }
                if (duplexVal > 0 && doc.PrinterSettings.CanDuplex)
                {
                    try
                    {
                        doc.PrinterSettings.Duplex = duplexVal == DMDUP_VERTICAL ? Duplex.Vertical
                            : (duplexVal == DMDUP_HORIZONTAL ? Duplex.Horizontal : Duplex.Simplex);
                    }
                    catch { }
                }
                doc.DefaultPageSettings.Landscape = useLandscape;
                return;
            }

            // Fallback if DEVMODE could not be queried
            int w100 = Math.Max(10, (int)Math.Round(widthMm / 25.4 * 100.0));
            int h100 = Math.Max(10, (int)Math.Round(heightMm / 25.4 * 100.0));
            doc.DefaultPageSettings.Landscape = useLandscape;
            doc.DefaultPageSettings.PaperSize = new PaperSize(userCustomPaperName ?? "自定义",
                useLandscape ? h100 : w100, useLandscape ? w100 : h100);
            if (matchedSource != null)
            {
                try { doc.DefaultPageSettings.PaperSource = matchedSource; } catch { }
            }
            if (duplexVal > 0 && doc.PrinterSettings.CanDuplex)
            {
                try
                {
                    doc.PrinterSettings.Duplex = duplexVal == DMDUP_VERTICAL ? Duplex.Vertical
                        : (duplexVal == DMDUP_HORIZONTAL ? Duplex.Horizontal : Duplex.Simplex);
                }
                catch { }
            }
        }

        private static Dictionary<string, Bitmap> DecodeVectorAssets(VectorAssetItem[] items)
        {
            var map = new Dictionary<string, Bitmap>(StringComparer.Ordinal);
            if (items == null || items.Length == 0) return map;
            for (int i = 0; i < items.Length; i++)
            {
                VectorAssetItem it = items[i];
                if (it == null || string.IsNullOrEmpty(it.id) || string.IsNullOrEmpty(it.data)) continue;
                if (map.ContainsKey(it.id)) continue;
                try
                {
                    map[it.id] = DecodeBase64Bitmap(it.data);
                }
                catch { }
            }
            return map;
        }

        private static void DisposeBitmapDictionary(Dictionary<string, Bitmap> map)
        {
            if (map == null) return;
            foreach (var kv in map)
            {
                if (kv.Value != null)
                {
                    try { kv.Value.Dispose(); } catch { }
                }
            }
            map.Clear();
        }

        private static long ExecuteGdiPrintJob<TPage>(
            string printerName, List<TPage> pages,
            double widthMm, double heightMm, int copies, bool landscape, bool isRoll, string jobName,
            string outputFilePath, string paperName, int paperRawKind,
            string paperSourceName, int paperSourceRawKind,
            Action<PrintPageEventArgs, TPage> renderPage,
            string duplex = null)
        {
            using (var doc = new PrintDocument())
            {
                doc.DocumentName = jobName;
                doc.PrintController = new StandardPrintController(); // Completely silent
                doc.PrinterSettings.PrinterName = printerName;
                if (!doc.PrinterSettings.IsValid)
                {
                    throw new InvalidOperationException("无效的 Windows 打印机: " + printerName);
                }

                if (!string.IsNullOrEmpty(outputFilePath))
                {
                    string dir = Path.GetDirectoryName(outputFilePath);
                    if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);
                    if (File.Exists(outputFilePath))
                    {
                        try { File.Delete(outputFilePath); } catch { }
                    }
                    doc.PrinterSettings.PrintToFile = true;
                    doc.PrinterSettings.PrintFileName = outputFilePath;
                }

                double unusedW, unusedH;
                ConfigureGdiDocument(doc, printerName, widthMm, heightMm, landscape, isRoll, paperName, paperRawKind,
                    paperSourceName, paperSourceRawKind, out unusedW, out unusedH, duplex);
                int clampedCopies = Clamp(copies, 1, 9999);
                int maxDriverCopies = doc.PrinterSettings.MaximumCopies;
                if (clampedCopies > 1 && maxDriverCopies >= clampedCopies)
                {
                    doc.PrinterSettings.Copies = (short)clampedCopies;
                }
                else if (clampedCopies > 1)
                {
                    // Driver does not support hardware copies (e.g. virtual PDF/XPS with MaximumCopies == 1)
                    var expanded = new List<TPage>(pages.Count * clampedCopies);
                    for (int c = 0; c < clampedCopies; c++) expanded.AddRange(pages);
                    pages = expanded;
                    doc.PrinterSettings.Copies = 1;
                }
                else
                {
                    doc.PrinterSettings.Copies = 1;
                }

                int pageIndex = 0;
                doc.PrintPage += (sender, e) =>
                {
                    renderPage(e, pages[pageIndex]);
                    pageIndex++;
                    e.HasMorePages = pageIndex < pages.Count;
                };

                doc.Print();

                if (!string.IsNullOrEmpty(outputFilePath))
                {
                    for (int wait = 0; wait < 12; wait++)
                    {
                        if (File.Exists(outputFilePath))
                        {
                            long len = new FileInfo(outputFilePath).Length;
                            if (len > 0) return len;
                        }
                        System.Threading.Thread.Sleep(50);
                    }
                    return File.Exists(outputFilePath) ? new FileInfo(outputFilePath).Length : 0;
                }
                return 0;
            }
        }

        private static long PrintViaGdiVector(
            string printerName, List<VectorPageData> pages, Dictionary<string, Bitmap> assets,
            double widthMm, double heightMm, int copies, bool landscape, bool isRoll, string jobName,
            string outputFilePath, string paperName, int paperRawKind,
            string paperSourceName = null, int paperSourceRawKind = 0, string duplex = null)
        {
            return ExecuteGdiPrintJob(
                printerName, pages, widthMm, heightMm, copies, landscape, isRoll, jobName,
                outputFilePath, paperName, paperRawKind, paperSourceName, paperSourceRawKind,
                (e, page) =>
                {
                    float hardXmm = e.PageSettings.HardMarginX * 25.4f / 100.0f;
                    float hardYmm = e.PageSettings.HardMarginY * 25.4f / 100.0f;
                    PrinterVectorRenderer.RenderPage(e.Graphics, page, assets, hardXmm, hardYmm, false, 0, 0);
                }, duplex);
        }

        private static long PrintViaGdi(
            string printerName, List<Bitmap> pages,
            double widthMm, double heightMm, int copies, bool landscape, bool isRoll, string jobName,
            string outputFilePath, string paperName, int paperRawKind,
            string paperSourceName = null, int paperSourceRawKind = 0, string duplex = null)
        {
            return ExecuteGdiPrintJob(
                printerName, pages, widthMm, heightMm, copies, landscape, isRoll, jobName,
                outputFilePath, paperName, paperRawKind, paperSourceName, paperSourceRawKind,
                (e, bmp) =>
                {
                    e.Graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    e.Graphics.SmoothingMode = SmoothingMode.HighQuality;
                    e.Graphics.PixelOffsetMode = PixelOffsetMode.Half;
                    e.Graphics.CompositingQuality = CompositingQuality.HighQuality;

                    // Draw at exact physical mm size, compensating for printer hard margins
                    e.Graphics.PageUnit = GraphicsUnit.Millimeter;
                    float hardXmm = e.PageSettings.HardMarginX * 25.4f / 100.0f;
                    float hardYmm = e.PageSettings.HardMarginY * 25.4f / 100.0f;
                    var destRect = new RectangleF(-hardXmm, -hardYmm, (float)widthMm, (float)heightMm);
                    e.Graphics.DrawImage(bmp, destRect);
                }, duplex);
        }

        // =========================================================================
        // Win32 RAW Spooler P/Invoke
        // =========================================================================

        private static void SendRawBytesToPrinter(string printerName, byte[] data, string docName)
        {
            IntPtr hPrinter = IntPtr.Zero;
            if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero) || hPrinter == IntPtr.Zero)
            {
                int err = Marshal.GetLastWin32Error();
                throw new InvalidOperationException(string.Format("无法打开打印机 \"{0}\" (Win32 错误码: {1})", printerName, err));
            }

            try
            {
                var di = new DOC_INFO_1W
                {
                    pDocName = string.IsNullOrEmpty(docName) ? "NovaLabel" : docName,
                    pOutputFile = null,
                    pDataType = "RAW"
                };

                if (StartDocPrinter(hPrinter, 1, ref di) <= 0)
                {
                    int err = Marshal.GetLastWin32Error();
                    throw new InvalidOperationException(string.Format("无法启动打印任务 \"{0}\" (Win32 错误码: {1})。若该打印机不支持 RAW 通道，请切换为 Windows 驱动直打 (GDI)。", printerName, err));
                }

                try
                {
                    if (!StartPagePrinter(hPrinter))
                    {
                        int err = Marshal.GetLastWin32Error();
                        throw new InvalidOperationException(string.Format("StartPagePrinter 失败 (Win32 错误码: {0})", err));
                    }

                    try
                    {
                        IntPtr unmanagedBytes = Marshal.AllocCoTaskMem(data.Length);
                        try
                        {
                            Marshal.Copy(data, 0, unmanagedBytes, data.Length);
                            int written = 0;
                            if (!WritePrinter(hPrinter, unmanagedBytes, data.Length, out written) || written != data.Length)
                            {
                                int err = Marshal.GetLastWin32Error();
                                throw new InvalidOperationException(string.Format("写入打印机数据失败 ({0}/{1} 字节, Win32 错误码: {2})", written, data.Length, err));
                            }
                        }
                        finally
                        {
                            Marshal.FreeCoTaskMem(unmanagedBytes);
                        }
                    }
                    finally
                    {
                        EndPagePrinter(hPrinter);
                    }
                }
                finally
                {
                    EndDocPrinter(hPrinter);
                }
            }
            finally
            {
                ClosePrinter(hPrinter);
            }
        }

        // =========================================================================
        // Bitmap Decoding & High-Precision 1-bit Binarization
        // =========================================================================

        private static Bitmap DecodeBase64Bitmap(string base64OrDataUrl)
        {
            if (string.IsNullOrWhiteSpace(base64OrDataUrl))
            {
                throw new ArgumentException("页面图像数据为空。");
            }
            string raw = base64OrDataUrl.Trim();
            int commaIdx = raw.IndexOf(',');
            if (commaIdx >= 0 && raw.StartsWith("data:", StringComparison.OrdinalIgnoreCase))
            {
                raw = raw.Substring(commaIdx + 1);
            }
            byte[] bytes = Convert.FromBase64String(raw);
            using (var ms = new MemoryStream(bytes))
            using (var tmp = new Bitmap(ms))
            {
                return new Bitmap(tmp);
            }
        }

        private static byte[] ConvertToMonochromeBytes(
            Bitmap source, int targetW, int targetH,
            bool blackIsOne, bool useFloydSteinberg, int threshold, out int bytesPerRow)
        {
            bytesPerRow = (targetW + 7) / 8;
            Bitmap work = null;
            bool ownsWork = false;
            try
            {
                if (source.Width == targetW && source.Height == targetH && source.PixelFormat == PixelFormat.Format32bppArgb)
                {
                    work = source;
                }
                else
                {
                    // Draw at exact (targetW, targetH) without stretching to multiple-of-8 padding;
                    // remaining 0..7 trailing bits per row stay white automatically.
                    work = new Bitmap(targetW, targetH, PixelFormat.Format32bppArgb);
                    ownsWork = true;
                    using (var g = Graphics.FromImage(work))
                    {
                        g.Clear(Color.White);
                        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                        g.SmoothingMode = SmoothingMode.HighQuality;
                        g.PixelOffsetMode = PixelOffsetMode.Half;
                        g.DrawImage(source, 0, 0, targetW, targetH);
                    }
                }

                var rect = new Rectangle(0, 0, targetW, targetH);
                BitmapData bmpData = work.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
                byte[] pixels = new byte[Math.Abs(bmpData.Stride) * targetH];
                try
                {
                    Marshal.Copy(bmpData.Scan0, pixels, 0, pixels.Length);
                }
                finally
                {
                    work.UnlockBits(bmpData);
                }

                int stride = Math.Abs(bmpData.Stride);
                byte[] output = new byte[bytesPerRow * targetH];
                if (!blackIsOne)
                {
                    // Fill with 0xFF (white) when 0=black, 1=white
                    for (int i = 0; i < output.Length; i++) output[i] = 0xFF;
                }

                if (!useFloydSteinberg)
                {
                    for (int y = 0; y < targetH; y++)
                    {
                        int srcRow = y * stride;
                        int dstRow = y * bytesPerRow;
                        for (int x = 0; x < targetW; x++)
                        {
                            int idx = srcRow + x * 4;
                            int b = pixels[idx];
                            int g = pixels[idx + 1];
                            int r = pixels[idx + 2];
                            int a = pixels[idx + 3];
                            int gray = (r * 299 + g * 587 + b * 114) / 1000;
                            if (a < 255) gray = 255 - a + (gray * a) / 255;

                            if (gray < threshold)
                            {
                                int byteIdx = dstRow + (x >> 3);
                                byte mask = (byte)(0x80 >> (x & 7));
                                if (blackIsOne) output[byteIdx] |= mask;
                                else output[byteIdx] &= (byte)~mask;
                            }
                        }
                    }
                }
                else
                {
                    float[] lum = new float[targetW * targetH];
                    for (int y = 0; y < targetH; y++)
                    {
                        int srcRow = y * stride;
                        int lumRow = y * targetW;
                        for (int x = 0; x < targetW; x++)
                        {
                            int idx = srcRow + x * 4;
                            int b = pixels[idx];
                            int g = pixels[idx + 1];
                            int r = pixels[idx + 2];
                            int a = pixels[idx + 3];
                            float gray = (r * 0.299f + g * 0.587f + b * 0.114f);
                            if (a < 255) gray = 255f - a + (gray * a) / 255f;
                            lum[lumRow + x] = gray;
                        }
                    }

                    for (int y = 0; y < targetH; y++)
                    {
                        int lumRow = y * targetW;
                        int dstRow = y * bytesPerRow;
                        for (int x = 0; x < targetW; x++)
                        {
                            float oldVal = lum[lumRow + x];
                            bool isBlack = oldVal < threshold;
                            float newVal = isBlack ? 0f : 255f;
                            float err = oldVal - newVal;

                            if (isBlack)
                            {
                                int byteIdx = dstRow + (x >> 3);
                                byte mask = (byte)(0x80 >> (x & 7));
                                if (blackIsOne) output[byteIdx] |= mask;
                                else output[byteIdx] &= (byte)~mask;
                            }

                            if (x + 1 < targetW) lum[lumRow + x + 1] += err * (7f / 16f);
                            if (y + 1 < targetH)
                            {
                                int nextRow = lumRow + targetW;
                                if (x > 0) lum[nextRow + x - 1] += err * (3f / 16f);
                                lum[nextRow + x] += err * (5f / 16f);
                                if (x + 1 < targetW) lum[nextRow + x + 1] += err * (1f / 16f);
                            }
                        }
                    }
                }

                return output;
            }
            finally
            {
                if (ownsWork && work != null) work.Dispose();
            }
        }

        private static string ResolvePrinterName(string requested)
        {
            if (!string.IsNullOrWhiteSpace(requested)) return requested.Trim();
            return GetDefaultPrinterName();
        }

        private static PrinterDeviceInfo FindPrinterInfo(string printerName)
        {
            try
            {
                PrinterDeviceInfo[] cached;
                lock (PrinterListCacheLock)
                {
                    cached = CachedPrinters;
                }
                if (cached != null)
                {
                    for (int i = 0; i < cached.Length; i++)
                    {
                        if (string.Equals(cached[i].name, printerName, StringComparison.OrdinalIgnoreCase))
                        {
                            return cached[i];
                        }
                    }
                }
                var list = ListPrinters();
                if (list != null && list.printers != null)
                {
                    for (int i = 0; i < list.printers.Length; i++)
                    {
                        if (string.Equals(list.printers[i].name, printerName, StringComparison.OrdinalIgnoreCase))
                        {
                            return list.printers[i];
                        }
                    }
                }
            }
            catch { }
            return null;
        }

        private static int Clamp(int val, int min, int max)
        {
            if (val < min) return min;
            if (val > max) return max;
            return val;
        }
    }
}
