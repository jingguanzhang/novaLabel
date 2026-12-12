using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace WebView2FastTemplate
{
    internal sealed class FileHostService
    {
        private const string BinaryRoutePrefix = "/__host_file/";
        private const string BinaryReadPrefix = "/__host_file/read/";
        private const string BinaryUploadPath = "/__host_file/upload";
        private static readonly TimeSpan BlobTtl = TimeSpan.FromMinutes(10);
        private sealed class BlobEntry { internal byte[] Data; internal DateTime CreatedUtc; }
        private static readonly object BlobLock = new object();
        private static readonly Dictionary<string, BlobEntry> ReadBlobs = new Dictionary<string, BlobEntry>(StringComparer.Ordinal);
        private static readonly Dictionary<string, BlobEntry> UploadBlobs = new Dictionary<string, BlobEntry>(StringComparer.Ordinal);

        private static void SweepExpiredLocked(Dictionary<string, BlobEntry> map)
        {
            if (map.Count == 0) return;
            DateTime cutoff = DateTime.UtcNow - BlobTtl;
            List<string> stale = null;
            foreach (var kv in map)
            {
                if (kv.Value.CreatedUtc < cutoff)
                {
                    if (stale == null) stale = new List<string>();
                    stale.Add(kv.Key);
                }
            }
            if (stale != null) foreach (string k in stale) map.Remove(k);
        }

        private static string RegisterReadBlob(byte[] data)
        {
            string token = Guid.NewGuid().ToString("N");
            lock (BlobLock)
            {
                SweepExpiredLocked(ReadBlobs);
                ReadBlobs[token] = new BlobEntry { Data = data ?? new byte[0], CreatedUtc = DateTime.UtcNow };
            }
            return "https://" + GeneratedAppManifest.VirtualHost + BinaryReadPrefix + token;
        }

        private static byte[] TakeReadBlob(string token)
        {
            if (string.IsNullOrEmpty(token)) return null;
            lock (BlobLock)
            {
                SweepExpiredLocked(ReadBlobs);
                BlobEntry entry;
                if (!ReadBlobs.TryGetValue(token, out entry)) return null;
                ReadBlobs.Remove(token);
                return entry.Data;
            }
        }

        private static string RegisterUploadBlob(byte[] data)
        {
            string token = Guid.NewGuid().ToString("N");
            lock (BlobLock)
            {
                SweepExpiredLocked(UploadBlobs);
                UploadBlobs[token] = new BlobEntry { Data = data ?? new byte[0], CreatedUtc = DateTime.UtcNow };
            }
            return token;
        }

        private static byte[] TakeUploadBlob(string token)
        {
            if (string.IsNullOrEmpty(token)) return null;
            lock (BlobLock)
            {
                SweepExpiredLocked(UploadBlobs);
                BlobEntry entry;
                if (!UploadBlobs.TryGetValue(token, out entry)) return null;
                UploadBlobs.Remove(token);
                return entry.Data;
            }
        }

        private static void DiscardUploadBlob(string token)
        {
            if (string.IsNullOrEmpty(token)) return;
            lock (BlobLock) { UploadBlobs.Remove(token); }
        }

        internal static bool TryServe(CoreWebView2 core, CoreWebView2WebResourceRequestedEventArgs e, string method)
        {
            if (core == null || e == null || e.Request == null || string.IsNullOrEmpty(e.Request.Uri)) return false;
            Uri reqUri;
            if (!Uri.TryCreate(e.Request.Uri, UriKind.Absolute, out reqUri)) return false;
            string absPath = reqUri.AbsolutePath;
            if (!absPath.StartsWith(BinaryRoutePrefix, StringComparison.OrdinalIgnoreCase)) return false;

            if (!HostSecurity.IsTrusted(core.Source))
            {
                e.Response = core.Environment.CreateWebResourceResponse(
                    Stream.Null, 403, "Forbidden", "Content-Type: text/plain; charset=utf-8\r\nCache-Control: no-store");
                return true;
            }

            if (absPath.StartsWith(BinaryReadPrefix, StringComparison.OrdinalIgnoreCase) &&
                string.Equals(method, "GET", StringComparison.OrdinalIgnoreCase))
            {
                string token = absPath.Substring(BinaryReadPrefix.Length).Trim('/');
                byte[] data = TakeReadBlob(token);
                if (data == null)
                {
                    e.Response = core.Environment.CreateWebResourceResponse(
                        Stream.Null, 404, "Not Found", "Content-Type: text/plain; charset=utf-8\r\nCache-Control: no-store");
                    return true;
                }
                e.Response = core.Environment.CreateWebResourceResponse(
                    new MemoryStream(data, false),
                    200,
                    "OK",
                    "Content-Type: application/octet-stream\r\nCache-Control: no-store\r\nContent-Length: " + data.Length);
                return true;
            }

            if (string.Equals(absPath, BinaryUploadPath, StringComparison.OrdinalIgnoreCase) &&
                string.Equals(method, "POST", StringComparison.OrdinalIgnoreCase))
            {
                try
                {
                    byte[] data;
                    Stream body = e.Request.Content;
                    if (body == null)
                    {
                        data = new byte[0];
                    }
                    else
                    {
                        using (var ms = new MemoryStream())
                        {
                            body.CopyTo(ms);
                            data = ms.ToArray();
                        }
                    }
                    string token = RegisterUploadBlob(data);
                    byte[] respBytes = Encoding.UTF8.GetBytes("{\"ok\":true,\"uploadToken\":\"" + token + "\",\"bytes\":" + data.Length + "}");
                    e.Response = core.Environment.CreateWebResourceResponse(
                        new MemoryStream(respBytes, false),
                        200,
                        "OK",
                        "Content-Type: application/json; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: " + respBytes.Length);
                }
                catch (Exception ex)
                {
                    byte[] errBytes = Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"" + HostJson.Escape(ex.Message) + "\"}");
                    e.Response = core.Environment.CreateWebResourceResponse(
                        new MemoryStream(errBytes, false),
                        500,
                        "Internal Server Error",
                        "Content-Type: application/json; charset=utf-8\r\nCache-Control: no-store");
                }
                return true;
            }

            e.Response = core.Environment.CreateWebResourceResponse(
                Stream.Null, 405, "Method Not Allowed", "Content-Type: text/plain; charset=utf-8\r\nCache-Control: no-store");
            return true;
        }

        private readonly Form owner;
        private readonly Action<string> post;
        private readonly Func<string> currentSource;
        private readonly HashSet<string> writable = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        private readonly Queue<string> pendingPaths = new Queue<string>();
        private bool ready, busy, guardEnabled, closeAllowed;
        private string closeId;
        private int navigationEpoch;
        private Timer closeTimer;
        internal FileHostService(Form owner, Action<string> post, Func<string> currentSource)
        {
            this.owner = owner; this.post = post; this.currentSource = currentSource;
            owner.AllowDrop = true;
            owner.DragEnter += (s,e) => { if (e.Data.GetDataPresent(DataFormats.FileDrop)) e.Effect = DragDropEffects.Copy; };
            owner.DragDrop += (s,e) => { var paths=e.Data.GetData(DataFormats.FileDrop) as string[]; if(paths!=null) QueueOpen(paths); };
            owner.FormClosing += OnClosing;
            owner.FormClosed += (s,e) => { if(closeTimer!=null) closeTimer.Dispose(); };
        }
        internal void Attach(CoreWebView2 core)
        {
            core.NavigationStarting += (s,e) => { ready=false;navigationEpoch++;closeId=null;closeAllowed=false;if(closeTimer!=null)closeTimer.Stop(); };
            // A committed external document has no injected close callback.
            // Do not reset here when a navigation was cancelled and the old trusted page remains.
            core.NavigationCompleted += (s,e) => { if(!Trusted(core.Source)) { guardEnabled=false;closeId=null;if(closeTimer!=null)closeTimer.Stop(); } };
        }
        private void Send(FileHostReply reply) { try { if(!owner.IsDisposed && Trusted(currentSource()))post(Json(reply)); } catch { } }
        internal bool GuardEnabled { get { return guardEnabled; } }
        internal void RevokeCloseAllowance() { closeAllowed=false; }
        internal static string Json<T>(T value)
        {
            return BridgeJson.Serialize(value);
        }
        internal static T Parse<T>(string json)
        {
            return BridgeJson.Deserialize<T>(json);
        }
        private bool Trusted(string source)
        {
            return HostSecurity.IsTrusted(source);
        }
        internal bool Handle(CoreWebView2WebMessageReceivedEventArgs e, string raw)
        {
            string action=HostJson.Action(raw);
            if(action!="files_request" && action!="files_drop")return false;
            if(!Trusted(e.Source))return true; // No arbitrary filesystem capability for remote pages.
            if(action=="files_drop")
            {
                var paths=new List<string>();
                foreach(var obj in e.AdditionalObjects) { var file=obj as CoreWebView2File; if(file!=null)paths.Add(file.Path); }
                QueueOpen(paths);return true;
            }
            // Never open a modal picker inside a WebView2 event callback.
            // Return to its message loop first (WebView2 forbids reentrancy).
            int epoch=navigationEpoch;
            owner.BeginInvoke(new Action(()=>{if(epoch==navigationEpoch && !owner.IsDisposed && Trusted(currentSource()))HandleRequest(raw);}));
            return true;
        }
        internal void QueueOpen(IEnumerable<string> paths)
        {
            if(owner.IsDisposed)return;
            if(owner.InvokeRequired){owner.BeginInvoke(new Action(()=>QueueOpen(paths)));return;}
            foreach(string path in paths.Take(32))
            {
                try { if(!string.IsNullOrWhiteSpace(path) && pendingPaths.Count<32) pendingPaths.Enqueue(Path.GetFullPath(path)); } catch { }
            }
            FlushOpen();
        }
        private void FlushOpen()
        {
            if(!ready || !Trusted(currentSource()) || pendingPaths.Count==0)return;
            Send(new FileHostReply {type="files_open",paths=pendingPaths.ToArray()});pendingPaths.Clear();
        }
        private async void HandleRequest(string raw)
        {
            FileHostRequest r=null;
            try
            {
                r=Parse<FileHostRequest>(raw);
                if(r.op==FileOperations.Ready) { ready=true;FlushOpen();Reply(r,new FileHostReply());return; }
                if(r.op==FileOperations.CloseGuard) { guardEnabled=r.enabled;Reply(r,new FileHostReply());return; }
                if(r.op==FileOperations.CloseAck) { if(r.closeId==closeId && closeTimer!=null)closeTimer.Stop();Reply(r,new FileHostReply());return; }
                if(r.op==FileOperations.CloseComplete)
                {
                    bool finish=r.closeId==closeId && closeId!=null;Reply(r,new FileHostReply());
                    if(finish){closeId=null;if(closeTimer!=null)closeTimer.Stop();if(r.allow){closeAllowed=true;owner.BeginInvoke(new Action(CloseApprovedOwner));}}return;
                }
                if(busy)throw new IOException("已有文件操作正在进行，请稍候。");
                busy=true;
                try
                {
                    if(r.op==FileOperations.Rename)
                    {
                        string oldPath=r.path;
                        if(string.IsNullOrWhiteSpace(oldPath))throw new IOException("缺少原文件路径。");
                        if(!Path.IsPathRooted(oldPath))throw new IOException("请使用完整的绝对文件路径。");
                        oldPath=Path.GetFullPath(oldPath);
                        if(!File.Exists(oldPath))throw new FileNotFoundException("原文件不存在或已被移动。",oldPath);
                        string rawNew=(r.newName??"").Trim();
                        if(string.IsNullOrWhiteSpace(rawNew))throw new IOException("文件名不能为空。");
                        if(rawNew=="." || rawNew==".." || rawNew.IndexOfAny(Path.GetInvalidFileNameChars())>=0 || rawNew.IndexOf('/')>=0 || rawNew.IndexOf('\\')>=0)
                            throw new IOException("文件名包含非法字符。");
                        string oldExt=Path.GetExtension(oldPath);
                        string newExt=Path.GetExtension(rawNew);
                        string finalName=string.IsNullOrEmpty(newExt) && !string.IsNullOrEmpty(oldExt) ? rawNew+oldExt : rawNew;
                        string dir=Path.GetDirectoryName(oldPath);
                        string targetPath=Path.GetFullPath(Path.Combine(dir??"",finalName));
                        var renameResult=await Task.Run(()=>
                        {
                            if(string.Equals(oldPath,targetPath,StringComparison.OrdinalIgnoreCase))
                            {
                                if(!string.Equals(oldPath,targetPath,StringComparison.Ordinal))
                                {
                                    string tmpPath=Path.Combine(dir??"",Guid.NewGuid().ToString("N")+".tmp_rename");
                                    File.Move(oldPath,tmpPath);
                                    File.Move(tmpPath,targetPath);
                                }
                            }
                            else
                            {
                                if(File.Exists(targetPath))throw new IOException("目标目录已存在同名文件。");
                                File.Move(oldPath,targetPath);
                            }
                            var fi=new FileInfo(targetPath);
                            return new FileHostReply {path=targetPath,name=Path.GetFileName(targetPath),bytes=fi.Exists?fi.Length:0,modifiedUtc=fi.Exists?fi.LastWriteTimeUtc.ToString("o"):null};
                        });
                        if(writable.Remove(oldPath))writable.Add(targetPath);
                        Reply(r,renameResult);
                        return;
                    }
                    if(r.op!=FileOperations.Open && r.op!=FileOperations.Read && r.op!=FileOperations.Save)throw new InvalidOperationException("未知文件操作。");
                    string path=r.path, expected=r.revision;
                    if(r.op==FileOperations.Open)
                    {
                        using(var dialog=new OpenFileDialog {Filter=Filter(r),Multiselect=false,CheckFileExists=true,RestoreDirectory=true})
                        { if(dialog.ShowDialog(owner)!=DialogResult.OK){Reply(r,new FileHostReply{cancelled=true});return;}path=dialog.FileName; }
                    }
                    if(r.op==FileOperations.Save && (r.saveAs || string.IsNullOrWhiteSpace(path)))
                    {
                        using(var dialog=new SaveFileDialog {Filter=Filter(r),FileName=Path.GetFileName(r.suggestedName??"document.bin"),AddExtension=true,DefaultExt=Path.GetExtension(r.suggestedName??"document.bin").TrimStart('.'),OverwritePrompt=true,RestoreDirectory=true})
                        {
                            if(!string.IsNullOrWhiteSpace(path))dialog.InitialDirectory=Path.GetDirectoryName(path);
                            if(dialog.ShowDialog(owner)!=DialogResult.OK){Reply(r,new FileHostReply{cancelled=true});return;}
                            path=dialog.FileName;expected=await Task.Run(()=>FileDocumentStore.Revision(path));
                        }
                        writable.Add(Path.GetFullPath(path));
                    }
                    if(string.IsNullOrWhiteSpace(path))throw new IOException("缺少文件路径。");
                    if(!Path.IsPathRooted(path))throw new IOException("请使用完整的绝对文件路径。");
                    path=Path.GetFullPath(path);
                    if(r.op==FileOperations.Save && !writable.Contains(path))throw new UnauthorizedAccessException("请先通过打开接口读取文件，或通过另存为选择目标。");
                    var result=await Task.Run(()=>
                    {
                        byte[] bytes;
                        if(r.op==FileOperations.Save)
                        {
                            if(!string.IsNullOrEmpty(r.uploadToken))
                            {
                                bytes=TakeUploadBlob(r.uploadToken);
                                if(bytes==null)throw new IOException("上传缓存已过期，请重试保存。");
                            }
                            else
                            {
                                bytes=r.encoding=="base64"?Convert.FromBase64String(r.content??""):FileDocumentStore.Utf8.GetBytes(r.content??"");
                            }
                            if(!string.IsNullOrEmpty(r.format))bytes=FileDocumentStore.Encode(bytes,r.format);
                            FileDocumentStore.AtomicWrite(path,bytes,expected);
                        }
                        else bytes=FileDocumentStore.Read(path);
                        var reply=new FileHostReply {path=path,name=Path.GetFileName(path),bytes=bytes.Length,revision=FileDocumentStore.Hash(bytes),modifiedUtc=File.GetLastWriteTimeUtc(path).ToString("o")};
                        if(r.op!=FileOperations.Save)
                        {
                            byte[] data=string.IsNullOrEmpty(r.format)?bytes:FileDocumentStore.Decode(bytes,r.format);
                            if(string.Equals(r.encoding,"binary",StringComparison.OrdinalIgnoreCase))
                            {
                                reply.blobUrl=RegisterReadBlob(data);
                            }
                            else
                            {
                                reply.content=r.encoding=="utf8"?FileDocumentStore.Utf8.GetString(data):Convert.ToBase64String(data);
                            }
                        }
                        return reply;
                    });
                    writable.Add(path);Reply(r,result);
                }
                finally
                {
                    if(r!=null && !string.IsNullOrEmpty(r.uploadToken))DiscardUploadBlob(r.uploadToken);
                    busy=false;
                }
            }
            catch(Exception ex){Reply(r,new FileHostReply{ok=false,error=ex.Message,errorCode=ClassifyFileError(ex)});}
        }
        // Machine-readable categories: callers must not infer absence from a
        // localized message, access denial, corruption, or temporary I/O failure.
        internal static string ClassifyFileError(Exception error)
        {
            if(error is FileNotFoundException)return "FILE_NOT_FOUND";
            if(error is DirectoryNotFoundException)return "DIRECTORY_NOT_FOUND";
            if(error is DriveNotFoundException)return "DRIVE_NOT_FOUND";
            if(error is UnauthorizedAccessException || error is System.Security.SecurityException)return "ACCESS_DENIED";
            if(error is InvalidDataException)return "INVALID_DATA";
            if(error is IOException)return "IO_ERROR";
            return "FILE_ERROR";
        }
        private static string Filter(FileHostRequest r){return string.IsNullOrWhiteSpace(r.filter)?"所有文件 (*.*)|*.*":r.filter;}
        private void Reply(FileHostRequest r, FileHostReply reply){reply.requestId=r==null?null:r.requestId;Send(reply);}
        private void CloseApprovedOwner()
        {
            // A child that opted into close interception must not intercept a
            // close already approved by its generic asynchronous document guard.
            var child=owner as ScriptWindowForm;
            if(child!=null)child.CloseFromHost();else owner.Close();
        }
        private void OnClosing(object sender,FormClosingEventArgs e)
        {
            if(closeAllowed || !guardEnabled)return;
            e.Cancel=true;
            if(closeId!=null)
            {
                if(MessageBox.Show(owner,"页面仍在等待确认或保存。强制退出会丢失未保存内容，仍要退出？","等待关闭",MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)==DialogResult.Yes)
                { closeAllowed=true;owner.BeginInvoke(new Action(CloseApprovedOwner)); }
                return;
            }
            closeId=Guid.NewGuid().ToString("N");
            if(closeTimer==null)
            {
                closeTimer=new Timer {Interval=8000};closeTimer.Tick+=(s,args)=>
                {
                    closeTimer.Stop();closeId=null;
                    if(MessageBox.Show(owner,"页面未响应关闭请求。退出可能丢失未保存内容，仍要退出？","关闭确认",MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)==DialogResult.Yes)
                    {closeAllowed=true;CloseApprovedOwner();}
                };
            }
            closeTimer.Start();Send(new FileHostReply{type="files_close_request",closeId=closeId});
        }
    }
}
