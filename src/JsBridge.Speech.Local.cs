using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace WebView2FastTemplate
{
    public sealed partial class JsBridge
    {
        // Cached voice catalog so repeated dropdown opens are instantaneous
        private static readonly object _voiceLock = new object();
        private static List<TtsVoiceEntry> _cachedVoices;
        private static string _cachedVoicesJson;

        internal sealed class TtsVoiceEntry
        {
            public string Id;
            public string Name;
            public string Lang;
            public string Gender;
            public bool IsNeural;
            public string Source;          // "neural", "local-sapi", "local-onecore", "local-x64"
            public string LocalTokenId;    // Registry / SAPI Token Id when backed by local OS SAPI/OneCore
            public string NeuralShortName; // e.g. "zh-CN-XiaoxiaoNeural"
        }

        private static readonly TtsVoiceEntry[] BuiltinNeuralVoices = new TtsVoiceEntry[]
        {
            // 只保留 Edge Read Aloud 当前仍会出声的音色。已下线的名字（晓墨、晓涵、云泽等）
            // 服务端会直接关闭连接并返回 "Unsupported voice"，不能再列进下拉框。
            new TtsVoiceEntry { Id = "zh-CN-XiaoxiaoNeural",         Name = "晓晓 (Xiaoxiao) · 温柔自然女声 [神经音色]",   Lang = "zh-CN", Gender = "Female", IsNeural = true, Source = "neural", NeuralShortName = "zh-CN-XiaoxiaoNeural" },
            new TtsVoiceEntry { Id = "zh-CN-XiaoyiNeural",           Name = "晓伊 (Xiaoyi) · 清脆活力女声 [神经音色]",     Lang = "zh-CN", Gender = "Female", IsNeural = true, Source = "neural", NeuralShortName = "zh-CN-XiaoyiNeural" },
            new TtsVoiceEntry { Id = "zh-CN-XiaoxuanNeural",         Name = "晓萱 (Xiaoxuan) · 自信干练女声 [神经音色]",   Lang = "zh-CN", Gender = "Female", IsNeural = true, Source = "neural", NeuralShortName = "zh-CN-XiaoxuanNeural" },
            new TtsVoiceEntry { Id = "zh-CN-YunxiNeural",            Name = "云希 (Yunxi) · 阳光清朗男声 [神经音色]",      Lang = "zh-CN", Gender = "Male",   IsNeural = true, Source = "neural", NeuralShortName = "zh-CN-YunxiNeural" },
            new TtsVoiceEntry { Id = "zh-CN-YunjianNeural",          Name = "云健 (Yunjian) · 沉稳解说男声 [神经音色]",    Lang = "zh-CN", Gender = "Male",   IsNeural = true, Source = "neural", NeuralShortName = "zh-CN-YunjianNeural" },
            new TtsVoiceEntry { Id = "zh-CN-YunyangNeural",          Name = "云扬 (Yunyang) · 专业播音男声 [神经音色]",    Lang = "zh-CN", Gender = "Male",   IsNeural = true, Source = "neural", NeuralShortName = "zh-CN-YunyangNeural" },
            new TtsVoiceEntry { Id = "zh-CN-YunxiaNeural",           Name = "云夏 (Yunxia) · 活泼少年男声 [神经音色]",     Lang = "zh-CN", Gender = "Male",   IsNeural = true, Source = "neural", NeuralShortName = "zh-CN-YunxiaNeural" },
            // 特色方言与港澳台音色
            new TtsVoiceEntry { Id = "zh-CN-liaoning-XiaobeiNeural", Name = "晓北 (Xiaobei) · 东北方言女声 [神经音色]",    Lang = "zh-CN", Gender = "Female", IsNeural = true, Source = "neural", NeuralShortName = "zh-CN-liaoning-XiaobeiNeural" },
            new TtsVoiceEntry { Id = "zh-CN-shaanxi-XiaoniNeural",   Name = "晓妮 (Xiaoni) · 陕西方言女声 [神经音色]",     Lang = "zh-CN", Gender = "Female", IsNeural = true, Source = "neural", NeuralShortName = "zh-CN-shaanxi-XiaoniNeural" },
            new TtsVoiceEntry { Id = "zh-TW-HsiaoChenNeural",        Name = "晓臻 (HsiaoChen) · 台湾自然女声 [神经音色]",   Lang = "zh-TW", Gender = "Female", IsNeural = true, Source = "neural", NeuralShortName = "zh-TW-HsiaoChenNeural" },
            new TtsVoiceEntry { Id = "zh-TW-YunJheNeural",           Name = "云哲 (YunJhe) · 台湾自然男声 [神经音色]",     Lang = "zh-TW", Gender = "Male",   IsNeural = true, Source = "neural", NeuralShortName = "zh-TW-YunJheNeural" },
            new TtsVoiceEntry { Id = "zh-TW-HsiaoYuNeural",          Name = "晓雨 (HsiaoYu) · 台湾甜美女声 [神经音色]",     Lang = "zh-TW", Gender = "Female", IsNeural = true, Source = "neural", NeuralShortName = "zh-TW-HsiaoYuNeural" },
            new TtsVoiceEntry { Id = "zh-HK-HiuGaaiNeural",          Name = "晓佳 (HiuGaai) · 粤语自然女声 [神经音色]",    Lang = "zh-HK", Gender = "Female", IsNeural = true, Source = "neural", NeuralShortName = "zh-HK-HiuGaaiNeural" },
            new TtsVoiceEntry { Id = "zh-HK-HiuMaanNeural",          Name = "晓曼 (HiuMaan) · 粤语温柔女声 [神经音色]",    Lang = "zh-HK", Gender = "Female", IsNeural = true, Source = "neural", NeuralShortName = "zh-HK-HiuMaanNeural" },
            new TtsVoiceEntry { Id = "zh-HK-WanLungNeural",          Name = "云龙 (WanLung) · 粤语自然男声 [神经音色]",    Lang = "zh-HK", Gender = "Male",   IsNeural = true, Source = "neural", NeuralShortName = "zh-HK-WanLungNeural" },
            // 常用外语音色
            new TtsVoiceEntry { Id = "en-US-AriaNeural",             Name = "Aria · 英语自然女声 [神经音色]",              Lang = "en-US", Gender = "Female", IsNeural = true, Source = "neural", NeuralShortName = "en-US-AriaNeural" },
            new TtsVoiceEntry { Id = "en-US-GuyNeural",              Name = "Guy · 英语自然男声 [神经音色]",               Lang = "en-US", Gender = "Male",   IsNeural = true, Source = "neural", NeuralShortName = "en-US-GuyNeural" },
            new TtsVoiceEntry { Id = "en-US-JennyNeural",            Name = "Jenny · 英语亲切女声 [神经音色]",             Lang = "en-US", Gender = "Female", IsNeural = true, Source = "neural", NeuralShortName = "en-US-JennyNeural" }
        };

        // =========================================================================
        // 5. 本地语音引擎核心实现（SAPI5 + OneCore + 64位桥接 + Edge/Windows 神经音色）
        // =========================================================================

        private static List<TtsVoiceEntry> DiscoverAllVoices()
        {
            List<TtsVoiceEntry> localVoices = new List<TtsVoiceEntry>();
            HashSet<string> seenIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            // 1. Enumerate in-process 32-bit SAPI5 & OneCore categories (including NaturalVoiceSAPIAdapter TokenEnums)
            string[] sapiCategories = new string[]
            {
                @"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech\Voices",
                @"HKEY_CURRENT_USER\Software\Microsoft\Speech\Voices",
                @"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech_OneCore\Voices",
                @"HKEY_CURRENT_USER\Software\Microsoft\Speech_OneCore\Voices",
                @"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech_OneCore\CortanaVoices"
            };

            for (int c = 0; c < sapiCategories.Length; c++)
            {
                TryEnumerateSapiCategoryInProc(sapiCategories[c], localVoices, seenIds);
            }

            // 2. Enumerate via .NET System.Speech.Synthesis.SpeechSynthesizer (if available in GAC)
            TryEnumerateSystemSpeechVoices(localVoices, seenIds);

            // 3. Scan 64-bit & 32-bit Windows Registry directly for any SAPI5 / OneCore voice tokens
            TryScanRegistryVoices(RegistryHive.LocalMachine, RegistryView.Registry64, @"SOFTWARE\Microsoft\Speech\Voices\Tokens", "local-x64", localVoices, seenIds);
            TryScanRegistryVoices(RegistryHive.LocalMachine, RegistryView.Registry64, @"SOFTWARE\Microsoft\Speech_OneCore\Voices\Tokens", "local-onecore", localVoices, seenIds);
            TryScanRegistryVoices(RegistryHive.LocalMachine, RegistryView.Registry32, @"SOFTWARE\Microsoft\Speech\Voices\Tokens", "local-sapi", localVoices, seenIds);
            TryScanRegistryVoices(RegistryHive.LocalMachine, RegistryView.Registry32, @"SOFTWARE\Microsoft\Speech_OneCore\Voices\Tokens", "local-onecore", localVoices, seenIds);
            TryScanRegistryVoices(RegistryHive.CurrentUser, RegistryView.Default, @"Software\Microsoft\Speech\Voices\Tokens", "local-sapi", localVoices, seenIds);
            TryScanRegistryVoices(RegistryHive.CurrentUser, RegistryView.Default, @"Software\Microsoft\Speech_OneCore\Voices\Tokens", "local-onecore", localVoices, seenIds);

            // 4. If running on 64-bit Windows, also query 64-bit SAPI (captures 64-bit-only NaturalVoiceSAPIAdapter TokenEnums)
            if (Environment.Is64BitOperatingSystem)
            {
                TryEnumerateSapi64Voices(localVoices, seenIds);
            }

            // 5. Merge built-in Neural voices (Xiaoxiao, Yunxi, Yunjian, Xiaoyi, Yunyang, etc.) + local OS voices
            //    Built-in neural voices always keep Source="neural" so they prioritize the Sec-MS-GEC v2 neural engine first,
            //    while keeping any matching LocalTokenId as an offline backup.
            List<TtsVoiceEntry> merged = new List<TtsVoiceEntry>();
            HashSet<string> matchedLocalIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            for (int i = 0; i < BuiltinNeuralVoices.Length; i++)
            {
                TtsVoiceEntry builtin = BuiltinNeuralVoices[i];
                string shortKey = ExtractNeuralPersonaKeyword(builtin.Id); // e.g. "Xiaoxiao", "Yunxi"
                TtsVoiceEntry matchedLocal = null;

                for (int j = 0; j < localVoices.Count; j++)
                {
                    TtsVoiceEntry lv = localVoices[j];
                    if (!string.IsNullOrEmpty(shortKey) &&
                        (lv.Id.IndexOf(shortKey, StringComparison.OrdinalIgnoreCase) >= 0 ||
                         lv.Name.IndexOf(shortKey, StringComparison.OrdinalIgnoreCase) >= 0))
                    {
                        matchedLocal = lv;
                        matchedLocalIds.Add(lv.Id);
                        break;
                    }
                }

                merged.Add(new TtsVoiceEntry
                {
                    Id = builtin.Id,
                    Name = builtin.Name,
                    Lang = builtin.Lang,
                    Gender = builtin.Gender,
                    IsNeural = true,
                    Source = "neural",
                    LocalTokenId = matchedLocal != null ? matchedLocal.LocalTokenId : null,
                    NeuralShortName = builtin.NeuralShortName
                });
            }

            // Add remaining local OS voices ( prioritized: Chinese Neural -> Chinese Desktop/OneCore -> Other languages )
            for (int pass = 0; pass < 3; pass++)
            {
                for (int i = 0; i < localVoices.Count; i++)
                {
                    TtsVoiceEntry lv = localVoices[i];
                    if (matchedLocalIds.Contains(lv.Id)) continue;

                    bool isZh = (lv.Lang != null && lv.Lang.StartsWith("zh", StringComparison.OrdinalIgnoreCase)) ||
                                lv.Name.IndexOf("Chinese", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                lv.Name.IndexOf("中文", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                lv.Name.IndexOf("Huihui", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                lv.Name.IndexOf("Yaoyao", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                lv.Name.IndexOf("Kangkang", StringComparison.OrdinalIgnoreCase) >= 0;

                    if (pass == 0 && !(isZh && lv.IsNeural)) continue;
                    if (pass == 1 && !(isZh && !lv.IsNeural)) continue;
                    if (pass == 2 && isZh) continue;

                    matchedLocalIds.Add(lv.Id);
                    merged.Add(lv);
                }
            }

            return merged;
        }

        private static void TryEnumerateSapiCategoryInProc(string categoryPath, List<TtsVoiceEntry> output, HashSet<string> seenIds)
        {
            try
            {
                Type catType = Type.GetTypeFromProgID("SAPI.SpObjectTokenCategory");
                if (catType == null) return;

                object category = Activator.CreateInstance(catType);
                catType.InvokeMember("SetId", BindingFlags.InvokeMethod, null, category, new object[] { categoryPath, false });
                object tokens = catType.InvokeMember("EnumerateTokens", BindingFlags.InvokeMethod, null, category, null);
                if (tokens == null) return;

                Type tokensType = tokens.GetType();
                int count = Convert.ToInt32(tokensType.InvokeMember("Count", BindingFlags.GetProperty, null, tokens, null));
                for (int i = 0; i < count; i++)
                {
                    try
                    {
                        object token = tokensType.InvokeMember("Item", BindingFlags.InvokeMethod, null, tokens, new object[] { i });
                        if (token == null) continue;
                        Type tokenType = token.GetType();

                        string tokenId = Convert.ToString(tokenType.InvokeMember("Id", BindingFlags.GetProperty, null, token, null));
                        string desc = Convert.ToString(tokenType.InvokeMember("GetDescription", BindingFlags.InvokeMethod, null, token, new object[] { 0 }));
                        string nameAttr = TryGetSapiTokenAttribute(token, tokenType, "Name");
                        string langHex = TryGetSapiTokenAttribute(token, tokenType, "Language");
                        string gender = TryGetSapiTokenAttribute(token, tokenType, "Gender");

                        string displayName = !string.IsNullOrEmpty(desc) ? desc : nameAttr;
                        if (string.IsNullOrEmpty(displayName)) continue;

                        string voiceKey = !string.IsNullOrEmpty(nameAttr) ? nameAttr : displayName;
                        if (seenIds.Contains(voiceKey) || seenIds.Contains(tokenId)) continue;
                        seenIds.Add(voiceKey);
                        if (!string.IsNullOrEmpty(tokenId)) seenIds.Add(tokenId);

                        string lang = LcidHexToLangTag(langHex, displayName);
                        bool isNeural = IsNeuralVoiceName(displayName) || IsNeuralVoiceName(tokenId);
                        string source = categoryPath.IndexOf("OneCore", StringComparison.OrdinalIgnoreCase) >= 0 ? "local-onecore" : "local-sapi";

                        output.Add(new TtsVoiceEntry
                        {
                            Id = voiceKey,
                            Name = FormatLocalVoiceDisplayName(displayName, lang, isNeural),
                            Lang = lang,
                            Gender = string.IsNullOrEmpty(gender) ? "Female" : gender,
                            IsNeural = isNeural,
                            Source = source,
                            LocalTokenId = tokenId,
                            NeuralShortName = MapToNeuralShortName(displayName, tokenId)
                        });
                    }
                    catch { }
                }
            }
            catch { }
        }

        private static string TryGetSapiTokenAttribute(object token, Type tokenType, string attrName)
        {
            try
            {
                return Convert.ToString(tokenType.InvokeMember("GetAttribute", BindingFlags.InvokeMethod, null, token, new object[] { attrName }));
            }
            catch
            {
                return null;
            }
        }

        private static void TryEnumerateSystemSpeechVoices(List<TtsVoiceEntry> output, HashSet<string> seenIds)
        {
            try
            {
                Assembly sysSpeech = Assembly.Load("System.Speech, Version=4.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35");
                if (sysSpeech == null) return;

                Type synthType = sysSpeech.GetType("System.Speech.Synthesis.SpeechSynthesizer");
                if (synthType == null) return;

                using (IDisposable synth = (IDisposable)Activator.CreateInstance(synthType))
                {
                    TryInjectOneCoreIntoSystemSpeech(sysSpeech, synth);

                    object voicesCol = synthType.InvokeMember("GetInstalledVoices", BindingFlags.InvokeMethod, null, synth, null);
                    System.Collections.IEnumerable enumerable = voicesCol as System.Collections.IEnumerable;
                    if (enumerable == null) return;

                    foreach (object installedVoice in enumerable)
                    {
                        try
                        {
                            Type ivType = installedVoice.GetType();
                            bool enabled = Convert.ToBoolean(ivType.GetProperty("Enabled").GetValue(installedVoice, null));
                            if (!enabled) continue;

                            object voiceInfo = ivType.GetProperty("VoiceInfo").GetValue(installedVoice, null);
                            if (voiceInfo == null) continue;
                            Type viType = voiceInfo.GetType();

                            string name = Convert.ToString(viType.GetProperty("Name").GetValue(voiceInfo, null));
                            string desc = Convert.ToString(viType.GetProperty("Description").GetValue(voiceInfo, null));
                            object cultureObj = viType.GetProperty("Culture").GetValue(voiceInfo, null);
                            string lang = cultureObj != null ? cultureObj.ToString() : "zh-CN";
                            object genderObj = viType.GetProperty("Gender").GetValue(voiceInfo, null);
                            string gender = genderObj != null ? genderObj.ToString() : "Female";

                            if (string.IsNullOrEmpty(name) || seenIds.Contains(name)) continue;
                            seenIds.Add(name);

                            string display = !string.IsNullOrEmpty(desc) ? desc : name;
                            bool isNeural = IsNeuralVoiceName(display) || IsNeuralVoiceName(name);

                            output.Add(new TtsVoiceEntry
                            {
                                Id = name,
                                Name = FormatLocalVoiceDisplayName(display, lang, isNeural),
                                Lang = lang,
                                Gender = gender,
                                IsNeural = isNeural,
                                Source = "local-sapi",
                                LocalTokenId = name,
                                NeuralShortName = MapToNeuralShortName(display, name)
                            });
                        }
                        catch { }
                    }
                }
            }
            catch { }
        }

        /// <summary>
        /// Injects Windows 10/11 Speech_OneCore voices into System.Speech.Synthesis.SpeechSynthesizer via reflection
        /// without requiring registry modifications or administrator privileges.
        /// </summary>
        private static void TryInjectOneCoreIntoSystemSpeech(Assembly sysSpeech, object synthesizer)
        {
            try
            {
                FieldInfo voiceSynthField = synthesizer.GetType().GetField("voiceSynthesis", BindingFlags.Instance | BindingFlags.NonPublic);
                if (voiceSynthField == null) return;
                object voiceSynth = voiceSynthField.GetValue(synthesizer);
                if (voiceSynth == null) return;

                Type otcType = sysSpeech.GetType("System.Speech.Internal.ObjectTokens.ObjectTokenCategory");
                Type viType = sysSpeech.GetType("System.Speech.Synthesis.VoiceInfo");
                Type ivType = sysSpeech.GetType("System.Speech.Synthesis.InstalledVoice");
                if (otcType == null || viType == null || ivType == null) return;

                FieldInfo installedVoicesField = voiceSynth.GetType().GetField("_installedVoices", BindingFlags.Instance | BindingFlags.NonPublic);
                if (installedVoicesField == null) return;
                System.Collections.IList installedVoices = installedVoicesField.GetValue(voiceSynth) as System.Collections.IList;
                if (installedVoices == null) return;

                MethodInfo createMethod = otcType.GetMethod("Create", BindingFlags.Static | BindingFlags.NonPublic | BindingFlags.Public, null, new Type[] { typeof(string) }, null);
                if (createMethod == null) return;

                string[] oneCorePaths = new string[]
                {
                    @"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech_OneCore\Voices",
                    @"HKEY_CURRENT_USER\Software\Microsoft\Speech_OneCore\Voices"
                };

                for (int p = 0; p < oneCorePaths.Length; p++)
                {
                    object category = createMethod.Invoke(null, new object[] { oneCorePaths[p] });
                    if (category == null) continue;
                    using (category as IDisposable)
                    {
                        MethodInfo findTokens = otcType.GetMethod("FindMatchingTokens", BindingFlags.Instance | BindingFlags.NonPublic | BindingFlags.Public);
                        if (findTokens == null) continue;
                        System.Collections.IEnumerable tokens = findTokens.Invoke(category, new object[] { null, null }) as System.Collections.IEnumerable;
                        if (tokens == null) continue;

                        foreach (object token in tokens)
                        {
                            try
                            {
                                if (token == null) continue;
                                PropertyInfo attrProp = token.GetType().GetProperty("Attributes", BindingFlags.Instance | BindingFlags.NonPublic | BindingFlags.Public);
                                if (attrProp == null || attrProp.GetValue(token, null) == null) continue;

                                ConstructorInfo viCtor = viType.GetConstructor(BindingFlags.Instance | BindingFlags.NonPublic | BindingFlags.Public, null, new Type[] { token.GetType() }, null);
                                ConstructorInfo ivCtor = ivType.GetConstructor(BindingFlags.Instance | BindingFlags.NonPublic | BindingFlags.Public, null, new Type[] { voiceSynth.GetType(), viType }, null);
                                if (viCtor == null || ivCtor == null) continue;

                                object vi = viCtor.Invoke(new object[] { token });
                                object iv = ivCtor.Invoke(new object[] { voiceSynth, vi });
                                installedVoices.Add(iv);
                            }
                            catch { }
                        }
                    }
                }
            }
            catch { }
        }

        private static void TryScanRegistryVoices(
            RegistryHive hive,
            RegistryView view,
            string subKeyPath,
            string sourceTag,
            List<TtsVoiceEntry> output,
            HashSet<string> seenIds)
        {
            try
            {
                using (RegistryKey baseKey = RegistryKey.OpenBaseKey(hive, view))
                using (RegistryKey tokensKey = baseKey.OpenSubKey(subKeyPath, false))
                {
                    if (tokensKey == null) return;
                    string[] subNames = tokensKey.GetSubKeyNames();
                    for (int i = 0; i < subNames.Length; i++)
                    {
                        try
                        {
                            using (RegistryKey tk = tokensKey.OpenSubKey(subNames[i], false))
                            {
                                if (tk == null) continue;
                                string desc = Convert.ToString(tk.GetValue(null));
                                string nameAttr = null;
                                string langHex = null;
                                string gender = null;

                                using (RegistryKey attr = tk.OpenSubKey("Attributes", false))
                                {
                                    if (attr != null)
                                    {
                                        nameAttr = Convert.ToString(attr.GetValue("Name"));
                                        langHex = Convert.ToString(attr.GetValue("Language"));
                                        gender = Convert.ToString(attr.GetValue("Gender"));
                                    }
                                }

                                string display = !string.IsNullOrEmpty(desc) ? desc : nameAttr;
                                if (string.IsNullOrEmpty(display)) continue;

                                string voiceKey = !string.IsNullOrEmpty(nameAttr) ? nameAttr : subNames[i];
                                string fullTokenPath = (hive == RegistryHive.CurrentUser ? @"HKEY_CURRENT_USER\" : @"HKEY_LOCAL_MACHINE\") + subKeyPath + @"\" + subNames[i];

                                if (seenIds.Contains(voiceKey) || seenIds.Contains(fullTokenPath)) continue;
                                seenIds.Add(voiceKey);
                                seenIds.Add(fullTokenPath);

                                string lang = LcidHexToLangTag(langHex, display);
                                bool isNeural = IsNeuralVoiceName(display) || IsNeuralVoiceName(subNames[i]);

                                output.Add(new TtsVoiceEntry
                                {
                                    Id = voiceKey,
                                    Name = FormatLocalVoiceDisplayName(display, lang, isNeural),
                                    Lang = lang,
                                    Gender = string.IsNullOrEmpty(gender) ? "Female" : gender,
                                    IsNeural = isNeural,
                                    Source = sourceTag,
                                    LocalTokenId = fullTokenPath,
                                    NeuralShortName = MapToNeuralShortName(display, voiceKey)
                                });
                            }
                        }
                        catch { }
                    }
                }
            }
            catch { }
        }

        private static void TryEnumerateSapi64Voices(List<TtsVoiceEntry> output, HashSet<string> seenIds)
        {
            try
            {
                string cscript64 = GetSysnativeCScriptPath();
                if (string.IsNullOrEmpty(cscript64) || !File.Exists(cscript64)) return;

                string scriptPath = Path.Combine(NativeLoader.AppDataRoot, "enum_voices_x64.vbs");
                string vbs =
                    "On Error Resume Next\r\n" +
                    "Dim cats(2), i, cat, tokens, t, id, desc, nameAttr, langAttr, genderAttr\r\n" +
                    "cats(0) = \"HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Speech\\Voices\"\r\n" +
                    "cats(1) = \"HKEY_CURRENT_USER\\Software\\Microsoft\\Speech\\Voices\"\r\n" +
                    "cats(2) = \"HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Speech_OneCore\\Voices\"\r\n" +
                    "For i = 0 To 2\r\n" +
                    "  Err.Clear\r\n" +
                    "  Set cat = CreateObject(\"SAPI.SpObjectTokenCategory\")\r\n" +
                    "  cat.SetId cats(i), False\r\n" +
                    "  Set tokens = cat.EnumerateTokens()\r\n" +
                    "  If Err.Number = 0 And Not (tokens Is Nothing) Then\r\n" +
                    "    For Each t In tokens\r\n" +
                    "      id = t.Id\r\n" +
                    "      desc = t.GetDescription(0)\r\n" +
                    "      nameAttr = t.GetAttribute(\"Name\")\r\n" +
                    "      langAttr = t.GetAttribute(\"Language\")\r\n" +
                    "      genderAttr = t.GetAttribute(\"Gender\")\r\n" +
                    "      WScript.StdOut.WriteLine id & \"|\" & nameAttr & \"|\" & desc & \"|\" & langAttr & \"|\" & genderAttr\r\n" +
                    "    Next\r\n" +
                    "  End If\r\n" +
                    "Next\r\n";

                File.WriteAllText(scriptPath, vbs, Encoding.ASCII);

                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = cscript64,
                    Arguments = "//NoLogo //U \"" + scriptPath + "\"",
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    StandardOutputEncoding = Encoding.Unicode
                };

                using (Process p = Process.Start(psi))
                {
                    if (p == null) return;
                    string stdout = p.StandardOutput.ReadToEnd();
                    p.WaitForExit(2500);

                    string[] lines = stdout.Split(new char[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
                    for (int i = 0; i < lines.Length; i++)
                    {
                        string[] parts = lines[i].Split('|');
                        if (parts.Length < 3) continue;
                        string tokenId = parts[0].Trim();
                        string nameAttr = parts[1].Trim();
                        string desc = parts[2].Trim();
                        string langHex = parts.Length > 3 ? parts[3].Trim() : "";
                        string gender = parts.Length > 4 ? parts[4].Trim() : "Female";

                        string display = !string.IsNullOrEmpty(desc) ? desc : nameAttr;
                        if (string.IsNullOrEmpty(display)) continue;

                        string voiceKey = !string.IsNullOrEmpty(nameAttr) ? nameAttr : display;
                        if (seenIds.Contains(voiceKey) || seenIds.Contains(tokenId)) continue;
                        seenIds.Add(voiceKey);
                        if (!string.IsNullOrEmpty(tokenId)) seenIds.Add(tokenId);

                        string lang = LcidHexToLangTag(langHex, display);
                        bool isNeural = IsNeuralVoiceName(display) || IsNeuralVoiceName(tokenId);

                        output.Add(new TtsVoiceEntry
                        {
                            Id = voiceKey,
                            Name = FormatLocalVoiceDisplayName(display, lang, isNeural),
                            Lang = lang,
                            Gender = string.IsNullOrEmpty(gender) ? "Female" : gender,
                            IsNeural = isNeural,
                            Source = "local-x64",
                            LocalTokenId = tokenId,
                            NeuralShortName = MapToNeuralShortName(display, tokenId)
                        });
                    }
                }
            }
            catch { }
        }

        private static string GetSysnativeCScriptPath()
        {
            try
            {
                string winDir = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
                if (string.IsNullOrEmpty(winDir)) winDir = @"C:\Windows";
                string sysnative = Path.Combine(winDir, @"Sysnative\cscript.exe");
                if (File.Exists(sysnative)) return sysnative;
                string sys32 = Path.Combine(winDir, @"System32\cscript.exe");
                if (File.Exists(sys32)) return sys32;
            }
            catch { }
            return null;
        }

        private static byte[] SynthesizeAudioBytes(
            string text,
            string requestedVoice,
            double speed,
            out string format,
            out int sampleRate,
            out double duration,
            out string usedEngine,
            out string usedVoice)
        {
            format = "wav";
            sampleRate = 24000;
            duration = 0.0;
            usedEngine = "neural";
            usedVoice = requestedVoice ?? "zh-CN-XiaoxiaoNeural";

            TtsVoiceEntry matchedEntry = FindVoiceEntry(requestedVoice);
            bool wantsNeural = IsNeuralVoiceName(requestedVoice) ||
                               (matchedEntry != null && (matchedEntry.IsNeural || string.Equals(matchedEntry.Source, "neural", StringComparison.OrdinalIgnoreCase)));
            string neuralShortName = matchedEntry != null && !string.IsNullOrEmpty(matchedEntry.NeuralShortName)
                ? matchedEntry.NeuralShortName
                : MapToNeuralShortName(requestedVoice, requestedVoice);

            string voiceNameQuery = matchedEntry != null && !string.IsNullOrEmpty(matchedEntry.Id)
                ? matchedEntry.Id
                : requestedVoice;
            string tokenIdQuery = matchedEntry != null && !string.IsNullOrEmpty(matchedEntry.LocalTokenId)
                ? matchedEntry.LocalTokenId
                : (!wantsNeural ? requestedVoice : ExtractNeuralPersonaKeyword(requestedVoice));

            if (wantsNeural)
            {
                // 1. Primary path for Neural voices (e.g. zh-CN-XiaoxiaoNeural, zh-CN-YunxiNeural, zh-CN-YunjianNeural):
                //    Synthesize directly with the built-in Edge Neural TTS engine (Sec-MS-GEC v2) so we always get
                //    genuine 24kHz neural audio for the exact voice instead of falling into a broken local SAPI adapter!
                string targetNeuralVoice = !string.IsNullOrEmpty(neuralShortName)
                    ? neuralShortName
                    : "zh-CN-XiaoxiaoNeural";

                byte[] neuralMp3 = TrySynthesizeEdgeNeuralTts(text, targetNeuralVoice, speed);
                if (neuralMp3 != null && neuralMp3.Length > 100)
                {
                    format = "mp3";
                    sampleRate = 24000;
                    // audio-24khz-48kbitrate-mono-mp3 is 48 kbps CBR = 6000 bytes/sec
                    duration = Math.Max(0.2, neuralMp3.Length / 6000.0);
                    usedEngine = "edge-neural";
                    usedVoice = targetNeuralVoice;
                    return neuralMp3;
                }

                // 2. If offline and a local OS neural voice token exists (e.g. NaturalVoiceSAPIAdapter), try exact local match
                if (!string.IsNullOrEmpty(tokenIdQuery))
                {
                    byte[] localNeuralWav = TrySynthesizeWithLocalOsTts(text, voiceNameQuery, tokenIdQuery, speed, true);
                    if (localNeuralWav != null && localNeuralWav.Length > 100)
                    {
                        format = "wav";
                        sampleRate = ParseWavSampleRate(localNeuralWav, 24000);
                        duration = ParseWavDuration(localNeuralWav, text, speed);
                        usedEngine = "local-neural-sapi";
                        usedVoice = voiceNameQuery;
                        return localNeuralWav;
                    }
                }
            }
            else
            {
                // 1. User explicitly selected a local OS SAPI5 / OneCore voice (e.g. Microsoft Yaoyao / Kangkang / Huihui):
                //    Must use requireExactMatch = true first so 32-bit SAPI never hijacks a 64-bit OneCore voice with Huihui fallback!
                byte[] exactLocalWav = TrySynthesizeWithLocalOsTts(text, voiceNameQuery, tokenIdQuery, speed, true);
                if (exactLocalWav != null && exactLocalWav.Length > 100)
                {
                    format = "wav";
                    sampleRate = ParseWavSampleRate(exactLocalWav, 24000);
                    duration = ParseWavDuration(exactLocalWav, text, speed);
                    usedEngine = "local-sapi";
                    usedVoice = voiceNameQuery;
                    return exactLocalWav;
                }

                // 2. If exact local voice synthesis failed, try neural synthesis if mapped
                if (!string.IsNullOrEmpty(neuralShortName))
                {
                    byte[] neuralMp3 = TrySynthesizeEdgeNeuralTts(text, neuralShortName, speed);
                    if (neuralMp3 != null && neuralMp3.Length > 100)
                    {
                        format = "mp3";
                        sampleRate = 24000;
                        duration = Math.Max(0.2, neuralMp3.Length / 6000.0);
                        usedEngine = "edge-neural";
                        usedVoice = neuralShortName;
                        return neuralMp3;
                    }
                }
            }

            // 指定音色没有合成出来时直接失败。不能再用系统默认音色顶上，否则试听和成片都会听成同一个人。
            return null;
        }

        private static string ExtractLeafTokenKey(string tokenPath)
        {
            if (string.IsNullOrEmpty(tokenPath)) return null;
            int slash = tokenPath.LastIndexOf('\\');
            if (slash >= 0 && slash + 1 < tokenPath.Length)
            {
                return tokenPath.Substring(slash + 1);
            }
            return tokenPath;
        }

        private static bool MatchesVoiceQuery(string candidateId, string candidateName, string candidateDesc, string voiceNameQuery, string tokenIdQuery)
        {
            string id = candidateId ?? "";
            string name = candidateName ?? "";
            string desc = candidateDesc ?? "";
            string leaf = ExtractLeafTokenKey(tokenIdQuery);

            if (!string.IsNullOrEmpty(tokenIdQuery))
            {
                if (id.IndexOf(tokenIdQuery, StringComparison.OrdinalIgnoreCase) >= 0 ||
                    name.IndexOf(tokenIdQuery, StringComparison.OrdinalIgnoreCase) >= 0 ||
                    desc.IndexOf(tokenIdQuery, StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    return true;
                }
            }

            if (!string.IsNullOrEmpty(leaf))
            {
                if (id.IndexOf(leaf, StringComparison.OrdinalIgnoreCase) >= 0 ||
                    name.IndexOf(leaf, StringComparison.OrdinalIgnoreCase) >= 0 ||
                    desc.IndexOf(leaf, StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    return true;
                }
            }

            if (!string.IsNullOrEmpty(voiceNameQuery))
            {
                if (id.IndexOf(voiceNameQuery, StringComparison.OrdinalIgnoreCase) >= 0 ||
                    name.IndexOf(voiceNameQuery, StringComparison.OrdinalIgnoreCase) >= 0 ||
                    desc.IndexOf(voiceNameQuery, StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    return true;
                }
            }

            return false;
        }

        private static byte[] TrySynthesizeWithLocalOsTts(string text, string voiceNameQuery, string tokenIdQuery, double speed, bool requireExactMatch)
        {
            // Step A: Try in-process 32-bit SAPI.SpVoice across all 5 Speech / Speech_OneCore / HKCU categories
            byte[] wav32 = TrySynthesizeSapiInProc(text, voiceNameQuery, tokenIdQuery, speed, requireExactMatch);
            if (wav32 != null && wav32.Length > 100)
            {
                return wav32;
            }

            // Step B: Try .NET System.Speech.Synthesis.SpeechSynthesizer (with OneCore injection)
            byte[] wavSysSpeech = TrySynthesizeSystemSpeechInProc(text, voiceNameQuery, tokenIdQuery, speed, requireExactMatch);
            if (wavSysSpeech != null && wavSysSpeech.Length > 100)
            {
                return wavSysSpeech;
            }

            // Step C: If running on 64-bit Windows, try 64-bit SAPI.SpVoice via Sysnative\cscript.exe
            // (Handles 64-bit-only NaturalVoiceSAPIAdapter & 64-bit OneCore voices seamlessly from 32-bit App.exe)
            if (Environment.Is64BitOperatingSystem)
            {
                byte[] wav64 = TrySynthesizeSapi64OutProc(text, voiceNameQuery, tokenIdQuery, speed, requireExactMatch);
                if (wav64 != null && wav64.Length > 100)
                {
                    return wav64;
                }
            }

            return null;
        }

        private static byte[] TrySynthesizeSapiInProc(string text, string voiceNameQuery, string tokenIdQuery, double speed, bool requireExactMatch)
        {
            string tempWav = null;
            try
            {
                Type voiceType = Type.GetTypeFromProgID("SAPI.SpVoice");
                Type streamType = Type.GetTypeFromProgID("SAPI.SpFileStream");
                Type formatType = Type.GetTypeFromProgID("SAPI.SpAudioFormat");
                if (voiceType == null || streamType == null) return null;

                object matchedToken = FindSapiVoiceTokenInProc(voiceNameQuery, tokenIdQuery, requireExactMatch);
                if (matchedToken == null && requireExactMatch) return null;

                object spVoice = Activator.CreateInstance(voiceType);
                if (matchedToken != null)
                {
                    voiceType.InvokeMember("Voice", BindingFlags.SetProperty, null, spVoice, new object[] { matchedToken });
                }

                int sapiRate = SpeedToSapiRate(speed);
                voiceType.InvokeMember("Rate", BindingFlags.SetProperty, null, spVoice, new object[] { sapiRate });
                voiceType.InvokeMember("Volume", BindingFlags.SetProperty, null, spVoice, new object[] { 100 });

                tempWav = Path.Combine(Path.GetTempPath(), "wv2_tts_" + Guid.NewGuid().ToString("N") + ".wav");
                object spStream = Activator.CreateInstance(streamType);

                if (formatType != null)
                {
                    try
                    {
                        object spFormat = Activator.CreateInstance(formatType);
                        // SAFT24kHz16BitMono = 24 (fallback SAFT22kHz16BitMono = 22)
                        formatType.InvokeMember("Type", BindingFlags.SetProperty, null, spFormat, new object[] { 24 });
                        streamType.InvokeMember("Format", BindingFlags.SetProperty, null, spStream, new object[] { spFormat });
                    }
                    catch { }
                }

                // SSFMCreateForWrite = 3
                streamType.InvokeMember("Open", BindingFlags.InvokeMethod, null, spStream, new object[] { tempWav, 3, false });
                try
                {
                    voiceType.InvokeMember("AudioOutputStream", BindingFlags.SetProperty, null, spVoice, new object[] { spStream });
                    voiceType.InvokeMember("Speak", BindingFlags.InvokeMethod, null, spVoice, new object[] { text, 0 });
                }
                finally
                {
                    try { streamType.InvokeMember("Close", BindingFlags.InvokeMethod, null, spStream, null); } catch { }
                }

                if (File.Exists(tempWav))
                {
                    byte[] bytes = File.ReadAllBytes(tempWav);
                    if (bytes.Length > 100) return bytes;
                }
            }
            catch { }
            finally
            {
                if (!string.IsNullOrEmpty(tempWav))
                {
                    try { File.Delete(tempWav); } catch { }
                }
            }
            return null;
        }

        private static object FindSapiVoiceTokenInProc(string voiceNameQuery, string tokenIdQuery, bool requireExactMatch)
        {
            string[] categories = new string[]
            {
                @"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech\Voices",
                @"HKEY_CURRENT_USER\Software\Microsoft\Speech\Voices",
                @"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech_OneCore\Voices",
                @"HKEY_CURRENT_USER\Software\Microsoft\Speech_OneCore\Voices",
                @"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech_OneCore\CortanaVoices"
            };

            object fallbackZhToken = null;
            object fallbackAnyToken = null;

            try
            {
                Type catType = Type.GetTypeFromProgID("SAPI.SpObjectTokenCategory");
                if (catType == null) return null;

                for (int c = 0; c < categories.Length; c++)
                {
                    try
                    {
                        object category = Activator.CreateInstance(catType);
                        catType.InvokeMember("SetId", BindingFlags.InvokeMethod, null, category, new object[] { categories[c], false });
                        object tokens = catType.InvokeMember("EnumerateTokens", BindingFlags.InvokeMethod, null, category, null);
                        if (tokens == null) continue;

                        Type tokensType = tokens.GetType();
                        int count = Convert.ToInt32(tokensType.InvokeMember("Count", BindingFlags.GetProperty, null, tokens, null));
                        for (int i = 0; i < count; i++)
                        {
                            try
                            {
                                object token = tokensType.InvokeMember("Item", BindingFlags.InvokeMethod, null, tokens, new object[] { i });
                                if (token == null) continue;
                                Type tokenType = token.GetType();

                                string id = Convert.ToString(tokenType.InvokeMember("Id", BindingFlags.GetProperty, null, token, null)) ?? "";
                                string desc = Convert.ToString(tokenType.InvokeMember("GetDescription", BindingFlags.InvokeMethod, null, token, new object[] { 0 })) ?? "";
                                string nameAttr = TryGetSapiTokenAttribute(token, tokenType, "Name") ?? "";
                                string langAttr = TryGetSapiTokenAttribute(token, tokenType, "Language") ?? "";

                                if (fallbackAnyToken == null) fallbackAnyToken = token;
                                if (fallbackZhToken == null &&
                                    (langAttr.IndexOf("804", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                     desc.IndexOf("Chinese", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                     desc.IndexOf("中文", StringComparison.OrdinalIgnoreCase) >= 0))
                                {
                                    fallbackZhToken = token;
                                }

                                if (MatchesVoiceQuery(id, nameAttr, desc, voiceNameQuery, tokenIdQuery))
                                {
                                    return token;
                                }
                            }
                            catch { }
                        }
                    }
                    catch { }
                }
            }
            catch { }

            if (requireExactMatch) return null;
            return fallbackZhToken ?? fallbackAnyToken;
        }

        private static byte[] TrySynthesizeSystemSpeechInProc(string text, string voiceNameQuery, string tokenIdQuery, double speed, bool requireExactMatch)
        {
            try
            {
                Assembly sysSpeech = Assembly.Load("System.Speech, Version=4.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35");
                if (sysSpeech == null) return null;

                Type synthType = sysSpeech.GetType("System.Speech.Synthesis.SpeechSynthesizer");
                if (synthType == null) return null;

                using (IDisposable synth = (IDisposable)Activator.CreateInstance(synthType))
                {
                    TryInjectOneCoreIntoSystemSpeech(sysSpeech, synth);

                    object voicesCol = synthType.InvokeMember("GetInstalledVoices", BindingFlags.InvokeMethod, null, synth, null);
                    System.Collections.IEnumerable enumerable = voicesCol as System.Collections.IEnumerable;
                    if (enumerable == null) return null;

                    string matchedName = null;
                    string fallbackZhName = null;
                    string fallbackAnyName = null;

                    foreach (object iv in enumerable)
                    {
                        try
                        {
                            Type ivType = iv.GetType();
                            bool enabled = Convert.ToBoolean(ivType.GetProperty("Enabled").GetValue(iv, null));
                            if (!enabled) continue;

                            object vi = ivType.GetProperty("VoiceInfo").GetValue(iv, null);
                            if (vi == null) continue;
                            Type viType = vi.GetType();

                            string id = Convert.ToString(viType.GetProperty("Id").GetValue(vi, null)) ?? "";
                            string name = Convert.ToString(viType.GetProperty("Name").GetValue(vi, null)) ?? "";
                            string desc = Convert.ToString(viType.GetProperty("Description").GetValue(vi, null)) ?? "";
                            object cultureObj = viType.GetProperty("Culture").GetValue(vi, null);
                            string lang = cultureObj != null ? cultureObj.ToString() : "";

                            if (fallbackAnyName == null) fallbackAnyName = name;
                            if (fallbackZhName == null && lang.StartsWith("zh", StringComparison.OrdinalIgnoreCase))
                            {
                                fallbackZhName = name;
                            }

                            if (MatchesVoiceQuery(id, name, desc, voiceNameQuery, tokenIdQuery))
                            {
                                matchedName = name;
                                break;
                            }
                        }
                        catch { }
                    }

                    string targetVoice = matchedName ?? (requireExactMatch ? null : (fallbackZhName ?? fallbackAnyName));
                    if (string.IsNullOrEmpty(targetVoice)) return null;

                    synthType.InvokeMember("SelectVoice", BindingFlags.InvokeMethod, null, synth, new object[] { targetVoice });
                    synthType.InvokeMember("Rate", BindingFlags.SetProperty, null, synth, new object[] { SpeedToSapiRate(speed) });
                    synthType.InvokeMember("Volume", BindingFlags.SetProperty, null, synth, new object[] { 100 });

                    using (MemoryStream ms = new MemoryStream())
                    {
                        MethodInfo setOutput = synthType.GetMethod("SetOutputToWaveStream", new Type[] { typeof(Stream) });
                        if (setOutput == null) return null;
                        setOutput.Invoke(synth, new object[] { ms });

                        MethodInfo speak = synthType.GetMethod("Speak", new Type[] { typeof(string) });
                        speak.Invoke(synth, new object[] { text });

                        MethodInfo setNull = synthType.GetMethod("SetOutputToNull", Type.EmptyTypes);
                        if (setNull != null) setNull.Invoke(synth, null);

                        byte[] wav = ms.ToArray();
                        if (wav.Length > 100) return wav;
                    }
                }
            }
            catch { }
            return null;
        }

        private static readonly object _vbsFileLock = new object();

        private static byte[] TrySynthesizeSapi64OutProc(string text, string voiceNameQuery, string tokenIdQuery, double speed, bool requireExactMatch)
        {
            string tempTxt = null;
            string tempWav = null;
            try
            {
                string cscript64 = GetSysnativeCScriptPath();
                if (string.IsNullOrEmpty(cscript64) || !File.Exists(cscript64)) return null;

                string scriptPath = Path.Combine(NativeLoader.AppDataRoot, "synth_voice_x64_v2.vbs");
                string vbs =
                    "On Error Resume Next\r\n" +
                    "Dim queryName, queryLeaf, rate, txtFile, wavFile, exact\r\n" +
                    "queryName = LCase(WScript.Arguments(0))\r\n" +
                    "queryLeaf = LCase(WScript.Arguments(1))\r\n" +
                    "rate = CInt(WScript.Arguments(2))\r\n" +
                    "txtFile = WScript.Arguments(3)\r\n" +
                    "wavFile = WScript.Arguments(4)\r\n" +
                    "exact = (WScript.Arguments(5) = \"1\")\r\n" +
                    "Dim fso, ts, text\r\n" +
                    "Set fso = CreateObject(\"Scripting.FileSystemObject\")\r\n" +
                    "Set ts = fso.OpenTextFile(txtFile, 1, False, -1)\r\n" +
                    "text = ts.ReadAll()\r\n" +
                    "ts.Close\r\n" +
                    "Dim cats(3), i, cat, tokens, t, id, desc, nameAttr, matched, zhToken, anyToken\r\n" +
                    "Set matched = Nothing : Set zhToken = Nothing : Set anyToken = Nothing\r\n" +
                    "cats(0) = \"HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Speech\\Voices\"\r\n" +
                    "cats(1) = \"HKEY_CURRENT_USER\\Software\\Microsoft\\Speech\\Voices\"\r\n" +
                    "cats(2) = \"HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Speech_OneCore\\Voices\"\r\n" +
                    "cats(3) = \"HKEY_CURRENT_USER\\Software\\Microsoft\\Speech_OneCore\\Voices\"\r\n" +
                    "For i = 0 To 3\r\n" +
                    "  Err.Clear\r\n" +
                    "  Set tokens = Nothing\r\n" +
                    "  Set cat = CreateObject(\"SAPI.SpObjectTokenCategory\")\r\n" +
                    "  cat.SetId cats(i), False\r\n" +
                    "  If Err.Number = 0 Then Set tokens = cat.EnumerateTokens()\r\n" +
                    "  If Err.Number = 0 And Not (tokens Is Nothing) Then\r\n" +
                    "    For Each t In tokens\r\n" +
                    "      id = \"\" : desc = \"\" : nameAttr = \"\"\r\n" +
                    "      id = LCase(CStr(t.Id))\r\n" +
                    "      desc = LCase(CStr(t.GetDescription(0)))\r\n" +
                    "      nameAttr = LCase(CStr(t.GetAttribute(\"Name\")))\r\n" +
                    "      Err.Clear\r\n" +
                    "      If anyToken Is Nothing Then Set anyToken = t\r\n" +
                    "      If zhToken Is Nothing And (InStr(desc, \"chinese\") > 0 Or InStr(desc, \"804\") > 0 Or InStr(id, \"zh\") > 0) Then Set zhToken = t\r\n" +
                    "      If Len(queryLeaf) > 0 And (InStr(id, queryLeaf) > 0 Or InStr(desc, queryLeaf) > 0 Or InStr(nameAttr, queryLeaf) > 0) Then\r\n" +
                    "        Set matched = t\r\n" +
                    "        Exit For\r\n" +
                    "      End If\r\n" +
                    "      If Len(queryName) > 0 And (InStr(id, queryName) > 0 Or InStr(desc, queryName) > 0 Or InStr(nameAttr, queryName) > 0) Then\r\n" +
                    "        Set matched = t\r\n" +
                    "        Exit For\r\n" +
                    "      End If\r\n" +
                    "    Next\r\n" +
                    "  End If\r\n" +
                    "  If Not (matched Is Nothing) Then Exit For\r\n" +
                    "Next\r\n" +
                    "If matched Is Nothing Then\r\n" +
                    "  If exact Then WScript.Quit 2\r\n" +
                    "  If Not (zhToken Is Nothing) Then Set matched = zhToken Else Set matched = anyToken\r\n" +
                    "End If\r\n" +
                    "If matched Is Nothing Then WScript.Quit 3\r\n" +
                    "Err.Clear\r\n" +
                    "Dim voice, stream, fmt\r\n" +
                    "Set voice = CreateObject(\"SAPI.SpVoice\")\r\n" +
                    "Set voice.Voice = matched\r\n" +
                    "voice.Rate = rate\r\n" +
                    "voice.Volume = 100\r\n" +
                    "Set stream = CreateObject(\"SAPI.SpFileStream\")\r\n" +
                    "Set fmt = CreateObject(\"SAPI.SpAudioFormat\")\r\n" +
                    "fmt.Type = 24\r\n" +
                    "Set stream.Format = fmt\r\n" +
                    "stream.Open wavFile, 3, False\r\n" +
                    "Set voice.AudioOutputStream = stream\r\n" +
                    "voice.Speak text, 0\r\n" +
                    "stream.Close\r\n";

                lock (_vbsFileLock)
                {
                    if (!File.Exists(scriptPath))
                    {
                        File.WriteAllText(scriptPath, vbs, Encoding.ASCII);
                    }
                }

                string id = Guid.NewGuid().ToString("N");
                tempTxt = Path.Combine(Path.GetTempPath(), "wv2_tts_" + id + ".txt");
                tempWav = Path.Combine(Path.GetTempPath(), "wv2_tts_" + id + ".wav");
                File.WriteAllText(tempTxt, text, Encoding.Unicode);

                string leafQuery = ExtractLeafTokenKey(tokenIdQuery) ?? "";

                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = cscript64,
                    Arguments = string.Format(
                        CultureInfo.InvariantCulture,
                        "//NoLogo \"{0}\" \"{1}\" \"{2}\" {3} \"{4}\" \"{5}\" {6}",
                        scriptPath,
                        (voiceNameQuery ?? "").Replace("\"", ""),
                        leafQuery.Replace("\"", ""),
                        SpeedToSapiRate(speed),
                        tempTxt,
                        tempWav,
                        requireExactMatch ? "1" : "0"),
                    UseShellExecute = false,
                    CreateNoWindow = true
                };

                using (Process p = Process.Start(psi))
                {
                    if (p != null)
                    {
                        p.WaitForExit(15000);
                    }
                }

                if (File.Exists(tempWav))
                {
                    byte[] bytes = File.ReadAllBytes(tempWav);
                    if (bytes.Length > 100) return bytes;
                }
            }
            catch { }
            finally
            {
                if (!string.IsNullOrEmpty(tempTxt)) { try { File.Delete(tempTxt); } catch { } }
                if (!string.IsNullOrEmpty(tempWav)) { try { File.Delete(tempWav); } catch { } }
            }
            return null;
        }

        // =========================================================================
        // 7. 音频时长解析与音色工具
        // =========================================================================

        private static int ParseWavSampleRate(byte[] wav, int defaultSr)
        {
            try
            {
                if (wav != null && wav.Length >= 44 &&
                    wav[0] == 'R' && wav[1] == 'I' && wav[2] == 'F' && wav[3] == 'F')
                {
                    int sr = BitConverter.ToInt32(wav, 24);
                    if (sr >= 8000 && sr <= 96000) return sr;
                }
            }
            catch { }
            return defaultSr;
        }

        private static double ParseWavDuration(byte[] wav, string text, double speed)
        {
            try
            {
                if (wav != null && wav.Length > 44 &&
                    wav[0] == 'R' && wav[1] == 'I' && wav[2] == 'F' && wav[3] == 'F')
                {
                    int byteRate = BitConverter.ToInt32(wav, 28);
                    if (byteRate > 0)
                    {
                        return Math.Max(0.1, (double)(wav.Length - 44) / byteRate);
                    }
                }
            }
            catch { }
            return Math.Max(0.8, (text.Length * 0.18) / Math.Max(0.5, speed));
        }

        private static int SpeedToSapiRate(double speed)
        {
            if (Math.Abs(speed - 1.0) < 0.03) return 0;
            // SAPI Rate is -10 to +10 (logarithmic, roughly 3x at +10)
            int rate = (int)Math.Round(Math.Log(Math.Max(0.5, Math.Min(2.0, speed)), 3.0) * 10.0);
            if (rate < -10) rate = -10;
            if (rate > 10) rate = 10;
            return rate;
        }

        private static TtsVoiceEntry FindVoiceEntry(string voiceIdOrName)
        {
            if (string.IsNullOrEmpty(voiceIdOrName)) return null;
            List<TtsVoiceEntry> voices;
            lock (_voiceLock)
            {
                if (_cachedVoices == null)
                {
                    _cachedVoices = DiscoverAllVoices();
                }
                voices = _cachedVoices;
            }

            for (int i = 0; i < voices.Count; i++)
            {
                TtsVoiceEntry v = voices[i];
                if (string.Equals(v.Id, voiceIdOrName, StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(v.Name, voiceIdOrName, StringComparison.OrdinalIgnoreCase))
                {
                    return v;
                }
            }

            for (int i = 0; i < voices.Count; i++)
            {
                TtsVoiceEntry v = voices[i];
                if (v.Id.IndexOf(voiceIdOrName, StringComparison.OrdinalIgnoreCase) >= 0 ||
                    v.Name.IndexOf(voiceIdOrName, StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    return v;
                }
            }
            return null;
        }

        private static bool IsNeuralVoiceName(string s)
        {
            if (string.IsNullOrEmpty(s)) return false;
            if (s.IndexOf("Neural", StringComparison.OrdinalIgnoreCase) >= 0 ||
                s.IndexOf("Natural", StringComparison.OrdinalIgnoreCase) >= 0 ||
                s.IndexOf("神经音色", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                return true;
            }
            return !string.IsNullOrEmpty(ExtractNeuralPersonaKeyword(s));
        }

        private static string ExtractNeuralPersonaKeyword(string s)
        {
            if (string.IsNullOrEmpty(s)) return null;

            Match mNeural = Regex.Match(s, @"-([A-Za-z]+)Neural\b", RegexOptions.IgnoreCase);
            if (mNeural.Success)
            {
                return mNeural.Groups[1].Value;
            }

            string[] keys = new string[]
            {
                "Xiaoxiao", "Xiaoyi", "Xiaohan", "Xiaomeng", "Xiaomo", "Xiaoqiu",
                "Xiaorui", "Xiaoshuang", "Xiaoxuan", "Xiaoyan", "Xiaoyou", "Xiaozhen",
                "Xiaochen", "Yunxi", "Yunjian", "Yunyang", "Yunxia", "Yunfeng",
                "Yunhao", "Yunze", "Yunjie", "Xiaobei", "Xiaoni", "HsiaoChen",
                "YunJhe", "HsiaoYu", "HiuGaai", "HiuMaan", "WanLung",
                "Aria", "Jenny", "Guy", "Christopher", "Sonia", "Ryan", "Nanami", "Keita", "SunHi"
            };
            for (int i = 0; i < keys.Length; i++)
            {
                if (s.IndexOf(keys[i], StringComparison.OrdinalIgnoreCase) >= 0) return keys[i];
            }
            if (s.IndexOf("晓晓", StringComparison.Ordinal) >= 0) return "Xiaoxiao";
            if (s.IndexOf("云希", StringComparison.Ordinal) >= 0) return "Yunxi";
            if (s.IndexOf("云健", StringComparison.Ordinal) >= 0) return "Yunjian";
            if (s.IndexOf("晓伊", StringComparison.Ordinal) >= 0) return "Xiaoyi";
            if (s.IndexOf("云扬", StringComparison.Ordinal) >= 0) return "Yunyang";
            if (s.IndexOf("晓涵", StringComparison.Ordinal) >= 0) return "Xiaohan";
            if (s.IndexOf("晓墨", StringComparison.Ordinal) >= 0) return "Xiaomo";
            if (s.IndexOf("晓北", StringComparison.Ordinal) >= 0) return "Xiaobei";
            if (s.IndexOf("晓妮", StringComparison.Ordinal) >= 0) return "Xiaoni";
            return null;
        }

        private static string MapToNeuralShortName(string display, string id)
        {
            string combined = ((display ?? "") + " " + (id ?? "")).Trim();
            if (string.IsNullOrEmpty(combined)) return null;

            // 1. Check exact or substring match against BuiltinNeuralVoices first
            for (int i = 0; i < BuiltinNeuralVoices.Length; i++)
            {
                if (string.Equals(BuiltinNeuralVoices[i].Id, id, StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(BuiltinNeuralVoices[i].Id, display, StringComparison.OrdinalIgnoreCase))
                {
                    return BuiltinNeuralVoices[i].NeuralShortName;
                }
            }

            // 2. If the string already contains a canonical Edge Neural Voice ID (e.g. zh-CN-XiaochenNeural, zh-CN-shaanxi-XiaoniNeural)
            Match mId = Regex.Match(combined, @"\b([a-z]{2,3}-[A-Za-z0-9-]+Neural)\b");
            if (mId.Success)
            {
                return mId.Groups[1].Value;
            }

            // 3. Match by persona keyword against BuiltinNeuralVoices
            for (int i = 0; i < BuiltinNeuralVoices.Length; i++)
            {
                string key = ExtractNeuralPersonaKeyword(BuiltinNeuralVoices[i].Id);
                if (!string.IsNullOrEmpty(key) && combined.IndexOf(key, StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    return BuiltinNeuralVoices[i].NeuralShortName;
                }
            }
            return null;
        }

        private static string LcidHexToLangTag(string langHex, string displayName)
        {
            if (!string.IsNullOrEmpty(langHex))
            {
                string h = langHex.Trim().ToLowerInvariant();
                if (h.Contains("804") || h.Contains("zh-cn")) return "zh-CN";
                if (h.Contains("404") || h.Contains("zh-tw")) return "zh-TW";
                if (h.Contains("c04") || h.Contains("zh-hk")) return "zh-HK";
                if (h.Contains("409") || h.Contains("en-us")) return "en-US";
            }
            if (!string.IsNullOrEmpty(displayName))
            {
                if (displayName.IndexOf("Chinese", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    displayName.IndexOf("中文", StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    return "zh-CN";
                }
            }
            return "en-US";
        }

        private static string FormatLocalVoiceDisplayName(string rawName, string lang, bool isNeural)
        {
            string clean = (rawName ?? "").Trim();
            if (clean.IndexOf("Huihui", StringComparison.OrdinalIgnoreCase) >= 0)
                return "慧慧 (Microsoft Huihui) · 中文女声 [系统本地]";
            if (clean.IndexOf("Yaoyao", StringComparison.OrdinalIgnoreCase) >= 0)
                return "瑶瑶 (Microsoft Yaoyao) · 中文女声 [系统本地 OneCore]";
            if (clean.IndexOf("Kangkang", StringComparison.OrdinalIgnoreCase) >= 0)
                return "康康 (Microsoft Kangkang) · 中文男声 [系统本地 OneCore]";

            string tag = isNeural ? " [系统本地神经音色]" : " [系统本地]";
            if (clean.IndexOf("[", StringComparison.Ordinal) >= 0) return clean;
            return clean + tag;
        }

        private static string BuildTtsErrorJson(string message)
        {
            return "{\"code\":500,\"message\":\"" + EscapeJsonString(message ?? "TTS error") + "\"}";
        }

        private static string EscapeJsonString(string s)
        {
            return HostJson.Escape(s);
        }

        private static string EscapeXmlText(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            return s
                .Replace("&", "&amp;")
                .Replace("<", "&lt;")
                .Replace(">", "&gt;")
                .Replace("\"", "&quot;")
                .Replace("'", "&apos;");
        }

        private static string SanitizeControlChars(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            char[] chars = s.ToCharArray();
            for (int i = 0; i < chars.Length; i++)
            {
                int c = chars[i];
                if ((c >= 0 && c <= 8) || (c >= 11 && c <= 12) || (c >= 14 && c <= 31))
                {
                    chars[i] = ' ';
                }
            }
            return new string(chars);
        }


    }
}
