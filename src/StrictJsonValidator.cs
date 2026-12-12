using System;
using System.IO;

namespace WebView2FastTemplate
{
    // DataContractJsonSerializer accepts some non-JSON extensions (trailing
    // commas, extra roots, leading-zero numbers). Validate standard JSON first.
    internal sealed class StrictJsonValidator
    {
        private readonly string text;
        private int position;
        private StrictJsonValidator(string value) { text = value; }
        internal static void Validate(string value)
        {
            var parser = new StrictJsonValidator(value);
            parser.Value(0);
            parser.White();
            if (parser.position != value.Length) parser.Fail("unexpected trailing content");
        }
        private void Fail(string message)
        { throw new InvalidDataException("Invalid JSON at offset " + position + ": " + message); }
        private void White()
        { while (position < text.Length && (text[position] == ' ' || text[position] == '\t' || text[position] == '\r' || text[position] == '\n')) position++; }
        private bool Eat(char c)
        { White(); if (position < text.Length && text[position] == c) { position++; return true; } return false; }
        private void Need(char c)
        { if (!Eat(c)) Fail("expected '" + c + "'"); }
        private void Value(int depth)
        {
            if (depth > 64) Fail("nesting too deep");
            White();
            if (position >= text.Length) { Fail("expected a value"); return; }
            char c = text[position];
            if (c == '{') { Object(depth + 1); return; }
            if (c == '[') { Array(depth + 1); return; }
            if (c == '"') { String(); return; }
            if (c == 't') { Keyword("true"); return; }
            if (c == 'f') { Keyword("false"); return; }
            if (c == 'n') { Keyword("null"); return; }
            if (c == '-' || (c >= '0' && c <= '9')) { Number(); return; }
            Fail("unexpected character");
        }
        private void Object(int depth)
        {
            Need('{');
            if (Eat('}')) return;
            do
            {
                White(); if (position >= text.Length || text[position] != '"') Fail("object key must be a string");
                String(); Need(':'); Value(depth);
                if (Eat('}')) return;
                Need(',');
            } while (true);
        }
        private void Array(int depth)
        {
            Need('[');
            if (Eat(']')) return;
            do
            {
                Value(depth);
                if (Eat(']')) return;
                Need(',');
            } while (true);
        }
        private void String()
        {
            Need('"');
            while (position < text.Length)
            {
                char c = text[position++];
                if (c == '"') return;
                if (c < 0x20) Fail("control character in string");
                if (c != '\\') continue;
                if (position >= text.Length) Fail("incomplete escape");
                char escaped = text[position++];
                if (escaped == 'u')
                {
                    for (int i = 0; i < 4; i++)
                    {
                        if (position >= text.Length || !Uri.IsHexDigit(text[position++])) Fail("invalid Unicode escape");
                    }
                }
                else if ("\"\\/bfnrt".IndexOf(escaped) < 0) Fail("invalid string escape");
            }
            Fail("unterminated string");
        }
        private void Keyword(string keyword)
        {
            if (position + keyword.Length > text.Length || string.CompareOrdinal(text, position, keyword, 0, keyword.Length) != 0)
                Fail("invalid literal");
            position += keyword.Length;
        }
        private void Number()
        {
            if (text[position] == '-') position++;
            if (position >= text.Length) Fail("incomplete number");
            if (text[position] == '0') position++;
            else
            {
                if (text[position] < '1' || text[position] > '9') Fail("invalid number");
                while (position < text.Length && text[position] >= '0' && text[position] <= '9') position++;
            }
            if (position < text.Length && text[position] == '.')
            {
                position++;
                Digits();
            }
            if (position < text.Length && (text[position] == 'e' || text[position] == 'E'))
            {
                position++;
                if (position < text.Length && (text[position] == '+' || text[position] == '-')) position++;
                Digits();
            }
        }
        private void Digits()
        {
            int start = position;
            while (position < text.Length && text[position] >= '0' && text[position] <= '9') position++;
            if (start == position) Fail("expected digits");
        }
    }

}
