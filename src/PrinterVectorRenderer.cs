using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.Serialization;
using System.Text;

namespace WebView2FastTemplate
{
#pragma warning disable 0649
    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class VectorAssetItem
    {
        [DataMember(Name = "id")] public string id;
        [DataMember(Name = "data")] public string data;
    }

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class VectorCharPos
    {
        [DataMember(Name = "c")] public string ch;
        [DataMember(Name = "x")] public double x;
    }

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class VectorTextLine
    {
        [DataMember(Name = "text")] public string text;
        [DataMember(Name = "x")] public double x;
        [DataMember(Name = "top")] public double top;
        [DataMember(Name = "baselineY")] public double baselineY;
        [DataMember(Name = "width")] public double width;
        [DataMember(Name = "height")] public double height;
        [DataMember(Name = "align")] public string align;
        [DataMember(Name = "bgColor")] public string bgColor;
        [DataMember(Name = "chars")] public VectorCharPos[] chars;
    }

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class VectorPathCmd
    {
        [DataMember(Name = "t")] public string type;       // M, L, C, Q, Z
        [DataMember(Name = "a")] public double[] args;
    }

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class VectorPrimitive
    {
        [DataMember(Name = "type")] public string type;     // rect, ellipse, line, path, polygon, polyline, text, image
        [DataMember(Name = "m")] public double[] matrix;    // 6-element Fabric affine matrix [a, b, c, d, e, f] in label px
        [DataMember(Name = "opacity")] public double opacity;
        [DataMember(Name = "fill")] public string fill;
        [DataMember(Name = "fillRule")] public string fillRule;
        [DataMember(Name = "stroke")] public string stroke;
        [DataMember(Name = "strokeWidth")] public double strokeWidth;
        [DataMember(Name = "strokeUniform")] public bool strokeUniform;
        [DataMember(Name = "strokeDash")] public double[] strokeDash;
        [DataMember(Name = "strokeLineCap")] public string strokeLineCap;
        [DataMember(Name = "strokeLineJoin")] public string strokeLineJoin;

        // rect / ellipse / image local geometry (centered at 0,0)
        [DataMember(Name = "w")] public double width;
        [DataMember(Name = "h")] public double height;
        [DataMember(Name = "rx")] public double rx;
        [DataMember(Name = "ry")] public double ry;

        // line endpoints in local coords
        [DataMember(Name = "x1")] public double x1;
        [DataMember(Name = "y1")] public double y1;
        [DataMember(Name = "x2")] public double x2;
        [DataMember(Name = "y2")] public double y2;

        // path / polygon / polyline
        [DataMember(Name = "cmds")] public VectorPathCmd[] cmds;
        [DataMember(Name = "pts")] public double[] points;  // flat [x0, y0, x1, y1, ...]

        // text
        [DataMember(Name = "fontFamily")] public string fontFamily;
        [DataMember(Name = "fontSize")] public double fontSize;
        [DataMember(Name = "fontWeight")] public string fontWeight;
        [DataMember(Name = "fontStyle")] public string fontStyle;
        [DataMember(Name = "underline")] public bool underline;
        [DataMember(Name = "linethrough")] public bool linethrough;
        [DataMember(Name = "overline")] public bool overline;
        [DataMember(Name = "bgColor")] public string bgColor;
        [DataMember(Name = "lines")] public VectorTextLine[] lines;

        // image
        [DataMember(Name = "assetId")] public string assetId;
        [DataMember(Name = "cropX")] public double cropX;
        [DataMember(Name = "cropY")] public double cropY;
        [DataMember(Name = "cropW")] public double cropW;
        [DataMember(Name = "cropH")] public double cropH;
    }

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class VectorLabelSlot
    {
        [DataMember(Name = "xMm")] public double xMm;
        [DataMember(Name = "yMm")] public double yMm;
        [DataMember(Name = "labelWidthMm")] public double labelWidthMm;
        [DataMember(Name = "labelHeightMm")] public double labelHeightMm;
        [DataMember(Name = "rotation")] public double rotation;
        [DataMember(Name = "offsetXMm")] public double offsetXMm;
        [DataMember(Name = "offsetYMm")] public double offsetYMm;
        [DataMember(Name = "showBorder")] public bool showBorder;
        [DataMember(Name = "bgColor")] public string bgColor;
        [DataMember(Name = "items")] public VectorPrimitive[] items;
    }

    [System.Reflection.Obfuscation(Exclude = true, ApplyToMembers = true)]
    [DataContract]
    public sealed class VectorPageData
    {
        [DataMember(Name = "widthMm")] public double widthMm;
        [DataMember(Name = "heightMm")] public double heightMm;
        [DataMember(Name = "slots")] public VectorLabelSlot[] slots;
    }
#pragma warning restore 0649

    /// <summary>
    /// High-precision GDI+ vector renderer for Fabric.js label pages.
    /// Emits true Windows GDI vector primitives (DrawString / FillPath / DrawPath / DrawLine)
    /// so virtual PDF printers (WPS PDF, Microsoft Print to PDF) produce crisp, selectable vector PDFs
    /// and hardware printer drivers rasterize natively at exact device DPI.
    /// </summary>
    internal static class PrinterVectorRenderer
    {
        // Matches frontend editor.utils.mmToPx = mm * 3.7795275591 (96 DPI / 25.4 mm/in)
        private const float MmPerFabricPx = 25.4f / 96.0f;

        private sealed class ResolvedFontEntry
        {
            public FontFamily Family;
            public string GdiFaceName;
            public FontStyle IntrinsicStyle;
            public int IntrinsicWeight;
            public bool IsPrivateFont;
        }

        // Win32 Native GDI P/Invoke for BarTender/NiceLabel-style vector text rendering
        // (CreateFontIndirectW + ExtTextOutW with full 100-900 weights, exact baseline & lpDx spacing)
        private const int GDI_GM_ADVANCED = 2;
        private const int GDI_MM_TEXT = 1;
        private const int GDI_TRANSPARENT = 1;
        private const uint GDI_TA_LEFT = 0;
        private const uint GDI_TA_BASELINE = 24;
        private const uint GDI_TA_NOUPDATECP = 0;
        private const byte GDI_DEFAULT_CHARSET = 1;
        private const byte GDI_OUT_DEFAULT_PRECIS = 0;
        private const byte GDI_CLIP_DEFAULT_PRECIS = 0;
        private const byte GDI_ANTIALIASED_QUALITY = 4;
        private const byte GDI_DEFAULT_PITCH = 0;

