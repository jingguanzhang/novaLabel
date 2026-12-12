/** HostBridge API v2. Automatically injected by the desktop host; no import needed.
 * The native file protocol/container remains v1; the declarations below describe the host API.
 */
declare namespace WebViewHost {
  interface TableReadResult {
    cancelled?: boolean;
    path: string | null;
    name: string;
    format: 'xlsx' | 'xls' | 'csv' | 'tsv';
    sheets: Array<{ name: string; rows: string[][] }>;
  }
  interface PdfRenderOptions {
    pageWidthMm: number; pageHeightMm: number;
    path?: string; suggestedName?: string; title?: string;
    marginTopMm?: number; marginRightMm?: number; marginBottomMm?: number; marginLeftMm?: number;
    printBackgrounds?: boolean; scale?: number; landscape?: boolean; open?: boolean; timeoutMs?: number;
  }
  interface PdfRenderResult { ok: boolean; cancelled: boolean; path?: string; bytes: number }
  type Unsubscribe = () => void;
  type CloseGuard = () => boolean | Promise<boolean>;
  type WindowState = 'normal' | 'minimized' | 'maximized' | 'fullscreen';
  interface AppInfo {
    appName: string; packageName: string; version: string; arch: 'x86';
    clr: string; frameless: boolean; allowMultiInstance: boolean;
  }
  interface UpdateNotice {
    currentVersion: string; latestVersion: string; downloadUrl: string; releaseNotes: string;
  }
  interface UpdateCheckResult {
    ok: boolean; configured: boolean; hasUpdate: boolean;
    currentVersion: string; latestVersion: string; downloadUrl: string; releaseNotes: string;
    error?: string;
  }
  interface ExternalDirInfo {
    name: string; urlPrefix: string; absoluteUrl: string; exists: boolean;
  }
  interface ExternalFileEntry {
    dir: string; name: string; relativePath: string; route: string; url: string;
    ext: string; mimeType: string; bytes: number; modifiedUtc: string;
  }
  interface ExternalFileListResult {
    dir: string; exists: boolean; files: ExternalFileEntry[];
  }
  interface ExternalListOptions {
    dir?: string; recursive?: boolean; extensions?: string[];
  }
  interface WindowInfo {
    state: WindowState; frameless: boolean; resizable: boolean;
    maximizable: boolean; minimizable: boolean;
  }
  interface ChromeOptions {
    titleSelector?: string; noDragSelector?: string;
    resizeEdges?: boolean; doubleClickMaximize?: boolean;
  }
  interface WindowOptions {
    id?: string; url: string; title?: string;
    width?: number; height?: number; minWidth?: number; minHeight?: number;
    maxWidth?: number; maxHeight?: number; x?: number; y?: number;
    frameless?: boolean; modal?: boolean; resizable?: boolean;
    maximized?: boolean; center?: boolean; showInTaskbar?: boolean;
    topMost?: boolean; minimizable?: boolean; maximizable?: boolean;
    /** Ask the opener via close-requested before a user-initiated OS close. */
    interceptClose?: boolean;
    backgroundColor?: string;
  }
  interface WindowResult {
    ok: boolean; error?: string; id?: string; url?: string; alreadyOpen?: boolean;
    windows?: Array<Record<string, unknown>>;
    [key: string]: unknown;
  }
  /** `closed` is sent after managed child/WebView disposal returns.
   * `close-deferred` means a close was cancelled or a document guard is pending.
   * `close-failed` reports a managed close failure. Native third-party failures may bypass events. */
  interface HostWindowEvent {
    type: 'host_window'; event: string; from: string; to: string;
    id: string; payload: unknown;
  }
  interface FileOptions {
    path?: string; encoding?: 'utf8' | 'base64'; format?: string;
    filter?: string; suggestedName?: string; content?: string;
    saveAs?: boolean; revision?: string;
  }
  /** Native file failures carry a category; transport/setup errors may not. */
  interface FileError extends Error {
    code?: 'FILE_NOT_FOUND' | 'DIRECTORY_NOT_FOUND' | 'DRIVE_NOT_FOUND' | 'ACCESS_DENIED' | 'INVALID_DATA' | 'IO_ERROR' | 'FILE_ERROR';
  }
  interface FileReply {
    type: 'files_response'; ok: boolean; cancelled: boolean;
    path: string | null; name: string | null; content: string | null;
    bytes: number; revision: string | null; modifiedUtc: string | null;
  }
  interface Files {
    version: 1;
    open(options?: FileOptions): Promise<FileReply>;
    read(options: FileOptions & {path: string}): Promise<FileReply>;
    save(options: FileOptions): Promise<FileReply>;
    onOpen(callback: (paths: string[]) => void | Promise<void>): Unsubscribe;
    setCloseGuard(callback: CloseGuard | null): Promise<unknown>;
    ready(): Promise<unknown>;
    enableDrop(element?: Document | HTMLElement, onError?: (error: Error) => void): Unsubscribe;
  }
  interface Voice {
    id: string; name: string; lang: string; gender: string;
    isNeural: boolean; source: string;
  }
  interface VoiceCatalog {code: 0; message: string; defaultVoice: string; voices: Voice[];}
  interface SpeechOptions {text: string; voice?: string; speed?: number;}
  interface SpeechAudio {
    audio: string; format: string; sampleRate: number;
    duration: number; voice: string; engine: string;
  }
  interface WindowAPI {
    minimize(): Promise<WindowState>;
    maximize(showSystemTaskbar?: boolean): Promise<WindowState | void>;
    restore(): Promise<WindowState>;
    toggleMaximize(showSystemTaskbar?: boolean): Promise<WindowState | void>;
    close(): Promise<void>; drag(): Promise<void>; resize(direction: string): Promise<void>;
    toggleFullscreen(): Promise<WindowState>; setTitle(title: string): Promise<void>;
    setSize(width: number, height: number): Promise<void>; center(): Promise<void>;
    setTopMost(value: boolean): Promise<boolean>; getState(): Promise<WindowState>;
    getInfo(): Promise<WindowInfo>; configureChrome(options: ChromeOptions): void;
  }
  interface API {
    apiVersion: 2;
    available(): boolean;
    app: {getInfo(): Promise<AppInfo>; openExternal(url: string): Promise<void>; openDevTools(): Promise<void>};
    /** Only the main trusted page receives the automatic, one-per-process notice. */
    updates: {
      getLast(): UpdateNotice | null;
      onAvailable(callback: (notice: UpdateNotice) => void): Unsubscribe;
      /** Explicit user action: open an HTTP(S) URL in the system default browser. */
      openDownload(url: string): Promise<void>;
      /** Manual update check against app.config.json updateApiUrl via native host. */
      check(): Promise<UpdateCheckResult>;
    };
    /** Unembedded external resource directories mounted beside the EXE (configured via app.config.json externalDirs). */
    external: {
      getDirs(): Promise<ExternalDirInfo[]>;
      listFiles(dir?: string | ExternalListOptions, options?: ExternalListOptions): Promise<ExternalFileListResult>;
      exists(dir: string, relativePath?: string): Promise<boolean>;
      getUrl(dir: string, relativePath?: string): string;
    };
    window: WindowAPI;
    windows: {
      open(options: WindowOptions): Promise<WindowResult>;
      close(id: string): Promise<WindowResult>; hide(id: string, token?: string): Promise<WindowResult>;
      focus(id: string): Promise<WindowResult>;
      list(): Promise<WindowResult>; post(id: string, payload: unknown): Promise<WindowResult>;
      postToOpener(payload: unknown): Promise<WindowResult>;
      onEvent(callback: (event: HostWindowEvent) => void): Unsubscribe;
    };
    files: Files;
    lifecycle: Pick<Files, 'onOpen' | 'setCloseGuard' | 'ready'>;
    clipboard: {readText(): Promise<string>; writeText(text: string): Promise<void>};
    dialogs: {message(text: string, title?: string): Promise<void>; confirm(text: string, title?: string): Promise<boolean>};
    speech: {
      getVoices(): Promise<VoiceCatalog>; refreshVoices(): Promise<VoiceCatalog>;
      synthesize(options: SpeechOptions): Promise<SpeechAudio>;
      preview(options?: Partial<SpeechOptions>): Promise<SpeechAudio>;
    };
    fonts: {
      list(): Promise<{
        fonts: Array<{
          family: string;
          displayName: string;
          fullName: string;
          style: string;
          weight: number;
          faceIndex: number;
          filePath: string;
        }>;
      }>;
      getData(options: {
        family?: string;
        fullName?: string;
        style?: string;
        filePath?: string;
        faceIndex?: number;
      }): Promise<{
        ok: boolean;
        family: string;
        fullName: string;
        mimeType: string;
        dataBase64: string;
      }>;
    };
    table: {
      read(options: string | { path?: string; content?: string; name?: string; format?: string; encoding?: string; sheets?: string[]; maxRows?: number }): Promise<TableReadResult>;
      parse(base64: string, fileName?: string, options?: { format?: string; encoding?: string; sheets?: string[]; maxRows?: number }): Promise<TableReadResult>;
      pick(options?: { title?: string; filter?: string; initialDir?: string; encoding?: string; maxRows?: number }): Promise<TableReadResult>;
      write(options: {
        sheets: Array<{ name?: string; rows: string[][] }>;
        format?: 'xlsx' | 'csv'; path?: string; suggestedName?: string; title?: string;
        saveAs?: boolean; bom?: boolean; numbersAsNumbers?: boolean;
      }): Promise<{ cancelled: boolean; path: string; bytes: number }>;
    };
    pdf: {
      begin(): Promise<{ ok: boolean; jobId: string }>;
      append(jobId: string, chunk: string): Promise<{ ok: boolean; jobId: string; bytes: number }>;
      finish(jobId: string, options: PdfRenderOptions): Promise<PdfRenderResult>;
      abort(jobId: string): Promise<{ ok: boolean; cancelled: boolean }>;
      pickPath(options?: { suggestedName?: string; title?: string }): Promise<{ ok: boolean; cancelled: boolean; path?: string }>;
      fromHtml(html: string, options: PdfRenderOptions & { chunkSize?: number }): Promise<PdfRenderResult>;
    };
    printer: {
      list(): Promise<{
        printers: Array<{
          name: string; driverName: string; portName: string; status: string; statusText: string;
          isDefault: boolean; isOffline: boolean; dpiX: number; dpiY: number;
          detectedLanguage: string; detectedReason: string; jobs: number;
          paperSizes?: Array<{ name: string; rawKind: number; widthMm: number; heightMm: number }>;
          paperSources?: Array<{ name: string; rawKind: number }>;
        }>;
        defaultPrinter: string;
        languages: Array<{ id: string; name: string; description: string; isRaw: boolean }>;
      }>;
      getLanguages(): Promise<Array<{ id: string; name: string; description: string; isRaw: boolean }>>;
      print(job: {
        printerName?: string; language?: string; dpi?: number;
        widthMm: number; heightMm: number; gapMm?: number;
        paperType?: 'gap' | 'blackmark' | 'continuous';
        paperName?: string; paperRawKind?: number;
        paperSourceName?: string; paperSourceRawKind?: number;
        density?: number; speed?: number; dither?: 'threshold' | 'floyd';
        threshold?: number; copies?: number; cut?: boolean; landscape?: boolean; isRoll?: boolean;
        printToFile?: boolean; outputFilePath?: string;
        jobName?: string; pages: string[];
      }): Promise<{ ok: boolean; cancelled?: boolean; printerName: string; languageUsed: string; dpiUsed: number; pagesPrinted: number; bytesSent: number; outputFilePath?: string; message: string }>;
      printRaw(options: { printerName?: string; data: string; encoding?: 'utf8' | 'gbk' | 'ascii' | 'base64'; jobName?: string }): Promise<{ ok: boolean; printerName: string; bytesSent: number; message: string }>;
      testPage(options?: { printerName?: string; language?: string; dpi?: number; widthMm?: number; heightMm?: number; gapMm?: number; paperType?: string; density?: number; speed?: number; printToFile?: boolean; outputFilePath?: string }): Promise<{ ok: boolean; cancelled?: boolean; outputFilePath?: string; message: string }>;
      preview(options: {
        printerName?: string; language?: string; dpi?: number;
        widthMm: number; heightMm: number;
        paperName?: string; paperRawKind?: number;
        paperSourceName?: string; paperSourceRawKind?: number;
        landscape?: boolean; isRoll?: boolean;
        dither?: 'threshold' | 'floyd'; threshold?: number;
        showGuides?: boolean; page: string;
      }): Promise<{
        ok: boolean; mode: 'GDI_DRIVER' | 'RAW_1BIT';
        printerName: string; languageUsed: string;
        dpiX: number; dpiY: number;
        driverPaperName: string; driverPaperWidthMm: number; driverPaperHeightMm: number; driverLandscape: boolean;
        hardMarginLeftMm: number; hardMarginTopMm: number; hardMarginRightMm: number; hardMarginBottomMm: number;
        printableWidthMm: number; printableHeightMm: number;
        requestedWidthMm: number; requestedHeightMm: number;
        imageDataUrl: string; pixelWidth: number; pixelHeight: number;
        warnings: string[]; summary: string;
      }>;
      showProperties(options: {
        printerName?: string; widthMm?: number; heightMm?: number;
        paperName?: string; paperRawKind?: number;
        paperSourceName?: string; paperSourceRawKind?: number;
        copies?: number; landscape?: boolean; isRoll?: boolean;
      }): Promise<{
        ok: boolean; cancelled: boolean; printerName: string;
        paperName: string; paperRawKind: number; paperWidthMm: number; paperHeightMm: number;
        paperSourceName: string; paperSourceRawKind: number;
        landscape: boolean; copies: number; dpiX: number; dpiY: number;
        hasCustomDevMode: boolean;
        paperSizes?: Array<{ name: string; rawKind: number; widthMm: number; heightMm: number }>;
        paperSources?: Array<{ name: string; rawKind: number }>;
        message: string;
      }>;
    };
    media: {
      pickFile(options?: { title?: string; filter?: string; initialDir?: string }): Promise<{
        cancelled: boolean; path?: string; name?: string; dir?: string;
      }>;
      pickFolder(options?: { title?: string; initialDir?: string }): Promise<{
        cancelled: boolean; path?: string;
      }>;
      resolve(options: {
        source: string; baseDir?: string; fallbackDirs?: string[];
        defaultExt?: string; maxDim?: number; allowRemote?: boolean;
      }): Promise<{
        ok: boolean; exists: boolean; kind: 'local' | 'remote' | 'none';
        resolvedPath?: string; proxyUrl?: string; mimeType?: string;
        mtimeMs?: number; bytes?: number; error?: string;
      }>;
      resolveBatch(items: Array<{
        source: string; baseDir?: string; fallbackDirs?: string[];
        defaultExt?: string; maxDim?: number; allowRemote?: boolean;
      }>): Promise<{
        items: Array<{
          ok: boolean; exists: boolean; kind: 'local' | 'remote' | 'none';
          resolvedPath?: string; proxyUrl?: string; mimeType?: string;
          mtimeMs?: number; bytes?: number; error?: string;
        }>;
      }>;
      clearCache(): Promise<boolean>;
    };
    events: {
      on(name: 'hostWindow', callback: (event: HostWindowEvent) => void): Unsubscribe;
      on(name: 'updateAvailable', callback: (notice: UpdateNotice) => void): Unsubscribe;
      on(name: 'windowState', callback: (state: WindowState, showSystemTaskbar: boolean) => void): Unsubscribe;
      on(name: 'download', callback: (event: Record<string, unknown>) => void): Unsubscribe;
    };
    /** Compatibility: old flat APIs remain available. Prefer grouped APIs above. */
    minimize: WindowAPI['minimize']; maximize: WindowAPI['maximize']; restore: WindowAPI['restore'];
    toggleMaximize: WindowAPI['toggleMaximize']; close: WindowAPI['close'];
    dragWindow: WindowAPI['drag']; resizeWindow: WindowAPI['resize']; fullscreen: WindowAPI['toggleFullscreen'];
    setTitle: WindowAPI['setTitle']; setSize: WindowAPI['setSize']; centerWindow: WindowAPI['center'];
    setTopMost: WindowAPI['setTopMost']; getWindowState: WindowAPI['getState']; openDevTools(): Promise<void>;
    openWindow(options: WindowOptions): Promise<WindowResult>; closeWindow(id: string): Promise<WindowResult>;
    hideWindow(id: string, token?: string): Promise<WindowResult>; focusWindow(id: string): Promise<WindowResult>; listWindows(): Promise<WindowResult>;
    postToWindow(id: string, payload: unknown): Promise<WindowResult>; postToOpener(payload: unknown): Promise<WindowResult>;
    onHostWindow(callback: (event: HostWindowEvent) => void): Unsubscribe;
    onWindowStateChange(callback: (state: WindowState, taskbar: boolean) => void): Unsubscribe;
    onDownload(callback: (event: Record<string, unknown>) => void): Unsubscribe;
    invoke(name: string, ...args: unknown[]): Promise<unknown>;
  }
}
declare const HostBridge: WebViewHost.API;
declare const AppBridge: WebViewHost.API;
interface Window {HostBridge: WebViewHost.API; AppBridge: WebViewHost.API;}
