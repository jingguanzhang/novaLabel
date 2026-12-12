using System;
using System.Drawing;

namespace WebView2FastTemplate
{
    // Pure helpers: shared by production code and tests, no Win32/WebView2 dependencies.
    internal static class StartupPresentation
    {
        // Ease in/out based on elapsed wall-clock time, never timer tick counts.
        internal static double FadeProgress(double elapsedMs, int durationMs)
        {
            if (durationMs <= 0) return 1.0;
            double t = Math.Max(0.0, Math.Min(1.0, elapsedMs / durationMs));
            return t * t * (3.0 - 2.0 * t);
        }

        internal static string FormatSplashVersion(string value)
        {
            Version version;
            if (!Version.TryParse(value, out version)) return "V 0.0.0";
            return string.Format(System.Globalization.CultureInfo.InvariantCulture,
                "V {0}.{1}.{2}", version.Major, version.Minor, Math.Max(0, version.Build));
        }

        internal static RectangleF VersionBounds(Size image, int rightMargin, int bottomMargin)
        {
            return new RectangleF(0, 0,
                Math.Max(1, image.Width - Math.Min(image.Width, Math.Max(0, rightMargin))),
                Math.Max(1, image.Height - Math.Min(image.Height, Math.Max(0, bottomMargin))));
        }

        internal static int RemainingDelay(int minimumMs, long elapsedMs)
        {
            if (minimumMs <= 0 || elapsedMs >= minimumMs) return 0;
            return (int)(minimumMs - Math.Max(0L, elapsedMs));
        }

        internal static Size GetSplashSize(Size image, Size workArea, float dpi)
        {
            if (image.Width <= 0 || image.Height <= 0) throw new ArgumentOutOfRangeException("image");
            double scale = Math.Max(0.5, dpi / 96.0);
            // Fit into 90% of the current monitor's work area at high DPI / low resolution.
            scale = Math.Min(scale, Math.Min(Math.Max(1, workArea.Width) * 0.9 / image.Width,
                                            Math.Max(1, workArea.Height) * 0.9 / image.Height));
            return new Size(Math.Max(1, (int)Math.Round(image.Width * scale)),
                            Math.Max(1, (int)Math.Round(image.Height * scale)));
        }
    }
}
