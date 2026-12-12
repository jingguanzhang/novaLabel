using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace WebView2FastTemplate
{
    // Coordinates are SOURCE PNG pixels, never screen pixels or WinForms logical units.
    // Background, text and progress are composed first, then scaled together once.
    internal sealed class SplashForm : Form
    {
        private Bitmap _baseImage;
        private Bitmap _designFrame;
        private Bitmap _frameBitmap;
        private Font _textFont;
        private Font _versionFont;
        private SolidBrush _versionBrush;
        private byte _fadeAlpha = 255;
        private SolidBrush _textBrush;
        private SolidBrush _shadowBrush;
        private SolidBrush _progressBrush;
        private SolidBrush _trackBrush;
        private Timer _animTimer;
        private readonly Stopwatch _clock = new Stopwatch();
        private readonly string _baseText;
        private bool _startupReady;
        private bool _layoutBusy;
        private bool _layeredSupported = true;

        protected override bool ShowWithoutActivation => true;
        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= 0x00080000 | 0x00000080 | 0x00000008;
                return cp;
            }
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct Win32Point
        {
            public int X;
            public int Y;
            public Win32Point(int x, int y) { X = x; Y = y; }
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct Win32Size
        {
            public int Width;
            public int Height;
            public Win32Size(int w, int h) { Width = w; Height = h; }
        }

        [StructLayout(LayoutKind.Sequential, Pack = 1)]
        private struct BLENDFUNCTION
        {
            public byte BlendOp;
            public byte BlendFlags;
            public byte SourceConstantAlpha;
            public byte AlphaFormat;
        }

        private const byte AC_SRC_OVER = 0x00;
        private const byte AC_SRC_ALPHA = 0x01;
        private const int ULW_ALPHA = 0x00000002;

        [DllImport("user32.dll", ExactSpelling = true, SetLastError = true)]
        private static extern bool UpdateLayeredWindow(
            IntPtr hwnd,
            IntPtr hdcDst,
            ref Win32Point pptDst,
            ref Win32Size psize,
            IntPtr hdcSrc,
            ref Win32Point pptSrc,
            uint crKey,
            ref BLENDFUNCTION pblend,
            uint dwFlags);

        [DllImport("user32.dll", ExactSpelling = true)]
        private static extern IntPtr GetDC(IntPtr hWnd);

        [DllImport("user32.dll", ExactSpelling = true)]
        private static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

        [DllImport("gdi32.dll", ExactSpelling = true)]
        private static extern IntPtr CreateCompatibleDC(IntPtr hDC);

        [DllImport("gdi32.dll", ExactSpelling = true)]
        private static extern bool DeleteDC(IntPtr hdc);

        [DllImport("gdi32.dll", ExactSpelling = true)]
        private static extern IntPtr SelectObject(IntPtr hDC, IntPtr hObject);

        [DllImport("gdi32.dll", ExactSpelling = true)]
        private static extern bool DeleteObject(IntPtr hObject);

        [DllImport("user32.dll")]
        private static extern uint GetDpiForWindow(IntPtr hwnd);
        [DllImport("user32.dll")]
        private static extern IntPtr MonitorFromPoint(Win32Point pt, uint flags);
        [DllImport("shcore.dll")]
        private static extern int GetDpiForMonitor(IntPtr monitor, int type, out uint dpiX, out uint dpiY);

        public SplashForm()
        {
            AutoScaleMode = AutoScaleMode.None; // Only our shared raster transform controls scaling.
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            TopMost = true;
            DoubleBuffered = true;
            _baseText = (GeneratedAppManifest.SplashText ?? "正在应用启动中").TrimEnd('.');
            using (Stream stream = typeof(SplashForm).Assembly.GetManifestResourceStream("Splash.png"))
            {
                if (stream != null)
                {
                    using (var source = new Bitmap(stream)) _baseImage = new Bitmap(source);
                }
                else
                {
                    _baseImage = new Bitmap(980, 552, PixelFormat.Format32bppArgb);
                    using (Graphics g = Graphics.FromImage(_baseImage)) g.Clear(Color.FromArgb(4, 63, 100));
                }
            }
            _designFrame = new Bitmap(_baseImage.Width, _baseImage.Height, PixelFormat.Format32bppArgb);
            // Font is in source image pixels (pt converted at 96 DPI), not monitor DPI.
            _textFont = CreateBestFont(Math.Max(1f, GeneratedAppManifest.SplashFontSize * 96f / 72f));
            _versionFont = CreateBestFont(Math.Max(1f, GeneratedAppManifest.SplashVersionFontSize * 96f / 72f));
            _versionBrush = new SolidBrush(ParseColor(GeneratedAppManifest.SplashVersionColor, Color.FromArgb(226, 232, 240)));
            _textBrush = new SolidBrush(Color.FromArgb(GeneratedAppManifest.SplashTextA,
                GeneratedAppManifest.SplashTextR, GeneratedAppManifest.SplashTextG, GeneratedAppManifest.SplashTextB));
            _shadowBrush = new SolidBrush(Color.FromArgb(140, 0, 0, 0));
            _progressBrush = new SolidBrush(ParseColor(GeneratedAppManifest.SplashProgressColor, Color.Orange));
            _trackBrush = new SolidBrush(ParseColor(GeneratedAppManifest.SplashProgressTrackColor, Color.FromArgb(90, 255, 255, 255)));
            Screen screen = Screen.FromPoint(Cursor.Position);
            LayoutOnMonitor(screen, DetectMonitorDpi(screen));
            _animTimer = new Timer { Interval = 33 };
            _animTimer.Tick += (s, e) => RenderLayeredFrame();
        }

        private static Color ParseColor(string value, Color fallback)
        {
            try
            {
                string hex = (value ?? "").Trim().TrimStart('#');
                if (hex.Length == 8) return Color.FromArgb(unchecked((int)Convert.ToUInt32(hex, 16)));
                if (hex.Length == 6) return Color.FromArgb(255, Color.FromArgb(Convert.ToInt32(hex, 16)));
            }
            catch { }
            return fallback;
        }

        private static float DetectMonitorDpi(Screen screen)
        {
            try
            {
                Rectangle bounds = screen.Bounds;
                IntPtr monitor = MonitorFromPoint(new Win32Point(bounds.Left + bounds.Width / 2, bounds.Top + bounds.Height / 2), 2);
                uint x, y;
                if (GetDpiForMonitor(monitor, 0, out x, out y) == 0 && x >= 48) return x;
            }
            catch { }
            try { using (Graphics g = Graphics.FromHwnd(IntPtr.Zero)) return g.DpiX; }
            catch { return 96f; }
        }

        private void LayoutOnMonitor(Screen screen, float dpi)
        {
            if (_layoutBusy || _baseImage == null || IsDisposed) return;
            _layoutBusy = true;
            try
            {
                Rectangle work = screen.WorkingArea;
                Size size = StartupPresentation.GetSplashSize(_baseImage.Size, work.Size, dpi);
                if (_frameBitmap == null || _frameBitmap.Size != size)
                {
                    if (_frameBitmap != null) _frameBitmap.Dispose();
                    _frameBitmap = new Bitmap(size.Width, size.Height, PixelFormat.Format32bppArgb);
                }
                SetBounds(work.X + (work.Width - size.Width) / 2,
                    work.Y + (work.Height - size.Height) / 2, size.Width, size.Height);
                if (_clock.IsRunning) RenderLayeredFrame();
            }
            finally { _layoutBusy = false; }
        }

        protected override bool CanEnableIme
        {
            get { return true; }
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == 0x0007 || m.Msg == 0x0008 || m.Msg == 0x0051 || m.Msg == 0x0282)
            {
                DefWndProc(ref m);
                return;
            }
            if (m.Msg == 0x02E0 && _baseImage != null) // WM_DPICHANGED
            {
                if (_layoutBusy) { m.Result = IntPtr.Zero; return; }
                // WinForms must not apply a second DPI transform. Use the suggested monitor only.
                NativeRect suggested = (NativeRect)Marshal.PtrToStructure(m.LParam, typeof(NativeRect));
                Screen screen = Screen.FromRectangle(Rectangle.FromLTRB(suggested.Left, suggested.Top, suggested.Right, suggested.Bottom));
                uint dpi = (uint)(m.WParam.ToInt64() & 0xFFFF);
                LayoutOnMonitor(screen, dpi);
                m.Result = IntPtr.Zero;
                return;
            }
            base.WndProc(ref m);
            if (m.Msg == 0x007E && !_layoutBusy && _baseImage != null && !IsDisposed) // WM_DISPLAYCHANGE
            {
                Screen screen = Screen.FromHandle(Handle);
                LayoutOnMonitor(screen, DetectMonitorDpi(screen));
            }
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct NativeRect { public int Left, Top, Right, Bottom; }

        private static Font CreateBestFont(float pixelSize)
        {
            foreach (string name in new[] { "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", "SimHei" })
            {
                try
                {
                    Font f = new Font(name, pixelSize, FontStyle.Regular, GraphicsUnit.Pixel);
                    if (string.Equals(f.Name, name, StringComparison.OrdinalIgnoreCase)) return f;
                    f.Dispose();
                }
                catch { }
            }
            return new Font(SystemFonts.DefaultFont.FontFamily, pixelSize, FontStyle.Regular, GraphicsUnit.Pixel);
        }

        protected override void OnShown(EventArgs e)
        {
            // Handle exists now, so GetDpiForWindow is authoritative on mixed-DPI desktops.
            Screen screen = Screen.FromHandle(Handle);
            float dpi = DetectMonitorDpi(screen);
            try { uint windowDpi = GetDpiForWindow(Handle); if (windowDpi >= 48) dpi = windowDpi; } catch { }
            LayoutOnMonitor(screen, dpi);
            _clock.Restart();
            RenderLayeredFrame();
            _animTimer.Start();
            base.OnShown(e);
        }

        internal bool CanFade { get { return _layeredSupported; } }

        internal void SetFadeOpacity(double opacity)
        {
            if (IsDisposed || Disposing) return;
            // UpdateLayeredWindow owns this window's alpha. Do NOT use Form.Opacity here:
            // it calls SetLayeredWindowAttributes, which conflicts with UpdateLayeredWindow.
            _animTimer.Stop(); // The main transition timer now renders this frame.
            _fadeAlpha = (byte)Math.Round(255.0 * Math.Max(0.0, Math.Min(1.0, opacity)));
            RenderLayeredFrame();
        }

        internal void SetStartupReady()
        {
            _startupReady = true;
        }

        private void RenderLayeredFrame()
        {
            if (IsDisposed || !IsHandleCreated || _baseImage == null || _frameBitmap == null) return;
            double elapsed = _clock.Elapsed.TotalMilliseconds;
            int dots = (int)(elapsed / Math.Max(80, GeneratedAppManifest.SplashDotIntervalMs) % 3) + 1;
            using (Graphics g = Graphics.FromImage(_designFrame))
            {
                g.PageUnit = GraphicsUnit.Pixel;
                g.CompositingMode = CompositingMode.SourceCopy;
                g.DrawImageUnscaled(_baseImage, 0, 0);
                g.CompositingMode = CompositingMode.SourceOver;
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                if (GeneratedAppManifest.SplashProgressEnabled)
                {
                    float x = GeneratedAppManifest.SplashProgressX;
                    float y = GeneratedAppManifest.SplashProgressY;
                    // Clip configurable geometry to the source image, not to a monitor-specific rectangle.
                    float w = Math.Max(0f, Math.Min(GeneratedAppManifest.SplashProgressWidth, _baseImage.Width - x));
                    float h = Math.Max(0f, Math.Min(GeneratedAppManifest.SplashProgressHeight, _baseImage.Height - y));
                    if (w > 0f && h > 0f)
                    {
                        g.FillRectangle(_trackBrush, x, y, w, h);
                        if (GeneratedAppManifest.SplashMinDurationMs > 0)
                        {
                            // A minimum-display timer indicator, NOT a fabricated WebView2 download percentage.
                            double fraction = Math.Min(_startupReady ? 1.0 : 0.95,
                                elapsed / Math.Max(1, GeneratedAppManifest.SplashMinDurationMs));
                            g.FillRectangle(_progressBrush, x, y, w * (float)fraction, h);
                        }
                        else
                        {
                            float segment = w * 0.26f;
                            float offset = (float)((Math.Sin(elapsed / 320.0) + 1.0) / 2.0) * (w - segment);
                            g.FillRectangle(_progressBrush, x + offset, y, segment, h);
                        }
                    }
                }
                if (GeneratedAppManifest.SplashVersionEnabled)
                {
                    // Right/bottom anchored in SOURCE-image coordinates, before the shared scaling pass.
                    string versionText = StartupPresentation.FormatSplashVersion(GeneratedAppManifest.AppVersion);
                    RectangleF bounds = StartupPresentation.VersionBounds(_baseImage.Size,
                        GeneratedAppManifest.SplashVersionRightMargin, GeneratedAppManifest.SplashVersionBottomMargin);
                    using (StringFormat format = (StringFormat)StringFormat.GenericTypographic.Clone())
                    {
                        format.Alignment = StringAlignment.Far;
                        format.LineAlignment = StringAlignment.Far;
                        format.FormatFlags |= StringFormatFlags.NoWrap;
                        RectangleF shadow = bounds;
                        shadow.Offset(1f, 1f);
                        g.DrawString(versionText, _versionFont, _shadowBrush, shadow, format);
                        g.DrawString(versionText, _versionFont, _versionBrush, bounds, format);
                    }
                }
                if (!string.IsNullOrEmpty(_baseText))
                {
                    string text = _baseText + new string('.', dots);
                    float x = GeneratedAppManifest.SplashTextX + GeneratedAppManifest.SplashTextOffsetX;
                    float y = GeneratedAppManifest.SplashTextY + GeneratedAppManifest.SplashTextOffsetY;
                    using (StringFormat format = (StringFormat)StringFormat.GenericTypographic.Clone())
                    {
                        format.FormatFlags |= StringFormatFlags.NoWrap;
                        g.DrawString(text, _textFont, _shadowBrush, x + 1f, y + 1f, format);
                        g.DrawString(text, _textFont, _textBrush, x, y, format);
                    }
                }
            }
            using (Graphics g = Graphics.FromImage(_frameBitmap))
            {
                g.Clear(Color.Transparent);
                g.CompositingMode = CompositingMode.SourceCopy;
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                using (var attributes = new ImageAttributes())
                {
                    attributes.SetWrapMode(WrapMode.TileFlipXY);
                    g.DrawImage(_designFrame, new Rectangle(0, 0, _frameBitmap.Width, _frameBitmap.Height),
                        0, 0, _designFrame.Width, _designFrame.Height, GraphicsUnit.Pixel, attributes);
                }
            }
            if (_layeredSupported)
            {
                IntPtr screenDc = GetDC(IntPtr.Zero);
                IntPtr memDc = CreateCompatibleDC(screenDc);
                IntPtr hBitmap = IntPtr.Zero;
                IntPtr oldBitmap = IntPtr.Zero;

                try
                {
                    hBitmap = _frameBitmap.GetHbitmap(Color.FromArgb(0));
                    oldBitmap = SelectObject(memDc, hBitmap);

                    var size = new Win32Size(_frameBitmap.Width, _frameBitmap.Height);
                    var pointSource = new Win32Point(0, 0);
                    var topPos = new Win32Point(Left, Top);
                    var blend = new BLENDFUNCTION
                    {
                        BlendOp = AC_SRC_OVER,
                        BlendFlags = 0,
                        SourceConstantAlpha = _fadeAlpha,
                        AlphaFormat = AC_SRC_ALPHA
                    };

                    if (!UpdateLayeredWindow(Handle, screenDc, ref topPos, ref size, memDc, ref pointSource, 0, ref blend, ULW_ALPHA))
                    {
                        _layeredSupported = false;
                        Invalidate();
                    }
                }
                catch
                {
                    _layeredSupported = false;
                    Invalidate();
                }
                finally
                {
                    if (oldBitmap != IntPtr.Zero) SelectObject(memDc, oldBitmap);
                    if (hBitmap != IntPtr.Zero) DeleteObject(hBitmap);
                    if (memDc != IntPtr.Zero) DeleteDC(memDc);
                    if (screenDc != IntPtr.Zero) ReleaseDC(IntPtr.Zero, screenDc);
                }
            }
            else
            {
                Invalidate();
            }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            if (!_layeredSupported && _frameBitmap != null) e.Graphics.DrawImageUnscaled(_frameBitmap, 0, 0);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _clock.Stop();
                if (_animTimer != null) { _animTimer.Stop(); _animTimer.Dispose(); _animTimer = null; }
                if (_baseImage != null) { _baseImage.Dispose(); _baseImage = null; }
                if (_designFrame != null) { _designFrame.Dispose(); _designFrame = null; }
                if (_frameBitmap != null) { _frameBitmap.Dispose(); _frameBitmap = null; }
                if (_textFont != null) { _textFont.Dispose(); _textFont = null; }
                if (_versionFont != null) { _versionFont.Dispose(); _versionFont = null; }
                if (_versionBrush != null) { _versionBrush.Dispose(); _versionBrush = null; }
                if (_textBrush != null) { _textBrush.Dispose(); _textBrush = null; }
                if (_shadowBrush != null) { _shadowBrush.Dispose(); _shadowBrush = null; }
                if (_progressBrush != null) { _progressBrush.Dispose(); _progressBrush = null; }
                if (_trackBrush != null) { _trackBrush.Dispose(); _trackBrush = null; }
            }
            base.Dispose(disposing);
        }
    }
}
