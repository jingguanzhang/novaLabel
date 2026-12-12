using System;
using System.IO;
using System.IO.Pipes;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Threading;

namespace WebView2FastTemplate
{
    // Same-user, bounded single-instance command handoff. No application extension
    // is hardcoded: the loaded page decides which formats to accept.
    internal sealed class FileLaunchChannel : IDisposable
    {
        private readonly string name;
        private readonly Action<string[]> receive;
        private volatile bool stopped;
        private NamedPipeServerStream server;
        internal static string Name(string package)
        {
            return "wvfiles-"+FileDocumentStore.Hash(Encoding.UTF8.GetBytes(package+"|"+WindowsIdentity.GetCurrent().User.Value+"|"+System.Diagnostics.Process.GetCurrentProcess().SessionId)).Substring(0,32);
        }
        internal FileLaunchChannel(string name,Action<string[]> receive)
        {
            this.name=name;this.receive=receive;
            var thread=new Thread(Listen){IsBackground=true,Name="File launch channel"};thread.Start();
        }
        private void Listen()
        {
            while(!stopped)
            {
                try
                {
                    var security=new PipeSecurity();security.SetAccessRuleProtection(true,false);
                    security.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User,PipeAccessRights.FullControl,AccessControlType.Allow));
                    using(var pipe=new NamedPipeServerStream(name,PipeDirection.InOut,1,PipeTransmissionMode.Byte,PipeOptions.Asynchronous,4096,4096,security))
                    {
                        server=pipe;if(stopped)return;pipe.WaitForConnection();
                        // A stalled client must not monopolize this single-instance channel.
                        using(var deadline=new Timer(s=>{try{pipe.Dispose();}catch{}},null,5000,Timeout.Infinite))
                        using(var reader=new BinaryReader(pipe,Encoding.UTF8,true))
                        using(var writer=new BinaryWriter(pipe,Encoding.UTF8,true))
                        {
                            int count=reader.ReadInt32();if(count<0||count>131072)throw new InvalidDataException();
                            byte[] bytes=reader.ReadBytes(count);if(bytes.Length!=count)throw new EndOfStreamException();
                            string[] paths=BridgeJson.Deserialize<string[]>(Encoding.UTF8.GetString(bytes));
                            if(paths==null||paths.Length>32)throw new InvalidDataException();
                            receive(paths);writer.Write(true);writer.Flush();
                        }
                    }
                }
                catch { if(!stopped)Thread.Sleep(100); }
                finally {server=null;}
            }
        }
        internal static bool Send(string name,string[] paths)
        {
            try
            {
                using(var pipe=new NamedPipeClientStream(".",name,PipeDirection.InOut,PipeOptions.Asynchronous))
                {
                    pipe.Connect(7000);
                    using(var deadline=new Timer(s=>{try{pipe.Dispose();}catch{}},null,7000,Timeout.Infinite))
                    using(var writer=new BinaryWriter(pipe,Encoding.UTF8,true))
                    using(var reader=new BinaryReader(pipe,Encoding.UTF8,true))
                    {
                        byte[] data=Encoding.UTF8.GetBytes(BridgeJson.Serialize(paths));if(data.Length>131072)return false;
                        writer.Write(data.Length);writer.Write(data);writer.Flush();return reader.ReadBoolean();
                    }
                }
            }
            catch{return false;}
        }
        public void Dispose(){stopped=true;try{if(server!=null)server.Dispose();}catch{}}
    }
}