        [StructLayout(LayoutKind.Sequential)]
        private struct GDI_XFORM
        {
            public float eM11;
            public float eM12;
            public float eM21;
            public float eM22;
            public float eDx;
            public float eDy;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct GDI_SIZE
        {
            public int cx;
            public int cy;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct GDI_LOGFONTW
        {
            public int lfHeight;
            public int lfWidth;
            public int lfEscapement;
            public int lfOrientation;
            public int lfWeight;
            public byte lfItalic;
            public byte lfUnderline;
            public byte lfStrikeOut;
            public byte lfCharSet;
            public byte lfOutPrecision;
            public byte lfClipPrecision;
            public byte lfQuality;
            public byte lfPitchAndFamily;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
            public string lfFaceName;
        }

        [DllImport("gdi32.dll")]
        private static extern int SaveDC(IntPtr hdc);

        [DllImport("gdi32.dll")]
        private static extern bool RestoreDC(IntPtr hdc, int nSavedDC);

        [DllImport("gdi32.dll")]
        private static extern int SetGraphicsMode(IntPtr hdc, int iMode);

        [DllImport("gdi32.dll")]
        private static extern int SetMapMode(IntPtr hdc, int fnMapMode);

        [DllImport("gdi32.dll")]
        private static extern bool SetWorldTransform(IntPtr hdc, ref GDI_XFORM lpXform);

        [DllImport("gdi32.dll")]
        private static extern int SelectClipRgn(IntPtr hdc, IntPtr hrgn);

        [DllImport("gdi32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr CreateFontIndirectW(ref GDI_LOGFONTW lplf);

        [DllImport("gdi32.dll")]
        private static extern IntPtr SelectObject(IntPtr hdc, IntPtr hgdiobj);

        [DllImport("gdi32.dll")]
        private static extern bool DeleteObject(IntPtr hObject);

        [DllImport("gdi32.dll")]
        private static extern int SetBkMode(IntPtr hdc, int iBkMode);

        [DllImport("gdi32.dll")]
        private static extern uint SetTextColor(IntPtr hdc, uint crColor);

        [DllImport("gdi32.dll")]
        private static extern uint SetTextAlign(IntPtr hdc, uint fMode);

        [DllImport("gdi32.dll", CharSet = CharSet.Unicode)]
        private static extern bool ExtTextOutW(
            IntPtr hdc, int x, int y, uint fuOptions, IntPtr lprc,
            string lpString, uint cbCount, int[] lpDx);

        [DllImport("gdi32.dll", CharSet = CharSet.Unicode)]
        private static extern bool GetTextExtentPoint32W(
            IntPtr hdc, string lpString, int c, out GDI_SIZE lpSize);

        private static readonly object FontCacheLock = new object();
        private static Dictionary<string, string> InstalledFamilyMap;
        private static readonly Dictionary<string, ResolvedFontEntry> ResolvedFamilyCache =
            new Dictionary<string, ResolvedFontEntry>(StringComparer.OrdinalIgnoreCase);
        private static readonly Dictionary<string, PrivateFontCollection> PrivateFontCollections =
            new Dictionary<string, PrivateFontCollection>(StringComparer.OrdinalIgnoreCase);

        internal static void InvalidateFontCache()
        {
            lock (FontCacheLock)
            {
                InstalledFamilyMap = null;
                ResolvedFamilyCache.Clear();
            }
        }

        internal static void RenderPage(
            Graphics g,
            VectorPageData page,
            Dictionary<string, Bitmap> assets,
            double hardXmm,
            double hardYmm,
            bool clipToPrintable = false,
            double printableWmm = 0,
            double printableHmm = 0)
        {
            if (g == null || page == null) return;

            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.SmoothingMode = SmoothingMode.HighQuality;
            g.PixelOffsetMode = PixelOffsetMode.Half;
            g.CompositingQuality = CompositingQuality.HighQuality;
            g.TextRenderingHint = TextRenderingHint.AntiAlias;
            g.PageUnit = GraphicsUnit.Millimeter;

            GraphicsState rootState = g.Save();
            try
            {
                if (clipToPrintable && printableWmm > 1.0 && printableHmm > 1.0)
                {
                    g.SetClip(new RectangleF((float)hardXmm, (float)hardYmm, (float)printableWmm, (float)printableHmm));
                }

                // Compensate for printer hard margins so (0, 0) maps to exact physical paper top-left
                if (clipToPrintable)
                {
                    g.TranslateTransform((float)hardXmm, (float)hardYmm);
                }
                g.TranslateTransform(-(float)hardXmm, -(float)hardYmm);

                // Skip full-page pure white fill: physical paper and PDF pages are already white,
                // avoiding an unnecessary page-sized rectangle in virtual PDF printers.
                if (page.slots == null) return;

                for (int i = 0; i < page.slots.Length; i++)
                {
                    VectorLabelSlot slot = page.slots[i];
                    if (slot == null) continue;
                    RenderSlot(g, slot, assets);
                }

                // 分割线：全部标签画完后统一绘制，相邻标签共用的边合并为一条（0 间距时重合）
                RenderCutLines(g, page.slots);
            }
            finally
            {
                g.Restore(rootState);
            }
        }

        private static void RenderSlot(Graphics g, VectorLabelSlot slot, Dictionary<string, Bitmap> assets)
        {
            double lblW = Math.Max(1.0, slot.labelWidthMm);
            double lblH = Math.Max(1.0, slot.labelHeightMm);
            double rot = slot.rotation;
            bool swapWH = Math.Abs(Math.Abs(rot) - 90.0) < 0.01;
            double effW = swapWH ? lblH : lblW;
            double effH = swapWH ? lblW : lblH;

            GraphicsState slotState = g.Save();
            try
            {
                // Mirror _processCombinedCanvas rotation around slot center
                g.TranslateTransform((float)(slot.xMm + effW / 2.0), (float)(slot.yMm + effH / 2.0));
                if (Math.Abs(rot) > 0.001)
                {
                    g.RotateTransform((float)rot);
                }
                g.TranslateTransform((float)(-lblW / 2.0), (float)(-lblH / 2.0));

                // Clip strictly to the physical label bounds (overflowing elements are clipped on print)
                g.SetClip(new RectangleF(0f, 0f, (float)lblW, (float)lblH), CombineMode.Intersect);

                // Label background fill (skip pure opaque white so virtual PDF printers don't get a redundant label-sized box)
                Color bgCol;
                if (TryParseColor(slot.bgColor, 1.0, out bgCol) && bgCol.A > 0 &&
                    !(bgCol.A == 255 && bgCol.R == 255 && bgCol.G == 255 && bgCol.B == 255))
                {
                    using (var bgBrush = new SolidBrush(bgCol))
                    {
                        g.FillRectangle(bgBrush, 0f, 0f, (float)lblW, (float)lblH);
                    }
                }

                // Switch world coordinates to exact Fabric logical pixels (1 unit = 1 Fabric px = 25.4/96 mm)
                g.ScaleTransform(MmPerFabricPx, MmPerFabricPx);

                // Apply print X/Y offset in label coordinate frame
                if (Math.Abs(slot.offsetXMm) > 0.0001 || Math.Abs(slot.offsetYMm) > 0.0001)
                {
                    g.TranslateTransform((float)(slot.offsetXMm / MmPerFabricPx), (float)(slot.offsetYMm / MmPerFabricPx));
                }

                if (slot.items != null)
                {
                    for (int i = 0; i < slot.items.Length; i++)
                    {
                        VectorPrimitive item = slot.items[i];
                        if (item == null) continue;
                        RenderPrimitive(g, item, assets);
                    }
                }
            }
            finally
            {
                g.Restore(slotState);
            }

        }

        /// <summary>
        /// 绘制 A4 / 平张多标签排版的分割线：把每个槽位的四条边按所在直线分组、合并重叠区间后只画一次，
        /// 线条以标签边界为中心（不内缩），因此 0 间距时相邻标签的分割线完全重合，虚线节奏也连续。
        /// </summary>
        private static void RenderCutLines(Graphics g, VectorLabelSlot[] slots)
        {
            if (slots == null || slots.Length == 0) return;
            const double eps = 0.02; // mm
            var hLines = new Dictionary<long, List<double[]>>();
            var vLines = new Dictionary<long, List<double[]>>();
            var hPos = new Dictionary<long, double>();
            var vPos = new Dictionary<long, double>();
            bool any = false;

            for (int i = 0; i < slots.Length; i++)
            {
                VectorLabelSlot slot = slots[i];
                if (slot == null || !slot.showBorder) continue;
                double lblW = Math.Max(1.0, slot.labelWidthMm);
                double lblH = Math.Max(1.0, slot.labelHeightMm);
                bool swapWH = Math.Abs(Math.Abs(slot.rotation) - 90.0) < 0.01;
                double effW = swapWH ? lblH : lblW;
                double effH = swapWH ? lblW : lblH;
                double x1 = slot.xMm, y1 = slot.yMm, x2 = slot.xMm + effW, y2 = slot.yMm + effH;
                AddCutSpan(hLines, hPos, y1, x1, x2, eps);
                AddCutSpan(hLines, hPos, y2, x1, x2, eps);
                AddCutSpan(vLines, vPos, x1, y1, y2, eps);
                AddCutSpan(vLines, vPos, x2, y1, y2, eps);
                any = true;
            }
            if (!any) return;

            GraphicsState state = g.Save();
            try
            {
                float penW = 0.2f; // ~0.2 mm crisp hairline
                using (var pen = new Pen(Color.FromArgb(255, 37, 99, 235), penW))
                {
                    pen.DashPattern = new float[] { 4f, 3f };
                    foreach (var kv in hLines)
                    {
                        float y = (float)hPos[kv.Key];
                        foreach (double[] span in MergeCutSpans(kv.Value, eps))
                        {
                            g.DrawLine(pen, (float)span[0], y, (float)span[1], y);
                        }
                    }
                    foreach (var kv in vLines)
                    {
                        float x = (float)vPos[kv.Key];
                        foreach (double[] span in MergeCutSpans(kv.Value, eps))
                        {
                            g.DrawLine(pen, x, (float)span[0], x, (float)span[1]);
                        }
                    }
                }
            }
            finally
            {
                g.Restore(state);
            }
        }

        private static void AddCutSpan(Dictionary<long, List<double[]>> map, Dictionary<long, double> pos, double at, double a, double b, double eps)
        {
            long key = (long)Math.Round(at / eps);
            List<double[]> list;
            if (!map.TryGetValue(key, out list))
            {
                list = new List<double[]>();
                map[key] = list;
                pos[key] = at;
            }
            list.Add(new double[] { Math.Min(a, b), Math.Max(a, b) });
        }

        private static List<double[]> MergeCutSpans(List<double[]> spans, double eps)
        {
            var result = new List<double[]>();
            if (spans == null || spans.Count == 0) return result;
            spans.Sort((p, q) => p[0].CompareTo(q[0]));
            double[] cur = null;
            for (int i = 0; i < spans.Count; i++)
            {
                double[] sp = spans[i];
                if (cur != null && sp[0] <= cur[1] + eps)
                {
                    if (sp[1] > cur[1]) cur[1] = sp[1];
                }
                else
                {
                    if (cur != null) result.Add(cur);
                    cur = new double[] { sp[0], sp[1] };
                }
            }
            if (cur != null) result.Add(cur);
            return result;
        }

        private static void RenderPrimitive(Graphics g, VectorPrimitive item, Dictionary<string, Bitmap> assets)
        {
            double opacity = item.opacity <= 0 ? 0.0 : (item.opacity > 1.0 ? 1.0 : item.opacity);
            if (opacity <= 0.001) return;

            string type = (item.type ?? "").ToLowerInvariant();
            using (Matrix mat = CreateMatrix(item.matrix))
            {
                switch (type)
                {
                    case "rect":
                        RenderRect(g, item, mat, opacity);
                        break;
                    case "ellipse":
                        RenderEllipse(g, item, mat, opacity);
                        break;
                    case "line":
                        RenderLine(g, item, mat, opacity);
                        break;
                    case "path":
                        RenderPath(g, item, mat, opacity);
                        break;
                    case "polygon":
                        RenderPoly(g, item, mat, opacity, true);
                        break;
                    case "polyline":
                        RenderPoly(g, item, mat, opacity, false);
                        break;
                    case "text":
                        RenderText(g, item, mat, opacity);
                        break;
                    case "image":
                        RenderImage(g, item, mat, opacity, assets);
                        break;
                }
            }
        }

        private static void RenderRect(Graphics g, VectorPrimitive item, Matrix mat, double opacity)
        {
            float w = (float)Math.Max(0.0, item.width);
            float h = (float)Math.Max(0.0, item.height);
            if (w <= 0f && h <= 0f) return;

            using (var path = CreateRoundedRectPath(-w / 2f, -h / 2f, w, h, (float)item.rx, (float)item.ry))
            {
                FillAndStrokePath(g, path, item, mat, opacity, FillMode.Winding);
            }
        }

        private static void RenderEllipse(Graphics g, VectorPrimitive item, Matrix mat, double opacity)
        {
            float w = (float)Math.Max(0.0, item.width);
            float h = (float)Math.Max(0.0, item.height);
            if (w <= 0f || h <= 0f) return;

            using (var path = new GraphicsPath())
            {
                path.AddEllipse(-w / 2f, -h / 2f, w, h);
                FillAndStrokePath(g, path, item, mat, opacity, FillMode.Winding);
            }
        }

        private static void RenderLine(Graphics g, VectorPrimitive item, Matrix mat, double opacity)
        {
            if (item.strokeWidth <= 0) return;
            Color strokeCol;
            if (!TryParseColor(item.stroke, opacity, out strokeCol) || strokeCol.A == 0) return;

            using (var path = new GraphicsPath())
            {
                path.AddLine((float)item.x1, (float)item.y1, (float)item.x2, (float)item.y2);
                if (item.strokeUniform)
                {
                    path.Transform(mat);
                    using (Pen pen = CreatePen(item, strokeCol))
                    {
                        g.DrawPath(pen, path);
                    }
                }
                else
                {
                    GraphicsState st = g.Save();
                    try
                    {
                        g.MultiplyTransform(mat, MatrixOrder.Prepend);
                        using (Pen pen = CreatePen(item, strokeCol))
                        {
                            g.DrawPath(pen, path);
                        }
                    }
                    finally
                    {
                        g.Restore(st);
                    }
                }
            }
        }

        private static void RenderPath(Graphics g, VectorPrimitive item, Matrix mat, double opacity)
        {
            if (item.cmds == null || item.cmds.Length == 0) return;

            FillMode fillMode = string.Equals(item.fillRule, "evenodd", StringComparison.OrdinalIgnoreCase)
                ? FillMode.Alternate
                : FillMode.Winding;

            using (var path = new GraphicsPath(fillMode))
            {
                float curX = 0f, curY = 0f;
                float startX = 0f, startY = 0f;
                bool hasOpenFigure = false;

                for (int i = 0; i < item.cmds.Length; i++)
                {
                    VectorPathCmd cmd = item.cmds[i];
                    if (cmd == null || string.IsNullOrEmpty(cmd.type)) continue;
                    string t = cmd.type;
                    double[] a = cmd.args;

                    if (t == "M" && a != null && a.Length >= 2)
                    {
                        path.StartFigure();
                        curX = startX = (float)a[0];
                        curY = startY = (float)a[1];
                        hasOpenFigure = true;
                    }
                    else if (t == "L" && a != null && a.Length >= 2)
                    {
                        float nx = (float)a[0];
                        float ny = (float)a[1];
                        if (!hasOpenFigure)
                        {
                            path.StartFigure();
                            startX = curX;
                            startY = curY;
                            hasOpenFigure = true;
                        }
                        path.AddLine(curX, curY, nx, ny);
                        curX = nx;
                        curY = ny;
                    }
                    else if (t == "C" && a != null && a.Length >= 6)
                    {
                        if (!hasOpenFigure)
                        {
                            path.StartFigure();
                            startX = curX;
                            startY = curY;
                            hasOpenFigure = true;
                        }
                        float x1 = (float)a[0], y1 = (float)a[1];
                        float x2 = (float)a[2], y2 = (float)a[3];
                        float nx = (float)a[4], ny = (float)a[5];
                        path.AddBezier(curX, curY, x1, y1, x2, y2, nx, ny);
                        curX = nx;
                        curY = ny;
                    }
                    else if (t == "Q" && a != null && a.Length >= 4)
                    {
                        if (!hasOpenFigure)
                        {
                            path.StartFigure();
                            startX = curX;
                            startY = curY;
                            hasOpenFigure = true;
                        }
                        // Exact degree elevation: quadratic Bezier (P0, Q, P1) -> cubic Bezier (P0, C1, C2, P1)
                        float qx = (float)a[0], qy = (float)a[1];
                        float nx = (float)a[2], ny = (float)a[3];
                        float c1x = curX + (2f / 3f) * (qx - curX);
                        float c1y = curY + (2f / 3f) * (qy - curY);
                        float c2x = nx + (2f / 3f) * (qx - nx);
                        float c2y = ny + (2f / 3f) * (qy - ny);
                        path.AddBezier(curX, curY, c1x, c1y, c2x, c2y, nx, ny);
                        curX = nx;
                        curY = ny;
                    }
                    else if (t == "Z" || t == "z")
                    {
                        if (hasOpenFigure)
                        {
                            path.CloseFigure();
                            curX = startX;
                            curY = startY;
                            hasOpenFigure = false;
                        }
                    }
                }

                if (path.PointCount == 0) return;
                FillAndStrokePath(g, path, item, mat, opacity, fillMode);
            }
        }

        private static void RenderPoly(Graphics g, VectorPrimitive item, Matrix mat, double opacity, bool close)
        {
            if (item.points == null || item.points.Length < 4) return;
            int count = item.points.Length / 2;
            var pts = new PointF[count];
            for (int i = 0; i < count; i++)
            {
                pts[i] = new PointF((float)item.points[i * 2], (float)item.points[i * 2 + 1]);
            }

            FillMode fillMode = string.Equals(item.fillRule, "evenodd", StringComparison.OrdinalIgnoreCase)
                ? FillMode.Alternate
                : FillMode.Winding;

            using (var path = new GraphicsPath(fillMode))
            {
                if (close) path.AddPolygon(pts);
                else path.AddLines(pts);
                FillAndStrokePath(g, path, item, mat, opacity, fillMode);
            }
        }

        private static void FillAndStrokePath(
            Graphics g, GraphicsPath path, VectorPrimitive item, Matrix mat, double opacity, FillMode fillMode)
        {
            path.FillMode = fillMode;
            Color fillCol = Color.Transparent;
            bool hasFill = TryParseColor(item.fill, opacity, out fillCol) && fillCol.A > 0;
            Color strokeCol = Color.Transparent;
            bool hasStroke = item.strokeWidth > 0 && TryParseColor(item.stroke, opacity, out strokeCol) && strokeCol.A > 0;
            if (!hasFill && !hasStroke) return;

            if (item.strokeUniform || !hasStroke)
            {
                // Transform path directly into label-pixel space so stroke width stays uniform under non-uniform scaling
                path.Transform(mat);
                if (hasFill)
                {
                    using (var brush = new SolidBrush(fillCol))
                    {
                        g.FillPath(brush, path);
                    }
                }
                if (hasStroke)
                {
                    using (Pen pen = CreatePen(item, strokeCol))
                    {
                        g.DrawPath(pen, path);
                    }
                }
            }
            else
            {
                GraphicsState st = g.Save();
                try
                {
                    g.MultiplyTransform(mat, MatrixOrder.Prepend);
                    if (hasFill)
                    {
                        using (var brush = new SolidBrush(fillCol))
                        {
                            g.FillPath(brush, path);
                        }
                    }
                    if (hasStroke)
                    {
                        using (Pen pen = CreatePen(item, strokeCol))
                        {
                            g.DrawPath(pen, path);
                        }
                    }
                }
                finally
                {
                    g.Restore(st);
                }
            }
        }

        private static void RenderText(Graphics g, VectorPrimitive item, Matrix mat, double opacity)
        {
            if (item.lines == null || item.lines.Length == 0) return;

            float fontSize = (float)Math.Max(1.0, item.fontSize);
            FontStyle requestedStyle = ResolveFontStyle(item.fontWeight, item.fontStyle);
            ResolvedFontEntry resolved = ResolveFontEntry(item.fontFamily);
            FontFamily family = resolved.Family;
            FontStyle combinedStyle = requestedStyle | resolved.IntrinsicStyle;
            FontStyle effectiveStyle = EnsureSupportedStyle(family, combinedStyle);
            int gdiWeight = ResolveGdiWeight(item.fontWeight, resolved);
            bool gdiItalic = (combinedStyle & FontStyle.Italic) != 0;

            GraphicsState st = g.Save();
            try
            {
                g.MultiplyTransform(mat, MatrixOrder.Prepend);

                // Object-level backgroundColor (behind full text box)
                Color boxBg;
                if (TryParseColor(item.bgColor, opacity, out boxBg) && boxBg.A > 0 && item.width > 0 && item.height > 0)
                {
                    using (var b = new SolidBrush(boxBg))
                    {
                        g.FillRectangle(b, -(float)(item.width / 2.0), -(float)(item.height / 2.0), (float)item.width, (float)item.height);
                    }
                }

                // Per-line textBackgroundColor (e.g. inverted / 反色) drawn before text glyphs
                for (int i = 0; i < item.lines.Length; i++)
                {
                    VectorTextLine line = item.lines[i];
                    if (line == null) continue;
                    Color lineBg;
                    if (TryParseColor(line.bgColor, opacity, out lineBg) && lineBg.A > 0 && line.width > 0 && line.height > 0)
                    {
                        using (var lb = new SolidBrush(lineBg))
                        {
                            g.FillRectangle(lb, (float)line.x, (float)line.top, (float)line.width, (float)line.height);
                        }
                    }
                }

                Color fillCol = Color.Transparent;
                bool hasFill = TryParseColor(item.fill, opacity, out fillCol) && fillCol.A > 0;
                Color strokeCol = Color.Transparent;
                bool hasStroke = item.strokeWidth > 0 && TryParseColor(item.stroke, opacity, out strokeCol) && strokeCol.A > 0;

                // Primary path: Win32 native GDI CreateFontIndirectW + ExtTextOutW
                // - Supports full 100..900 OpenType weights, exact baseline alignment (TA_BASELINE),
                //   sub-pixel WorldTransform, and exact per-character lpDx spacing
                // - Emits true vector text (no bitmap rasterization, no outline curves)
                // - Semi-transparent text or PrivateFontCollection fonts fall back to GDI+ DrawString
                bool renderedFillByWin32 = false;
                if (hasFill && fillCol.A == 255 && !resolved.IsPrivateFont && !string.IsNullOrEmpty(resolved.GdiFaceName))
                {
                    renderedFillByWin32 = TryRenderLinesWin32Gdi(
                        g, item.lines, resolved.GdiFaceName, fontSize, gdiWeight, gdiItalic, fillCol);
                }

                bool needGdiPlusText = (hasFill && !renderedFillByWin32) || hasStroke;
                if (needGdiPlusText)
                {
                    using (var font = new Font(family, fontSize, effectiveStyle, GraphicsUnit.World))
                    using (var sf = (StringFormat)StringFormat.GenericTypographic.Clone())
                    {
                        sf.FormatFlags |= StringFormatFlags.MeasureTrailingSpaces | StringFormatFlags.NoWrap | StringFormatFlags.NoClip;
                        sf.Trimming = StringTrimming.None;

                        // Compute exact typographic ascent to align GDI+ baseline to Fabric.js baseline
                        int emHeight = Math.Max(1, family.GetEmHeight(effectiveStyle));
                        int cellAscent = family.GetCellAscent(effectiveStyle);
                        float ascentPx = fontSize * ((float)cellAscent / (float)emHeight);

                        using (SolidBrush fillBrush = (hasFill && !renderedFillByWin32) ? new SolidBrush(fillCol) : null)
                        {
                            for (int i = 0; i < item.lines.Length; i++)
                            {
                                VectorTextLine line = item.lines[i];
                                if (line == null || string.IsNullOrEmpty(line.text)) continue;

                                float drawY = (float)line.baselineY - ascentPx;
                                if (fillBrush != null)
                                {
                                    if (line.chars != null && line.chars.Length > 0)
                                    {
                                        for (int c = 0; c < line.chars.Length; c++)
                                        {
                                            VectorCharPos cp = line.chars[c];
                                            if (cp == null || string.IsNullOrEmpty(cp.ch)) continue;
                                            g.DrawString(cp.ch, font, fillBrush, (float)cp.x, drawY, sf);
                                        }
                                    }
                                    else
                                    {
                                        float drawX = (float)line.x;
                                        string align = (line.align ?? "left").ToLowerInvariant();
                                        if ((align == "center" || align == "right") && line.width > 0)
                                        {
                                            float gdiW = g.MeasureString(line.text, font, PointF.Empty, sf).Width;
                                            if (align == "center")
                                            {
                                                drawX = (float)(line.x + (line.width - gdiW) / 2.0);
                                            }
                                            else
                                            {
                                                drawX = (float)(line.x + line.width - gdiW);
                                            }
                                        }
                                        g.DrawString(line.text, font, fillBrush, drawX, drawY, sf);
                                    }
                                }

                                // Optional text stroke (rare in labels, drawn via GraphicsPath outline)
                                if (hasStroke)
                                {
                                    using (var gp = new GraphicsPath())
                                    using (Pen pen = CreatePen(item, strokeCol))
                                    {
                                        gp.AddString(line.text, family, (int)effectiveStyle, fontSize, new PointF((float)line.x, drawY), sf);
                                        g.DrawPath(pen, gp);
                                    }
                                }
                            }
                        }
                    }
                }

                // Exact Fabric.js underline / linethrough / overline geometry
                if (hasFill && (item.underline || item.linethrough || item.overline))
                {
                    using (var decoBrush = new SolidBrush(fillCol))
                    {
                        float decoThick = Math.Max(0.5f, fontSize / 15f);
                        for (int i = 0; i < item.lines.Length; i++)
                        {
                            VectorTextLine line = item.lines[i];
                            if (line == null || line.width <= 0) continue;
                            if (item.underline)
                            {
                                float uy = (float)(line.baselineY + fontSize * 0.1);
                                g.FillRectangle(decoBrush, (float)line.x, uy, (float)line.width, decoThick);
                            }
                            if (item.linethrough)
                            {
                                float ly = (float)(line.baselineY - fontSize * 0.315);
                                g.FillRectangle(decoBrush, (float)line.x, ly, (float)line.width, decoThick);
                            }
                            if (item.overline)
                            {
                                float oy = (float)(line.baselineY - fontSize * 0.88);
                                g.FillRectangle(decoBrush, (float)line.x, oy, (float)line.width, decoThick);
                            }
                        }
                    }
                }
            }
            finally
            {
                g.Restore(st);
            }
        }

        private static bool TryRenderLinesWin32Gdi(
            Graphics g,
            VectorTextLine[] lines,
            string faceName,
            float fontSizePx,
            int weight,
            bool italic,
            Color fillCol)
        {
            if (g == null || lines == null || lines.Length == 0 || string.IsNullOrEmpty(faceName)) return false;
            if (g.PageUnit != GraphicsUnit.Millimeter || g.DpiX <= 0f || g.DpiY <= 0f) return false;

            // Sub-pixel logical scale (16 units per Fabric px = 1/16 px precision; capped for giant banners)
            float subScale = fontSizePx > 1000f ? Math.Max(1f, 16000f / fontSizePx) : 16f;
            int lfHeight = -Math.Max(1, (int)Math.Round(fontSizePx * subScale));

            float sx = g.DpiX / 25.4f;
            float sy = g.DpiY / 25.4f;
            float[] m;
            using (Matrix gm = g.Transform)
            {
                m = gm.Elements;
            }
            if (m == null || m.Length < 6) return false;

            // Capture current GDI+ clip region in device coordinates before acquiring raw HDC
            IntPtr hClipRgn = IntPtr.Zero;
            try
            {
                using (Region clip = g.Clip)
                {
                    if (clip != null && !clip.IsInfinite(g))
                    {
                        hClipRgn = clip.GetHrgn(g);
                    }
                }
            }
            catch
            {
                hClipRgn = IntPtr.Zero;
            }

            IntPtr hdc = IntPtr.Zero;
            int savedDc = 0;
            IntPtr hFont = IntPtr.Zero;
            IntPtr oldFont = IntPtr.Zero;
            try
            {
                var lf = new GDI_LOGFONTW
                {
                    lfHeight = lfHeight,
                    lfWidth = 0,
                    lfEscapement = 0,
                    lfOrientation = 0,
                    lfWeight = weight,
                    lfItalic = italic ? (byte)1 : (byte)0,
                    lfUnderline = 0,
                    lfStrikeOut = 0,
                    lfCharSet = GDI_DEFAULT_CHARSET,
                    lfOutPrecision = GDI_OUT_DEFAULT_PRECIS,
                    lfClipPrecision = GDI_CLIP_DEFAULT_PRECIS,
                    lfQuality = GDI_ANTIALIASED_QUALITY,
                    lfPitchAndFamily = GDI_DEFAULT_PITCH,
                    lfFaceName = faceName.Length > 31 ? faceName.Substring(0, 31) : faceName
                };

                hFont = CreateFontIndirectW(ref lf);
                if (hFont == IntPtr.Zero) return false;

                hdc = g.GetHdc();
                if (hdc == IntPtr.Zero) return false;

                savedDc = SaveDC(hdc);
                if (hClipRgn != IntPtr.Zero)
                {
                    SelectClipRgn(hdc, hClipRgn);
                }

                SetMapMode(hdc, GDI_MM_TEXT);
                SetGraphicsMode(hdc, GDI_GM_ADVANCED);
                var xf = new GDI_XFORM
                {
                    eM11 = (m[0] * sx) / subScale,
                    eM12 = (m[1] * sy) / subScale,
                    eM21 = (m[2] * sx) / subScale,
                    eM22 = (m[3] * sy) / subScale,
                    eDx = m[4] * sx,
                    eDy = m[5] * sy
                };
                if (!SetWorldTransform(hdc, ref xf))
                {
                    return false;
                }

                oldFont = SelectObject(hdc, hFont);
                SetBkMode(hdc, GDI_TRANSPARENT);
                SetTextColor(hdc, (uint)(fillCol.R | (fillCol.G << 8) | (fillCol.B << 16)));
                SetTextAlign(hdc, GDI_TA_LEFT | GDI_TA_BASELINE | GDI_TA_NOUPDATECP);

                for (int i = 0; i < lines.Length; i++)
                {
                    VectorTextLine line = lines[i];
                    if (line == null || string.IsNullOrEmpty(line.text)) continue;

                    int iy = (int)Math.Round(line.baselineY * subScale);

                    if (line.chars != null && line.chars.Length > 0)
                    {
                        DrawWin32PositionedChars(hdc, line.chars, iy, subScale);
                    }
                    else
                    {
                        float drawX = (float)line.x;
                        string align = (line.align ?? "left").ToLowerInvariant();
                        if ((align == "center" || align == "right") && line.width > 0)
                        {
                            GDI_SIZE sz;
                            if (GetTextExtentPoint32W(hdc, line.text, line.text.Length, out sz) && sz.cx > 0)
                            {
                                float gdiW = sz.cx / subScale;
                                if (align == "center")
                                {
                                    drawX = (float)(line.x + (line.width - gdiW) / 2.0);
                                }
                                else
                                {
                                    drawX = (float)(line.x + line.width - gdiW);
                                }
                            }
                        }
                        int ix = (int)Math.Round(drawX * subScale);
                        ExtTextOutW(hdc, ix, iy, 0, IntPtr.Zero, line.text, (uint)line.text.Length, null);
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
                if (hdc != IntPtr.Zero)
                {
                    if (oldFont != IntPtr.Zero) SelectObject(hdc, oldFont);
                    if (savedDc != 0) RestoreDC(hdc, savedDc);
                    try { g.ReleaseHdc(hdc); } catch { }
                }
                if (hFont != IntPtr.Zero) DeleteObject(hFont);
                if (hClipRgn != IntPtr.Zero) DeleteObject(hClipRgn);
            }
        }

        private static void DrawWin32PositionedChars(IntPtr hdc, VectorCharPos[] chars, int iy, float subScale)
        {
            // Fast path: when every positioned glyph is a single UTF-16 code unit, emit ONE ExtTextOutW
            // call with an exact cumulative-rounded lpDx array so character positions lock to Fabric.js
            // while keeping a single continuous text run in virtual PDF printers.
            var validList = new List<VectorCharPos>(chars.Length);
            bool allSingleUnit = true;
            for (int c = 0; c < chars.Length; c++)
            {
                VectorCharPos cp = chars[c];
                if (cp == null || string.IsNullOrEmpty(cp.ch)) continue;
                validList.Add(cp);
                if (cp.ch.Length != 1) allSingleUnit = false;
            }
            if (validList.Count == 0) return;

            if (allSingleUnit)
            {
                int n = validList.Count;
                var sb = new StringBuilder(n);
                var dx = new int[n];
                int startX = (int)Math.Round(validList[0].x * subScale);
                int prevX = startX;
                for (int c = 0; c < n; c++)
                {
                    sb.Append(validList[c].ch[0]);
                    if (c + 1 < n)
                    {
                        int nextX = (int)Math.Round(validList[c + 1].x * subScale);
                        dx[c] = nextX - prevX;
                        prevX = nextX;
                    }
                    else
                    {
                        GDI_SIZE lastSz;
                        string lastStr = validList[c].ch;
                        dx[c] = (GetTextExtentPoint32W(hdc, lastStr, 1, out lastSz) && lastSz.cx > 0) ? lastSz.cx : 0;
                    }
                }
                string full = sb.ToString();
                ExtTextOutW(hdc, startX, iy, 0, IntPtr.Zero, full, (uint)full.Length, dx);
                return;
            }

            // Surrogate pairs / multi-codepoint clusters: emit each cluster at its exact X position
            for (int c = 0; c < validList.Count; c++)
            {
                VectorCharPos cp = validList[c];
                int ix = (int)Math.Round(cp.x * subScale);
                ExtTextOutW(hdc, ix, iy, 0, IntPtr.Zero, cp.ch, (uint)cp.ch.Length, null);
            }
        }

        private static void RenderImage(
            Graphics g, VectorPrimitive item, Matrix mat, double opacity, Dictionary<string, Bitmap> assets)
        {
            if (assets == null || string.IsNullOrEmpty(item.assetId)) return;
            Bitmap bmp;
            if (!assets.TryGetValue(item.assetId, out bmp) || bmp == null) return;

            float w = (float)Math.Max(0.1, item.width);
            float h = (float)Math.Max(0.1, item.height);
            float sx = (float)Math.Max(0.0, item.cropX);
            float sy = (float)Math.Max(0.0, item.cropY);
            float sw = item.cropW > 0 ? (float)item.cropW : bmp.Width;
            float sh = item.cropH > 0 ? (float)item.cropH : bmp.Height;

            GraphicsState st = g.Save();
            try
            {
                g.MultiplyTransform(mat, MatrixOrder.Prepend);
                var destRect = new RectangleF(-w / 2f, -h / 2f, w, h);
                var srcRect = new RectangleF(sx, sy, sw, sh);

                if (opacity < 0.999)
                {
                    using (var ia = new ImageAttributes())
                    {
                        var cm = new ColorMatrix();
                        cm.Matrix33 = (float)opacity;
                        ia.SetColorMatrix(cm, ColorMatrixFlag.Default, ColorAdjustType.Bitmap);
                        PointF[] destPts = new PointF[]
                        {
                            new PointF(destRect.Left, destRect.Top),
                            new PointF(destRect.Right, destRect.Top),
                            new PointF(destRect.Left, destRect.Bottom)
                        };
                        g.DrawImage(bmp, destPts, srcRect, GraphicsUnit.Pixel, ia);
                    }
                }
                else
                {
                    g.DrawImage(bmp, destRect, srcRect, GraphicsUnit.Pixel);
                }
            }
            finally
            {
                g.Restore(st);
            }
        }

        private static GraphicsPath CreateRoundedRectPath(float x, float y, float w, float h, float rx, float ry)
        {
            var path = new GraphicsPath();
            rx = Math.Max(0f, Math.Min(rx, w / 2f));
            ry = Math.Max(0f, Math.Min(ry, h / 2f));
            if (rx <= 0.01f || ry <= 0.01f)
            {
                path.AddRectangle(new RectangleF(x, y, w, h));
                return path;
            }
            float dx = rx * 2f;
            float dy = ry * 2f;
            path.AddArc(x, y, dx, dy, 180f, 90f);
            path.AddArc(x + w - dx, y, dx, dy, 270f, 90f);
            path.AddArc(x + w - dx, y + h - dy, dx, dy, 0f, 90f);
            path.AddArc(x, y + h - dy, dx, dy, 90f, 90f);
            path.CloseFigure();
            return path;
        }

        private static Matrix CreateMatrix(double[] m)
        {
            if (m == null || m.Length < 6) return new Matrix();
            return new Matrix((float)m[0], (float)m[1], (float)m[2], (float)m[3], (float)m[4], (float)m[5]);
        }

        private static Pen CreatePen(VectorPrimitive item, Color color)
        {
            float sw = (float)Math.Max(0.1, item.strokeWidth);
            var pen = new Pen(color, sw);

            string cap = (item.strokeLineCap ?? "").ToLowerInvariant();
            if (cap == "round") pen.StartCap = pen.EndCap = LineCap.Round;
            else if (cap == "square") pen.StartCap = pen.EndCap = LineCap.Square;
            else pen.StartCap = pen.EndCap = LineCap.Flat;

            string join = (item.strokeLineJoin ?? "").ToLowerInvariant();
            if (join == "round") pen.LineJoin = LineJoin.Round;
            else if (join == "bevel") pen.LineJoin = LineJoin.Bevel;
            else pen.LineJoin = LineJoin.Miter;

            if (item.strokeDash != null && item.strokeDash.Length >= 2)
            {
                var pattern = new float[item.strokeDash.Length];
                bool valid = true;
                for (int i = 0; i < item.strokeDash.Length; i++)
                {
                    // GDI+ DashPattern values are multiples of pen width
                    float v = (float)(item.strokeDash[i] / sw);
                    if (v <= 0.001f) { valid = false; break; }
                    pattern[i] = v;
                }
                if (valid)
                {
                    try { pen.DashPattern = pattern; } catch { }
                }
            }
            return pen;
        }

        private static FontStyle ResolveFontStyle(string weight, string style)
        {
            FontStyle fs = FontStyle.Regular;
            string w = (weight ?? "").Trim().ToLowerInvariant();
            if (w == "bold" || w == "bolder")
            {
                fs |= FontStyle.Bold;
            }
            else
            {
                int wNum;
                if (int.TryParse(w, NumberStyles.Integer, CultureInfo.InvariantCulture, out wNum) && wNum >= 600)
                {
                    fs |= FontStyle.Bold;
                }
            }
            string s = (style ?? "").Trim().ToLowerInvariant();
            if (s == "italic" || s == "oblique")
            {
                fs |= FontStyle.Italic;
            }
            return fs;
        }

        private static FontStyle EnsureSupportedStyle(FontFamily family, FontStyle desired)
        {
            if (family.IsStyleAvailable(desired)) return desired;
            if ((desired & FontStyle.Bold) != 0 && family.IsStyleAvailable(FontStyle.Bold)) return FontStyle.Bold;
            if ((desired & FontStyle.Italic) != 0 && family.IsStyleAvailable(FontStyle.Italic)) return FontStyle.Italic;
            if (family.IsStyleAvailable(FontStyle.Regular)) return FontStyle.Regular;
            foreach (FontStyle candidate in new[] { FontStyle.Regular, FontStyle.Bold, FontStyle.Italic, FontStyle.Bold | FontStyle.Italic })
            {
                if (family.IsStyleAvailable(candidate)) return candidate;
            }
            return FontStyle.Regular;
        }

        private static int ResolveGdiWeight(string weightSpec, ResolvedFontEntry resolved)
        {
            int intrinsicW = (resolved != null && resolved.IntrinsicWeight >= 100 && resolved.IntrinsicWeight <= 900)
                ? resolved.IntrinsicWeight
                : ((resolved != null && (resolved.IntrinsicStyle & FontStyle.Bold) != 0) ? 700 : 400);

            string w = (weightSpec ?? "").Trim().ToLowerInvariant();
            if (string.IsNullOrEmpty(w) || w == "normal")
            {
                return intrinsicW;
            }
            if (w == "bold" || w == "bolder")
            {
                return Math.Max(700, intrinsicW);
            }
            if (w == "lighter")
            {
                return Math.Min(300, intrinsicW);
            }
            int wNum;
            if (int.TryParse(w, NumberStyles.Integer, CultureInfo.InvariantCulture, out wNum) && wNum >= 100 && wNum <= 950)
            {
                int clamped = Math.Min(900, Math.Max(100, wNum));
                if (clamped == 400) return intrinsicW;
                return clamped;
            }
            return intrinsicW;
        }

        private static ResolvedFontEntry ResolveFontEntry(string fontFamilySpec)
        {
            string cacheKey = (fontFamilySpec ?? "").Trim();
            lock (FontCacheLock)
            {
                ResolvedFontEntry cached;
                if (ResolvedFamilyCache.TryGetValue(cacheKey, out cached) && cached != null && cached.Family != null)
                {
                    return cached;
                }
            }

            EnsureInstalledFamilyMap();
            FontFamily found = null;
            FontStyle resolvedIntrinsic = FontStyle.Regular;
            int resolvedWeight = 400;
            bool isPrivate = false;

            if (!string.IsNullOrWhiteSpace(cacheKey))
            {
                string[] parts = cacheKey.Split(',');
                for (int i = 0; i < parts.Length; i++)
                {
                    string name = parts[i].Trim().Trim('"', '\'').Trim();
                    if (string.IsNullOrEmpty(name)) continue;

                    // 1. Direct match against GDI+ InstalledFontCollection (canonical & multi-locale names)
                    found = TryCreateInstalledFamily(name);
                    if (found != null) break;

                    // 2. Resolve via FontService OpenType index (PostScript name / Full name / Typographic family -> GDI nameID 1 + OS/2 weight/italic)
                    FontService.GdiFontRecord rec;
                    if (FontService.TryResolveGdiFont(name, out rec) && rec != null)
                    {
                        FontStyle recStyle = FontStyle.Regular;
                        if (rec.IntrinsicBold) recStyle |= FontStyle.Bold;
                        if (rec.IntrinsicItalic) recStyle |= FontStyle.Italic;
                        int recWeight = (rec.IntrinsicWeight >= 100 && rec.IntrinsicWeight <= 900)
                            ? rec.IntrinsicWeight
                            : (rec.IntrinsicBold ? 700 : 400);

                        if (rec.GdiFamilyCandidates != null)
                        {
                            for (int c = 0; c < rec.GdiFamilyCandidates.Length; c++)
                            {
                                string cand = rec.GdiFamilyCandidates[c];
                                if (string.IsNullOrWhiteSpace(cand)) continue;
                                found = TryCreateInstalledFamily(cand);
                                if (found != null) break;
                                // Windows GDI LF_FACESIZE truncates family names longer than 31 characters
                                if (cand.Length > 31)
                                {
                                    found = TryCreateInstalledFamily(cand.Substring(0, 31));
                                    if (found != null) break;
                                }
                            }
                        }

                        if (found == null && !string.IsNullOrEmpty(rec.FilePath))
                        {
                            found = TryLoadPrivateFontFamily(rec.FilePath, rec.GdiFamilyCandidates);
                            if (found != null) isPrivate = true;
                        }

                        if (found != null)
                        {
                            resolvedIntrinsic = recStyle;
                            resolvedWeight = recWeight;
                            break;
                        }
                    }

                    // 3. CSS generic font families
                    string lower = name.ToLowerInvariant();
                    if (lower == "sans-serif") { found = FontFamily.GenericSansSerif; break; }
                    if (lower == "serif") { found = FontFamily.GenericSerif; break; }
                    if (lower == "monospace") { found = FontFamily.GenericMonospace; break; }

                    // 4. Direct GDI+ attempt (handles any system font substitution alias)
                    try { found = new FontFamily(name); break; } catch { }
                }
            }

            if (found == null)
            {
                foreach (string fallback in new[] { "SimHei", "Microsoft YaHei", "Arial" })
                {
                    try { found = new FontFamily(fallback); break; } catch { }
                }
            }
            if (found == null) found = FontFamily.GenericSansSerif;

            string faceName = "";
            try { faceName = found.Name ?? ""; } catch { }
            var entry = new ResolvedFontEntry
            {
                Family = found,
                GdiFaceName = faceName,
                IntrinsicStyle = resolvedIntrinsic,
                IntrinsicWeight = resolvedWeight,
                IsPrivateFont = isPrivate
            };

            lock (FontCacheLock)
            {
                ResolvedFamilyCache[cacheKey] = entry;
            }
            return entry;
        }

        private static FontFamily TryCreateInstalledFamily(string name)
        {
            if (string.IsNullOrWhiteSpace(name)) return null;
            string mapped = null;
            lock (FontCacheLock)
            {
                if (InstalledFamilyMap != null)
                {
                    InstalledFamilyMap.TryGetValue(name, out mapped);
                }
            }
            if (!string.IsNullOrEmpty(mapped))
            {
                try { return new FontFamily(mapped); } catch { }
            }
            return null;
        }

        private static FontFamily TryLoadPrivateFontFamily(string filePath, string[] preferredNames)
        {
            if (string.IsNullOrWhiteSpace(filePath) || !File.Exists(filePath)) return null;
            try
            {
                PrivateFontCollection pfc;
                lock (FontCacheLock)
                {
                    if (!PrivateFontCollections.TryGetValue(filePath, out pfc))
                    {
                        pfc = new PrivateFontCollection();
                        pfc.AddFontFile(filePath);
                        PrivateFontCollections[filePath] = pfc;
                    }
                }
                FontFamily[] fams = pfc.Families;
                if (fams == null || fams.Length == 0) return null;
                if (preferredNames != null && fams.Length > 1)
                {
                    for (int i = 0; i < preferredNames.Length; i++)
                    {
                        string pref = preferredNames[i];
                        if (string.IsNullOrWhiteSpace(pref)) continue;
                        for (int k = 0; k < fams.Length; k++)
                        {
                            if (string.Equals(fams[k].Name, pref, StringComparison.OrdinalIgnoreCase))
                            {
                                return fams[k];
                            }
                            try
                            {
                                if (string.Equals(fams[k].GetName(1033), pref, StringComparison.OrdinalIgnoreCase))
                                    return fams[k];
                            }
                            catch { }
                        }
                    }
                }
                return fams[0];
            }
            catch
            {
                return null;
            }
        }

        private static void EnsureInstalledFamilyMap()
        {
            lock (FontCacheLock)
            {
                if (InstalledFamilyMap != null) return;
                InstalledFamilyMap = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                int[] lcids = new int[] { 1033, 2052, 1028, 1041, 1042 };
                try
                {
                    using (var ifc = new InstalledFontCollection())
                    {
                        foreach (FontFamily fam in ifc.Families)
                        {
                            string canonical = fam.Name;
                            if (string.IsNullOrEmpty(canonical)) continue;
                            if (!InstalledFamilyMap.ContainsKey(canonical)) InstalledFamilyMap[canonical] = canonical;
                            for (int i = 0; i < lcids.Length; i++)
                            {
                                try
                                {
                                    string localized = fam.GetName(lcids[i]);
                                    if (!string.IsNullOrEmpty(localized) && !InstalledFamilyMap.ContainsKey(localized))
                                        InstalledFamilyMap[localized] = canonical;
                                }
                                catch { }
                            }
                        }
                    }
                }
                catch { }
            }
        }

        internal static bool TryParseColor(string colorStr, double opacity, out Color result)
        {
            result = Color.Transparent;
            if (string.IsNullOrWhiteSpace(colorStr)) return false;
            string s = colorStr.Trim();
            if (string.Equals(s, "transparent", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(s, "none", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            int r = 0, g = 0, b = 0;
            double a = 1.0;

            if (s[0] == '#')
            {
                string hex = s.Substring(1);
                if (hex.Length == 3 || hex.Length == 4)
                {
                    r = Convert.ToInt32(new string(hex[0], 2), 16);
                    g = Convert.ToInt32(new string(hex[1], 2), 16);
                    b = Convert.ToInt32(new string(hex[2], 2), 16);
                    if (hex.Length == 4) a = Convert.ToInt32(new string(hex[3], 2), 16) / 255.0;
                }
                else if (hex.Length == 6 || hex.Length == 8)
                {
                    r = Convert.ToInt32(hex.Substring(0, 2), 16);
                    g = Convert.ToInt32(hex.Substring(2, 2), 16);
                    b = Convert.ToInt32(hex.Substring(4, 2), 16);
                    if (hex.Length == 8) a = Convert.ToInt32(hex.Substring(6, 2), 16) / 255.0;
                }
                else
                {
                    return false;
                }
            }
            else if (s.StartsWith("rgb(", StringComparison.OrdinalIgnoreCase) ||
                     s.StartsWith("rgba(", StringComparison.OrdinalIgnoreCase))
            {
                int open = s.IndexOf('(');
                int close = s.LastIndexOf(')');
                if (open < 0 || close <= open) return false;
                string[] parts = s.Substring(open + 1, close - open - 1).Split(',');
                if (parts.Length < 3) return false;
                double dr, dg, db;
                if (!double.TryParse(parts[0].Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out dr)) return false;
                if (!double.TryParse(parts[1].Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out dg)) return false;
                if (!double.TryParse(parts[2].Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out db)) return false;
                r = ClampByte((int)Math.Round(dr));
                g = ClampByte((int)Math.Round(dg));
                b = ClampByte((int)Math.Round(db));
                if (parts.Length >= 4)
                {
                    double da;
                    if (double.TryParse(parts[3].Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out da))
                        a = Math.Max(0.0, Math.Min(1.0, da));
                }
            }
            else
            {
                Color named = Color.FromName(s);
                if (!named.IsKnownColor) return false;
                r = named.R;
                g = named.G;
                b = named.B;
                a = named.A / 255.0;
            }

            int finalA = ClampByte((int)Math.Round(a * opacity * 255.0));
            result = Color.FromArgb(finalA, ClampByte(r), ClampByte(g), ClampByte(b));
            return finalA > 0;
        }

        private static int ClampByte(int v)
        {
            return v < 0 ? 0 : (v > 255 ? 255 : v);
        }
    }
}
