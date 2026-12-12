import { editor } from "./editor-instance.js";

// Clean, minimal missing-image placeholder SVG (no decorative text: subtle frame + image silhouette + red exclamation badge)
function buildMissingPlaceholderSvg(boxW, boxH) {
  const w = Math.max(48, Math.round((boxW || 160) / 8) * 8);
  const h = Math.max(48, Math.round((boxH || 160) / 8) * 8);
  const cx = w / 2;
  const cy = h / 2;
  const minSide = Math.min(w, h);
  const s = Math.max(0.45, Math.min(1.15, minSide / 120));
  return (
    "data:image/svg+xml;charset=utf-8," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
        `<rect x="1.5" y="1.5" width="${w - 3}" height="${h - 3}" rx="6" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1.5" stroke-dasharray="5 3.5"/>` +
        `<g transform="translate(${cx},${cy}) scale(${s.toFixed(3)})">` +
          `<g transform="translate(0,8)">` +
            `<rect x="-24" y="-17" width="48" height="34" rx="4.5" fill="none" stroke="#94a3b8" stroke-width="2.4"/>` +
            `<circle cx="-10" cy="-5" r="4" fill="#cbd5e1"/>` +
            `<path d="M-19 13 L-6 0 L4 10 L11 3 L19 13 Z" fill="#cbd5e1"/>` +
          `</g>` +
          `<g transform="translate(0,-20)">` +
            `<circle cx="0" cy="0" r="13.5" fill="#ef4444"/>` +
            `<rect x="-1.9" y="-7.5" width="3.8" height="9" rx="1.9" fill="#ffffff"/>` +
            `<circle cx="0" cy="5.5" r="2.1" fill="#ffffff"/>` +
          `</g>` +
        `</g>` +
      "</svg>"
    )
  );
}

const MISSING_PLACEHOLDER_SVG = buildMissingPlaceholderSvg(160, 160);

// 1x1 transparent PNG used for blank fallback during print/PDF export and slim .lblt serialization
const TRANSPARENT_1PX =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

const MAX_IMG_CACHE = 80;
const MAX_RESOLVE_CACHE = 300;

function createLruMap(limit) {
  const map = new Map();
  return {
    get(key) {
      if (!map.has(key)) return undefined;
      const val = map.get(key);
      map.delete(key);
      map.set(key, val);
      return val;
    },
    set(key, val) {
      if (map.has(key)) map.delete(key);
      map.set(key, val);
      while (map.size > limit) {
        const oldest = map.keys().next().value;
        map.delete(oldest);
      }
    },
    has(key) {
      return map.has(key);
    },
    clear() {
      map.clear();
    },
  };
}

const imgElementCache = createLruMap(MAX_IMG_CACHE);
const resolveResultCache = createLruMap(MAX_RESOLVE_CACHE);

function hasHostMediaApi() {
  return !!(window.HostBridge && window.HostBridge.media && typeof window.HostBridge.media.resolve === "function");
}

function getDirOfPath(filePath) {
  if (!filePath) return "";
  const s = String(filePath).replace(/\//g, "\\");
  const idx = s.lastIndexOf("\\");
  return idx > 0 ? s.slice(0, idx) : "";
}

function getContextFallbackDirs() {
  const dirs = [];
  const activeTab = editor.label && editor.label.list
    ? editor.label.list.find((t) => t.id === editor.label.activeId)
    : null;
  if (activeTab && activeTab.filePath) {
    const d = getDirOfPath(activeTab.filePath);
    if (d) dirs.push(d);
  }
  const ed = editor.state && editor.state.excelData;
  if (ed && ed.excelPath) {
    const d = getDirOfPath(ed.excelPath);
    if (d && !dirs.includes(d)) dirs.push(d);
  }
  return dirs;
}

function loadHtmlImage(url) {
  if (!url) return Promise.reject(new Error("Empty image URL"));
  const cached = imgElementCache.get(url);
  if (cached) return cached;

  const promise = new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (typeof img.decode === "function") {
        img.decode().then(() => resolve(img)).catch(() => resolve(img));
      } else {
        resolve(img);
      }
    };
    img.onerror = () => {
      reject(new Error("Image load failed: " + url));
    };
    img.src = url;
  }).catch((err) => {
    // Do not poison LRU cache with failed loads
    if (imgElementCache.get(url) === promise) {
      imgElementCache.set(url, null);
    }
    throw err;
  });

  imgElementCache.set(url, promise);
  return promise;
}

