/* Generic WebView2 host helper. Automatically injected into trusted app pages.
   C# host object: window.chrome.webview.hostObjects.bridge
   This page's bridge controls THIS window. Child windows created with openWindow() get their own bridge. */
(function () {
  "use strict";
  if (window.HostBridge) return;

  var listeners = { windowState: [], download: [], hostWindow: [], updateAvailable: [] };
  var lastUpdate = null;
  var hostQueue = [];
  var currentWindowState = "normal";
  var nativeChrome = { frameless:false, resizable:false };
  // The host knows only generic opt-in attributes; app-specific CSS stays in the app.
  var chromeOptions = {
    titleSelector: "[data-host-drag]",
    noDragSelector: "[data-host-no-drag], button, input, select, textarea, a, label",
    resizeEdges:true, doubleClickMaximize:true
  };
  function subscribe(list, fn) {
    if(typeof fn!=="function")throw new TypeError("Expected callback function");
    list.push(fn);
    return function(){var i=list.indexOf(fn);if(i>=0)list.splice(i,1);};
  }

  function webview() {
    return window.chrome && window.chrome.webview ? window.chrome.webview : null;
  }

  function bridge() {
    try {
      var w = webview();
      return w && w.hostObjects && w.hostObjects.bridge ? w.hostObjects.bridge : null;
    } catch(e) { return null; }
  }

  function parse(raw) {
    if (raw == null) return null;
    if (typeof raw === "object") return raw;
    try {
      return JSON.parse(raw);
    } catch (e) {
      return raw;
    }
  }

  function postWindowCommand(action, showSystemTaskbar) {
    var w = webview();
    if (!w || typeof w.postMessage !== "function") {
      return Promise.reject(new Error("JsBridge unavailable"));
    }
    w.postMessage(
      JSON.stringify({
        action: action,
        showSystemTaskbar: !!showSystemTaskbar,
      }),
    );
    return Promise.resolve();
  }

  function call(method, args) {
    var b = bridge();
    if (!b) return Promise.reject(new Error("JsBridge unavailable"));
    try {
      var result;
      args = args || [];
      if (args.length === 0) result = b[method]();
      else if (args.length === 1) result = b[method](args[0]);
      else if (args.length === 2) result = b[method](args[0], args[1]);
      else if (args.length === 3) result = b[method](args[0], args[1], args[2]);
      else return Promise.reject(new Error("JsBridge." + method + " received too many arguments"));
      return Promise.resolve(result);
    } catch (err) {
      return Promise.reject(err);
    }
  }

  function emitHost(msg) {
    var list = listeners.hostWindow;
    if (!list.length) {
      hostQueue.push(msg);
      return;
    }
    for (var i = 0; i < list.length; i++) {
      try {
        list[i](msg);
      } catch (e) {}
    }
  }

  var w = webview();
  if (w && typeof w.addEventListener === "function") {
    w.addEventListener("message", function (ev) {
      var msg = ev && ev.data;
      if (typeof msg === "string") {
        try {
          msg = JSON.parse(msg);
        } catch (e) {
          return;
        }
      }
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "windowState") {
        if (msg.state) currentWindowState = String(msg.state);
        var states = listeners.windowState;
        for (var i = 0; i < states.length; i++) {
          try {
            states[i](msg.state, msg.showSystemTaskbar);
          } catch (e) {}
        }
      } else if (msg.type === "download") {
        var downloads = listeners.download;
        for (var j = 0; j < downloads.length; j++) {
          try {
            downloads[j](msg);
          } catch (e2) {}
        }
      } else if (msg.type === "host_window") {
        emitHost(msg);
      } else if (msg.type === "app_update_available") {
        // The native host has already checked the version and HTTP(S) URL.
        lastUpdate = { currentVersion: String(msg.currentVersion || ""),
          latestVersion: String(msg.latestVersion || ""), downloadUrl: String(msg.downloadUrl || ""),
          releaseNotes: String(msg.releaseNotes || "") };
        listeners.updateAvailable.slice().forEach(function(fn){try{fn(lastUpdate);}catch(e){}});
      }
    });
  }

  var api = {
    available: function () {
      return !!bridge();
    },
    minimize: function () {
      return call("Minimize");
    },
    maximize: function (showSystemTaskbar) {
      if (showSystemTaskbar === false) return postWindowCommand("maximize", false);
      return call("Maximize");
    },
    restore: function () {
      return call("Restore");
    },
    toggleMaximize: function (showSystemTaskbar) {
      if (showSystemTaskbar === false) return postWindowCommand("toggle_maximize", false);
      return call("ToggleMaximize");
    },
    close: function () {
      return call("Close");
    },
    dragWindow: function () {
      return call("DragWindow");
    },
    resizeWindow: function (direction) {
      var wv = webview();
      if (wv && typeof wv.postMessage === "function") {
        wv.postMessage(JSON.stringify({ action: "resize", direction: String(direction || "") }));
        return Promise.resolve();
      }
      return call("ResizeWindow", [String(direction || "")]);
    },
    fullscreen: function () {
      return call("ToggleFullscreen");
    },
    setTitle: function (title) {
      return call("SetTitle", [String(title || "")]);
    },
    setSize: function (width, height) {
      return call("SetSize", [width | 0, height | 0]);
    },
    centerWindow: function () {
      return call("CenterWindow");
    },
    setTopMost: function (on) {
      return call("SetTopMost", [!!on]);
    },
    getWindowState: function () {
      return call("GetWindowState").then(function (st) {
        if (st) currentWindowState = String(st);
        return st;
      });
    },
    openDevTools: function () {
      return call("OpenDevTools");
    },
    invoke: function (name) {
      return call(name, Array.prototype.slice.call(arguments, 1));
    },

    /* Child windows. options: {
         id, url, title, width, height, minWidth, maxWidth, minHeight, maxHeight,
         x, y, modal, resizable, frameless, maximized, center, showInTaskbar,
         topMost, minimizable, maximizable, interceptClose, backgroundColor
       } Same id focuses the existing window and applies any options that were passed. */
    openWindow: function (options) {
      return call("OpenWindow", [JSON.stringify(options || {})]).then(parse);
    },
    closeWindow: function (id) {
      return call("CloseWindow", [id || ""]).then(parse);
    },
    // Accepted means the hide is queued. The matching hidden/hide-failed event
    // contains this token, allowing callers to distinguish old transitions.
    hideWindow: function (id, token) {
      return call("HideWindow", [id || "", token || ""]).then(parse);
    },
    focusWindow: function (id) {
      return call("FocusWindow", [id || ""]).then(parse);
    },
    listWindows: function () {
      return call("ListWindows").then(parse);
    },
    postToWindow: function (id, payload) {
      return call("PostToWindow", [id || "", JSON.stringify(payload === undefined ? null : payload)]).then(parse);
    },
    postToOpener: function (payload) {
      return call("PostToOpener", [JSON.stringify(payload === undefined ? null : payload)]).then(parse);
    },

    onWindowStateChange: function (fn) {
      return subscribe(listeners.windowState,fn);
    },
    onDownload: function (fn) {
      return subscribe(listeners.download,fn);
    },
    onHostWindow: function (fn) {
      if (typeof fn !== "function") return function () {};
      listeners.hostWindow.push(fn);
      if (hostQueue.length) {
        var pending = hostQueue.splice(0, hostQueue.length);
        for (var i = 0; i < pending.length; i++) {
          try {
            fn(pending[i]);
          } catch (e) {}
        }
      }
      return function () {
        var index = listeners.hostWindow.indexOf(fn);
        if (index >= 0) listeners.hostWindow.splice(index, 1);
      };
    },
  };

  function detectResizeEdge(e) {
    if (!api.available() || !nativeChrome.frameless || !nativeChrome.resizable || !chromeOptions.resizeEdges || currentWindowState !== "normal") return "";
    var target = e.target;
    var grip = target && target.closest && target.closest("[data-host-resize]");
    if (grip) {
      var direction = String(grip.getAttribute("data-host-resize") || "se").toLowerCase();
      if (["n", "s", "e", "w", "nw", "ne", "sw", "se"].indexOf(direction) >= 0) return direction;
    }
    var x = e.clientX;
    var y = e.clientY;
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var edge = 5;
    var corner = 10;
    var left = x >= 0 && x < edge;
    var right = x <= vw && x >= vw - edge;
    var top = y >= 0 && y < edge;
    var bottom = y <= vh && y >= vh - edge;
    if (!left && !right && !top && !bottom) return "";
    if (top && x < corner) return "nw";
    if (top && x >= vw - corner) return "ne";
    if (bottom && x < corner) return "sw";
    if (bottom && x >= vw - corner) return "se";
    if (left && y < corner) return "nw";
    if (right && y < corner) return "ne";
    if (left && y >= vh - corner) return "sw";
    if (right && y >= vh - corner) return "se";
    if (left) return "w";
    if (right) return "e";
    if (top) return "n";
    if (bottom) return "s";
    return "";
  }

  function cursorForEdge(dir) {
    if (dir === "n" || dir === "s") return "ns-resize";
    if (dir === "e" || dir === "w") return "ew-resize";
    if (dir === "nw" || dir === "se") return "nwse-resize";
    if (dir === "ne" || dir === "sw") return "nesw-resize";
    return "";
  }

  function isInteractiveTitleElement(el) {
    if (!el || !el.closest) return false;
    return !!el.closest(
      chromeOptions.noDragSelector,
    );
  }

  var activeEdgeCursor = "";
  window.addEventListener(
    "mousemove",
    function (e) {
      if (e.buttons !== 0) return;
      var dir = detectResizeEdge(e);
      var cur = cursorForEdge(dir);
      if (cur !== activeEdgeCursor) {
        activeEdgeCursor = cur;
        if (document.documentElement) {
          document.documentElement.style.cursor = cur || "";
        }
      }
    },
    true,
  );

  window.addEventListener(
    "mousedown",
    function (e) {
      if (e.button !== 0 || !api.available() || !nativeChrome.frameless) return;
      var dir = detectResizeEdge(e);
      if (dir) {
        e.preventDefault();
        e.stopPropagation();
        api.resizeWindow(dir).catch(function () {});
        return;
      }
      var target = e.target;
      if (target && target.closest && target.closest(chromeOptions.titleSelector)) {
        if (!isInteractiveTitleElement(target) && e.detail === 1) {
          api.dragWindow().catch(function () {});
        }
      }
    },
    true,
  );

  window.addEventListener(
    "dblclick",
    function (e) {
      if(!api.available() || !nativeChrome.frameless || !chromeOptions.doubleClickMaximize || nativeChrome.maximizable===false)return;
      var target = e.target;
      if (target && target.closest && target.closest(chromeOptions.titleSelector)) {
        if (!isInteractiveTitleElement(target)) {
          e.preventDefault();
          api.toggleMaximize().catch(function () {});
        }
      }
    },
    true,
  );

  // Generic asynchronous file API (v1). Same contract in main/child windows.
  // File I/O responses are correlated; dialogs may remain open indefinitely.
  var fileRequests = Object.create(null), fileSequence = 0, openHandlers = [], pendingOpens = [], closeHandler = null;
  function fileCall(op, options) {
    var wv = webview();
    if (!wv) return Promise.reject(new Error("文件接口需要桌面宿主。"));
    var id = "file-" + Date.now() + "-" + (++fileSequence);
    return new Promise(function(resolve,reject) {
      fileRequests[id] = {resolve:resolve,reject:reject};
      try {
        var fileReq = Object.assign({action:"files_request",op:op,requestId:id},options||{});
        fileReq.action="files_request"; fileReq.op=op; fileReq.requestId=id;
        wv.postMessage(JSON.stringify(fileReq));
      }
      catch(e) { delete fileRequests[id];reject(e); }
    });
  }
  function deliverOpen(paths) {
    if (!openHandlers.length) { pendingOpens.push(paths);return; }
    openHandlers.slice().forEach(function(fn){Promise.resolve().then(function(){return fn(paths);}).catch(function(e){console.error(e);});});
  }
  if (w) w.addEventListener("message",function(ev) {
    var msg=parse(ev.data);if(!msg)return;
    if(msg.type==="files_response") {
      var request=fileRequests[msg.requestId];if(!request)return;delete fileRequests[msg.requestId];
      if(msg.ok)request.resolve(msg);else {
        var error=new Error(msg.error||"文件操作失败");
        error.code=msg.errorCode||"FILE_ERROR";
        request.reject(error);
      }
    } else if(msg.type==="files_open") deliverOpen(msg.paths||[]);
    else if(msg.type==="files_close_request") {
      fileCall("closeAck",{closeId:msg.closeId}).then(function(){return closeHandler?closeHandler():false;})
        .then(function(allow){return fileCall("closeComplete",{closeId:msg.closeId,allow:allow===true});})
        .catch(function(e){console.error(e);fileCall("closeComplete",{closeId:msg.closeId,allow:false}).catch(function(){});});
    }
  });
  function resolveBinaryRead(promise) {
    return promise.then(function(res) {
      if (!res || res.cancelled || !res.blobUrl) return res;
      var url = res.blobUrl;
      delete res.blobUrl;
      return fetch(url, { cache: "no-store" }).then(function(resp) {
        if (!resp.ok) throw new Error("读取文件流失败 (" + resp.status + ")");
        return resp.arrayBuffer();
      }).then(function(buf) {
        res.buffer = buf;
        res.data = new Uint8Array(buf);
        return res;
      });
    });
  }
  function isBinaryPayload(val) {
    if (!val) return false;
    if (val instanceof ArrayBuffer || ArrayBuffer.isView(val)) return true;
    return typeof Blob !== "undefined" && val instanceof Blob;
  }
  function saveFileWithBinarySupport(options) {
    var opts = Object.assign({}, options || {});
    var bin = isBinaryPayload(opts.data) ? opts.data : (isBinaryPayload(opts.content) ? opts.content : null);
    if (!bin) return fileCall("save", opts);
    delete opts.data;
    delete opts.content;
    return fetch("/__host_file/upload", {
      method: "POST",
      body: bin,
      cache: "no-store"
    }).then(function(resp) {
      return resp.json().then(function(j) {
        if (!resp.ok || !j || !j.ok || !j.uploadToken) {
          throw new Error((j && j.error) || ("上传文件流失败 (" + resp.status + ")"));
        }
        opts.encoding = "binary";
        opts.uploadToken = j.uploadToken;
        return fileCall("save", opts);
      });
    });
  }
  api.files = {
    version:2,
    ready:function(){return fileCall("ready");},
    open:function(options){return resolveBinaryRead(fileCall("open",options));},
    read:function(options){return resolveBinaryRead(fileCall("read",options));},
    save:function(options){return saveFileWithBinarySupport(options);},
    rename:function(options){return fileCall("rename",options);},
    onOpen:function(handler){if(typeof handler!=="function")throw new TypeError("Expected onOpen callback");openHandlers.push(handler);pendingOpens.splice(0).forEach(deliverOpen);return function(){openHandlers=openHandlers.filter(function(h){return h!==handler;});};},
    setCloseGuard:function(handler){if(handler!=null&&typeof handler!=="function")throw new TypeError("Expected close callback or null");closeHandler=handler;return fileCall("closeGuard",{enabled:typeof handler==="function"});},
    enableDrop:function(element,onError){
      element=element||document;
      var over=function(e){if(e.dataTransfer&&Array.from(e.dataTransfer.types||[]).includes("Files")){e.preventDefault();e.dataTransfer.dropEffect="copy";}};
      var drop=function(e){
        if(!e.dataTransfer||!e.dataTransfer.files.length)return;
        e.preventDefault();e.stopPropagation();
        var wv=webview();
        try {
          if(!wv||typeof wv.postMessageWithAdditionalObjects!=="function")throw new Error("当前 WebView2 不支持带路径的拖放；请更新 Runtime，或使用打开文件。");
          wv.postMessageWithAdditionalObjects(JSON.stringify({action:"files_drop"}),Array.from(e.dataTransfer.files));
        }catch(error){if(onError)onError(error);else window.alert(error.message);}
      };
      element.addEventListener("dragover",over);element.addEventListener("drop",drop);
      return function(){element.removeEventListener("dragover",over);element.removeEventListener("drop",drop);};
    }
  };

  // Common services use a correlated asynchronous channel (never sync COM
  // for dialogs, clipboard or speech). Modal choices have no fixed timeout.
  var hostRequests=Object.create(null), hostSequence=0;
  function hostCall(op,options,timeoutMs) {
    if(!w || typeof w.postMessage!=="function")return Promise.reject(new Error("Native host unavailable"));
    return new Promise(function(resolve,reject){
      var id="host-"+Date.now()+"-"+(++hostSequence);
      // Place envelope headers first so the host can route O(1) without regex-scanning large payloads
      var request=Object.assign({action:"host_request",requestId:id,op:op},options||{});
      request.action="host_request"; request.requestId=id; request.op=op;
      var timer=null;
      if(typeof timeoutMs==="number" && timeoutMs>0){
        timer=setTimeout(function(){
          if(hostRequests[id]){
            delete hostRequests[id];
            reject(new Error("Host operation timed out: "+op));
          }
        },timeoutMs);
      }
      hostRequests[id]={resolve:resolve,reject:reject,timer:timer};
      try{w.postMessage(JSON.stringify(request));}catch(e){
        if(timer)clearTimeout(timer);
        delete hostRequests[id];reject(e);
      }
    });
  }
  if(w)w.addEventListener("message",function(ev){
    var message=parse(ev.data);
    if(!message || message.type!=="host_response")return;
    var pending=hostRequests[message.requestId];if(!pending)return;
    if(pending.timer)clearTimeout(pending.timer);
    delete hostRequests[message.requestId];
    if(!message.ok){pending.reject(new Error(message.error||"Host operation failed"));return;}
    if(Object.prototype.hasOwnProperty.call(message,"result")){pending.resolve(message.result);return;}
    try{pending.resolve(JSON.parse(message.resultJson||"null"));}catch(e){pending.reject(e);}
  });
  function speechCall(op,options,dataOnly){
    return hostCall(op,options).then(function(result){
      if(!result || result.code!==0)throw new Error(result&&result.message||"Speech failed");
      return dataOnly?result.data:result;
    });
  }

  // Canonical public API catalog. Flat v1 aliases above remain compatible.
  api.apiVersion=2;
  api.app={
    getInfo:function(){return call("GetHostVersion").then(parse);},
    openExternal:function(url){return hostCall("app.openExternal",{url:String(url||"")});},
    openDevTools:api.openDevTools
  };
  // The most recent notice is replayed to late subscribers in this document.
  // Opening requires an explicit page/user action; the host never installs updates.
  api.updates={
    getLast:function(){return lastUpdate;},
    onAvailable:function(fn){
      var active=true, off=subscribe(listeners.updateAvailable,fn), snapshot=lastUpdate;
      if(snapshot)Promise.resolve().then(function(){
        if(active && lastUpdate===snapshot){try{fn(snapshot);}catch(e){}}
      });
      return function(){active=false;off();};
    },
    openDownload:function(url){return api.app.openExternal(url);},
    check:function(){
      return hostCall("updates.check").then(function(res){
        if(res && res.hasUpdate){
          lastUpdate={currentVersion:String(res.currentVersion||""),latestVersion:String(res.latestVersion||""),
            downloadUrl:String(res.downloadUrl||""),releaseNotes:String(res.releaseNotes||"")};
        }
        return res;
      });
    }
  };
  // Independent external resource directories (unembedded folders beside the EXE).
  api.external={
    getDirs:function(){return hostCall("external.getDirs");},
    listFiles:function(dir,options){
      var req={};
      if(typeof dir==="object" && dir!==null){options=dir;dir=options.dir;}
      if(dir!=null)req.dir=String(dir);
      options=options||{};
      if(typeof options.recursive==="boolean")req.recursive=options.recursive;
      if(Array.isArray(options.extensions))req.extensions=options.extensions.map(function(x){return String(x||"");});
      return hostCall("external.listFiles",req);
    },
    exists:function(dir,relativePath){
      var req={dir:String(dir||"")};
      if(relativePath!=null && String(relativePath)!=="")req.path=String(relativePath);
      return hostCall("external.exists",req);
    },
    getUrl:function(dir,relativePath){
      var segs=String(dir||"").replace(/\\/g,"/").split("/").filter(Boolean);
      if(relativePath!=null && String(relativePath)!==""){
        segs=segs.concat(String(relativePath).replace(/\\/g,"/").split("/").filter(Boolean));
      }
      return "/"+segs.map(encodeURIComponent).join("/");
    }
  };
  api.window={
    minimize:api.minimize,maximize:api.maximize,restore:api.restore,
    toggleMaximize:api.toggleMaximize,close:api.close,drag:api.dragWindow,
    resize:api.resizeWindow,toggleFullscreen:api.fullscreen,setTitle:api.setTitle,
    setSize:api.setSize,center:api.centerWindow,setTopMost:api.setTopMost,
    getState:api.getWindowState,
    getInfo:function(){return call("GetWindowInfo").then(parse);},
    configureChrome:function(options){
      options=options||{};
      ["titleSelector","noDragSelector"].forEach(function(key){
        if(Object.prototype.hasOwnProperty.call(options,key)){
          if(typeof options[key]!=="string"||!options[key])throw new TypeError(key+" must be a selector");
          document.querySelector(options[key]); // validate before installing event handlers
        }
      });
      Object.keys(chromeOptions).forEach(function(key){if(Object.prototype.hasOwnProperty.call(options,key))chromeOptions[key]=options[key];});
    }
  };
  function windowResult(promise){return promise.then(function(result){
    if(result&&result.ok===false)throw new Error(result.error||"Window operation failed");
    return result;
  });}
  api.windows={
    open:function(options){return windowResult(api.openWindow(options));},
    close:function(id){return windowResult(api.closeWindow(id));},
    hide:function(id,token){return windowResult(api.hideWindow(id,token));},
    focus:function(id){return windowResult(api.focusWindow(id));},
    list:function(){return windowResult(api.listWindows());},
    post:function(id,payload){return windowResult(api.postToWindow(id,payload));},
    postToOpener:function(payload){return windowResult(api.postToOpener(payload));},
    onEvent:api.onHostWindow
  };
  api.clipboard={
    readText:function(){return hostCall("clipboard.readText");},
    writeText:function(text){return hostCall("clipboard.writeText",{text:String(text==null?"":text)});}
  };
  api.dialogs={
    message:function(text,title){return hostCall("dialogs.message",{text:String(text||""),title:title});},
    confirm:function(text,title){return hostCall("dialogs.confirm",{text:String(text||""),title:title});}
  };
  api.speech={
    getVoices:function(){return speechCall("speech.getVoices",null,false);},
    refreshVoices:function(){return speechCall("speech.refreshVoices",null,false);},
    synthesize:function(options){return speechCall("speech.synthesize",options,true);},
    preview:function(options){return speechCall("speech.preview",options,true);}
  };
  api.printer={
    list:function(){return hostCall("printer.list",null,30000);},
    getLanguages:function(){return hostCall("printer.languages",null,10000);},
    print:function(job){return hostCall("printer.print",job||{});},
    printRaw:function(options){return hostCall("printer.printRaw",options||{});},
    testPage:function(options){return hostCall("printer.testPage",options||{});},
    preview:function(options){return hostCall("printer.preview",options||{},15000);},
    showProperties:function(options){return hostCall("printer.showProperties",options||{});}
  };
  api.fonts={
    list:function(options){return hostCall("fonts.list",options||{});},
    getData:function(options){return hostCall("fonts.getData",options||{});}
  };
  api.media={
    pickFile:function(options){return hostCall("media.pickFile",options||{});},
    pickFolder:function(options){return hostCall("media.pickFolder",options||{});},
    resolve:function(options){return hostCall("media.resolve",options||{});},
    resolveBatch:function(items){return hostCall("media.resolveBatch",{items:Array.isArray(items)?items:[]});},
    clearCache:function(){return hostCall("media.clearCache");}
  };
  // Generic spreadsheet I/O implemented natively (xlsx/xls/csv read, xlsx/csv write).
  api.table={
    read:function(options){
      options=options||{};
      if(typeof options==="string")options={path:options};
      return hostCall("table.read",options);
    },
    parse:function(content,name,options){
      return hostCall("table.read",Object.assign({},options||{},{content:String(content||""),name:name==null?"":String(name)}));
    },
    pick:function(options){return hostCall("table.pick",options||{});},
    write:function(options){return hostCall("table.write",options||{});},
    stat:function(options){
      options=options||{};
      if(typeof options==="string")options={path:options};
      return hostCall("table.stat",options);
    }
  };
  // Vector PDF through WebView2 PrintToPdf. Large documents are streamed in chunks.
  api.pdf={
    begin:function(){return hostCall("pdf.begin");},
    append:function(jobId,chunk){return hostCall("pdf.append",{jobId:String(jobId),chunk:String(chunk==null?"":chunk)});},
    finish:function(jobId,options){return hostCall("pdf.finish",Object.assign({},options||{},{jobId:String(jobId)}));},
    abort:function(jobId){return hostCall("pdf.abort",{jobId:String(jobId||"")});},
    pickPath:function(options){return hostCall("pdf.pickPath",options||{});},
    fromHtml:function(html,options){
      var chunkSize=(options&&options.chunkSize)||(2*1024*1024),text=String(html==null?"":html),jobId=null;
      return api.pdf.begin().then(function(r){
        jobId=r.jobId;var p=Promise.resolve();
        for(var i=0;i<text.length;i+=chunkSize){(function(part){p=p.then(function(){return api.pdf.append(jobId,part);});})(text.substr(i,chunkSize));}
        return p;
      }).then(function(){return api.pdf.finish(jobId,options);})
        .catch(function(e){if(jobId)api.pdf.abort(jobId).catch(function(){});throw e;});
    }
  };
  api.lifecycle={setCloseGuard:api.files.setCloseGuard,onOpen:api.files.onOpen,ready:api.files.ready};
  api.events={on:function(name,fn){
    if(name==="hostWindow")return api.onHostWindow(fn);
    if(name==="updateAvailable")return api.updates.onAvailable(fn);
    if(name!=="windowState"&&name!=="download")throw new Error("Unknown event: "+name);
    return subscribe(listeners[name],fn);
  }};
  window.addEventListener("click",function(event){
    if(!api.available())return;
    var element=event.target&&event.target.closest&&event.target.closest("[data-host-action]");
    if(!element)return;
    var action=element.getAttribute("data-host-action");
    if(["minimize","maximize","restore","toggleMaximize","close","fullscreen"].indexOf(action)<0)return;
    event.preventDefault();api[action]().catch(function(error){console.error(error);});
  });
  api.window.getInfo().then(function(info){if(info){nativeChrome=info;currentWindowState=info.state||"normal";}}).catch(function(){});

  // A new document must opt into its own guard, never inherit another page's.
  if(w)fileCall("closeGuard",{enabled:false}).catch(function(){});
  api.getWindowState().catch(function () {});

  window.HostBridge = api;
  window.AppBridge = api;
})();
