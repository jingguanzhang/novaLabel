using System;
using System.IO;
using System.Text;
using System.Runtime.Serialization.Json;
using System.Runtime.InteropServices;
using System.Runtime.Serialization;
using System.Windows.Forms;

namespace WebView2FastTemplate
{
    // Single declaration of the shared main/child COM surface. Implementation
    // classes retain AutoDual for backwards-compatible JavaScript member names.
    [ComVisible(false)]
    public interface IHostBridge
    {
        string Minimize(); string Maximize(); string Restore(); string ToggleMaximize();
        void Close(); void DragWindow(); void ResizeWindow(string direction);
        string ToggleFullscreen(); void SetTitle(string title); void SetSize(int width,int height);
        void CenterWindow(); bool SetTopMost(bool topMost); string GetWindowState();
        bool IsSystemTaskbarVisible(); void OpenDevTools(); string GetWindowInfo();
        string GetHostVersion(); string GetFileApiVersion();
        string OpenWindow(string optionsJson); string CloseWindow(string id);
        string HideWindow(string id, string token); string FocusWindow(string id); string ListWindows();
        string PostToWindow(string id,string payloadJson); string PostToOpener(string payloadJson);
        string GetVoices(); string GetTtsVoices(); string RefreshVoices();
        string SynthesizeSpeech(string requestJson);
        string TextToSpeech(string text,string voice,double speed);
        string PreviewVoice(string voice,double speed,string sampleText);
    }
    // Canonical operation names for asynchronous RPC services.
    internal static class HostOperations
    {
        internal const string ClipboardReadText = "clipboard.readText";
        internal const string ClipboardWriteText = "clipboard.writeText";
        internal const string Message = "dialogs.message";
        internal const string Confirm = "dialogs.confirm";
        internal const string OpenExternal = "app.openExternal";
        internal const string UpdatesCheck = "updates.check";
        internal const string ExternalGetDirs = "external.getDirs";
        internal const string ExternalListFiles = "external.listFiles";
        internal const string ExternalExists = "external.exists";
        internal const string GetVoices = "speech.getVoices";
        internal const string RefreshVoices = "speech.refreshVoices";
        internal const string Synthesize = "speech.synthesize";
        internal const string Preview = "speech.preview";
        internal const string PrinterList = "printer.list";
        internal const string PrinterLanguages = "printer.languages";
        internal const string PrinterPrint = "printer.print";
        internal const string PrinterPrintRaw = "printer.printRaw";
        internal const string PrinterTestPage = "printer.testPage";
        internal const string PrinterPreview = "printer.preview";
        internal const string PrinterShowProperties = "printer.showProperties";
        internal const string FontsList = "fonts.list";
        internal const string FontsGetData = "fonts.getData";
        internal const string MediaPickFile = "media.pickFile";
        internal const string MediaPickFolder = "media.pickFolder";
        internal const string MediaResolve = "media.resolve";
        internal const string MediaResolveBatch = "media.resolveBatch";
        internal const string MediaClearCache = "media.clearCache";
        internal const string TableRead = "table.read";
        internal const string TablePick = "table.pick";
        internal const string TableWrite = "table.write";
        internal const string TableStat = "table.stat";
        internal const string PdfBegin = "pdf.begin";
        internal const string PdfAppend = "pdf.append";
        internal const string PdfFinish = "pdf.finish";
        internal const string PdfAbort = "pdf.abort";
        internal const string PdfPickPath = "pdf.pickPath";
    }
    internal static class FileOperations
    {
        internal const string Ready = "ready";
        internal const string Open = "open";
        internal const string Read = "read";
        internal const string Save = "save";
        internal const string Rename = "rename";
        internal const string CloseGuard = "closeGuard";
        internal const string CloseAck = "closeAck";
        internal const string CloseComplete = "closeComplete";
    }
    internal static class BridgeJson
    {
        internal static string Serialize<T>(T value)
        {
            using(var stream=new MemoryStream())
            { new DataContractJsonSerializer(typeof(T)).WriteObject(stream,value); return Encoding.UTF8.GetString(stream.ToArray()); }
        }
        internal static T Deserialize<T>(string json)
        {
            using(var stream=new MemoryStream(Encoding.UTF8.GetBytes(json)))
                return (T)new DataContractJsonSerializer(typeof(T)).ReadObject(stream);
        }
    }
    internal static class BridgeContract
    {
        internal static string WindowInfo(Form form,string state,bool resizable)
        {
            return "{\"state\":\""+HostJson.Escape(state)+"\",\"frameless\":"+
                (form.FormBorderStyle==FormBorderStyle.None?"true":"false")+
                ",\"resizable\":"+(resizable?"true":"false")+
                ",\"maximizable\":"+(form.MaximizeBox?"true":"false")+
                ",\"minimizable\":"+(form.MinimizeBox?"true":"false")+"}";
        }
    }
#pragma warning disable 0649
    [DataContract] internal sealed class HostRequest
    {
        [DataMember] public string action;
        [DataMember] public string requestId;
        [DataMember] public string op;
        [DataMember] public string text;
        [DataMember] public string title;
        [DataMember] public string url;
        [DataMember] public string dir;
        [DataMember] public string path;
        [DataMember] public bool? recursive;
        [DataMember] public string[] extensions;
        [DataMember] public string voice;
        [DataMember] public double speed;
    }
#pragma warning restore 0649
    [DataContract] internal sealed class HostReply
    {
        [DataMember] public string type="host_response";
        [DataMember] public string requestId;
        [DataMember] public bool ok=true;
        [DataMember] public string error;
        // JSON-encoded result: one stable typed envelope, any JSON value inside.
        [DataMember] public string resultJson;
    }
    // Fields are assigned by DataContractJsonSerializer.
#pragma warning disable 0649
    [DataContract] internal sealed class FileHostRequest
    {
        [DataMember] public string action;
        [DataMember] public string requestId;
        [DataMember] public string op;
        [DataMember] public string path;
        [DataMember] public string content;
        [DataMember] public string encoding;
        [DataMember] public string format;
        [DataMember] public string filter;
        [DataMember] public string suggestedName;
        [DataMember] public string revision;
        [DataMember] public bool saveAs;
        [DataMember] public bool enabled;
        [DataMember] public bool allow;
        [DataMember] public string closeId;
        [DataMember] public string uploadToken;
        [DataMember] public string newName;
    }
#pragma warning restore 0649
    [DataContract] internal sealed class FileHostReply
    {
        [DataMember] public string type = "files_response";
        [DataMember] public string requestId;
        [DataMember] public bool ok = true;
        [DataMember] public bool cancelled;
        [DataMember] public string error;
        [DataMember(EmitDefaultValue = false)] public string errorCode;
        [DataMember] public string path;
        [DataMember] public string name;
        [DataMember] public string revision;
        [DataMember] public long bytes;
        [DataMember] public string modifiedUtc;
        [DataMember] public string content;
        [DataMember(EmitDefaultValue = false)] public string blobUrl;
        [DataMember] public string[] paths;
        [DataMember] public string closeId;
    }
}
