using System;

namespace WebView2FastTemplate
{
    internal struct EmbeddedResourceSlice
    {
        internal readonly long Offset;
        internal readonly long Length;
        internal readonly string MimeType;
        internal readonly string Headers;

        internal EmbeddedResourceSlice(long offset, long length, string mimeType, string headers)
        {
            Offset = offset;
            Length = length;
            MimeType = mimeType;
            Headers = headers;
        }
    }
}
