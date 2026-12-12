# WebView2 母体框架前端 API 参考文档（HostBridge v2）

本文档说明 WebView2 桌面壳母体向可信网页自动注入的公共原生接口（`window.HostBridge`，兼容别名 `window.AppBridge`），以及配套的打包配置项。所有接口均**应用无关**，替换 `wwwroot/` 中任意前端项目源码后即可直接调用，无需额外引入脚本。

> 完整 TypeScript 类型声明见 [`src/host-bridge.d.ts`](./src/host-bridge.d.ts)，注入源码见 [`src/host-bridge.js`](./src/host-bridge.js)。

---

## 目录

- [1. 快速接入与环境检测](#1-快速接入与环境检测)
- [2. 声明式无边框窗口属性](#2-声明式无边框窗口属性)
- [3. 应用信息与外部链接 (`HostBridge.app`)](#3-应用信息与外部链接-hostbridgeapp)
- [4. 当前窗口控制 (`HostBridge.window`)](#4-当前窗口控制-hostbridgewindow)
- [5. 独立子窗体与跨窗体通信 (`HostBridge.windows`)](#5-独立子窗体与跨窗体通信-hostbridgewindows)
- [6. 原生文件读写、拖放与关闭守卫 (`HostBridge.files`)](#6-原生文件读写拖放与关闭守卫-hostbridgefiles)
- [7. 外部非嵌入资源目录 (`HostBridge.external`)](#7-外部非嵌入资源目录-hostbridgeexternal)
- [8. 软件更新通知 (`HostBridge.updates`)](#8-软件更新通知-hostbridgeupdates)
- [9. 剪贴板、原生对话框与语音合成](#9-剪贴板原生对话框与语音合成)
- [9A. 表格读写 (`HostBridge.table`)](#9a-表格读写-hostbridgetable)
- [9B. 矢量 PDF 生成 (`HostBridge.pdf`)](#9b-矢量-pdf-生成-hostbridgepdf)
- [10. 事件订阅与旧版兼容 (`HostBridge.events`)](#10-事件订阅与旧版兼容-hostbridgeevents)
- [11. 打包配置与 CLI / `setup.bat` 参考](#11-打包配置与-cli--setupbat-参考)

---

## 1. 快速接入与环境检测

母体会在每个**可信虚拟主机文档**（`https://<virtualHost>/...`，默认 `https://app.local/...`）创建时自动注入 `window.HostBridge`（`apiVersion === 2`）。每个独立窗口（主窗口与通过 `HostBridge.windows.open()` 打开的子窗口）都拥有控制**自身窗口**的独立桥接实例。

```js
function isDesktopHost() {
  return !!(window.HostBridge && typeof window.HostBridge.available === 'function' && window.HostBridge.available());
}

if (isDesktopHost()) {
  console.log('HostBridge API version:', window.HostBridge.apiVersion); // 2
}
```

### 安全边界
- 仅可信虚拟主机页面可以调用原生能力；导航到外部第三方网页后，文件、外部目录、宿主服务与关闭守卫均会被宿主拒绝或自动解除。
- 所有异步接口均返回 `Promise`，失败时 reject `Error`。

---

## 2. 声明式无边框窗口属性

当 `app.config.json` 中 `"frameless": true` 时，无需编写拖动/缩放 JS，直接在 HTML 元素上添加以下属性即可由母体自动接管：

| HTML 属性 | 取值 / 说明 |
| --- | --- |
| `data-host-drag` | 标记可拖拽移动窗口的标题栏区域；双击该区域自动最大化/还原 |
| `data-host-no-drag` | 排除不可触发拖拽的交互子元素（默认已自动排除 `button, input, select, textarea, a, label`） |
| `data-host-resize` | 显式缩放手柄，取值：`n` / `s` / `e` / `w` / `nw` / `ne` / `sw` / `se`（无边框且可缩放窗口默认自带四边/四角边缘缩放） |
| `data-host-action` | 点击按钮直接触发窗口动作：`minimize`、`maximize`、`restore`、`toggleMaximize`、`close`、`fullscreen` |

```html
<header class="titlebar" data-host-drag>
  <span class="title">我的应用</span>
  <div class="win-controls" data-host-no-drag>
    <button type="button" data-host-action="minimize">最小化</button>
    <button type="button" data-host-action="toggleMaximize">最大化</button>
    <button type="button" data-host-action="close">关闭</button>
  </div>
</header>
```

如需自定义选择器或关闭双击最大化/边缘缩放：

```js
HostBridge.window.configureChrome({
  titleSelector: '[data-host-drag]',
  noDragSelector: '[data-host-no-drag], button, input, select, textarea, a, label',
  resizeEdges: true,
  doubleClickMaximize: true
});
```

---

## 3. 应用信息与外部链接 (`HostBridge.app`)

| 方法 | 返回值 | 说明 |
| --- | --- | --- |
| `app.getInfo()` | `Promise<AppInfo>` | 获取宿主版本、包名、架构、CLR 及窗体模式信息 |
| `app.openExternal(url)` | `Promise<void>` | 调用系统默认浏览器打开 `http://` 或 `https://` 链接（禁止含账号密码的 URL 及非 HTTP 协议） |
| `app.openDevTools()` | `Promise<void>` | 打开当前窗口的 WebView2 DevTools（受 `enableDevTools` / `disableDevMode` 控制） |

**`AppInfo` 结构**：
```ts
interface AppInfo {
  appName: string;
  packageName: string;
  version: string;          // 如 "1.0.0.0"
  arch: 'x86';
  clr: string;
  frameless: boolean;
  allowMultiInstance: boolean;
}
```

---

## 4. 当前窗口控制 (`HostBridge.window`)

所有方法默认作用于**调用方所在的当前窗口**（主窗体或子窗体）。

| 方法 | 参数 | 返回值 | 说明 |
| --- | --- | --- | --- |
| `window.minimize()` | — | `Promise<WindowState>` | 最小化窗口 |
| `window.maximize(showSystemTaskbar?)` | `boolean`（默认 `true`） | `Promise<WindowState \| void>` | 最大化；传 `false` 可覆盖系统任务栏 |
| `window.restore()` | — | `Promise<WindowState>` | 还原为普通窗口 |
| `window.toggleMaximize(showSystemTaskbar?)` | `boolean`（默认 `true`） | `Promise<WindowState \| void>` | 在最大化与普通状态间切换 |
| `window.toggleFullscreen()` | — | `Promise<WindowState>` | 切换真全屏模式 |
| `window.close()` | — | `Promise<void>` | 关闭当前窗口（若注册了 `setCloseGuard` 会先触发守卫） |
| `window.drag()` | — | `Promise<void>` | 启动原生窗口拖拽（通常在 `mousedown` 时调用） |
| `window.resize(direction)` | `'n'\|'s'\|'e'\|'w'\|'nw'\|'ne'\|'sw'\|'se'` | `Promise<void>` | 启动指定方向边缘缩放 |
| `window.setTitle(title)` | `string` | `Promise<void>` | 修改原生窗口标题与任务栏名称 |
| `window.setSize(width, height)` | `number, number` | `Promise<void>` | 调整窗口像素尺寸 |
| `window.center()` | — | `Promise<void>` | 将窗口居中到当前显示器工作区 |
| `window.setTopMost(value)` | `boolean` | `Promise<boolean>` | 设置/取消窗口置顶 |
| `window.getState()` | — | `Promise<WindowState>` | 获取状态：`'normal' \| 'minimized' \| 'maximized' \| 'fullscreen'` |
| `window.getInfo()` | — | `Promise<WindowInfo>` | 获取 `{ state, frameless, resizable, maximizable, minimizable }` |
| `window.configureChrome(options)` | `ChromeOptions` | `void` | 配置声明式无边框拖拽与边缘缩放选项 |

---

## 5. 独立子窗体与跨窗体通信 (`HostBridge.windows`)

用于创建独立的原生 WinForms + WebView2 子窗体（替代 iframe 弹窗，共享同一个 WebView2 环境、虚拟主机与存储），并支持父子双向 JSON 消息通信。

| 方法 | 参数 | 返回值 | 说明 |
| --- | --- | --- | --- |
| `windows.open(options)` | `WindowOptions` | `Promise<WindowResult>` | 打开独立子窗体；相同 `id` 已存在时直接激活并应用新属性 |
| `windows.close(id)` | `string` | `Promise<WindowResult>` | 关闭指定 `id` 的子窗体 |
| `windows.hide(id, token?)` | `string, string?` | `Promise<WindowResult>` | 隐藏子窗体（队列执行，完成后事件回传 `token`） |
| `windows.focus(id)` | `string` | `Promise<WindowResult>` | 激活并置前指定子窗体 |
| `windows.list()` | — | `Promise<WindowResult>` | 查询当前托管的子窗体列表（`result.windows`） |
| `windows.post(id, payload)` | `string, unknown` | `Promise<WindowResult>` | 向指定子窗体发送 JSON 消息 |
| `windows.postToOpener(payload)` | `unknown` | `Promise<WindowResult>` | 子窗体向打开它的父窗体发送 JSON 消息 |
| `windows.onEvent(callback)` | `(ev: HostWindowEvent) => void` | `Unsubscribe` | 监听子窗体生命周期与消息事件（含早期队列补发） |

**常用 `WindowOptions` 字段**：
```ts
interface WindowOptions {
  id?: string;              // 唯一标识（复用同 id 会聚焦已有窗口）
  url: string;              // 相对路径（如 "quote.html"）或可信虚拟主机 URL
  title?: string;
  width?: number; height?: number;
  minWidth?: number; minHeight?: number;
  maxWidth?: number; maxHeight?: number;
  x?: number; y?: number;
  frameless?: boolean;      // 无边框子窗体
  modal?: boolean;          // 模态子窗体
  resizable?: boolean;
  maximized?: boolean;
  center?: boolean;
  showInTaskbar?: boolean;
  topMost?: boolean;
  minimizable?: boolean;
  maximizable?: boolean;
  interceptClose?: boolean; // 用户点关闭前先发 close-requested 给父窗体
  backgroundColor?: string; // 如 "#FFFFFF"
}
```

**示例（父窗体打开子窗体并双向通信）**：
```js
// 父窗体
const off = HostBridge.windows.onEvent((ev) => {
  if (ev.event === 'message' && ev.from === 'settings') {
    console.log('收到子窗体消息:', ev.payload);
  }
});
await HostBridge.windows.open({
  id: 'settings',
  url: 'settings.html',
  title: '设置',
  width: 960,
  height: 680,
  frameless: true,
  center: true
});
await HostBridge.windows.post('settings', { type: 'init', theme: 'light' });

// 子窗体（settings.html）
HostBridge.windows.onEvent((ev) => {
  if (ev.event === 'message') console.log('收到父窗体消息:', ev.payload);
});
await HostBridge.windows.postToOpener({ type: 'saved', ok: true });
```

---

## 6. 原生文件读写、拖放与关闭守卫 (`HostBridge.files`)

`HostBridge.files`（`version: 1`）与 `HostBridge.lifecycle`（包含 `onOpen`、`setCloseGuard`、`ready` 的快捷别名）提供完整的桌面文件工作流：原生打开/保存弹窗、原子写入与并发冲突检测、双击文件关联启动、拖到桌面图标打开、拖入窗体打开、以及退出前未保存拦截。

### 6.1 方法列表

| 方法 | 说明 |
| --- | --- |
| `files.open(options?)` | 弹出原生打开对话框并读取内容，返回 `FileReply`（用户取消时 `cancelled: true`） |
| `files.read({ path, encoding?, format? })` | 读取指定绝对路径文件并登记为可覆写路径，返回 `FileReply` |
| `files.save(options)` | 保存文件；`saveAs: true` 或无 `path` 时弹出原生另存为对话框；否则按 `path` + `revision` 原子覆写 |
| `files.onOpen(callback)` | 订阅宿主下发的文件路径数组 `string[]`（来源：命令行参数、桌面图标拖放、单实例转发、窗体内拖放） |
| `files.enableDrop(element?, onError?)` | 为指定 DOM（默认 `document`）开启原生带真实路径的文件拖放，拖放后触发 `onOpen` |
| `files.ready()` | 通知宿主页面监听已就绪；宿主会**先下发启动队列中的文件路径**，再 resolve 本 Promise |
| `files.setCloseGuard(callback \| null)` | 注册关闭守卫：用户点击关闭时宿主先等待回调返回 `true`（允许关闭）或 `false`（取消关闭）；8 秒无响应会弹出原生强制关闭确认 |

### 6.2 参数与返回值结构

```ts
interface FileOptions {
  path?: string;                  // 绝对路径（read 必填；save 覆写时填）
  encoding?: 'utf8' | 'base64';   // 文本用 'utf8'，二进制（图片/PDF/Excel/DXF）用 'base64'
  format?: string;                // 可选容器编解码格式，普通文件留空
  filter?: string;                // WinForms 过滤器，如 "工程文件 (*.tcalc)|*.tcalc|所有文件 (*.*)|*.*"
  suggestedName?: string;         // 另存为默认文件名
  content?: string;               // 待写入内容（utf8 字符串或 base64 字符串）
  saveAs?: boolean;               // true 强制弹出另存为对话框
  revision?: string;              // 上次读取/保存返回的内容哈希，覆写时防外部修改冲突
}

interface FileReply {
  type: 'files_response';
  ok: boolean;
  cancelled: boolean;
  path: string | null;
  name: string | null;
  content: string | null;
  bytes: number;
  revision: string | null;        // 文件内容校验哈希
  modifiedUtc: string | null;
}
```

错误对象的 `error.code` 为稳定枚举：`'FILE_NOT_FOUND' | 'DIRECTORY_NOT_FOUND' | 'DRIVE_NOT_FOUND' | 'ACCESS_DENIED' | 'INVALID_DATA' | 'IO_ERROR' | 'FILE_ERROR'`。

> **写入安全约束**：`files.save({ saveAs: false, path })` 仅允许覆写本会话中通过 `open` / `read` / `saveAs` 授权过的路径，无法静默覆盖任意系统文件。

### 6.3 完整接入示例（图标拖放 + 窗体拖放 + 保存 + 关闭守卫）

```js
let currentPath = null;
let currentRevision = null;
let isDirty = false;

// 1. 监听拖到桌面图标、双击关联文件、窗体内拖放传入的路径
HostBridge.files.onOpen(async (paths) => {
  const filePath = paths.find(p => /\.myext$/i.test(p));
  if (!filePath) return;
  const reply = await HostBridge.files.read({ path: filePath, encoding: 'utf8' });
  currentPath = reply.path;
  currentRevision = reply.revision;
  loadDocument(reply.content);
});

// 2. 开启窗体内拖放
HostBridge.files.enableDrop(document.body, (err) => alert(err.message));

// 3. 注册关闭守卫（防止未保存内容丢失）
await HostBridge.files.setCloseGuard(async () => {
  if (!isDirty) return true;
  return await HostBridge.dialogs.confirm('有未保存更改，确定直接退出吗？', '退出确认');
});

// 4. 页面初始化完成后通知宿主派发启动文件
await HostBridge.files.ready();

// 5. 原生保存（首次弹另存为，后续直接原子覆写）
async function saveDoc(text) {
  const res = await HostBridge.files.save({
    encoding: 'utf8',
    filter: '我的文档 (*.myext)|*.myext|所有文件 (*.*)|*.*',
    suggestedName: '未命名.myext',
    saveAs: !currentPath,
    path: currentPath || undefined,
    revision: currentRevision || undefined,
    content: text
  });
  if (!res.cancelled) {
    currentPath = res.path;
    currentRevision = res.revision;
    isDirty = false;
  }
}
```

---

## 7. 外部非嵌入资源目录 (`HostBridge.external`)

适用于 AI 模型权重（如 `.onnx`）、高清视频/音频、大型素材库或用户自行放置的数据文件。在 `app.config.json` 中配置 `externalDirs` 后：
- **构建时**：`wwwroot/` 中对应目录自动跳过，**不打包进 EXE**；
- **运行时**：母体将 EXE 同级目录下的这些目录直接挂载到 `https://<virtualHost>/<dir>/...`（主/子窗体通用），采用 `FileStream` 零缓冲流式输出，支持 `HEAD` 与 `HTTP Range (206)`；
- **API 能力**：任何网页都可通过 `HostBridge.external` 列举目录和文件，安全范围严格限定在 `externalDirs` 内，禁止 `..` 路径穿越。

### 7.1 配置方式

在 `app.config.json` 中配置多个目录（逗号/分号分隔字符串，或 JSON 字符串数组均可）：

```json
{
  "externalDirs": "weight, models, data/user-assets"
}
```

也可以在命令行传 `--external-dirs "weight, models"`，或在 `BuildGui.exe` 主界面的「外部资源目录」中添加。

### 7.2 API 列表

| 方法 | 参数 | 返回值 | 说明 |
| --- | --- | --- | --- |
| `external.getDirs()` | — | `Promise<ExternalDirInfo[]>` | 获取全部已配置的外部目录及其磁盘存在状态 |
| `external.listFiles(dir?, options?)` | `dir?: string`, `{ recursive?: boolean, extensions?: string[] }` | `Promise<ExternalFileListResult>` | 获取指定目录（或子目录）下所有文件；`dir` 留空则汇总全部外部目录；`recursive` 默认 `true` |
| `external.exists(dir, relativePath?)` | `string, string?` | `Promise<boolean>` | 判断外部目录或其中的具体文件/子目录是否存在 |
| `external.getUrl(dir, relativePath?)` | `string, string?` | `string`（同步） | 生成安全编码的虚拟主机路径（如 `"/weight/det.onnx"`），可直接用于 `fetch` / `<img>` / `<video>` |

**返回类型结构**：
```ts
interface ExternalDirInfo {
  name: string;         // 配置的目录名，如 "weight"
  urlPrefix: string;    // 如 "/weight/"
  absoluteUrl: string;  // 如 "https://app.local/weight/"
  exists: boolean;      // EXE 同级是否存在该目录
}

interface ExternalFileEntry {
  dir: string;          // 所属外部目录根名，如 "weight"
  name: string;         // 文件名，如 "det.onnx"
  relativePath: string; // 相对该外部目录的路径，如 "v2/det.onnx"
  route: string;        // 虚拟主机路由（已 URL 编码），如 "/weight/v2/det.onnx"
  url: string;          // 完整 URL，如 "https://app.local/weight/v2/det.onnx"
  ext: string;          // 小写扩展名，如 ".onnx"
  mimeType: string;     // 自动识别的 MIME 类型
  bytes: number;        // 文件字节大小
  modifiedUtc: string;  // ISO-8601 UTC 修改时间
}

interface ExternalFileListResult {
  dir: string;
  exists: boolean;
  files: ExternalFileEntry[];
}
```

### 7.3 使用示例

```js
// 1. 直接按相对路径加载（与普通 Web 开发服务器写法完全一致）
const modelBuf = await fetch('./weight/det.onnx').then(r => r.arrayBuffer());

// 2. 通过 HostBridge.external 动态扫描用户放在 EXE 同级目录的所有文件
const dirs = await HostBridge.external.getDirs();
const { exists, files } = await HostBridge.external.listFiles('weight', {
  recursive: true,
  extensions: ['.onnx', '.txt']
});
if (exists) {
  for (const f of files) {
    console.log(f.relativePath, f.bytes, f.url);
    // 可直接 fetch(f.url) 或 fetch(f.route)
  }
}

// 3. 拼装含中文或空格的文件 URL
const url = HostBridge.external.getUrl('data/user-assets', '样例 图片.png');
```

---

## 8. 软件更新通知 (`HostBridge.updates`)

### 8.1 触发机制与服务端格式
- 在 `app.config.json` 中配置 `"updateApiUrl": "https://example.com/update.json"`（留空则关闭）。
- 仅**主窗口**首次加载可信页面成功 **5 秒后** 自动发起一次 `GET` 请求（10 秒超时、不带 Cookie、不跟随重定向、离线/异常静默忽略），请求头附带：
  - `X-App-Id`: `packageName`
  - `X-App-Version`: `version`
- 服务端需返回 HTTP 200 严格 JSON（≤ 64 KB）：
  ```json
  {
    "latestVersion": "1.0.1.0",
    "downloadUrl": "https://example.com/EasyTile-1.0.1.0.exe",
    "releaseNotes": "1. 优化体验\n2. 修复已知问题"
  }
  ```
- 仅当 `latestVersion` 按 1~4 段数字版本号**严格大于**当前 `version`，且 `downloadUrl` 为合法 `http/https` 地址时，母体才向页面派发通知。母体**不会**自动下载或覆盖 EXE。

### 8.2 API 与示例

| 方法 | 返回值 | 说明 |
| --- | --- | --- |
| `updates.onAvailable(cb)` | `Unsubscribe` | 监听新版本通知（若通知先于订阅到达会自动重放） |
| `updates.getLast()` | `UpdateNotice \| null` | 获取最近一次收到的升级通知 |
| `updates.openDownload(url)` | `Promise<void>` | 调用系统默认浏览器打开下载链接 |
| `updates.check()` | `Promise<UpdateCheckResult>` | 手动检查 `app.config.json` 的 `updateApiUrl`，返回 `{ ok, configured, hasUpdate, currentVersion, latestVersion, downloadUrl, releaseNotes, error? }` |

```js
HostBridge.updates.onAvailable((notice) => {
  // notice: { currentVersion, latestVersion, downloadUrl, releaseNotes }
  showUpdateCard(notice, async () => {
    await HostBridge.updates.openDownload(notice.downloadUrl);
  });
});
```

---

## 9. 剪贴板、原生对话框与语音合成

### 剪贴板 (`HostBridge.clipboard`)
- `clipboard.readText(): Promise<string>`
- `clipboard.writeText(text: string): Promise<void>`

### 原生系统弹窗 (`HostBridge.dialogs`)
- `dialogs.message(text: string, title?: string): Promise<void>`
- `dialogs.confirm(text: string, title?: string): Promise<boolean>`

### 语音合成 (`HostBridge.speech`)
- `speech.getVoices(): Promise<VoiceCatalog>` — 获取可用语音列表（本地 SAPI + 在线神经语音）
- `speech.refreshVoices(): Promise<VoiceCatalog>` — 刷新语音目录
- `speech.synthesize({ text, voice?, speed? }): Promise<SpeechAudio>` — 合成语音音频（返回 base64 音频与采样率/时长）
- `speech.preview({ text?, voice?, speed? }): Promise<SpeechAudio>` — 试听指定音色

---

## 9A. 表格读写 (`HostBridge.table`)

宿主原生实现（纯 .NET 4.8，无第三方库），前端无需再打包 SheetJS。

| 方法 | 说明 |
| --- | --- |
| `table.read({ path, sheets?, maxRows?, encoding?, format? })` | 按路径读取 `.xlsx/.xlsm/.xls/.csv/.tsv/.txt`（共享读，Excel 打开中也能读） |
| `table.parse(base64, fileName, options?)` | 读取前端已有的文件内容（例如网页拖放进来的 `File`） |
| `table.pick({ title?, filter?, initialDir?, encoding?, maxRows? })` | 弹出原生打开对话框并直接读取；取消时返回 `{ cancelled: true }` |
| `table.write({ sheets, format?, path?, suggestedName?, saveAs?, bom?, numbersAsNumbers? })` | 写出 `.xlsx`（默认）或 `.csv`；未给 `path` 或 `saveAs:true` 时弹出另存为 |

读取返回：

```ts
{ cancelled?: boolean; path: string | null; name: string; format: "xlsx" | "xls" | "csv" | "tsv";
  sheets: Array<{ name: string; rows: string[][] }> }
```

- `rows` 为 **显示文本**：按单元格数字格式输出（`yyyy-mm-dd`、`0.00%`、`#,##0.00`、中文日期 `yyyy"年"m"月"d"日"` 等），与 Excel 中所见一致；整数（如 13 位条码）完整输出，不会变成科学计数。
- 公式单元格取缓存结果；`.xls` 仅支持 BIFF8（Excel 97-2003），加密文件会给出明确错误。
- CSV 自动识别编码（BOM / UTF-8 / GB18030）与分隔符（`,` `\t` `;` `|`），文本原样保留（`001` 不会变成 `1`）。
- 写入 xlsx 默认全部为文本单元格；`numbersAsNumbers:true` 时把普通数字写成数值（带前导零或超过 15 位的仍按文本，避免丢精度）。

```js
const r = await HostBridge.table.pick();
if (!r.cancelled) console.log(r.sheets[0].rows);
await HostBridge.table.write({ suggestedName: "导出.xlsx", sheets: [{ name: "Sheet1", rows: [["工号","姓名"],["EMP001","张明远"]] }] });
```

## 9B. 矢量 PDF 生成 (`HostBridge.pdf`)

宿主在一个**不可见的 WebView2** 中加载前端提供的 HTML，并调用 `CoreWebView2.PrintToPdfAsync` 输出 PDF。
Chromium 的 PDF 后端会保留矢量：文字（可选中、字体子集嵌入）、SVG 路径/条码均为矢量，位图按原样嵌入。

| 方法 | 说明 |
| --- | --- |
| `pdf.fromHtml(html, options)` | 一步生成；大文档自动按 2MB 分段传输 |
| `pdf.begin()` → `{ jobId }` | 流式：开始一个任务（HTML 写入宿主临时文件） |
| `pdf.append(jobId, chunk)` | 流式：追加 HTML 片段 |
| `pdf.finish(jobId, options)` → `{ cancelled, path, bytes }` | 渲染并保存 |
| `pdf.abort(jobId)` | 放弃任务并清理临时文件 |
| `pdf.pickPath({ suggestedName?, title? })` → `{ cancelled, path }` | 先选保存位置（便于在耗时的排版之前让用户确认） |

`options`：`pageWidthMm`、`pageHeightMm`（必填）、`path?`（不填则弹另存为）、`suggestedName?`、`title?`、`marginTopMm/RightMm/BottomMm/LeftMm?`（默认 0）、`printBackgrounds?`（默认 true）、`scale?`（默认 1）、`open?`（完成后用系统默认程序打开）、`timeoutMs?`（默认 180000）。

就绪约定：宿主等待 `document.readyState === "complete"` 且 `document.fonts` 加载完毕后才打印；页面可以先设 `window.__pdfReady = false`，自己准备好后再改为 `true`。
HTML 建议自带 `@page { size: <W>mm <H>mm; margin: 0 }`，每页一个 `break-after: page` 的容器。页面以独立的 `https://lt-pdf.local/` 源加载，禁止导航到其它地址，资源请内联（`data:` URL）。

```js
const html = `<!doctype html><html><head><style>@page{size:100mm 60mm;margin:0}html,body{margin:0}</style></head>
<body><svg width="100mm" height="60mm" viewBox="0 0 100 60"><text x="5" y="20" font-size="8">矢量文字</text></svg></body></html>`;
const res = await HostBridge.pdf.fromHtml(html, { pageWidthMm: 100, pageHeightMm: 60, suggestedName: "demo.pdf" });
```

---

## 10. 事件订阅与旧版兼容 (`HostBridge.events`)

统一事件订阅入口：`HostBridge.events.on(name, callback)`，返回 `Unsubscribe` 取消函数。

| 事件名 | 回调签名 | 触发时机 |
| --- | --- | --- |
| `'windowState'` | `(state: WindowState, showSystemTaskbar: boolean) => void` | 窗口最大化/还原/最小化/全屏状态变化 |
| `'hostWindow'` | `(event: HostWindowEvent) => void` | 子窗体消息与生命周期（`message`、`opened`、`closed`、`focused`、`close-requested`、`hidden` 等） |
| `'updateAvailable'` | `(notice: UpdateNotice) => void` | 检测到高于当前版本的新版本 |
| `'download'` | `(event: Record<string, unknown>) => void` | 浏览器触发下载并由原生下载服务接管时的进度/完成事件 |

> **v1 兼容**：`HostBridge.minimize()`、`HostBridge.openWindow()`、`HostBridge.onWindowStateChange()`、`HostBridge.invoke(method, ...args)` 等旧版扁平方法继续保留，新代码建议优先使用分组命名空间（`HostBridge.window` / `windows` / `files` / `external` / `updates` / `app`）。

---

## 11. 打包配置与 CLI / `setup.bat` 参考

### 常用 `app.config.json` 字段

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `appName` / `productName` / `outputExe` | `string` | 应用名称、EXE 版本产品名、输出 EXE 路径 |
| `packageName` | `string` | 全局唯一包标识（决定 `%LocalAppData%\<packageName>` 数据目录与单实例互斥） |
| `version` | `string` | 1~4 段数字版本号（如 `"1.0.0.0"`） |
| `updateApiUrl` | `string` | 更新检查 JSON 接口 URL；留空关闭 |
| `virtualHost` / `startPage` | `string` | 虚拟主机域名（默认 `app.local`）与入口 HTML（默认 `index.html`） |
| `externalDirs` | `string \| string[]` | 不嵌入 EXE 的外部资源目录（如 `"weight, models"`） |
| `generateSetupBat` | `boolean` | 编译 EXE 时同步在同级目录生成 `setup.bat` 安装/卸载向导 |
| `setupFileExt` / `setupFileDesc` | `string` | `setup.bat` 可选注册的文件扩展名（如 `".tcalc"`）与文件类型说明 |
| `frameless` / `startMaximized` / `allowMultiInstance` | `boolean` | 无边框、启动最大化、允许多开 |
| `protectExecutable` | `boolean` | 开启 Obfuscar 代码混淆 + `wwwroot.bin` AES-256 加密 |
| `enableDevTools` / `disableDevMode` | `boolean` | 开发者工具开关与生产模式全禁用 |
| `splashMode` | `string` | 启动画面：`"none"` / `"default"` / `"image"` |

### 常用打包命令

```bat
:: 使用根目录 app.config.json 非交互构建单文件 EXE（及可选 setup.bat）
dotnet\dotnet.exe build -y

:: 构建并自动执行 --self-test 自检
dotnet\dotnet.exe debug -y

:: 命令行临时覆盖外部目录与安装脚本参数
dotnet\dotnet.exe build -y --external-dirs "weight,models" --setup-bat true --setup-file-ext ".tcalc"

:: 修改打包器或 GUI 源码后重新编译工具自身
rebuild-tool.bat
rebuild-gui.bat
```