function getResolveKey(req) {
  return [
    req.source || "",
    req.baseDir || "",
    (req.fallbackDirs || []).join("|"),
    req.defaultExt || "",
    req.maxDim || 0,
  ].join("\x1f");
}

export const imageSourceModule = {
  imageProps: {
    MISSING_PLACEHOLDER_SVG,
    TRANSPARENT_1PX,
    _isPrintRenderContext: false,

    ensureConfig: function (obj) {
      if (!obj || obj.type !== "image") return null;
      if (!obj.imageConfig) {
        const w = Math.max(16, Math.round((obj.getScaledWidth ? obj.getScaledWidth() : (obj.width || 100) * (obj.scaleX || 1)) * 10) / 10);
        const h = Math.max(16, Math.round((obj.getScaledHeight ? obj.getScaledHeight() : (obj.height || 100) * (obj.scaleY || 1)) * 10) / 10);
        obj.imageConfig = {
          mode: "embedded",
          sourceType: "static",
          staticPath: "",
          baseDir: "",
          boxWidth: w,
          boxHeight: h,
        };
      } else {
        const cfg = obj.imageConfig;
        if (!cfg.mode) cfg.mode = "embedded";
        if (!cfg.sourceType) cfg.sourceType = "static";
        if (typeof cfg.staticPath !== "string") cfg.staticPath = "";
        if (typeof cfg.baseDir !== "string") cfg.baseDir = "";
        if (!cfg.boxWidth || cfg.boxWidth < 8) {
          cfg.boxWidth = Math.max(16, obj.getScaledWidth ? obj.getScaledWidth() : 100);
        }
        if (!cfg.boxHeight || cfg.boxHeight < 8) {
          cfg.boxHeight = Math.max(16, obj.getScaledHeight ? obj.getScaledHeight() : 100);
        }
      }
      return obj.imageConfig;
    },

    isLinked: function (obj) {
      return !!(obj && obj.type === "image" && obj.imageConfig && obj.imageConfig.mode === "linked");
    },

    isDynamicLinked: function (obj) {
      return !!(this.isLinked(obj) && obj.imageConfig.sourceType === "dynamic");
    },

    resolveRawSource: function (obj, rowData = null, globalCounter = 0, tempVars = null) {
      const cfg = this.ensureConfig(obj);
      if (!cfg || cfg.mode !== "linked") return "";
      if (cfg.sourceType === "dynamic" && obj.smartConfig && Array.isArray(obj.smartConfig.segments)) {
        return obj.smartConfig.segments
          .map((seg) => editor.builder.resolveValue(seg.type, seg.value, rowData, globalCounter, tempVars, seg))
          .join("")
          .trim();
      }
      return (cfg.staticPath || "").trim();
    },

    buildResolveRequest: function (obj, rawSource, maxDim = 640) {
      const cfg = this.ensureConfig(obj);
      return {
        source: rawSource,
        baseDir: (cfg && cfg.baseDir) || "",
        fallbackDirs: getContextFallbackDirs(),
        defaultExt: "",
        maxDim: maxDim > 0 ? Math.round(maxDim) : 0,
        allowRemote: true,
      };
    },

    resolveMediaAsync: async function (req) {
      if (!req || !req.source) {
        return { ok: false, exists: false, kind: "none", error: "未设置图片路径" };
      }
      const key = getResolveKey(req);
      const cached = resolveResultCache.get(key);
      if (cached) return cached;

      let res;
      if (hasHostMediaApi()) {
        try {
          res = await window.HostBridge.media.resolve(req);
        } catch (err) {
          res = { ok: false, exists: false, kind: "none", error: (err && err.message) || "宿主解析失败" };
        }
      } else if (/^https?:\/\//i.test(req.source) || /^data:image\//i.test(req.source)) {
        res = { ok: true, exists: true, kind: "remote", resolvedPath: req.source, proxyUrl: req.source };
      } else {
        res = { ok: false, exists: false, kind: "local", error: "本地路径链接需要在桌面端运行" };
      }
      if (res && res.ok) {
        resolveResultCache.set(key, res);
      }
      return res;
    },

    // Display image completely (proportional contain) within boxWidth/boxHeight without cropping
    applyImageElementWithFit: function (obj, imgEl, isPlaceholder = false) {
      if (!obj || obj.type !== "image" || !imgEl) return;
      const cfg = this.ensureConfig(obj);
      const natW = imgEl.naturalWidth || imgEl.width || 1;
      const natH = imgEl.naturalHeight || imgEl.height || 1;
      const boxW = Math.max(8, cfg.boxWidth || obj.getScaledWidth() || 100);
      const boxH = Math.max(8, cfg.boxHeight || obj.getScaledHeight() || 100);

      const center = obj.getCenterPoint();
      obj.setElement(imgEl);

      let scaleX;
      let scaleY;
      if (isPlaceholder) {
        scaleX = boxW / natW;
        scaleY = boxH / natH;
      } else {
        const sc = Math.min(boxW / natW, boxH / natH);
        scaleX = sc;
        scaleY = sc;
      }

      obj.set({
        cropX: 0,
        cropY: 0,
        width: natW,
        height: natH,
        scaleX,
        scaleY,
        dirty: true,
      });
      obj.setPositionByOrigin(center, "center", "center");
      obj.setCoords();
    },

    // Called after user drags resize handles or edits width/height input on canvas
    syncBoxFromTransform: function (obj) {
      if (!obj || obj.type !== "image" || !obj.imageConfig) return;
      const cfg = obj.imageConfig;
      const newW = Math.max(8, obj.getScaledWidth());
      const newH = Math.max(8, obj.getScaledHeight());
      cfg.boxWidth = Math.round(newW * 10) / 10;
      cfg.boxHeight = Math.round(newH * 10) / 10;
    },

    computePrintMaxDim: function (cfg, dpi = 300) {
      const boxWmm = editor.utils.pxToMm((cfg && cfg.boxWidth) || 100);
      const boxHmm = editor.utils.pxToMm((cfg && cfg.boxHeight) || 100);
      return Math.max(256, Math.min(2400, Math.ceil(((Math.max(boxWmm, boxHmm) * dpi) / 25.4) * 1.15)));
    },

    // Refresh a single linked/dynamic image object for current data row / print context
    refreshImageObject: async function (obj, rowData = null, globalCounter = 0, tempVars = null, options = null) {
      if (!this.isLinked(obj)) return;
      const cfg = this.ensureConfig(obj);
      const isPrint = !!(this._isPrintRenderContext || (options && options.isPrint));
      const maxDim = options && options.maxDim
        ? options.maxDim
        : (options && options.dpi
          ? this.computePrintMaxDim(cfg, options.dpi)
          : Math.max(320, Math.min(1024, Math.ceil(Math.max(cfg.boxWidth, cfg.boxHeight) * 2))));

      const seq = (obj._imgLoadSeq || 0) + 1;
      obj._imgLoadSeq = seq;

      const rawSource = this.resolveRawSource(obj, rowData, globalCounter, tempVars);
      const applyMissing = async () => {
        if (obj._imgLoadSeq !== seq) return;
        obj._isMissingImage = true;
        obj._lastResolvedKey = "";
        const useBlank = isPrint;
        const fallbackUrl = useBlank ? TRANSPARENT_1PX : buildMissingPlaceholderSvg(cfg.boxWidth, cfg.boxHeight);
        try {
          const phImg = await loadHtmlImage(fallbackUrl);
          if (obj._imgLoadSeq !== seq) return;
          this.applyImageElementWithFit(obj, phImg, true);
          obj.set("opacity", useBlank ? 0 : 1);
          editor.canvas?.requestRenderAll();
        } catch (_) {}
      };

      if (!rawSource) {
        await applyMissing();
        return;
      }

      const req = this.buildResolveRequest(obj, rawSource, maxDim);
      const resolved = await this.resolveMediaAsync(req);
      if (obj._imgLoadSeq !== seq) return;

      if (!resolved || !resolved.ok || !resolved.proxyUrl) {
        await applyMissing();
        return;
      }

      const targetKey = `${resolved.proxyUrl}|${Math.round(cfg.boxWidth)}x${Math.round(cfg.boxHeight)}`;
      if (!obj._isMissingImage && obj._lastResolvedKey === targetKey && obj._element && obj.opacity !== 0) {
        return;
      }

      try {
        const imgEl = await loadHtmlImage(resolved.proxyUrl);
        if (obj._imgLoadSeq !== seq) return;
        obj._isMissingImage = false;
        obj._lastResolvedKey = targetKey;
        obj._lastResolvedUrl = resolved.proxyUrl;
        obj._lastResolvedPath = resolved.resolvedPath || rawSource;
        if (obj.opacity === 0) obj.set("opacity", 1);
        this.applyImageElementWithFit(obj, imgEl, false);
        editor.canvas?.requestRenderAll();
      } catch (_) {
        await applyMissing();
      }
    },

    // Batch resolve & concurrently prefetch images for high-throughput batch printing / PDF export
    prefetchBatchForPrint: async function (objects, rows, indices, loopFactor, tempVars, dpi = 300) {
      const linkedImgs = (objects || []).filter((o) => this.isLinked(o));
      if (!linkedImgs.length || !indices || !indices.length) return;

      const reqList = [];
      const seenKeys = new Set();
      const varsByIndex = new Map();

      for (const obj of linkedImgs) {
        const cfg = this.ensureConfig(obj);
        const printMaxDim = this.computePrintMaxDim(cfg, dpi);

        for (const actualIdx of indices) {
          const rowData = rows[Math.floor(actualIdx / loopFactor)];
          let effVars = varsByIndex.get(actualIdx);
          if (!effVars) {
            effVars =
              editor.builder && editor.builder.resolveVariablesForContext
                ? editor.builder.resolveVariablesForContext(rowData, actualIdx, tempVars).effectiveVars
                : tempVars;
            varsByIndex.set(actualIdx, effVars);
          }
          const rawSource = this.resolveRawSource(obj, rowData, actualIdx, effVars);
          if (!rawSource) continue;
          const req = this.buildResolveRequest(obj, rawSource, printMaxDim);
          const key = getResolveKey(req);
          if (seenKeys.has(key) || resolveResultCache.has(key)) continue;
          seenKeys.add(key);
          reqList.push({ key, req });
        }
      }

      if (!reqList.length) return;

      const urlsToLoad = [];
      if (hasHostMediaApi() && typeof window.HostBridge.media.resolveBatch === "function") {
        // Resolve in chunks of 80 in single IPC round-trips
        for (let i = 0; i < reqList.length; i += 80) {
          const slice = reqList.slice(i, i + 80);
          try {
            const batchRes = await window.HostBridge.media.resolveBatch(slice.map((s) => s.req));
            const items = (batchRes && batchRes.items) || [];
            for (let j = 0; j < slice.length; j++) {
              const r = items[j];
              if (r && r.ok && r.proxyUrl) {
                resolveResultCache.set(slice[j].key, r);
                if (!imgElementCache.has(r.proxyUrl)) urlsToLoad.push(r.proxyUrl);
              }
            }
          } catch (_) {}
        }
      } else {
        for (const item of reqList) {
          const r = await this.resolveMediaAsync(item.req);
          if (r && r.ok && r.proxyUrl && !imgElementCache.has(r.proxyUrl)) {
            urlsToLoad.push(r.proxyUrl);
          }
        }
      }

      // Warm browser image decode cache with bounded concurrency = 6
      const uniqueUrls = Array.from(new Set(urlsToLoad));
      const CONCURRENCY = 6;
      let cursor = 0;
      const worker = async () => {
        while (cursor < uniqueUrls.length) {
          const url = uniqueUrls[cursor++];
          try {
            await loadHtmlImage(url);
          } catch (_) {}
        }
      };
      const workers = [];
      for (let w = 0; w < Math.min(CONCURRENCY, uniqueUrls.length); w++) {
        workers.push(worker());
      }
      await Promise.all(workers);
    },

    // Sliding-window pipelined prefetcher for huge print/PDF runs (1,000~10,000+ unique photos):
    // Keeps active + lookahead windows strictly under MAX_IMG_CACHE (80) to eliminate LRU thrashing & upfront stalls.
    createPrintWindowPrefetcher: function (objects, rows, orderedIndices, loopFactor, tempVars, dpi = 300, windowSize = 36) {
      const linkedImgs = (objects || []).filter((o) => this.isLinked(o));
      const list = Array.isArray(orderedIndices) ? orderedIndices : [];
      if (!linkedImgs.length || !list.length) {
        return {
          ensureForIndex: async () => {},
          ensureForPosition: async () => {},
        };
      }

      const safeWin = Math.max(8, Math.min(windowSize || 36, Math.floor(MAX_IMG_CACHE / 2) - 4));
      const indexToPos = new Map();
      for (let i = 0; i < list.length; i++) {
        if (!indexToPos.has(list[i])) indexToPos.set(list[i], i);
      }

      const windowPromises = new Map();
      const startWindow = (winIdx) => {
        if (winIdx < 0) return Promise.resolve();
        const start = winIdx * safeWin;
        if (start >= list.length) return Promise.resolve();
        if (windowPromises.has(winIdx)) return windowPromises.get(winIdx);
        const slice = list.slice(start, start + safeWin);
        const p = this.prefetchBatchForPrint(linkedImgs, rows, slice, loopFactor, tempVars, dpi).catch(() => {});
        windowPromises.set(winIdx, p);
        // Release old window promise references so Map stays tiny
        if (windowPromises.size > 4) {
          for (const k of windowPromises.keys()) {
            if (k < winIdx - 1) windowPromises.delete(k);
          }
        }
        return p;
      };

      return {
        ensureForPosition: async (pos) => {
          const winIdx = Math.floor(Math.max(0, pos) / safeWin);
          const curPromise = startWindow(winIdx);
          // Kick off next window concurrently in background while current window renders
          startWindow(winIdx + 1);
          await curPromise;
        },
        ensureForIndex: async (actualIdx) => {
          const pos = indexToPos.get(actualIdx);
          if (pos === undefined) return;
          const winIdx = Math.floor(pos / safeWin);
          const curPromise = startWindow(winIdx);
          startWindow(winIdx + 1);
          await curPromise;
        },
      };
    },

    // Silently prefetch next 2 rows while user navigates records on canvas
    prefetchAdjacentRows: function (currentIndex) {
      if (!editor.canvas || !editor.state.dataRows || !editor.state.dataRows.length) return;
      const linkedImgs = editor.canvas.getObjects().filter((o) => this.isDynamicLinked(o));
      if (!linkedImgs.length) return;
      const loopFactor = (editor.print && editor.print.getLoopFactor) ? Math.max(1, editor.print.getLoopFactor()) : 1;
      const maxIdx = editor.state.dataRows.length * loopFactor - 1;
      const nextIndices = [];
      for (let d = 1; d <= 2; d++) {
        if (currentIndex + d <= maxIdx) nextIndices.push(currentIndex + d);
      }
      if (!nextIndices.length) return;
      this.prefetchBatchForPrint(linkedImgs, editor.state.dataRows, nextIndices, loopFactor, editor.state.tempPrintVars, 150).catch(() => {});
    },

    // Strip transient proxy URLs / Data URLs from linked images when saving .lblt so project files stay compact
    sanitizeForSave: function (exportData) {
      const objs = exportData && exportData.fabricJSON && Array.isArray(exportData.fabricJSON.objects)
        ? exportData.fabricJSON.objects
        : null;
      if (!objs) return;
      for (const o of objs) {
        if (o && o.type === "image" && o.imageConfig && o.imageConfig.mode === "linked") {
          const curScaledW = Math.max(8, (o.width || 1) * (o.scaleX || 1));
          const curScaledH = Math.max(8, (o.height || 1) * (o.scaleY || 1));
          o.src = TRANSPARENT_1PX;
          o.cropX = 0;
          o.cropY = 0;
          o.width = 1;
          o.height = 1;
          o.scaleX = curScaledW;
          o.scaleY = curScaledH;
        }
      }
    },

    // Ensure linked image JSON entries have a valid instant src before Fabric loadFromJSON (avoids stale proxy 404 or flash)
    prepareLoadedJSON: function (fabricJSON) {
      if (!fabricJSON || !Array.isArray(fabricJSON.objects)) return fabricJSON;
      for (const o of fabricJSON.objects) {
        if (o && o.type === "image" && o.imageConfig && o.imageConfig.mode === "linked") {
          if (!o.src || o.src.indexOf("__host_media__") >= 0) {
            o.src = TRANSPARENT_1PX;
          }
        }
      }
      return fabricJSON;
    },

    // ---------- UI Panel Actions ----------
    setMode: async function (mode) {
      const obj = editor.canvas?.getActiveObject();
      if (!obj || obj.type !== "image") return;
      const cfg = this.ensureConfig(obj);
      if (cfg.mode === mode) return;

      if (mode === "linked") {
        // Backup embedded src in memory for painless toggle-back
        if (!obj._isMissingImage && obj.getSrc) {
          const curSrc = obj.getSrc();
          if (curSrc && curSrc.startsWith("data:image/") && curSrc !== MISSING_PLACEHOLDER_SVG && curSrc !== TRANSPARENT_1PX) {
            obj._embeddedBackupSrc = curSrc;
          }
        }
        cfg.mode = "linked";
        cfg.boxWidth = Math.max(16, Math.round(obj.getScaledWidth() * 10) / 10);
        cfg.boxHeight = Math.max(16, Math.round(obj.getScaledHeight() * 10) / 10);
        if (cfg.sourceType === "dynamic" && (!obj.smartConfig || !Array.isArray(obj.smartConfig.segments))) {
          obj.smartConfig = { segments: [{ type: "fixed", value: cfg.staticPath || "" }] };
        }
        this.syncUI(obj);
        await editor.builder.refreshObjectAndRender(obj);
        if (editor.canvasNav) editor.canvasNav.updateVisibility();
        if (editor.history && !editor.history.isProcessing) editor.history.saveState();
      } else {
        await this.convertToEmbedded(obj);
      }
    },

    convertToEmbedded: async function (targetObj = null) {
      const obj = targetObj || editor.canvas?.getActiveObject();
      if (!obj || obj.type !== "image") return;
      const cfg = this.ensureConfig(obj);

      let embeddedDataUrl = null;
      if (!obj._isMissingImage && obj._element) {
        try {
          const el = obj._element;
          const natW = el.naturalWidth || el.width;
          const natH = el.naturalHeight || el.height;
          if (natW > 1 && natH > 1) {
            const c = document.createElement("canvas");
            const maxD = 1200;
            const sc = Math.min(1, maxD / Math.max(natW, natH));
            c.width = Math.max(1, Math.round(natW * sc));
            c.height = Math.max(1, Math.round(natH * sc));
            const ctx = c.getContext("2d");
            ctx.drawImage(el, 0, 0, c.width, c.height);
            embeddedDataUrl = c.toDataURL("image/png");
            c.width = 0;
            c.height = 0;
          }
        } catch (err) {
          console.warn("Convert linked image to embedded failed:", err);
        }
      }
      if (!embeddedDataUrl && obj._embeddedBackupSrc) {
        embeddedDataUrl = obj._embeddedBackupSrc;
      }

      cfg.mode = "embedded";
      obj._isMissingImage = false;
      obj._lastResolvedKey = "";
      if (obj.opacity === 0) obj.set("opacity", 1);

      if (embeddedDataUrl) {
        try {
          const imgEl = await loadHtmlImage(embeddedDataUrl);
          this.applyImageElementWithFit(obj, imgEl, false);
          // Persist embedded src on Fabric object
          obj.setSrc(embeddedDataUrl, () => {
            this.applyImageElementWithFit(obj, obj._element, false);
            editor.canvas?.requestRenderAll();
          }, { crossOrigin: "anonymous" });
        } catch (_) {}
      } else {
        toast.info("已切换为嵌入模式，请点击「替换图片」选择本地图片");
      }

      this.syncUI(obj);
      editor.canvas?.requestRenderAll();
      if (editor.canvasNav) editor.canvasNav.updateVisibility();
      if (editor.history && !editor.history.isProcessing) editor.history.saveState();
    },

    setSourceType: async function (sourceType) {
      const obj = editor.canvas?.getActiveObject();
      if (!obj || obj.type !== "image") return;
      const cfg = this.ensureConfig(obj);
      cfg.mode = "linked";
      cfg.sourceType = sourceType === "dynamic" ? "dynamic" : "static";
      if (cfg.sourceType === "dynamic") {
        if (!obj.smartConfig || !Array.isArray(obj.smartConfig.segments) || obj.smartConfig.segments.length === 0) {
          const ed = editor.state.excelData;
          const sheetNames = (ed && Array.isArray(ed.sheetNames)) ? ed.sheetNames : [];
          const multi = sheetNames.length > 1;
          const curSheet = (ed && ed.currentSheet) || sheetNames[0] || "";
          const orderedSheets = curSheet && sheetNames.includes(curSheet)
            ? [curSheet, ...sheetNames.filter((s) => s !== curSheet)]
            : sheetNames;
          const photoRe = /照|图|头像|photo|img|image|pic|url|path/i;
          let pickedVal = "";
          for (const sheet of orderedSheets) {
            const list = (ed.allHeaders && ed.allHeaders[sheet]) || [];
            const hit = list.find((h) => photoRe.test(h));
            if (hit) {
              pickedVal = multi ? `${sheet}:${hit}` : hit;
              break;
            }
          }
          if (!pickedVal) {
            const headers = editor.state.headers || [];
            if (headers.length) pickedVal = multi && curSheet ? `${curSheet}:${headers[0]}` : headers[0];
          }
          obj.smartConfig = {
            segments: pickedVal
              ? [{ type: "datasource", value: pickedVal }]
              : [{ type: "fixed", value: cfg.staticPath || "" }],
          };
        }
      }
      this.syncUI(obj);
      await editor.builder.refreshObjectAndRender(obj);
      if (editor.history && !editor.history.isProcessing) editor.history.saveState();
    },

    updateField: async function (key, value, saveHistory = true) {
      const obj = editor.canvas?.getActiveObject();
      if (!obj || obj.type !== "image") return;
      const cfg = this.ensureConfig(obj);
      cfg[key] = value;

      obj._lastResolvedKey = "";
      this.syncUI(obj);
      await editor.builder.refreshObjectAndRender(obj);
      if (saveHistory && editor.history && !editor.history.isProcessing) editor.history.saveState();
    },

    bindQuickDatasourceField: async function (colValue) {
      const obj = editor.canvas?.getActiveObject();
      if (!obj || obj.type !== "image") return;
      const cfg = this.ensureConfig(obj);
      cfg.mode = "linked";
      cfg.sourceType = "dynamic";
      if (colValue) {
        obj.smartConfig = { segments: [{ type: "datasource", value: colValue }] };
      } else {
        obj.smartConfig = { segments: [{ type: "fixed", value: "" }] };
      }
      obj._lastResolvedKey = "";
      this.syncUI(obj);
      await editor.builder.refreshObjectAndRender(obj);
      if (editor.history && !editor.history.isProcessing) editor.history.saveState();
    },

    pickLocalFile: async function () {
      const obj = editor.canvas?.getActiveObject();
      if (!obj || obj.type !== "image") return;
      const cfg = this.ensureConfig(obj);
      if (!hasHostMediaApi()) {
        toast.warning("本地路径浏览需要在桌面客户端中使用，网页端可直接填写 HTTP(S) 图片链接");
        return;
      }
      try {
        const res = await window.HostBridge.media.pickFile({
          title: "选择链接图片文件",
          initialDir: cfg.baseDir || getDirOfPath(cfg.staticPath) || getContextFallbackDirs()[0] || "",
        });
        if (!res || res.cancelled || !res.path) return;
        cfg.mode = "linked";
        cfg.sourceType = "static";
        cfg.staticPath = res.path;
        obj._lastResolvedKey = "";
        this.syncUI(obj);
        await editor.builder.refreshObjectAndRender(obj);
        if (editor.canvasNav) editor.canvasNav.updateVisibility();
        if (editor.history && !editor.history.isProcessing) editor.history.saveState();
      } catch (err) {
        toast.error("选择图片失败：" + ((err && err.message) || err));
      }
    },

    pickBaseFolder: async function () {
      const obj = editor.canvas?.getActiveObject();
      if (!obj || obj.type !== "image") return;
      const cfg = this.ensureConfig(obj);
      if (!hasHostMediaApi()) {
        toast.warning("选择本地目录需要在桌面客户端中使用");
        return;
      }
      try {
        const res = await window.HostBridge.media.pickFolder({
          title: "选择图片所在基础目录（如员工照片文件夹）",
          initialDir: cfg.baseDir || getContextFallbackDirs()[0] || "",
        });
        if (!res || res.cancelled || !res.path) return;
        cfg.baseDir = res.path;
        obj._lastResolvedKey = "";
        this.syncUI(obj);
        await editor.builder.refreshObjectAndRender(obj);
        if (editor.canvasNav) editor.canvasNav.updateVisibility();
        if (editor.history && !editor.history.isProcessing) editor.history.saveState();
      } catch (err) {
        toast.error("选择目录失败：" + ((err && err.message) || err));
      }
    },

    refreshAllLinked: async function (clearHostCache = true) {
      resolveResultCache.clear();
      imgElementCache.clear();
      if (clearHostCache && hasHostMediaApi() && typeof window.HostBridge.media.clearCache === "function") {
        try { await window.HostBridge.media.clearCache(); } catch (_) {}
      }
      if (!editor.canvas) return;
      const objs = editor.canvas.getObjects().filter((o) => this.isLinked(o));
      for (const o of objs) o._lastResolvedKey = "";
      await editor.builder.refreshAllText();
      toast.success("已刷新链接图片");
    },

    syncUI: function (obj) {
      if (!obj || obj.type !== "image") return;
      const cfg = this.ensureConfig(obj);
      const isLinked = cfg.mode === "linked";
      const isDynamic = isLinked && cfg.sourceType === "dynamic";

      const btnEmb = document.getElementById("img-mode-embedded");
      const btnLnk = document.getElementById("img-mode-linked");
      const activeCls = "flex-1 py-1 text-xs font-semibold rounded bg-white text-blue-600 shadow-sm transition-all cursor-pointer";
      const idleCls = "flex-1 py-1 text-xs font-medium rounded text-slate-500 hover:text-slate-700 transition-all cursor-pointer";
      if (btnEmb) btnEmb.className = isLinked ? idleCls : activeCls;
      if (btnLnk) btnLnk.className = isLinked ? activeCls : idleCls;

      document.getElementById("img-embedded-panel")?.classList.toggle("hidden", isLinked);
      document.getElementById("img-linked-panel")?.classList.toggle("hidden", !isLinked);

      const srcStaticBtn = document.getElementById("img-src-static");
      const srcDynBtn = document.getElementById("img-src-dynamic");
      if (srcStaticBtn) srcStaticBtn.className = isDynamic ? idleCls : activeCls;
      if (srcDynBtn) srcDynBtn.className = isDynamic ? activeCls : idleCls;

      document.getElementById("img-static-url-wrap")?.classList.toggle("hidden", isDynamic);
      document.getElementById("img-dynamic-opts-wrap")?.classList.toggle("hidden", !isDynamic);

      // Keep generic content-builder panel hidden for images since #img-quick-field handles datasource binding directly
      const cbPanel = editor.dom.contentBuilder;
      if (cbPanel) {
        cbPanel.classList.add("hidden");
      }

      const pathInput = document.getElementById("img-link-path");
      if (pathInput && document.activeElement !== pathInput) pathInput.value = cfg.staticPath || "";

      const baseDirInput = document.getElementById("img-base-dir");
      if (baseDirInput && document.activeElement !== baseDirInput) baseDirInput.value = cfg.baseDir || "";

      // Populate quick datasource field select (supports multiple worksheets)
      const fieldSel = document.getElementById("img-quick-field");
      if (fieldSel) {
        const ed = editor.state.excelData;
        const sheetNames = (ed && Array.isArray(ed.sheetNames)) ? ed.sheetNames : [];
        const multi = sheetNames.length > 1;
        const curSheet = (ed && ed.currentSheet) || "";
        let curSingleField = "";
        if (obj.smartConfig && Array.isArray(obj.smartConfig.segments) && obj.smartConfig.segments.length === 1 && obj.smartConfig.segments[0].type === "datasource") {
          curSingleField = obj.smartConfig.segments[0].value || "";
        }
        const hasAnyField = sheetNames.some((s) => ((ed.allHeaders && ed.allHeaders[s]) || []).length > 0);
        fieldSel.innerHTML = "";
        const placeholderOpt = document.createElement("option");
        placeholderOpt.value = "";
        placeholderOpt.textContent = hasAnyField ? "-- 选择数据源图片字段 --" : "未导入 Excel 数据源";
        fieldSel.appendChild(placeholderOpt);

        const curHasSheetPrefix = curSingleField.includes(":");
        sheetNames.forEach((sheet) => {
          const headers = (ed.allHeaders && ed.allHeaders[sheet]) || [];
          if (!headers.length) return;
          const container = multi ? document.createElement("optgroup") : fieldSel;
          if (multi) container.label = sheet;
          headers.forEach((h) => {
            const val = multi ? `${sheet}:${h}` : h;
            const opt = document.createElement("option");
            opt.value = val;
            opt.textContent = val;
            if (val === curSingleField || (!curHasSheetPrefix && sheet === curSheet && h === curSingleField)) {
              opt.selected = true;
            }
            container.appendChild(opt);
          });
          if (multi) fieldSel.appendChild(container);
        });
      }
    },
  },
};
