import { editor } from "./editor-instance.js";

export const printModule = {
  print: {
    _currentTab: "single",
    _blobUrls: [],
    _singleBlobUrl: null,
    _refreshTimer: null,
    _printers: [],
    _languages: [],
    _printersLoaded: false,
    _isPrinting: false,
    _PREF_KEY: "novalabel_printer_prefs_v1",
    _SILENT_PRINT_KEY: "novalabel_silent_print_v1",
    _defaultPrinterName: "",
    _missingBoundPrinterName: "",
    _driverPreviewSeq: 0,
    _metricsCache: new Map(),
    _metricsInFlight: new Map(),
    _loadPrintersPromise: null,
    _canvasRenderChain: Promise.resolve(),
    _devModeVersion: 0,
    _suppressAutoRefresh: false,

    _invalidateMetricsCache: function () {
      this._metricsCache.clear();
      this._metricsInFlight.clear();
      this._devModeVersion++;
    },

    _runWithCanvasLock: function (fn) {
      const prev = this._canvasRenderChain || Promise.resolve();
      const next = prev.then(fn, fn);
      this._canvasRenderChain = next.catch(() => {});
      return next;
    },

    _restoreCanvasFromJsonAsync: function (json, prevBg) {
      return new Promise((resolve) => {
        if (editor.imageProps) editor.imageProps._isPrintRenderContext = false;
        editor.canvas.backgroundColor = prevBg;
        const restoreJson = editor.imageProps ? editor.imageProps.prepareLoadedJSON(json) : json;
        try {
          editor.canvas.loadFromJSON(restoreJson, () => {
            try {
              if (editor.shapes) editor.shapes.restoreLoadedShapes(editor.canvas);
              editor.builder.refreshAllText();
              editor.canvas.requestRenderAll();
            } finally {
              resolve();
            }
          });
        } catch (_) {
          resolve();
        }
      });
    },

    _disposeCanvasList: function (list) {
      if (!Array.isArray(list) || list.length === 0) return;
      const seen = new Set();
      for (let i = 0; i < list.length; i++) {
        const cvs = list[i];
        if (cvs && !seen.has(cvs)) {
          seen.add(cvs);
          this._disposeCanvas(cvs);
        }
      }
      list.length = 0;
    },

    _hasNativePrinter: function () {
      return !!(window.HostBridge && typeof window.HostBridge.available === "function" && window.HostBridge.available() && window.HostBridge.printer);
    },

    _hasDriverPreview: function () {
      return !!(this._hasNativePrinter() && typeof window.HostBridge.printer.preview === "function");
    },

    _isModalOpen: function () {
      const modal = document.getElementById("print-modal");
      return !!(modal && !modal.classList.contains("hidden"));
    },

    _isDriverPreviewActive: function () {
      if (!this._hasDriverPreview()) return false;
      const printerName = document.getElementById("print-printer-select")?.value || "";
      return !!printerName;
    },

    _getCanvasContentBoundsMm: function (pxX = 0, pxY = 0) {
      if (!editor.canvas || typeof editor._getObjectLogicalCorners !== "function") {
        return { hasOverflow: false, hasContent: false, minXMm: 0, minYMm: 0, maxXMm: 0, maxYMm: 0 };
      }
      const baseW = editor.utils.mmToPx(editor.state.widthMm);
      const baseH = editor.utils.mmToPx(editor.state.heightMm);
      const objs = editor.canvas.getObjects();
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      let hasOverflow = false;
      let hasContent = false;
      const EPS = 0.5;
      for (let i = 0; i < objs.length; i++) {
        const obj = objs[i];
        if (!obj || obj.visible === false || obj.opacity === 0) continue;
        if (obj.isTableCell) continue;
        if (editor.table && obj === editor.table.selectionRect) continue;
        const isTextLike = obj.type === "text" || obj.type === "i-text" || obj.type === "textbox";
        const corners =
          isTextLike && typeof editor._getObjectVisualLogicalCorners === "function"
            ? editor._getObjectVisualLogicalCorners(obj)
            : editor._getObjectLogicalCorners(obj);
        if (!corners) continue;
        const objEps = isTextLike ? 1.0 : EPS;
        hasContent = true;
        for (let k = 0; k < corners.length; k++) {
          const x = corners[k].x + pxX;
          const y = corners[k].y + pxY;
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
          if (x < -objEps || x > baseW + objEps || y < -objEps || y > baseH + objEps) {
            hasOverflow = true;
          }
        }
      }
      if (!hasContent) {
        return { hasOverflow: false, hasContent: false, minXMm: 0, minYMm: 0, maxXMm: 0, maxYMm: 0 };
      }
      return {
        hasOverflow: hasOverflow,
        hasContent: true,
        minXMm: editor.utils.pxToMm(minX),
        minYMm: editor.utils.pxToMm(minY),
        maxXMm: editor.utils.pxToMm(maxX),
        maxYMm: editor.utils.pxToMm(maxY),
      };
    },

    _hasCanvasOverflow: function (pxX = 0, pxY = 0) {
      return this._getCanvasContentBoundsMm(pxX, pxY).hasOverflow;
    },

    _updateDriverPreviewMeta: function (drvRes, hasCanvasOverflow = false) {
      const wrap = document.getElementById("print-overflow-warning");
      const textEl = document.getElementById("print-overflow-warning-text");
      if (!wrap || !textEl) return;

      const msgs = [];
      if (hasCanvasOverflow) {
        msgs.push("元素超出标签边界");
      }
      if (drvRes && Array.isArray(drvRes.warnings)) {
        for (let i = 0; i < drvRes.warnings.length; i++) {
          const w = drvRes.warnings[i];
          if (!w) continue;
          msgs.push(w);
        }
      }

      if (msgs.length > 0) {
        const joined = msgs.join(" · ");
        textEl.textContent = joined;
        wrap.title = joined;
        wrap.classList.remove("hidden");
      } else {
        textEl.textContent = "";
        wrap.title = "";
        wrap.classList.add("hidden");
      }
    },

    _fmtPreviewMm: function (v) {
      return String(Number((Number(v) || 0).toFixed(1)));
    },

    _buildMetricsCacheKey: function (printerName, resolvedLang, dpi, widthMm, heightMm, isRoll, landscape, paperRawKind, paperName, paperSourceRawKind) {
      return [
        printerName || "",
        resolvedLang || "GDI",
        dpi || 0,
        Math.round((widthMm || 0) * 100),
        Math.round((heightMm || 0) * 100),
        isRoll ? 1 : 0,
        landscape ? 1 : 0,
        paperRawKind || 0,
        paperName || "",
        paperSourceRawKind || 0,
        this._devModeVersion || 0,
      ].join("|");
    },

    _getCachedPaperMetrics: function (widthMm, heightMm, isRoll, landscape) {
      const printerName = document.getElementById("print-printer-select")?.value || "";
      if (!printerName || !this._hasDriverPreview()) return { cached: false, metrics: null, key: "" };
      const resolvedLang = this.getResolvedLanguage();
      const dpi = this.getTargetDpi(resolvedLang);
      if (resolvedLang !== "GDI") {
        return {
          cached: true,
          key: "",
          metrics: {
            ok: true,
            mode: "RAW_1BIT",
            printerName,
            languageUsed: resolvedLang,
            dpiX: dpi,
            dpiY: dpi,
            driverPaperWidthMm: widthMm,
            driverPaperHeightMm: heightMm,
            driverLandscape: false,
            hardMarginLeftMm: 0,
            hardMarginTopMm: 0,
            hardMarginRightMm: 0,
            hardMarginBottomMm: 0,
            printableWidthMm: widthMm,
            printableHeightMm: heightMm,
            requestedWidthMm: widthMm,
            requestedHeightMm: heightMm,
            clampedByPrinterMax: false,
            warnings: [],
          },
        };
      }
      const { paperName, paperRawKind } = this._getSelectedPaperPreset();
      const { paperSourceRawKind } = this._getSelectedPaperSource();
      const key = this._buildMetricsCacheKey(
        printerName,
        resolvedLang,
        dpi,
        widthMm,
        heightMm,
        isRoll,
        landscape,
        paperRawKind,
        paperName,
        paperSourceRawKind
      );
      if (this._metricsCache.has(key)) {
        return { cached: true, metrics: this._metricsCache.get(key), key };
      }
      return { cached: false, metrics: null, key };
    },

    _fetchPaperMetrics: async function (widthMm, heightMm, isRoll, landscape, seq) {
      const printerName = document.getElementById("print-printer-select")?.value || "";
      if (!printerName || !this._hasDriverPreview()) return null;

      const cachedInfo = this._getCachedPaperMetrics(widthMm, heightMm, isRoll, landscape);
      if (cachedInfo.cached) return cachedInfo.metrics;

      const resolvedLang = this.getResolvedLanguage();
      const dpi = this.getTargetDpi(resolvedLang);
      const { paperName, paperRawKind } = this._getSelectedPaperPreset();
      const { paperSourceName, paperSourceRawKind } = this._getSelectedPaperSource();

      const key = cachedInfo.key;
      let reqPromise = key ? this._metricsInFlight.get(key) : null;
      if (!reqPromise) {
        reqPromise = window.HostBridge.printer
          .preview({
            printerName,
            language: resolvedLang,
            dpi,
            widthMm,
            heightMm,
            paperName,
            paperRawKind,
            paperSourceName,
            paperSourceRawKind,
            landscape: !!landscape,
            isRoll: !!isRoll,
            metricsOnly: true,
          })
          .then((res) => {
            if (res && res.ok && key) {
              if (this._metricsCache.size >= 64) {
                const firstKey = this._metricsCache.keys().next().value;
                if (firstKey !== undefined) this._metricsCache.delete(firstKey);
              }
              this._metricsCache.set(key, res);
            }
            return res;
          })
          .finally(() => {
            if (key && this._metricsInFlight.get(key) === reqPromise) {
              this._metricsInFlight.delete(key);
            }
          });
        if (key) this._metricsInFlight.set(key, reqPromise);
      }

      try {
        const res = await reqPromise;
        if (seq !== this._driverPreviewSeq) return null;
        return res;
      } catch (err) {
        if (seq !== this._driverPreviewSeq) return null;
        return null;
      }
    },

    _hasDynamicPrintContent: function () {
      let hasDynamic = false;
      const checkSegs = (segments) => {
        if (!Array.isArray(segments)) return;
        for (let i = 0; i < segments.length; i++) {
          const t = segments[i] && segments[i].type;
          if (t && t !== "fixed") {
            hasDynamic = true;
            return;
          }
        }
      };
      const inspectObj = (o) => {
        if (!o || hasDynamic) return;
        if (o.type === "image" && editor.imageProps && editor.imageProps.isLinked(o)) {
          // Linked images (both static file paths and dynamic paths) require DPI-aware print refresh
          hasDynamic = true;
          return;
        }
        if (o.smartConfig) {
          checkSegs(o.smartConfig.segments);
        }
        if (!hasDynamic && o.customType === "table" && o.tableData && Array.isArray(o.tableData.data)) {
          for (let r = 0; r < o.tableData.data.length && !hasDynamic; r++) {
            const row = o.tableData.data[r];
            for (let c = 0; c < row.length && !hasDynamic; c++) {
              checkSegs(row[c] && row[c].smartConfig && row[c].smartConfig.segments);
            }
          }
        }
        if (!hasDynamic && o.type === "group" && Array.isArray(o._objects)) {
          for (let k = 0; k < o._objects.length && !hasDynamic; k++) {
            inspectObj(o._objects[k]);
          }
        }
      };
      const objs = editor.canvas ? editor.canvas.getObjects() : [];
      for (let i = 0; i < objs.length && !hasDynamic; i++) {
        inspectObj(objs[i]);
      }
      if (!hasDynamic && editor.table && editor.table.isEditing && editor.table.activeTableData) {
        const data = editor.table.activeTableData.data || [];
        for (let r = 0; r < data.length && !hasDynamic; r++) {
          for (let c = 0; c < data[r].length && !hasDynamic; c++) {
            checkSegs(data[r][c] && data[r][c].smartConfig && data[r][c].smartConfig.segments);
          }
        }
      }
      return hasDynamic;
    },

    _hasSerialContent: function () {
      let hasSerial = false;
      const checkSerialSegs = (segments) => {
        if (segments && segments.some((s) => s.type === "serial")) hasSerial = true;
      };
      const objs = editor.canvas ? editor.canvas.getObjects() : [];
      objs.forEach((o) => {
        if (o.smartConfig && (o.type !== "image" || (editor.imageProps && editor.imageProps.isDynamicLinked(o)))) {
          checkSerialSegs(o.smartConfig.segments);
        }
        if (o.customType === "table" && o.tableData) {
          o.tableData.data.forEach((row) => row.forEach((c) => checkSerialSegs(c.smartConfig?.segments)));
        }
      });
      if (editor.table && editor.table.isEditing && editor.table.activeTableData) {
        editor.table.activeTableData.data.forEach((row) => row.forEach((c) => checkSerialSegs(c.smartConfig?.segments)));
      }
      return hasSerial;
    },

    _renderMonochrome1BitCanvas: function (sourceCanvas, widthMm, heightMm, dpi, dither, threshold) {
      const rawW = Math.max(8, Math.round((widthMm * dpi) / 25.4));
      const rawH = Math.max(8, Math.round((heightMm * dpi) / 25.4));
      // Keep native 1:1 printer dots up to 1600px (covers 203 DPI up to 200mm & 300 DPI up to 135mm)
      const maxDim = 1600;
      const scale = Math.min(1, maxDim / Math.max(rawW, rawH));
      const w = Math.max(8, Math.round(rawW * scale));
      const h = Math.max(8, Math.round(rawH * scale));

      const out = document.createElement("canvas");
      out.width = w;
      out.height = h;
      const ctx = out.getContext("2d", { willReadFrequently: true });
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      if (sourceCanvas.width !== w || sourceCanvas.height !== h) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
      } else {
        ctx.imageSmoothingEnabled = false;
      }
      ctx.drawImage(sourceCanvas, 0, 0, w, h);

      const imgData = ctx.getImageData(0, 0, w, h);
      const data = imgData.data;
      const th = Math.max(1, Math.min(254, threshold || 128));
      const useFloyd = String(dither || "").toLowerCase() === "floyd";

      if (!useFloyd) {
        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3];
          let gray = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
          if (a < 255) gray = 255 - a + (gray * a) / 255;
          const v = gray < th ? 15 : 255;
          data[i] = v;
          data[i + 1] = v;
          data[i + 2] = v;
          data[i + 3] = 255;
        }
      } else {
        const lum = new Float32Array(w * h);
        for (let p = 0, i = 0; p < lum.length; p++, i += 4) {
          const a = data[i + 3];
          let gray = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
          if (a < 255) gray = 255 - a + (gray * a) / 255;
          lum[p] = gray;
        }
        for (let y = 0; y < h; y++) {
          const row = y * w;
          for (let x = 0; x < w; x++) {
            const idx = row + x;
            const oldVal = lum[idx];
            const isBlack = oldVal < th;
            const newVal = isBlack ? 0 : 255;
            const err = oldVal - newVal;
            const v = isBlack ? 15 : 255;
            const di = idx * 4;
            data[di] = v;
            data[di + 1] = v;
            data[di + 2] = v;
            data[di + 3] = 255;
            if (x + 1 < w) lum[idx + 1] += err * (7 / 16);
            if (y + 1 < h) {
              const nextRow = row + w;
              if (x > 0) lum[nextRow + x - 1] += err * (3 / 16);
              lum[nextRow + x] += err * (5 / 16);
              if (x + 1 < w) lum[nextRow + x + 1] += err * (1 / 16);
            }
          }
        }
      }
      ctx.putImageData(imgData, 0, 0);
      return out;
    },

    _traceLabelShapePath: function (ctx, x, y, w, h, shape, pxPerMm = 0) {
      if (shape === "circle") {
        ctx.ellipse(x + w / 2, y + h / 2, Math.max(0.5, w / 2), Math.max(0.5, h / 2), 0, 0, Math.PI * 2);
      } else if (shape === "rounded") {
        const r = pxPerMm > 0
          ? Math.min(3.5 * pxPerMm, Math.min(w, h) * 0.18)
          : Math.min(w, h) * 0.12;
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
      } else {
        ctx.rect(x, y, w, h);
      }
    },

    // ===== 分割线（裁切线）=====
    // 把每个标签槽位的四条边合并成去重后的水平/垂直线段：
    // 间距为 0 时相邻标签共用的边只画一次（线条重合），同一直线上相接的边合并为一段，虚线节奏连续。
    // rects: [{ xMm, yMm, wMm, hMm }]，返回 { h: [{ y, x1, x2 }], v: [{ x, y1, y2 }] }（单位 mm）
    _cutLineSegments: function (rects, epsMm = 0.02) {
      const hMap = new Map();
      const vMap = new Map();
      const keyOf = (val) => Math.round(val / epsMm);
      const push = (map, pos, a, b) => {
        const k = keyOf(pos);
        let entry = map.get(k);
        if (!entry) {
          entry = { pos, spans: [] };
          map.set(k, entry);
        }
        entry.spans.push([Math.min(a, b), Math.max(a, b)]);
      };
      for (let i = 0; i < (rects || []).length; i++) {
        const r = rects[i];
        if (!r || !(r.wMm > 0) || !(r.hMm > 0)) continue;
        const x1 = r.xMm, y1 = r.yMm, x2 = r.xMm + r.wMm, y2 = r.yMm + r.hMm;
        push(hMap, y1, x1, x2);
        push(hMap, y2, x1, x2);
        push(vMap, x1, y1, y2);
        push(vMap, x2, y1, y2);
      }
      const merge = (map, mk) => {
        const out = [];
        map.forEach((entry) => {
          const spans = entry.spans.sort((p, q) => p[0] - q[0]);
          let cur = null;
          for (let i = 0; i < spans.length; i++) {
            const sp = spans[i];
            if (cur && sp[0] <= cur[1] + epsMm) {
              cur[1] = Math.max(cur[1], sp[1]);
            } else {
              if (cur) out.push(mk(entry.pos, cur[0], cur[1]));
              cur = [sp[0], sp[1]];
            }
          }
          if (cur) out.push(mk(entry.pos, cur[0], cur[1]));
        });
        return out;
      };
      return {
        h: merge(hMap, (y, a, b) => ({ y, x1: a, x2: b })),
        v: merge(vMap, (x, a, b) => ({ x, y1: a, y2: b })),
      };
    },

    // 在位图上绘制分割线：线条以标签边界为中心（不内缩），相邻标签的边完全重合。
    // opts: { lineWidth, color, dash: [on, off] | null, shape, canvasW, canvasH }
    _strokeCutLines: function (ctx, rects, pxPerMmX, pxPerMmY, opts = {}) {
      if (!ctx || !Array.isArray(rects) || rects.length === 0) return;
      const lw = Math.max(1, opts.lineWidth || 1);
      const shape = opts.shape || "rect";
      const W = opts.canvasW || ctx.canvas.width;
      const H = opts.canvasH || ctx.canvas.height;
      const half = lw / 2;
      const crisp = Math.round(lw) % 2 === 1 ? 0.5 : 0;
      const px = (mm) => Math.round(mm * pxPerMmX) + crisp;
      const py = (mm) => Math.round(mm * pxPerMmY) + crisp;
      const clampX = (v) => Math.min(W - half, Math.max(half, v));
      const clampY = (v) => Math.min(H - half, Math.max(half, v));
      ctx.save();
      ctx.lineWidth = lw;
      ctx.strokeStyle = opts.color || "#2563eb";
      ctx.setLineDash(opts.dash || []);
      ctx.lineCap = "butt";
      if (shape === "rect") {
        const segs = this._cutLineSegments(rects);
        ctx.beginPath();
        for (let i = 0; i < segs.h.length; i++) {
          const s = segs.h[i];
          const y = clampY(py(s.y));
          ctx.moveTo(px(s.x1) - crisp, y);
          ctx.lineTo(px(s.x2) - crisp, y);
        }
        for (let i = 0; i < segs.v.length; i++) {
          const s = segs.v[i];
          const x = clampX(px(s.x));
          ctx.moveTo(x, py(s.y1) - crisp);
          ctx.lineTo(x, py(s.y2) - crisp);
        }
        ctx.stroke();
      } else {
        const avg = (pxPerMmX + pxPerMmY) / 2;
        for (let i = 0; i < rects.length; i++) {
          const r = rects[i];
          if (!r) continue;
          ctx.beginPath();
          this._traceLabelShapePath(ctx, r.xMm * pxPerMmX, r.yMm * pxPerMmY, r.wMm * pxPerMmX, r.hMm * pxPerMmY, shape, avg);
          ctx.stroke();
        }
      }
      ctx.restore();
    },

    // 矢量 PDF 用：整页一张 SVG 叠加层绘制去重后的分割线
    _cutLinesSvg: function (rects, pageW, pageH) {
      if (!rects || !rects.length) return "";
      const shape = (editor.state && editor.state.labelShape) || "rect";
      const f = (v) => (Math.round(v * 1000) / 1000).toString();
      let body = "";
      if (shape === "rect") {
        const segs = this._cutLineSegments(rects);
        let d = "";
        segs.h.forEach((s) => (d += `M${f(s.x1)} ${f(s.y)}H${f(s.x2)}`));
        segs.v.forEach((s) => (d += `M${f(s.x)} ${f(s.y1)}V${f(s.y2)}`));
        body = `<path d="${d}"/>`;
      } else {
        rects.forEach((r) => {
          if (shape === "circle") {
            body += `<ellipse cx="${f(r.xMm + r.wMm / 2)}" cy="${f(r.yMm + r.hMm / 2)}" rx="${f(r.wMm / 2)}" ry="${f(r.hMm / 2)}"/>`;
          } else {
            const rr = Math.min(3.5, Math.min(r.wMm, r.hMm) * 0.18);
            body += `<rect x="${f(r.xMm)}" y="${f(r.yMm)}" width="${f(r.wMm)}" height="${f(r.hMm)}" rx="${f(rr)}"/>`;
          }
        });
      }
      return (
        `<svg class="cut" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(pageW)} ${f(pageH)}" preserveAspectRatio="none">` +
        `<g fill="none" stroke="#2563eb" stroke-width="0.3" stroke-dasharray="1.2 0.9">${body}</g></svg>`
      );
    },

    _drawThinSlotBorders: function (ctx, slotRects, pxPerMmX, pxPerMmY) {
      if (!ctx || !Array.isArray(slotRects) || slotRects.length === 0) return;
      const shape = (editor.state && editor.state.labelShape) || "rect";
      const avgPxPerMm = (pxPerMmX + pxPerMmY) / 2;
      // 直角标签：相邻标签的轮廓合并去重，0 间距时只显示一条线
      if (shape === "rect") {
        const filled = slotRects.filter((r) => r && !r.isEmpty);
        if (filled.length) {
          this._strokeCutLines(ctx, filled, pxPerMmX, pxPerMmY, { lineWidth: 1, color: "rgba(148, 163, 184, 0.72)", dash: null, shape: "rect" });
        }
      }
      ctx.save();
      for (let i = 0; i < slotRects.length; i++) {
        const s = slotRects[i];
        if (!s) continue;
        if (shape === "rect" && !s.isEmpty) continue;
        const x = Math.round(s.xMm * pxPerMmX) + 0.5;
        const y = Math.round(s.yMm * pxPerMmY) + 0.5;
        const w = Math.max(1, Math.round(s.wMm * pxPerMmX) - 1);
        const h = Math.max(1, Math.round(s.hMm * pxPerMmY) - 1);
        const lw = shape === "rect" ? 1 : Math.max(1.2, Math.min(2.2, avgPxPerMm * 0.18));
        const inset = lw / 2;
        const rx = shape === "rect" ? x : x + inset;
        const ry = shape === "rect" ? y : y + inset;
        const rw = shape === "rect" ? w : Math.max(1, w - lw);
        const rh = shape === "rect" ? h : Math.max(1, h - lw);
        if (s.isEmpty) {
          ctx.fillStyle = "rgba(241, 245, 249, 0.65)";
          ctx.beginPath();
          this._traceLabelShapePath(ctx, rx, ry, rw, rh, shape, avgPxPerMm);
          ctx.fill();
          ctx.strokeStyle = "rgba(148, 163, 184, 0.8)";
          ctx.lineWidth = lw;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          this._traceLabelShapePath(ctx, rx, ry, rw, rh, shape, avgPxPerMm);
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.strokeStyle = shape === "rect" ? "rgba(148, 163, 184, 0.72)" : "rgba(100, 116, 139, 0.68)";
          ctx.lineWidth = lw;
          ctx.setLineDash([]);
          ctx.beginPath();
          this._traceLabelShapePath(ctx, rx, ry, rw, rh, shape, avgPxPerMm);
          ctx.stroke();
        }
      }
      ctx.restore();
    },

    // Commercial-grade WYSIWYG preview compositor (BarTender / NiceLabel style):
    // Renders the complete printable paper AND any overflowing content outside the paper boundary
    // (visually distinguished via clean translucent red overlay and red dashed cut boundary)
    // directly in JS Canvas in ~5-15ms without slow GDI PreviewPrintController roundtrips.
    _composeCommercialPreview: function (contentCanvas, contentWidthMm, contentHeightMm, metrics, contentBounds = null, opts = {}) {
      const hasExplicitPreset = !!opts.hasExplicitPreset;
      const resolvedLang = opts.resolvedLang || this.getResolvedLanguage();
      const thinSlotRects = Array.isArray(opts.thinSlotRects) ? opts.thinSlotRects : null;
      const dither = document.getElementById("print-dither")?.value || "threshold";
      const threshold = parseInt(document.getElementById("print-threshold")?.value || "128", 10) || 128;

      if (metrics && metrics.mode === "RAW_1BIT") {
        const dpi = metrics.dpiX || this.getTargetDpi(resolvedLang);
        const dotCanvas = this._renderMonochrome1BitCanvas(contentCanvas, contentWidthMm, contentHeightMm, dpi, dither, threshold);
        if (thinSlotRects && thinSlotRects.length > 0) {
          const dCtx = dotCanvas.getContext("2d");
          this._drawThinSlotBorders(
            dCtx,
            thinSlotRects,
            dotCanvas.width / Math.max(1, contentWidthMm),
            dotCanvas.height / Math.max(1, contentHeightMm)
          );
        }
        return {
          canvas: dotCanvas,
          mode: "RAW_1BIT",
          warnings: [],
          clippedByPaper: false,
        };
      }

      const paperW = metrics && metrics.driverPaperWidthMm > 0 ? metrics.driverPaperWidthMm : (opts.fallbackPaperW || contentWidthMm);
      const paperH = metrics && metrics.driverPaperHeightMm > 0 ? metrics.driverPaperHeightMm : (opts.fallbackPaperH || contentHeightMm);
      const hardLeftMm = (metrics && metrics.hardMarginLeftMm) || 0;
      const hardTopMm = (metrics && metrics.hardMarginTopMm) || 0;
      const hardRightMm = (metrics && metrics.hardMarginRightMm) || 0;
      const hardBottomMm = (metrics && metrics.hardMarginBottomMm) || 0;
      const printableWmm = (metrics && metrics.printableWidthMm > 0) ? metrics.printableWidthMm : Math.max(1, paperW - hardLeftMm - hardRightMm);
      const printableHmm = (metrics && metrics.printableHeightMm > 0) ? metrics.printableHeightMm : Math.max(1, paperH - hardTopMm - hardBottomMm);

      const overflowRight = contentWidthMm > paperW + 0.8;
      const overflowBottom = contentHeightMm > paperH + 0.8;
      const clippedByPaper = overflowRight || overflowBottom;

      const totalWmm = Math.max(paperW, contentWidthMm);
      const totalHmm = Math.max(paperH, contentHeightMm);

      const maxDim = Math.max(960, Math.min(2400, Math.round(opts.maxDim || 1440)));
      const uiScale = Math.max(1, maxDim / 960);
      const pxPerMm = maxDim / Math.max(1, totalWmm, totalHmm);
      const outW = Math.max(32, Math.round(totalWmm * pxPerMm));
      const outH = Math.max(32, Math.round(totalHmm * pxPerMm));
      const paperPxW = Math.min(outW, Math.max(1, Math.round(paperW * pxPerMm)));
      const paperPxH = Math.min(outH, Math.max(1, Math.round(paperH * pxPerMm)));
      const contentPxW = Math.max(1, Math.round(contentWidthMm * pxPerMm));
      const contentPxH = Math.max(1, Math.round(contentHeightMm * pxPerMm));

      const out = document.createElement("canvas");
      out.width = outW;
      out.height = outH;
      const ctx = out.getContext("2d");
      const isExactContentSize = contentCanvas.width === contentPxW && contentCanvas.height === contentPxH;
      ctx.imageSmoothingEnabled = !isExactContentSize;
      if (!isExactContentSize) ctx.imageSmoothingQuality = "high";

      // 1. Base background + crisp white printable physical paper area
      ctx.fillStyle = clippedByPaper ? "#fff5f5" : "#ffffff";
      ctx.fillRect(0, 0, outW, outH);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, paperPxW, paperPxH);

      // 2. Printable region: draw content at 100% crisp opacity + optional thin multi-column separator
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, paperPxW, paperPxH);
      ctx.clip();
      ctx.drawImage(contentCanvas, 0, 0, contentPxW, contentPxH);
      if (thinSlotRects && thinSlotRects.length > 0) {
        this._drawThinSlotBorders(ctx, thinSlotRects, pxPerMm, pxPerMm);
      }
      ctx.restore();

      // 3. Overflow region (outside paperW x paperH): render full content with clean translucent red cover (no hatch texture)
      if (clippedByPaper) {
        const drawOverflowStrip = (rx, ry, rw, rh) => {
          if (rw <= 0 || rh <= 0) return;
          ctx.save();
          ctx.beginPath();
          ctx.rect(rx, ry, rw, rh);
          ctx.clip();
          ctx.globalAlpha = 0.72;
          ctx.drawImage(contentCanvas, 0, 0, contentPxW, contentPxH);
          ctx.globalAlpha = 1;
          if (thinSlotRects && thinSlotRects.length > 0) {
            this._drawThinSlotBorders(ctx, thinSlotRects, pxPerMm, pxPerMm);
          }
          ctx.fillStyle = "rgba(239, 68, 68, 0.18)";
          ctx.fillRect(rx, ry, rw, rh);
          ctx.restore();
        };

        if (overflowRight) {
          drawOverflowStrip(paperPxW, 0, outW - paperPxW, outH);
        }
        if (overflowBottom) {
          drawOverflowStrip(0, paperPxH, paperPxW, outH - paperPxH);
        }
      }

      // 4. Hard unprintable margin overlay (only when actual content enters driver hard margins)
      const hasHardMargin = hardLeftMm > 0.3 || hardTopMm > 0.3 || hardRightMm > 0.3 || hardBottomMm > 0.3;
      let contentHitsHardMargin = false;
      if (hasHardMargin && contentBounds && contentBounds.hasContentBounds) {
        const hitLeft = hardLeftMm > 0.3 && contentBounds.minXMm < hardLeftMm - 0.15;
        const hitTop = hardTopMm > 0.3 && contentBounds.minYMm < hardTopMm - 0.15;
        const hitRight = hardRightMm > 0.3 && !overflowRight && contentBounds.maxXMm > paperW - hardRightMm + 0.15;
        const hitBottom = hardBottomMm > 0.3 && !overflowBottom && contentBounds.maxYMm > paperH - hardBottomMm + 0.15;
        contentHitsHardMargin = hitLeft || hitTop || hitRight || hitBottom;
      }

      if (contentHitsHardMargin) {
        const pl = Math.round(hardLeftMm * pxPerMm);
        const pt = Math.round(hardTopMm * pxPerMm);
        const pr = Math.min(paperPxW, Math.round((hardLeftMm + printableWmm) * pxPerMm));
        const pb = Math.min(paperPxH, Math.round((hardTopMm + printableHmm) * pxPerMm));
        ctx.save();
        ctx.fillStyle = "rgba(239, 68, 68, 0.16)";
        if (pt > 0) ctx.fillRect(0, 0, paperPxW, pt);
        if (pb < paperPxH) ctx.fillRect(0, pb, paperPxW, paperPxH - pb);
        if (pl > 0) ctx.fillRect(0, pt, pl, Math.max(0, pb - pt));
        if (pr < paperPxW) ctx.fillRect(pr, pt, paperPxW - pr, Math.max(0, pb - pt));

        ctx.strokeStyle = "rgba(220, 38, 38, 0.85)";
        ctx.lineWidth = Math.max(1.5, 1.5 * uiScale);
        ctx.setLineDash([Math.round(5 * uiScale), Math.round(3 * uiScale)]);
        ctx.strokeRect(pl + 0.5, pt + 0.5, Math.max(1, pr - pl - 1), Math.max(1, pb - pt - 1));
        ctx.restore();
      }

      // 5. Crisp red dashed paper cut boundary line(s) + subtle overflow badge when overflowing
      if (clippedByPaper) {
        ctx.save();
        ctx.strokeStyle = "#dc2626";
        ctx.lineWidth = Math.max(2, 2 * uiScale);
        ctx.setLineDash([Math.round(7 * uiScale), Math.round(4 * uiScale)]);
        if (overflowRight) {
          ctx.beginPath();
          ctx.moveTo(paperPxW, 0);
          ctx.lineTo(paperPxW, outH);
          ctx.stroke();
        }
        if (overflowBottom) {
          ctx.beginPath();
          ctx.moveTo(0, paperPxH);
          ctx.lineTo(outW, paperPxH);
          ctx.stroke();
        }
        ctx.setLineDash([]);

        // Draw subtle corner badge inside the largest overflow zone if spacious enough
        const badgeText = "超出区域 · 不打印";
        const badgeFontPx = Math.round(11 * uiScale);
        ctx.font = `600 ${badgeFontPx}px 'Microsoft YaHei', sans-serif`;
        const textW = ctx.measureText(badgeText).width;
        const bw = Math.round(textW + 14 * uiScale);
        const bh = Math.round(22 * uiScale);
        const pad = Math.round(8 * uiScale);
        let bx = -1;
        let by = -1;
        if (overflowRight && outW - paperPxW >= bw + pad * 2 && outH >= bh + pad * 2) {
          bx = outW - bw - pad;
          by = pad;
        } else if (overflowBottom && outH - paperPxH >= bh + pad * 2 && outW >= bw + pad * 2) {
          bx = outW - bw - pad;
          by = outH - bh - pad;
        }
        if (bx >= 0 && by >= 0) {
          ctx.fillStyle = "rgba(220, 38, 38, 0.88)";
          const r = Math.round(4 * uiScale);
          ctx.beginPath();
          ctx.moveTo(bx + r, by);
          ctx.lineTo(bx + bw - r, by);
          ctx.quadraticCurveTo(bx + bw, by, bx + bw, by + r);
          ctx.lineTo(bx + bw, by + bh - r);
          ctx.quadraticCurveTo(bx + bw, by + bh, bx + bw - r, by + bh);
          ctx.lineTo(bx + r, by + bh);
          ctx.quadraticCurveTo(bx, by + bh, bx, by + bh - r);
          ctx.lineTo(bx, by + r);
          ctx.quadraticCurveTo(bx, by, bx + r, by);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = "#ffffff";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(badgeText, bx + bw / 2, by + bh / 2 + 0.5);
        }
        ctx.restore();
      }

      // 6. Build clear user-facing warnings
      const warnings = [];
      if (clippedByPaper) {
        const isPrinterMaxClamp = metrics ? !hasExplicitPreset : false;
        const label = isPrinterMaxClamp ? "内容超出打印机最大纸张" : "内容超出所选纸张";
        warnings.push(
          `${label} (${this._fmtPreviewMm(contentWidthMm)}×${this._fmtPreviewMm(contentHeightMm)} > ${this._fmtPreviewMm(paperW)}×${this._fmtPreviewMm(paperH)}mm)`
        );
      }
      if (contentHitsHardMargin) {
        warnings.push("部分内容进入不可打印边距");
      }

      return {
        canvas: out,
        mode: metrics ? metrics.mode || "GDI_DRIVER" : "LOCAL",
        warnings,
        clippedByPaper,
      };
    },

    _getActiveTab: function () {
      if (!editor.label || !editor.label.activeId || editor.label.activeId === "home") return null;
      return editor.label.list.find((t) => t.id === editor.label.activeId) || null;
    },

    _loadPrinterPrefs: function () {
      try {
        const raw = localStorage.getItem(this._PREF_KEY);
        return raw ? JSON.parse(raw) : {};
      } catch (e) {
        return {};
      }
    },

    _getEffectivePrefsForActiveTab: function () {
      const globalPrefs = this._loadPrinterPrefs();
      const tab = this._getActiveTab();
      const tabPrefs = (editor.state && editor.state.printerSettings) || (tab && tab.printerSettings) || null;
      if (tabPrefs && (tabPrefs.printerName || tabPrefs.language)) {
        return { prefs: Object.assign({}, globalPrefs, tabPrefs), isBound: !!tabPrefs.printerName };
      }
      return { prefs: globalPrefs, isBound: false };
    },

    savePrinterPrefs: function (markDirty = true) {
      try {
        const prefs = {
          printerName: document.getElementById("print-printer-select")?.value || "",
          paperPreset: document.getElementById("print-paper-preset-select")?.value || "",
          paperSource: document.getElementById("print-paper-source-select")?.value || "",
          duplex: this._getSelectedDuplex(),
          language: document.getElementById("print-language-select")?.value || "AUTO",
          dpi: parseInt(document.getElementById("print-dpi")?.value || "0", 10) || 0,
          paperType: document.getElementById("print-paper-type")?.value || "gap",
          gapMm: parseFloat(document.getElementById("print-gap-mm")?.value || "2"),
          density: parseInt(document.getElementById("print-density")?.value || "8", 10) || 8,
          speed: parseInt(document.getElementById("print-speed")?.value || "4", 10) || 4,
          dither: document.getElementById("print-dither")?.value || "threshold",
          threshold: parseInt(document.getElementById("print-threshold")?.value || "128", 10) || 128,
          cut: !!document.getElementById("print-cut")?.checked,
        };
        // 1. Save as global fallback for brand-new/unbound labels
        localStorage.setItem(this._PREF_KEY, JSON.stringify(prefs));

        // 2. Bind directly to the active label tab (persisted inside the .lblt project file and drafts)
        const tab = this._getActiveTab();
        if (tab) {
          const prevJson = JSON.stringify(tab.printerSettings || null);
          const nextJson = JSON.stringify(prefs);
          tab.printerSettings = structuredClone(prefs);
          editor.state.printerSettings = structuredClone(prefs);
          if (markDirty && prevJson !== nextJson) {
            if (!tab.isDirty) {
              tab.isDirty = true;
              editor.label.renderTabsUI();
            }
            if (editor.drafts && editor.drafts.scheduleSave) {
              editor.drafts.scheduleSave(tab);
            }
          }
        }
        this._missingBoundPrinterName = "";
        this._updateBindBadge(!!prefs.printerName);
        if (!this._isPrinting && this._isModalOpen() && this._isDriverPreviewActive()) {
          this.refreshCurrentView();
        }
      } catch (e) {}
    },

    _updateBindBadge: function (isBound, missingName = "") {
      const badge = document.getElementById("print-printer-bind-badge");
      if (!badge) return;
      if (missingName) {
        badge.textContent = "原绑定打印机未连接";
        badge.className = "text-[11px] font-medium px-1.5 py-0.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200";
        badge.title = `该标签原绑定打印机「${missingName}」当前不在线或未安装`;
        badge.classList.remove("hidden");
      } else {
        badge.classList.add("hidden");
      }
    },

    _applySavedPrefsToInputs: function (prefs) {
      const defaults = {
        language: "AUTO",
        dpi: 0,
        paperType: "gap",
        gapMm: 2,
        density: 8,
        speed: 4,
        dither: "threshold",
        threshold: 128,
        cut: false,
      };
      const merged = Object.assign({}, defaults, prefs || {});
      const setVal = (id, v) => {
        const el = document.getElementById(id);
        if (el && v !== undefined && v !== null) el.value = String(v);
      };
      setVal("print-language-select", merged.language);
      setVal("print-dpi", merged.dpi);
      setVal("print-paper-type", merged.paperType);
      if (!isNaN(merged.gapMm)) setVal("print-gap-mm", merged.gapMm);
      setVal("print-density", merged.density);
      setVal("print-speed", merged.speed);
      setVal("print-dither", merged.dither);
      setVal("print-threshold", merged.threshold);
      const cutEl = document.getElementById("print-cut");
      if (cutEl) cutEl.checked = !!merged.cut;
    },

    _applyActiveTabPrinterToUI: function () {
      const select = document.getElementById("print-printer-select");
      const { prefs, isBound } = this._getEffectivePrefsForActiveTab();
      this._applySavedPrefsToInputs(prefs);
      this._missingBoundPrinterName = "";
      const p = editor.state && editor.state.paper;
      const activeTab = this._getActiveTab();
      const tabOwnPreset = activeTab && activeTab.printerSettings && activeTab.printerSettings.paperPreset ? activeTab.printerSettings.paperPreset : "";
      let wantedPaperPreset = p && p.matchLabel ? tabOwnPreset : (prefs && prefs.paperPreset ? prefs.paperPreset : "");
      const wantedPaperSource = prefs && prefs.paperSource ? prefs.paperSource : "";
      const wantedDuplex = prefs && prefs.duplex ? prefs.duplex : "";
      if (p && !p.matchLabel) {
        wantedPaperPreset = (p.preset && p.preset !== "custom" && p.preset !== "match") ? p.preset : "";
      }

      if (select && this._printers.length > 0) {
        const wanted = prefs && prefs.printerName ? prefs.printerName : "";
        const matched = wanted && this._printers.some((p) => p.name === wanted);
        if (matched) {
          select.value = wanted;
          this._updateBindBadge(isBound);
        } else {
          select.value = this._defaultPrinterName || this._printers[0].name;
          if (isBound && wanted) {
            this._missingBoundPrinterName = wanted;
            this._updateBindBadge(false, wanted);
          } else {
            this._updateBindBadge(false);
          }
        }
      } else {
        this._updateBindBadge(false);
      }

      this.onPrinterChange(false, wantedPaperPreset, wantedPaperSource, wantedDuplex);
      this.renderStatusPrinterUI();
      if (editor.page && editor.page.refreshTopPaperPresets) {
        editor.page.refreshTopPaperPresets(this.getActivePrinterName(), false);
      }
    },

    initStatusPrinterUI: function () {
      try {
        localStorage.removeItem("novalabel_label_printer_map_v1");
      } catch (_) {}
      if (!this._statusDropupDocBound) {
        this._statusDropupDocBound = true;
        document.addEventListener("click", (e) => {
          const wrap = document.getElementById("status-printer-wrap");
          const dropup = document.getElementById("status-printer-dropup");
          if (dropup && !dropup.classList.contains("hidden") && wrap && !wrap.contains(e.target)) {
            dropup.classList.add("hidden");
            const arrow = document.getElementById("status-printer-arrow");
            if (arrow) arrow.classList.remove("rotate-180");
          }
        });
      }
      this._syncSilentPrintUI();
      this.loadPrinters(false);
    },

    isSilentPrintEnabled: function () {
      try {
        return localStorage.getItem(this._SILENT_PRINT_KEY) === "1";
      } catch (e) {
        return false;
      }
    },

    _syncSilentPrintUI: function () {
      const enabled = this.isSilentPrintEnabled();
      const btn = document.getElementById("status-silent-print-toggle");
      const thumb = document.getElementById("status-silent-print-thumb");
      if (btn) {
        btn.setAttribute("aria-checked", enabled ? "true" : "false");
        btn.classList.toggle("bg-blue-600", enabled);
        btn.classList.toggle("bg-slate-200", !enabled);
      }
      if (thumb) {
        thumb.classList.toggle("translate-x-[16px]", enabled);
        thumb.classList.toggle("translate-x-[2px]", !enabled);
      }
    },

    toggleSilentPrint: function (e) {
      if (e) e.stopPropagation();
      const next = !this.isSilentPrintEnabled();
      try {
        localStorage.setItem(this._SILENT_PRINT_KEY, next ? "1" : "0");
      } catch (err) {}
      this._syncSilentPrintUI();
      if (typeof toast !== "undefined") {
        toast.info(next ? "已开启静默打印：点击打印将跳过预览直接输出" : "已关闭静默打印", { duration: 2200 });
      }
    },

    toggleStatusPrinterDropup: function (e) {
      if (e) e.stopPropagation();
      const dropup = document.getElementById("status-printer-dropup");
      if (!dropup) return;
      const willOpen = dropup.classList.contains("hidden");
      if (willOpen) {
        this.renderStatusPrinterUI();
        dropup.classList.remove("hidden");
      } else {
        dropup.classList.add("hidden");
      }
      const arrow = document.getElementById("status-printer-arrow");
      if (arrow) arrow.classList.toggle("rotate-180", willOpen);
    },

    refreshStatusPrinters: async function (e) {
      if (e) e.stopPropagation();
      await this.loadPrinters(true);
      this.renderStatusPrinterUI();
    },

    renderStatusPrinterUI: function () {
      this._syncSilentPrintUI();
      const nameEl = document.getElementById("status-printer-name");
      const listEl = document.getElementById("status-printer-list");
      const activeName = this.getActivePrinterName();
      if (nameEl) {
        if (!this._printersLoaded) {
          nameEl.textContent = "正在加载打印机...";
        } else if (!activeName) {
          nameEl.textContent = "未检测到打印机";
        } else {
          nameEl.textContent = activeName;
        }
      }
      if (!listEl) return;
      listEl.innerHTML = "";
      if (this._printers.length === 0) {
        const empty = document.createElement("div");
        empty.className = "px-3 py-2 text-xs text-slate-400 text-center";
        empty.textContent = this._printersLoaded ? "未检测到系统打印机" : "正在扫描系统打印机...";
        listEl.appendChild(empty);
        return;
      }
      this._printers.forEach((pr) => {
        const isSelected = pr.name === activeName;
        const item = document.createElement("button");
        item.type = "button";
        item.className = `w-full px-2.5 py-1.5 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
          isSelected ? "bg-blue-50/80 text-blue-600 font-semibold" : "text-slate-700 hover:bg-slate-50"
        }`;
        const left = document.createElement("div");
        left.className = "flex items-center gap-1.5 min-w-0 flex-1";
        const icon = document.createElement("i");
        icon.className = isSelected ? "ri-check-line text-blue-600 shrink-0" : "ri-printer-line text-slate-400 shrink-0";
        const span = document.createElement("span");
        span.className = "truncate";
        span.textContent = pr.name;
        left.appendChild(icon);
        left.appendChild(span);
        item.appendChild(left);

        const badges = document.createElement("div");
        badges.className = "flex items-center gap-1 shrink-0";
        if (pr.isDefault) {
          const b = document.createElement("span");
          b.className = "text-[11px] px-1 py-0.2 rounded-md bg-slate-100 text-slate-500";
          b.textContent = "默认";
          badges.appendChild(b);
        }
        if (pr.isOffline) {
          const b = document.createElement("span");
          b.className = "text-[11px] px-1 py-0.2 rounded-md bg-amber-50 text-amber-600";
          b.textContent = "脱机";
          badges.appendChild(b);
        }
        item.appendChild(badges);

        item.onclick = (ev) => {
          ev.stopPropagation();
          this.setActivePrinter(pr.name, true);
          const dropup = document.getElementById("status-printer-dropup");
          if (dropup) dropup.classList.add("hidden");
          const arrow = document.getElementById("status-printer-arrow");
          if (arrow) arrow.classList.remove("rotate-180");
        };
        listEl.appendChild(item);
      });
    },

    getActivePrinterName: function () {
      const modalSel = document.getElementById("print-printer-select");
      if (this._isModalOpen() && modalSel && modalSel.value && this._printers.some((p) => p.name === modalSel.value)) {
        return modalSel.value;
      }
      const { prefs } = this._getEffectivePrefsForActiveTab();
      const wanted = prefs && prefs.printerName ? prefs.printerName : "";
      if (wanted && this._printers.some((p) => p.name === wanted)) {
        return wanted;
      }
      return this._defaultPrinterName || (this._printers[0] && this._printers[0].name) || "";
    },

    getPrinterInfoByName: function (printerName) {
      const name = printerName || this.getActivePrinterName();
      return this._printers.find((p) => p.name === name) || null;
    },

    getDriverPaperPresets: function (printerName) {
      const pr = this.getPrinterInfoByName(printerName);
      const rawList = (pr && Array.isArray(pr.paperSizes)) ? pr.paperSizes : [];
      const result = [];
      rawList.forEach((ps) => {
        if (!ps || ps.widthMm <= 0 || ps.heightMm <= 0) return;
        // Exclude DMPAPER_USER (256) placeholder entry since dropdowns provide an explicit "自定义纸张" option
        if (ps.rawKind === 256) return;
        const val = `${ps.rawKind || 0}|${ps.name || ""}`;
        result.push({
          val: val,
          rawKind: ps.rawKind || 0,
          name: ps.name || "",
          widthMm: ps.widthMm,
          heightMm: ps.heightMm,
          label: `${ps.name} (${ps.widthMm} × ${ps.heightMm} mm)`,
        });
      });
      return result;
    },

    findDriverPaperPreset: function (printerName, presetVal) {
      if (!presetVal || presetVal === "match" || presetVal === "custom") return null;
      const list = this.getDriverPaperPresets(printerName);
      let found = list.find((p) => p.val === presetVal);
      if (!found) {
        const sep = presetVal.indexOf("|");
        const pName = sep >= 0 ? presetVal.slice(sep + 1) : presetVal;
        found = list.find((p) => p.name === pName) || null;
      }
      return found || null;
    },

    setActivePrinter: function (printerName, markDirty = true) {
      if (!printerName) return;
      const modalSel = document.getElementById("print-printer-select");
      if (modalSel && Array.from(modalSel.options).some((o) => o.value === printerName)) {
        modalSel.value = printerName;
      }
      const langSel = document.getElementById("print-language-select");
      if (langSel) langSel.value = "AUTO";

      if (editor.page && editor.page.refreshTopPaperPresets) {
        editor.page.refreshTopPaperPresets(printerName, true);
      }

      const p = editor.state && editor.state.paper;
      const paperPreset = (p && !p.matchLabel && p.preset && p.preset !== "custom" && p.preset !== "match") ? p.preset : "";
      const pr = this.getPrinterInfoByName(printerName);
      this._populateDriverPaperSizes(pr, paperPreset);
      this._populateDriverPaperSources(pr, "");
      this._populateDuplex(pr, "");
      this.savePrinterPrefs(markDirty);
      this.renderStatusPrinterUI();
    },

    syncPaperPresetFromEditor: function () {
      const p = editor.state && editor.state.paper;
      if (!p) return;
      const pr = this.getPrinterInfoByName(this.getActivePrinterName());
      const wanted = (!p.matchLabel && p.preset && p.preset !== "custom" && p.preset !== "match") ? p.preset : "";
      this._populateDriverPaperSizes(pr, wanted);
      const tab = this._getActiveTab();
      if (tab && tab.printerSettings) {
        tab.printerSettings.paperPreset = wanted;
      }
      if (editor.state.printerSettings) {
        editor.state.printerSettings.paperPreset = wanted;
      }
    },

    loadPrinters: async function (forceRefresh = false) {
      const card = document.getElementById("print-native-card");
      const select = document.getElementById("print-printer-select");
      const statusEl = document.getElementById("print-printer-status");

      if (!this._hasNativePrinter()) {
        if (card) card.classList.add("hidden");
        return;
      }
      if (card) card.classList.remove("hidden");

      if (this._printersLoaded && !forceRefresh && this._printers.length > 0) {
        this._applyActiveTabPrinterToUI();
        return;
      }

      // Deduplicate concurrent startup + modal-open printer enumerations
      if (!forceRefresh && this._loadPrintersPromise) {
        await this._loadPrintersPromise;
        if (this._printersLoaded) this._applyActiveTabPrinterToUI();
        return;
      }

      if (select) select.innerHTML = `<option value="">正在扫描系统打印机...</option>`;
      if (statusEl) statusEl.textContent = "正在读取 Windows 打印机与驱动信息...";

      const runLoad = async () => {
        const res = await window.HostBridge.printer.list();
        this._printers = Array.isArray(res && res.printers) ? res.printers : [];
        this._languages = Array.isArray(res && res.languages) ? res.languages : [];
        this._defaultPrinterName = (res && res.defaultPrinter) || (this._printers[0] && this._printers[0].name) || "";
        this._printersLoaded = true;

        if (select) {
          select.innerHTML = "";
          if (this._printers.length === 0) {
            const opt = document.createElement("option");
            opt.value = "";
            opt.textContent = "未检测到系统打印机";
            select.appendChild(opt);
          } else {
            this._printers.forEach((pr) => {
              const opt = document.createElement("option");
              opt.value = pr.name;
              let label = pr.name;
              if (pr.isDefault) label += " [默认]";
              if (pr.isOffline) label += " (脱机)";
              else if (pr.status && pr.status !== "ready") label += ` (${pr.statusText || pr.status})`;
              opt.textContent = label;
              select.appendChild(opt);
            });
          }
        }

        if (forceRefresh) {
          this._invalidateMetricsCache();
          toast.success(`已刷新，检测到 ${this._printers.length} 台打印机`);
        }
        this._applyActiveTabPrinterToUI();
      };

      const task = runLoad();
      this._loadPrintersPromise = task;
      try {
        await task;
      } catch (err) {
        if (select) select.innerHTML = `<option value="">获取打印机失败</option>`;
        if (statusEl) statusEl.textContent = err && err.message ? err.message : "无法获取打印机列表";
        toast.error("获取打印机列表失败：" + (err && err.message ? err.message : err));
      } finally {
        if (this._loadPrintersPromise === task) this._loadPrintersPromise = null;
      }
    },

    _getSelectedPrinterInfo: function () {
      const name = document.getElementById("print-printer-select")?.value || "";
      return this._printers.find((p) => p.name === name) || null;
    },

    _getRollPageSizeMm: function () {
      const p = editor.state && editor.state.paper;
      const rot = editor.state.printRotation || 0;
      const lblW = editor.state.widthMm || 0;
      const lblH = editor.state.heightMm || 0;
      const effectiveLblW = rot === 90 || rot === -90 ? lblH : lblW;
      const effectiveLblH = rot === 90 || rot === -90 ? lblW : lblH;
      const cols = p && p.matchLabel ? Math.max(1, editor.state.printColumns || 1) : 1;
      const gap = p && p.matchLabel ? Math.max(0, editor.state.printColumnGap || 0) : 0;
      const widthMm = Math.round((effectiveLblW * cols + gap * (cols - 1)) * 100) / 100;
      const heightMm = Math.round(effectiveLblH * 100) / 100;
      return { cols, gap, effectiveLblW, effectiveLblH, widthMm, heightMm };
    },

    _getSheetPageSizeMm: function () {
      const p = editor.state && editor.state.paper;
      let w = (p && Number(p.width)) || 210;
      let h = (p && Number(p.height)) || 297;
      if (p && !p.matchLabel) {
        if (p.landscape && w < h) {
          const t = w;
          w = h;
          h = t;
        } else if (!p.landscape && w > h) {
          const t = w;
          w = h;
          h = t;
        }
      }
      return {
        widthMm: Math.round(w * 100) / 100,
        heightMm: Math.round(h * 100) / 100,
      };
    },

    _syncRollPaperPresetUI: function () {
      const sel = document.getElementById("print-paper-preset-select");
      if (!sel) return;
      const customOpt = sel.querySelector('option[value=""]');
      if (!customOpt) return;
      const p = editor.state && editor.state.paper;
      if (!p || p.matchLabel) {
        const rollSize = this._getRollPageSizeMm();
        if (rollSize.widthMm > 0 && rollSize.heightMm > 0) {
          const wText = Number(rollSize.widthMm.toFixed(1));
          const hText = Number(rollSize.heightMm.toFixed(1));
          customOpt.textContent =
            rollSize.cols > 1
              ? `自定义（多列自动尺寸 ${wText} × ${hText} mm）`
              : `自定义（跟随标签尺寸 ${wText} × ${hText} mm）`;
        }
        return;
      }
      const sheetSize = this._getSheetPageSizeMm();
      const cw = Number(sheetSize.widthMm.toFixed(1));
      const ch = Number(sheetSize.heightMm.toFixed(1));
      customOpt.textContent = `自定义纸张 (${cw} × ${ch} mm)`;
    },

    _isAutoPaperSize: function () {
      const p = editor.state && editor.state.paper;
      if (!p || !p.matchLabel) return false;
      const val = document.getElementById("print-paper-preset-select")?.value || "";
      return !val;
    },

    _isPageOverflowingPaper: function (contentWidthMm, contentHeightMm, paperWidthMm, paperHeightMm) {
      if (!(paperWidthMm > 0) || !(paperHeightMm > 0)) return false;
      return contentWidthMm > paperWidthMm + 0.8 || contentHeightMm > paperHeightMm + 0.8;
    },

    _shouldShowPreviewBorder: function (isOverflowingPaper) {
      const p = editor.state && editor.state.paper;
      const isSheetMode = !!(p && !p.matchLabel);
      const showCutLine = isSheetMode && !!document.getElementById("print-show-border")?.checked;
      if (showCutLine) return true;
      return !this._isAutoPaperSize() && !!isOverflowingPaper;
    },

    _populateDriverPaperSizes: function (pr, wantedPreset = "") {
      const sel = document.getElementById("print-paper-preset-select");
      if (!sel) return;
      const p = editor.state && editor.state.paper;
      const isMatch = !p || !!p.matchLabel;
      const rawPapers = (pr && Array.isArray(pr.paperSizes)) ? pr.paperSizes : [];
      const papers = rawPapers.filter((ps) => ps && ps.widthMm > 0 && ps.heightMm > 0 && ps.rawKind !== 256);
      sel.innerHTML = "";

      const customOpt = document.createElement("option");
      customOpt.value = "";
      if (isMatch) {
        customOpt.textContent = "自定义（跟随标签尺寸）";
      } else {
        const sheetSize = this._getSheetPageSizeMm();
        const cw = Number(sheetSize.widthMm.toFixed(1));
        const ch = Number(sheetSize.heightMm.toFixed(1));
        customOpt.textContent = `自定义纸张 (${cw} × ${ch} mm)`;
      }
      sel.appendChild(customOpt);

      let effectiveWanted = wantedPreset;
      if (!isMatch) {
        if (p.preset === "custom") {
          effectiveWanted = "";
        } else if (p.preset && p.preset !== "match") {
          effectiveWanted = p.preset;
        }
      }

      let matchedVal = "";
      papers.forEach((ps) => {
        const val = `${ps.rawKind || 0}|${ps.name || ""}`;
        const opt = document.createElement("option");
        opt.value = val;
        opt.textContent = `${ps.name} (${ps.widthMm} × ${ps.heightMm} mm)`;
        sel.appendChild(opt);
        if (effectiveWanted && (val === effectiveWanted || ps.name === effectiveWanted)) {
          matchedVal = val;
        }
      });

      sel.value = matchedVal;
      this._syncRollPaperPresetUI();
      this.onPaperPresetChange(false);
    },

    _getSelectedPaperPreset: function () {
      const val = document.getElementById("print-paper-preset-select")?.value || "";
      if (!val) return { paperName: "", paperRawKind: 0, preset: null };
      const sepIdx = val.indexOf("|");
      const rawKind = sepIdx >= 0 ? parseInt(val.slice(0, sepIdx), 10) || 0 : 0;
      const paperName = sepIdx >= 0 ? val.slice(sepIdx + 1) : val;
      const pr = this._getSelectedPrinterInfo();
      const preset = (pr && Array.isArray(pr.paperSizes))
        ? pr.paperSizes.find((p) => (rawKind > 0 && p.rawKind === rawKind && p.name === paperName) || p.name === paperName) || null
        : null;
      return { paperName, paperRawKind: rawKind, preset };
    },

    onPaperPresetChange: function (shouldSave = true) {
      const p = editor.state && editor.state.paper;
      if (shouldSave && p && !p.matchLabel) {
        const val = document.getElementById("print-paper-preset-select")?.value || "";
        if (!val) {
          p.preset = "custom";
          p.width = editor.ui.val("top-paper-width", p.width || 210);
          p.height = editor.ui.val("top-paper-height", p.height || 297);
        } else {
          p.preset = val;
          const { preset } = this._getSelectedPaperPreset();
          if (preset) {
            let w = preset.widthMm;
            let h = preset.heightMm;
            if ((p.landscape && w < h) || (!p.landscape && w > h)) {
              const t = w;
              w = h;
              h = t;
            }
            p.width = w;
            p.height = h;
            const wEl = document.getElementById("top-paper-width");
            const hEl = document.getElementById("top-paper-height");
            if (wEl) wEl.value = w;
            if (hEl) hEl.value = h;
          }
        }
        const topSel = document.getElementById("top-paper-preset");
        if (topSel && Array.from(topSel.options).some((o) => o.value === p.preset)) {
          topSel.value = p.preset;
        }
        editor.ui.show("top-paper-wh", p.preset === "custom");
      }
      this._syncRollPaperPresetUI();
      if (shouldSave) {
        this.savePrinterPrefs();
      }
    },

    _populateDriverPaperSources: function (pr, wantedSource = "") {
      const sel = document.getElementById("print-paper-source-select");
      if (!sel) return;
      const sources = (pr && Array.isArray(pr.paperSources))
        ? pr.paperSources.filter((s) => s && s.name && String(s.name).trim() !== "")
        : [];
      sel.innerHTML = "";

      const defOpt = document.createElement("option");
      defOpt.value = "";
      defOpt.textContent = "默认纸槽（跟随驱动）";
      sel.appendChild(defOpt);

      let matchedVal = "";
      sources.forEach((s) => {
        const val = `${s.rawKind || 0}|${s.name || ""}`;
        const opt = document.createElement("option");
        opt.value = val;
        opt.textContent = s.name;
        sel.appendChild(opt);
        if (wantedSource && (val === wantedSource || s.name === wantedSource)) {
          matchedVal = val;
        }
      });

      sel.value = matchedVal;
      this._updatePaperSourceVisibility(pr);
    },

    _updatePaperSourceVisibility: function (pr = null) {
      const wrap = document.getElementById("print-paper-source-wrap");
      if (!wrap) return;
      const targetPr = pr || this._getSelectedPrinterInfo();
      const sources = (targetPr && Array.isArray(targetPr.paperSources))
        ? targetPr.paperSources.filter((s) => s && s.name && String(s.name).trim() !== "")
        : [];
      // 仅在驱动打印模式 (GDI) 且打印机支持多个可选纸槽时显示
      const supported = sources.length > 1 && this.getResolvedLanguage() === "GDI";
      wrap.classList.toggle("hidden", !supported);
    },

    _getSelectedPaperSource: function () {
      const wrap = document.getElementById("print-paper-source-wrap");
      if (wrap && wrap.classList.contains("hidden")) {
        return { paperSourceName: "", paperSourceRawKind: 0 };
      }
      const val = document.getElementById("print-paper-source-select")?.value || "";
      if (!val) return { paperSourceName: "", paperSourceRawKind: 0 };
      const sepIdx = val.indexOf("|");
      const rawKind = sepIdx >= 0 ? parseInt(val.slice(0, sepIdx), 10) || 0 : 0;
      const paperSourceName = sepIdx >= 0 ? val.slice(sepIdx + 1) : val;
      return { paperSourceName, paperSourceRawKind: rawKind };
    },

    onPaperSourceChange: function () {
      this.savePrinterPrefs();
    },

    _populateDuplex: function (pr, wantedDuplex = "") {
      const sel = document.getElementById("print-duplex-select");
      if (sel) {
        const valid = wantedDuplex === "simplex" || wantedDuplex === "vertical" || wantedDuplex === "horizontal";
        sel.value = valid ? wantedDuplex : "simplex";
      }
      this._updateDuplexVisibility(pr);
    },

    _updateDuplexVisibility: function (pr = null) {
      const wrap = document.getElementById("print-duplex-wrap");
      if (!wrap) return;
      const targetPr = pr || this._getSelectedPrinterInfo();
      const supported = !!(targetPr && targetPr.canDuplex) && this.getResolvedLanguage() === "GDI";
      wrap.classList.toggle("hidden", !supported);
    },

    _getSelectedDuplex: function () {
      const wrap = document.getElementById("print-duplex-wrap");
      if (!wrap || wrap.classList.contains("hidden")) {
        return "";
      }
      return document.getElementById("print-duplex-select")?.value || "simplex";
    },

    onDuplexChange: function () {
      this.savePrinterPrefs();
    },

    getResolvedLanguage: function () {
      const selected = (document.getElementById("print-language-select")?.value || "AUTO").toUpperCase();
      if (selected !== "AUTO") return selected;
      // Sheet/A4 mode automatically prefers Windows GDI driver unless explicitly overridden
      if (!editor.state.paper.matchLabel) return "GDI";
      const pr = this._getSelectedPrinterInfo();
      return (pr && pr.detectedLanguage) ? pr.detectedLanguage.toUpperCase() : "GDI";
    },

    getTargetDpi: function (resolvedLang) {
      const configured = parseInt(document.getElementById("print-dpi")?.value || "0", 10) || 0;
      if (configured > 0) return configured;
      const pr = this._getSelectedPrinterInfo();
      const devDpi = pr && pr.dpiX ? pr.dpiX : 0;
      if (resolvedLang === "GDI") {
        return devDpi >= 150 ? Math.min(devDpi, 300) : 300;
      }
      if (devDpi >= 280 && devDpi <= 320) return 300;
      if (devDpi >= 580 && devDpi <= 620) return 600;
      return 203;
    },

    onPrinterChange: function (shouldSave = true, wantedPaperPreset = "", wantedPaperSource = "", wantedDuplex = "") {
      const pr = this._getSelectedPrinterInfo();
      // When user manually switches to another printer, reset printing language to AUTO so a RAW mode (e.g. ESCPOS/TSPL)
      // from a previous printer never leaks to an incompatible GDI printer and causes garbled output / long paper feed.
      if (shouldSave) {
        const langSel = document.getElementById("print-language-select");
        if (langSel && langSel.value !== "AUTO") {
          langSel.value = "AUTO";
        }
        if (pr && editor.page && editor.page.refreshTopPaperPresets) {
          editor.page.refreshTopPaperPresets(pr.name, true);
        }
      }
      this._updatePrinterStatusBanner(pr, shouldSave);
      const p = editor.state && editor.state.paper;
      let presetToKeep = shouldSave ? "" : wantedPaperPreset;
      if (p && !p.matchLabel && p.preset && p.preset !== "custom" && p.preset !== "match") {
        presetToKeep = p.preset;
      }
      this._populateDriverPaperSizes(pr, presetToKeep);
      this._populateDriverPaperSources(pr, shouldSave ? "" : wantedPaperSource);
      this._populateDuplex(pr, shouldSave ? "" : wantedDuplex);
      this.onLanguageChange(shouldSave);
      this.renderStatusPrinterUI();
    },

    _updatePrinterStatusBanner: function (pr, isManualSwitch = false) {
      const statusEl = document.getElementById("print-printer-status");
      if (!statusEl) return;
      const warnings = [];
      if (!pr) {
        warnings.push("未检测到可用打印机，请安装驱动后刷新");
      } else {
        if (this._missingBoundPrinterName && !isManualSwitch) {
          warnings.push(`原绑定「${this._missingBoundPrinterName}」未安装，已临时切换`);
        }
        if (pr.isOffline) {
          warnings.push("打印机当前处于脱机状态");
        }
        const manualLang = (document.getElementById("print-language-select")?.value || "AUTO").toUpperCase();
        if (manualLang !== "AUTO" && manualLang !== "GDI" && pr.detectedLanguage === "GDI") {
          warnings.push(`⚠ 当前在高级选项中强制选择了 ${manualLang} (RAW)，但该打印机为 Windows 驱动直打，直接发送 RAW 指令会导致乱码与持续吐纸！请切回「自动识别」`);
        }
      }
      if (warnings.length > 0) {
        statusEl.textContent = warnings.join(" · ");
        statusEl.title = statusEl.textContent;
        statusEl.classList.remove("hidden");
        statusEl.classList.remove("truncate");
      } else {
        statusEl.textContent = "";
        statusEl.classList.add("hidden");
      }
    },

    openPrinterProperties: async function () {
      if (!this._hasNativePrinter() || typeof window.HostBridge.printer.showProperties !== "function") {
        toast.warning("原生打印机设置仅在桌面客户端中可用");
        return;
      }
      const printerName = document.getElementById("print-printer-select")?.value || "";
      if (!printerName) {
        toast.warning("请先选择一台目标打印机");
        return;
      }

      const p = editor.state.paper;
      this._syncRollPaperPresetUI();
      const rot = editor.state.printRotation || 0;
      const lblW = editor.state.widthMm;
      const lblH = editor.state.heightMm;
      const effectiveLblW = rot === 90 || rot === -90 ? lblH : lblW;
      const effectiveLblH = rot === 90 || rot === -90 ? lblW : lblH;
      const cols = p.matchLabel ? (editor.state.printColumns || 1) : 1;
      const colGap = p.matchLabel ? (editor.state.printColumnGap || 0) : 0;
      const widthMm = p.matchLabel ? (effectiveLblW * cols + colGap * (cols - 1)) : (p.width || effectiveLblW);
      const heightMm = p.matchLabel ? effectiveLblH : (p.height || effectiveLblH);
      const { paperName, paperRawKind } = this._getSelectedPaperPreset();
      const { paperSourceName, paperSourceRawKind } = this._getSelectedPaperSource();
      const selectedDuplex = this._getSelectedDuplex();
      const copies = Math.max(1, parseInt(document.getElementById("print-copies")?.value || "1", 10) || 1);

      try {
        const res = await window.HostBridge.printer.showProperties({
          printerName: printerName,
          widthMm: widthMm,
          heightMm: heightMm,
          paperName: paperName,
          paperRawKind: paperRawKind,
          paperSourceName: paperSourceName,
          paperSourceRawKind: paperSourceRawKind,
          duplex: selectedDuplex,
          copies: copies,
          landscape: !p.matchLabel && !!p.landscape,
          isRoll: !!p.matchLabel,
        });
        if (!res || res.cancelled) return;

        // Update cached printer capabilities (including newly created vendor paper stocks, paper sources, duplex & DPI)
        const pr = this._getSelectedPrinterInfo();
        if (pr) {
          if (Array.isArray(res.paperSizes) && res.paperSizes.length > 0) {
            pr.paperSizes = res.paperSizes;
          }
          if (Array.isArray(res.paperSources)) {
            pr.paperSources = res.paperSources;
          }
          if (typeof res.canDuplex === "boolean") {
            pr.canDuplex = res.canDuplex;
          }
          if (res.dpiX > 0) pr.dpiX = res.dpiX;
          if (res.dpiY > 0) pr.dpiY = res.dpiY;
        }

        // Sync selected paper preset back to dropdown (keep "" for DMPAPER_USER=256 custom size)
        let wantedPresetVal = "";
        if (pr && Array.isArray(pr.paperSizes) && res.paperRawKind !== 256 && (res.paperRawKind > 0 || res.paperName)) {
          const matched = pr.paperSizes.find((ps) =>
            ps.rawKind !== 256 && (
              (res.paperRawKind > 0 && ps.rawKind === res.paperRawKind) ||
              (res.paperName && ps.name && ps.name.toLowerCase() === res.paperName.toLowerCase())
            )
          );
          if (matched) {
            wantedPresetVal = `${matched.rawKind || 0}|${matched.name || ""}`;
          }
        }
        this._populateDriverPaperSizes(pr, wantedPresetVal);

        // Sync selected paper source (tray) back to dropdown
        let wantedSourceVal = "";
        if (pr && Array.isArray(pr.paperSources) && (res.paperSourceRawKind > 0 || res.paperSourceName)) {
          const matchedSrc = pr.paperSources.find((ps) =>
            (res.paperSourceRawKind > 0 && ps.rawKind === res.paperSourceRawKind) ||
            (res.paperSourceName && ps.name && ps.name.toLowerCase() === res.paperSourceName.toLowerCase())
          );
          if (matchedSrc) {
            wantedSourceVal = `${matchedSrc.rawKind || 0}|${matchedSrc.name || ""}`;
          }
        }
        this._populateDriverPaperSources(pr, wantedSourceVal);
        this._populateDuplex(pr, res.duplex || selectedDuplex);

        // Sync copies if modified inside native dialog
        if (res.copies >= 1) {
          const copiesInput = document.getElementById("print-copies");
          if (copiesInput) copiesInput.value = String(res.copies);
          editor.state.printCopies = res.copies;
        }

        // Sync DPI dropdown when matching standard thermal/office DPI options
        if (res.dpiX === 203 || res.dpiX === 300 || res.dpiX === 600) {
          const dpiSel = document.getElementById("print-dpi");
          if (dpiSel) dpiSel.value = String(res.dpiX);
        }

        // Sync orientation for sheet / A4 layouts
        if (!p.matchLabel && typeof res.landscape === "boolean") {
          p.landscape = res.landscape;
        }
        this._syncRollPaperPresetUI();

        this._invalidateMetricsCache();
        this.savePrinterPrefs();
        this.updateTotalCount();
        // Immediately refresh right-side preview to reflect updated paper size / margins / DPI
        if (this._currentTab === "layout") {
          this.renderLayoutPreview(editor.state.layoutPageIndex || 0);
        } else {
          this.renderPreview(editor.state.previewIndex || 0);
        }
        toast.success(res.message || "已同步打印机原生驱动设置");
      } catch (err) {
        toast.error("打开打印机设置失败：" + (err && err.message ? err.message : err));
      }
    },

    toggleAdvancedSettings: function () {
      const body = document.getElementById("print-advanced-body");
      const chevron = document.getElementById("print-advanced-chevron");
      if (!body) return;
      const willShow = body.classList.contains("hidden");
      body.classList.toggle("hidden", !willShow);
      if (chevron) chevron.style.transform = willShow ? "rotate(180deg)" : "";
    },

    onPrintToFileChange: function () {
      const checked = !!document.getElementById("print-to-file")?.checked;
      const wrap = document.getElementById("print-to-file-wrap");
      const btnText = document.getElementById("btn-execute-print-text");
      const btnIcon = document.getElementById("btn-execute-print-icon");
      if (wrap) {
        wrap.classList.toggle("border-blue-400", checked);
        wrap.classList.toggle("bg-blue-50/70", checked);
        wrap.classList.toggle("border-slate-200/80", !checked);
        wrap.classList.toggle("bg-slate-50/70", !checked);
      }
      if (btnText) btnText.textContent = checked ? "输出 PRN 文件" : "立即打印";
      if (btnIcon) btnIcon.className = checked ? "ri-file-download-line text-base" : "ri-printer-line text-base";
    },

    onLanguageChange: function (shouldSave = true) {
      const resolved = this.getResolvedLanguage();
      const thermalWrap = document.getElementById("print-thermal-params");
      if (thermalWrap) {
        thermalWrap.classList.toggle("hidden", resolved === "GDI");
      }
      this._updatePaperSourceVisibility();
      this._updateDuplexVisibility();
      if (shouldSave) this.savePrinterPrefs();
      this._updatePrinterStatusBanner(this._getSelectedPrinterInfo(), shouldSave);
      if (!shouldSave && !this._suppressAutoRefresh && !this._isPrinting && this._isModalOpen() && this._isDriverPreviewActive()) {
        this.refreshCurrentView();
      }
    },

    _clearLayoutBlobs: function () {
      this._blobUrls.forEach((url) => URL.revokeObjectURL(url));
      this._blobUrls = [];
    },
    _clearSingleBlob: function () {
      if (this._singleBlobUrl) {
        URL.revokeObjectURL(this._singleBlobUrl);
        this._singleBlobUrl = null;
      }
    },
    _clearPreviewCanvases: function () {
      const singleEl = document.getElementById("print-preview-img");
      if (singleEl && singleEl.tagName === "CANVAS") {
        singleEl.width = 0;
        singleEl.height = 0;
        singleEl.style.width = "0px";
        singleEl.style.height = "0px";
      }
      const layoutBox = document.getElementById("layout-preview-pages");
      if (layoutBox) {
        const layoutCvs = layoutBox.querySelector("canvas[data-driver-layout-img]");
        if (layoutCvs) {
          layoutCvs.width = 0;
          layoutCvs.height = 0;
          layoutCvs.style.width = "0px";
          layoutCvs.style.height = "0px";
        }
      }
    },
    toggleExcludeCurrentPage: function (isIncluded) {
      const pageIndex = editor.state.previewIndex;
      if (isIncluded) {
        editor.state.printExcludedPages.delete(pageIndex);
      } else {
        editor.state.printExcludedPages.add(pageIndex);
      }
      const previewImg = document.getElementById("print-preview-img");
      if (previewImg) previewImg.style.opacity = isIncluded ? "1" : "0.3";
    },
    refreshCurrentView: function () {
      if (this._refreshTimer) clearTimeout(this._refreshTimer);
      this._refreshTimer = setTimeout(() => {
        if (this._currentTab === "layout") {
          this.renderLayoutPreview(editor.state.layoutPageIndex || 0);
        } else {
          this.renderPreview(editor.state.previewIndex || 0);
        }
      }, 60);
    },
    _previewView: { zoom: 1, panX: 0, panY: 0, dragging: false, lastX: 0, lastY: 0, panel: null },
    _previewViewBound: false,

    _getActivePreviewTarget: function () {
      if (this._currentTab === "layout") {
        return {
          panel: document.getElementById("panel-layout-preview"),
          target: document.getElementById("layout-preview-pages"),
        };
      }
      return {
        panel: document.getElementById("panel-single-preview"),
        target: document.getElementById("print-preview-img"),
      };
    },

    _applyPreviewViewTransform: function () {
      const { zoom, panX, panY } = this._previewView;
      const singleEl = document.getElementById("print-preview-img");
      const layoutEl = document.getElementById("layout-preview-pages");
      const isIdentity = Math.abs(zoom - 1) < 0.001 && Math.abs(panX) < 0.5 && Math.abs(panY) < 0.5;
      const tf = isIdentity ? "" : `translate3d(${panX.toFixed(2)}px, ${panY.toFixed(2)}px, 0) scale(${zoom.toFixed(4)})`;
      if (singleEl) singleEl.style.transform = this._currentTab === "layout" ? "" : tf;
      if (layoutEl) layoutEl.style.transform = this._currentTab === "layout" ? tf : "";

      const badge = document.getElementById("print-preview-zoom-reset");
      if (badge) {
        badge.classList.toggle("hidden", isIdentity);
      }
    },

    resetPreviewView: function () {
      const v = this._previewView;
      v.zoom = 1;
      v.panX = 0;
      v.panY = 0;
      if (v.panel) {
        v.panel.style.cursor = "";
        v.panel = null;
      }
      v.dragging = false;
      this._applyPreviewViewTransform();
    },

    _initPreviewViewportControls: function () {
      if (this._previewViewBound) return;
      this._previewViewBound = true;

      const panels = [
        document.getElementById("panel-single-preview"),
        document.getElementById("panel-layout-preview"),
      ].filter(Boolean);

      panels.forEach((panel) => {
        panel.addEventListener(
          "wheel",
          (e) => {
            if (!this._isModalOpen()) return;
            e.preventDefault();
            const { target } = this._getActivePreviewTarget();
            const v = this._previewView;
            const oldZoom = v.zoom || 1;
            const factor = e.deltaY > 0 ? 0.9 : 1.1;
            let newZoom = Math.min(8, Math.max(0.2, oldZoom * factor));
            if (Math.abs(newZoom - 1) < 0.04) newZoom = 1;
            if (Math.abs(newZoom - oldZoom) < 0.0001) return;

            if (target) {
              const rect = target.getBoundingClientRect();
              if (rect.width > 0 && rect.height > 0) {
                const curCenterX = rect.left + rect.width / 2;
                const curCenterY = rect.top + rect.height / 2;
                v.panX += (e.clientX - curCenterX) * (1 - newZoom / oldZoom);
                v.panY += (e.clientY - curCenterY) * (1 - newZoom / oldZoom);
              }
            }
            v.zoom = newZoom;
            this._applyPreviewViewTransform();
          },
          { passive: false }
        );

        panel.addEventListener("mousedown", (e) => {
          if (e.button !== 1 || !this._isModalOpen()) return;
          e.preventDefault();
          const v = this._previewView;
          v.dragging = true;
          v.lastX = e.clientX;
          v.lastY = e.clientY;
          v.panel = panel;
          panel.style.cursor = "grabbing";
        });

        panel.addEventListener("auxclick", (e) => {
          if (e.button === 1) e.preventDefault();
        });

        panel.addEventListener("dblclick", (e) => {
          if (e.button !== 0) return;
          const v = this._previewView;
          if (Math.abs(v.zoom - 1) >= 0.001 || Math.abs(v.panX) >= 0.5 || Math.abs(v.panY) >= 0.5) {
            this.resetPreviewView();
          }
        });
      });

      window.addEventListener("mousemove", (e) => {
        const v = this._previewView;
        if (!v.dragging) return;
        v.panX += e.clientX - v.lastX;
        v.panY += e.clientY - v.lastY;
        v.lastX = e.clientX;
        v.lastY = e.clientY;
        this._applyPreviewViewTransform();
      });

      window.addEventListener("mouseup", () => {
        const v = this._previewView;
        if (!v.dragging) return;
        v.dragging = false;
        if (v.panel) {
          v.panel.style.cursor = "";
          v.panel = null;
        }
      });
    },

    closeModal: function () {
      this._driverPreviewSeq++;
      this._clearSingleBlob();
      this._clearLayoutBlobs();
      this._clearPreviewCanvases();
      this.resetPreviewView();
      const modal = document.getElementById("print-modal");
      if (modal) modal.classList.add("hidden");
      // 预览中临时修改的变量只作用于本次打印，关闭后画布恢复显示变量默认值
      if (editor.state.tempPrintVars && Object.keys(editor.state.tempPrintVars).length) {
        editor.state.tempPrintVars = {};
        editor.builder.refreshAllText();
      }
    },
    switchPreviewTab: function (tab, skipRefresh = false) {
      const isSingle = tab === "single";
      this._currentTab = tab;
      document.getElementById("tab-single-preview").classList.toggle("active", isSingle);
      document.getElementById("tab-layout-preview").classList.toggle("active", !isSingle);
      const singlePanel = document.getElementById("panel-single-preview");
      const layoutPanel = document.getElementById("panel-layout-preview");
      if (singlePanel) {
        singlePanel.classList.toggle("hidden", !isSingle);
        singlePanel.classList.toggle("flex", isSingle);
      }
      if (layoutPanel) {
        layoutPanel.classList.toggle("hidden", isSingle);
        layoutPanel.classList.toggle("flex", !isSingle);
      }
      document.getElementById("single-nav").classList.toggle("hidden", !isSingle);
      document.getElementById("layout-nav").classList.toggle("hidden", isSingle);
      this.resetPreviewView();
      if (!skipRefresh) this.refreshCurrentView();
    },

    _disposeCanvas: function (cvs) {
      if (!cvs) return;
      try {
        cvs.width = 0;
        cvs.height = 0;
      } catch (_) {}
    },

    _processCombinedCanvas: function (canvases, cols, gapMm, rot, scale, previewSlotGuides = false) {
      if (canvases.length === 0) return null;
      const rawGapPx = editor.utils.mmToPx(gapMm) * scale;
      const baseW = canvases[0].width;
      const baseH = canvases[0].height;

      let rawRotW = baseW,
        rawRotH = baseH;
      if (rot === 90 || rot === -90) {
        rawRotW = baseH;
        rawRotH = baseW;
      }

      const rawFinalW = Math.max(1, Math.round(rawRotW * cols + rawGapPx * (cols - 1)));
      const rawFinalH = Math.max(1, Math.round(rawRotH));

      // Hard safety ceiling well below Chromium's 16384px WebView2 GPU canvas limit
      const MAX_CANVAS_DIM = 8192;
      const capScale = Math.min(1, MAX_CANVAS_DIM / Math.max(1, rawFinalW, rawFinalH));
      const finalW = Math.max(1, Math.round(rawFinalW * capScale));
      const finalH = Math.max(1, Math.round(rawFinalH * capScale));
      const rotW = rawRotW * capScale;
      const rotH = rawRotH * capScale;
      const gapPx = rawGapPx * capScale;
      const drawW = baseW * capScale;
      const drawH = baseH * capScale;

      const finalCanvas = document.createElement("canvas");
      finalCanvas.width = finalW;
      finalCanvas.height = finalH;
      const ctx = finalCanvas.getContext("2d");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, finalW, finalH);

      canvases.forEach((cvs, idx) => {
        const xOffset = idx * (rotW + gapPx);
        ctx.save();
        ctx.translate(xOffset + rotW / 2, rotH / 2);
        ctx.rotate((rot * Math.PI) / 180);
        ctx.drawImage(cvs, -drawW / 2, -drawH / 2, drawW, drawH);
        ctx.restore();
      });

      if (previewSlotGuides) {
        // Adaptively thicken stroke proportional to canvas-to-preview downscale ratio so lines survive 720px resize & 1-bit threshold
        const shape = (editor.state && editor.state.labelShape) || "rect";
        const downscaleRatio = Math.max(1, Math.max(finalW, finalH) / 680);
        const lineW = Math.max(2, Math.round(2.2 * downscaleRatio));
        const dashOn = Math.max(6, Math.round(lineW * 3.5));
        const dashOff = Math.max(4, Math.round(lineW * 2.2));
        const pxPerMmSlot = editor.utils.mmToPx(1) * scale * capScale;

        for (let colIdx = 0; colIdx < cols; colIdx++) {
          const xOffset = colIdx * (rotW + gapPx);
          const isEmpty = colIdx >= canvases.length;
          ctx.save();
          if (isEmpty) {
            ctx.fillStyle = "rgba(241, 245, 249, 0.78)";
            ctx.beginPath();
            this._traceLabelShapePath(
              ctx,
              xOffset + lineW,
              lineW,
              Math.max(1, rotW - lineW * 2),
              Math.max(1, rotH - lineW * 2),
              shape,
              pxPerMmSlot
            );
            ctx.fill();
          }
          // High-contrast colors (luminance < 110) so lines remain crisp in both GDI JPEG and 1-bit monochrome preview
          ctx.strokeStyle = isEmpty ? "#475569" : "#2563eb";
          ctx.lineWidth = lineW;
          ctx.setLineDash([dashOn, dashOff]);
          const inset = lineW / 2;
          ctx.beginPath();
          this._traceLabelShapePath(
            ctx,
            Math.round(xOffset + inset),
            Math.round(inset),
            Math.max(1, Math.round(rotW - lineW)),
            Math.max(1, Math.round(rotH - lineW)),
            shape,
            pxPerMmSlot
          );
          ctx.stroke();

          if (isEmpty) {
            const fontSize = Math.max(12, Math.min(28, Math.round(Math.min(rotW, rotH) * 0.14)));
            ctx.fillStyle = "#475569";
            ctx.font = `600 ${fontSize}px sans-serif`;
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(`第 ${colIdx + 1} 列 (空)`, xOffset + rotW / 2, rotH / 2);
          }
          ctx.restore();
        }
      }
      return finalCanvas;
    },

    _isAllPrintMode: function () {
      const mode = document.querySelector("input[name=print-mode]:checked")?.value || "all";
      if (mode === "all") return true;
      const inputStr = (document.getElementById("print-range-input")?.value || "").trim();
      return !inputStr;
    },

    getTotalLabelCount: function () {
      const rows = this.rows && this.rows.length ? this.rows : this.getRows();
      return rows.length * this.getLoopFactor();
    },

    _getRollTotalPages: function () {
      const cols = editor.state.paper.matchLabel ? Math.max(1, editor.state.printColumns || 1) : 1;
      if (this._isAllPrintMode()) {
        const total = this.getTotalLabelCount();
        return total > 0 ? Math.ceil(total / cols) : 0;
      }
      const indices = this.getPrintIndices();
      return indices.length > 0 ? Math.ceil(indices.length / cols) : 0;
    },

    _getRollPageAt: function (pageIndex) {
      const cols = editor.state.paper.matchLabel ? Math.max(1, editor.state.printColumns || 1) : 1;
      if (this._isAllPrintMode()) {
        const total = this.getTotalLabelCount();
        const start = pageIndex * cols;
        if (start < 0 || start >= total) return [];
        const end = Math.min(start + cols, total);
        const out = new Array(end - start);
        for (let i = 0; i < out.length; i++) out[i] = start + i;
        return out;
      }
      const indices = this.getPrintIndices();
      const start = pageIndex * cols;
      return start >= 0 && start < indices.length ? indices.slice(start, start + cols) : [];
    },

    _getLayoutPageSlice: function (pageIndex, itemsPerPage) {
      const excluded = editor.state.printExcludedPages;
      const hasExcluded = !!(excluded && excluded.size > 0);
      if (this._isAllPrintMode() && !hasExcluded) {
        const totalLabels = this.getTotalLabelCount();
        const totalPages = Math.max(1, Math.ceil(totalLabels / itemsPerPage));
        const safePage = Math.max(0, Math.min(pageIndex || 0, totalPages - 1));
        const start = safePage * itemsPerPage;
        const end = Math.min(start + itemsPerPage, totalLabels);
        const pageIndices = new Array(Math.max(0, end - start));
        for (let i = 0; i < pageIndices.length; i++) pageIndices[i] = start + i;
        return { totalLabels, totalPages, safePage, pageIndices };
      }

      const rollPagesAll = this._getRollPages();
      const indices = [];
      for (let pIdx = 0; pIdx < rollPagesAll.length; pIdx++) {
        if (!hasExcluded || !excluded.has(pIdx)) {
          const rp = rollPagesAll[pIdx];
          for (let k = 0; k < rp.length; k++) indices.push(rp[k]);
        }
      }
      const totalLabels = indices.length;
      const totalPages = Math.max(1, Math.ceil(totalLabels / itemsPerPage));
      const safePage = Math.max(0, Math.min(pageIndex || 0, totalPages - 1));
      const start = safePage * itemsPerPage;
      const end = Math.min(start + itemsPerPage, totalLabels);
      return { totalLabels, totalPages, safePage, pageIndices: indices.slice(start, end) };
    },

    _getRollPages: function () {
      const indices = this.getPrintIndices();
      const cols = editor.state.paper.matchLabel ? Math.max(1, editor.state.printColumns || 1) : 1;
      const pages = [];
      for (let i = 0; i < indices.length; i += cols) {
        pages.push(indices.slice(i, i + cols));
      }
      return pages;
    },

    setRotation: function (deg, btnEl, skipRefresh = false) {
      editor.state.printRotation = deg;
      const btns = document.getElementById("print-rot-btns").querySelectorAll("button");
      btns.forEach((b) => {
        b.classList.remove("bg-blue-50", "text-blue-600");
        b.classList.add("bg-white", "text-slate-500", "hover:bg-slate-50");
      });
      btnEl.classList.add("bg-blue-50", "text-blue-600");
      btnEl.classList.remove("bg-white", "text-slate-500", "hover:bg-slate-50");
      this._syncRollPaperPresetUI();
      if (!skipRefresh) this.refreshCurrentView();
    },

    jumpToLabel: function (val) {
      let index = parseInt(val) - 1;
      const totalPages = this._getRollTotalPages();
      if (isNaN(index) || index < 0) index = 0;
      if (index >= totalPages) index = Math.max(0, totalPages - 1);
      this.renderPreview(index);
    },

    jumpToLayoutPage: function (val) {
      let pageIndex = parseInt(val) - 1;
      const totalText = document.getElementById("layout-counter-total").innerText.replace("/", "").trim();
      const total = parseInt(totalText) || 1;
      if (isNaN(pageIndex) || pageIndex < 0) pageIndex = 0;
      if (pageIndex >= total) pageIndex = total - 1;
      this.renderLayoutPreview(pageIndex);
    },

    hasDatasourceFields: function () {
      let hasDatasource = false;
      const checkSegs = (segments) => {
        if (segments && segments.some((s) => s.type === "datasource")) hasDatasource = true;
      };

      editor.canvas.getObjects().forEach((o) => {
        if (o.smartConfig && (o.type !== "image" || (editor.imageProps && editor.imageProps.isDynamicLinked(o)))) {
          checkSegs(o.smartConfig.segments);
        }
        if (o.customType === "table" && o.tableData) {
          o.tableData.data.forEach((row) => row.forEach((c) => checkSegs(c.smartConfig?.segments)));
        }
      });

      if (editor.table && editor.table.isEditing && editor.table.activeTableData) {
        editor.table.activeTableData.data.forEach((row) => row.forEach((c) => checkSegs(c.smartConfig?.segments)));
      }
      return hasDatasource;
    },

    // 打印用的记录列表：已按"打印数据列表"中的勾选与份数展开（未勾选的记录不打印）
    getRows: function () {
      const dataRows = editor.state.dataRows;
      if (!this.hasDatasourceFields() || !dataRows || dataRows.length === 0) return [null];
      return editor.printData ? editor.printData.expandRows(dataRows) : dataRows;
    },

    onDataSelectionChanged: function () {
      this.rows = this.getRows();
      // 记录增减后页码会整体平移，按页排除的设置不再对应原页面，统一清空
      if (editor.state.printExcludedPages && editor.state.printExcludedPages.size) editor.state.printExcludedPages.clear();
      this.refreshCurrentView();
      if (editor.printVars && editor.printVars.refreshDerivedPreview) editor.printVars.refreshDerivedPreview();
    },

    getLoopFactor: function () {
      let max = 1;
      const checkSegs = (segments) => {
        if (segments) {
          segments.forEach((s) => {
            if (s.type === "serial") max = Math.max(max, parseInt(s.repeat) || 1);
          });
        }
      };
      editor.canvas.getObjects().forEach((o) => {
        if (o.smartConfig && (o.type !== "image" || (editor.imageProps && editor.imageProps.isDynamicLinked(o)))) {
          checkSegs(o.smartConfig.segments);
        }
        if (o.customType === "table" && o.tableData) {
          o.tableData.data.forEach((row) => row.forEach((c) => checkSegs(c.smartConfig?.segments)));
        }
      });
      if (editor.table && editor.table.isEditing && editor.table.activeTableData) {
        editor.table.activeTableData.data.forEach((row) => row.forEach((c) => checkSegs(c.smartConfig?.segments)));
      }
      return editor.state.printCopies * max;
    },

    getPrintIndices: function () {
      const total = this.getRows().length * this.getLoopFactor();
      const mode = document.querySelector("input[name=print-mode]:checked")?.value || "all";

      if (mode === "all") return Array.from({ length: total }, (_, i) => i);

      const inputStr = document.getElementById("print-range-input").value.trim();
      if (!inputStr) return Array.from({ length: total }, (_, i) => i);

      const indices = new Set();
      const parts = inputStr.split(",");
      for (let p of parts) {
        p = p.trim();
        if (!p) continue;
        if (p.includes("-")) {
          const [sStr, eStr] = p.split("-");
          const s = parseInt(sStr),
            e = parseInt(eStr);
          if (!isNaN(s) && !isNaN(e)) {
            const start = Math.max(1, Math.min(s, e));
            const end = Math.min(total, Math.max(s, e));
            for (let i = start; i <= end; i++) indices.add(i - 1);
          }
        } else {
          const n = parseInt(p);
          if (!isNaN(n) && n >= 1 && n <= total) indices.add(n - 1);
        }
      }

      return Array.from(indices).sort((a, b) => a - b);
    },

    updateTotalCount: function (skipRefresh = false) {
      editor.state.printOffsetX = parseFloat(document.getElementById("print-offset-x").value) || 0;
      editor.state.printOffsetY = parseFloat(document.getElementById("print-offset-y").value) || 0;
      editor.state.printMode = document.querySelector("input[name=print-mode]:checked")?.value || "all";
      editor.state.printRange = document.getElementById("print-range-input").value;
      const rawCopies = parseInt(document.getElementById("print-copies").value, 10) || 1;
      editor.state.printCopies = Math.min(100000, Math.max(1, rawCopies));
      if (rawCopies > 100000) document.getElementById("print-copies").value = "100000";
      editor.state.printShowBorder = !!document.getElementById("print-show-border")?.checked;

      const rawCols = parseInt(document.getElementById("print-columns").value, 10) || 1;
      editor.state.printColumns = Math.min(100, Math.max(1, rawCols));
      if (rawCols > 100) document.getElementById("print-columns").value = "100";
      editor.state.printColumnGap = Math.max(0, parseFloat(document.getElementById("print-col-gap").value) || 0);
      this._syncRollPaperPresetUI();
      if (editor.printData && !document.getElementById("print-data-panel")?.classList.contains("hidden")) editor.printData._updateSummary();

      if (!skipRefresh) this.refreshCurrentView();
    },

    printCurrentPageOnly: function () {
      let visibleIndices = [];
      if (this._currentTab === "layout") {
        const p = editor.state.paper;
        let pdfW = p.width,
          pdfH = p.height;
        if (p.landscape && pdfW < pdfH) {
          pdfW = p.height;
          pdfH = p.width;
        }
        if (!p.landscape && pdfW > pdfH) {
          pdfW = p.height;
          pdfH = p.width;
        }
        const rot = editor.state.printRotation || 0;
        let effectiveLblW = rot === 90 || rot === -90 ? editor.state.heightMm : editor.state.widthMm;
        let effectiveLblH = rot === 90 || rot === -90 ? editor.state.widthMm : editor.state.heightMm;

        const colsGrid = Math.max(1, Math.floor((pdfW - p.marginLeft - (p.marginRight || 0) + p.gapX) / (effectiveLblW + p.gapX)));
        const rowsPerPage = Math.max(1, Math.floor((pdfH - p.marginTop - (p.marginBottom || 0) + p.gapY) / (effectiveLblH + p.gapY)));
        const itemsPerPage = colsGrid * rowsPerPage;

        const { pageIndices } = this._getLayoutPageSlice(editor.state.layoutPageIndex || 0, itemsPerPage);
        visibleIndices = pageIndices;
      } else {
        visibleIndices = this._getRollPageAt(editor.state.previewIndex || 0);
      }
      const baseSet = new Set(visibleIndices.map((i) => i + 1));
      document.getElementById("print-range-input").value = Array.from(baseSet)
        .sort((a, b) => a - b)
        .join(",");
      this.updateTotalCount();
    },

    prevLayoutPage: function () {
      if (editor.state.layoutPageIndex > 0) this.renderLayoutPreview(editor.state.layoutPageIndex - 1);
    },

    nextLayoutPage: function () {
      this.renderLayoutPreview(editor.state.layoutPageIndex + 1);
    },

    openModal: async function (opts = null) {
      if (editor.table && editor.table.isEditing) editor.table.exitEditMode();
      const silentMode = this.isSilentPrintEnabled() && !(opts && opts.forcePreview);
      if (!silentMode) {
        this._clearSingleBlob();
        this._clearLayoutBlobs();
        this._initPreviewViewportControls();
        this.resetPreviewView();
        if (!this._previewResizeBound) {
          this._previewResizeBound = true;
          window.addEventListener("resize", () => {
            if (this._isModalOpen() && !this._isPrinting) {
              if (this._previewResizeTimer) clearTimeout(this._previewResizeTimer);
              this._previewResizeTimer = setTimeout(() => {
                if (this._isModalOpen() && !this._isPrinting) this.refreshCurrentView();
              }, 120);
            }
          });
        }
      }

      const ui = editor.ui;
      const p = editor.state.paper;
      this._syncRollPaperPresetUI();

      ui.$("print-copies").value = Math.max(1, editor.state.printCopies || 1);
      ui.$("print-offset-x").value = editor.state.printOffsetX || 0;
      ui.$("print-offset-y").value = editor.state.printOffsetY || 0;
      ui.$("print-columns").value = editor.state.printColumns || 1;
      ui.$("print-col-gap").value = editor.state.printColumnGap != null ? editor.state.printColumnGap : 2;

      const pMode = editor.state.printMode || "all";
      const modeRadio = document.querySelector(`input[name=print-mode][value="${pMode}"]`);
      if (modeRadio) modeRadio.checked = true;
      ui.$("print-range-input").value = editor.state.printRange || "";

      const rot = editor.state.printRotation || 0;
      const rotBtn = document.querySelector(`#print-rot-btns button[data-rot="${rot}"]`);
      if (rotBtn) this.setRotation(rot, rotBtn, true);

      if (!p.matchLabel) {
        if (p.preset === "custom") {
          p.width = ui.val("top-paper-width", p.width || 210);
          p.height = ui.val("top-paper-height", p.height || 297);
        } else {
          const ps = this.findDriverPaperPreset(this.getActivePrinterName(), p.preset);
          if (ps) {
            let w = ps.widthMm,
              h = ps.heightMm;
            if ((p.landscape && w < h) || (!p.landscape && w > h)) {
              const t = w;
              w = h;
              h = t;
            }
            p.width = w;
            p.height = h;
          } else {
            p.width = ui.val("top-paper-width", p.width || 210);
            p.height = ui.val("top-paper-height", p.height || 297);
          }
        }
        p.marginTop = ui.val("top-margin-top", p.marginTop);
        p.marginBottom = ui.val("top-margin-bottom", p.marginBottom);
        p.marginLeft = ui.val("top-margin-left", p.marginLeft);
        p.marginRight = ui.val("top-margin-right", p.marginRight);
        p.gapX = ui.val("top-gap-x", p.gapX);
        p.gapY = ui.val("top-gap-y", p.gapY);
      }
      this._syncRollPaperPresetUI();

      if (editor.excelData && typeof editor.excelData.checkAndRefreshIfChanged === "function") {
        await editor.excelData.checkAndRefreshIfChanged({ skipPrintSync: true });
      }

      if (silentMode) {
        if (editor.printVars) editor.printVars.onModalOpen();
        this.rows = this.getRows();
        if (editor.printData) editor.printData.onModalOpen();
        const showLayout = !editor.state.paper.matchLabel;
        ui.$("print-show-border").checked = showLayout ? !!editor.state.printShowBorder : false;
        this._suppressAutoRefresh = true;
        try {
          await this.loadPrinters(false);
        } finally {
          this._suppressAutoRefresh = false;
        }
        this.updateTotalCount(true);
        await this.executePrint();
        return;
      }

      ui.$("print-modal").classList.toggle("hidden");
      if (editor.printVars) editor.printVars.onModalOpen();

      this.rows = this.getRows();
      if (editor.printData) editor.printData.onModalOpen();

      const showLayout = !editor.state.paper.matchLabel;
      ui.show("preview-mode-tabs", showLayout);
      ui.show("print-border-wrap", showLayout);
      ui.show("print-roll-settings", !showLayout);
      ui.$("print-show-border").checked = showLayout ? !!editor.state.printShowBorder : false;

      this.switchPreviewTab(showLayout ? "layout" : "single", true);
      this.updateTotalCount(true);

      const renderNow = () => {
        if (this._currentTab === "layout") {
          this.renderLayoutPreview(editor.state.layoutPageIndex || 0);
        } else {
          this.renderPreview(editor.state.previewIndex || 0);
        }
      };

      if (this._printersLoaded && this._printers.length > 0) {
        this._suppressAutoRefresh = true;
        try {
          await this.loadPrinters(false);
        } finally {
          this._suppressAutoRefresh = false;
        }
        renderNow();
      } else {
        // Show instant local preview immediately while printer enumeration runs in parallel
        renderNow();
        this._suppressAutoRefresh = true;
        try {
          await this.loadPrinters(false);
        } finally {
          this._suppressAutoRefresh = false;
        }
        if (this._isModalOpen()) {
          renderNow();
        }
      }
    },

    prevLabel: function () {
      if (editor.state.previewIndex > 0) this.renderPreview(editor.state.previewIndex - 1);
    },

    nextLabel: function () {
      const totalPages = this._getRollTotalPages();
      if (editor.state.previewIndex < totalPages - 1) this.renderPreview(editor.state.previewIndex + 1);
    },

    _getLabelBgColor: function (bg) {
      const raw = bg !== undefined ? bg : (editor.canvas ? editor.canvas.backgroundColor : "");
      if (!raw) return "#ffffff";
      if (typeof raw === "string") {
        const trimmed = raw.trim();
        const lower = trimmed.toLowerCase();
        if (!trimmed || lower === "transparent" || lower === "none") return "#ffffff";
        return trimmed;
      }
      return raw;
    },

    _captureSingleStaticLabelCanvas: function (scaleRes, pxX, pxY) {
      const prevBg = editor.canvas.backgroundColor;
      editor.canvas.backgroundColor = this._getLabelBgColor(prevBg);
      const objs = editor.canvas.getObjects();
      try {
        const cb = this._getCanvasContentBoundsMm(pxX, pxY);
        if (pxX !== 0 || pxY !== 0) {
          for (let i = 0; i < objs.length; i++) {
            objs[i].set({ left: objs[i].left + pxX, top: objs[i].top + pxY }).setCoords();
          }
        }
        const cvs = editor.canvas.toCanvasElement(scaleRes);
        if (pxX !== 0 || pxY !== 0) {
          for (let i = 0; i < objs.length; i++) {
            objs[i].set({ left: objs[i].left - pxX, top: objs[i].top - pxY }).setCoords();
          }
        }
        return { canvas: cvs, cb };
      } finally {
        editor.canvas.backgroundColor = prevBg;
        editor.canvas.requestRenderAll();
      }
    },

    _getPreviewDisplayBox: function (panelId, widthMm, heightMm, opts = {}) {
      const safeW = Math.max(1, Number(widthMm) || 1);
      const safeH = Math.max(1, Number(heightMm) || 1);
      const panel = document.getElementById(panelId);
      const isLayout = panelId === "panel-layout-preview";
      const pad = 48; // p-6 (24px each side)
      let availW = panel && panel.clientWidth > pad ? panel.clientWidth - pad : Math.max(480, window.innerWidth - 520);
      let availH = panel && panel.clientHeight > pad ? panel.clientHeight - pad : Math.max(360, window.innerHeight - 220);
      if (isLayout) {
        availH = Math.min(availH, Math.max(320, window.innerHeight - 220));
      } else {
        availW *= 0.92;
        availH *= 0.92;
      }
      const fitScale = Math.min(availW / safeW, availH / safeH);
      const cssW = Math.max(1, Math.round(safeW * fitScale));
      const cssH = Math.max(1, Math.round(safeH * fitScale));
      const dpr = Math.min(2, Math.max(window.devicePixelRatio || 1, 1.5));
      const minDim = opts.minDim || 1280;
      const maxCap = opts.maxDim || 2048;
      const maxDim = Math.min(maxCap, Math.max(minDim, Math.round(Math.max(cssW, cssH) * dpr)));
      return { cssW, cssH, maxDim, dpr };
    },

    _presentPreviewCanvas: function (targetCanvas, sourceCanvas, cssW, cssH, isPixelated) {
      if (!targetCanvas || !sourceCanvas) return;
      const w = Math.max(1, sourceCanvas.width || 1);
      const h = Math.max(1, sourceCanvas.height || 1);
      if (targetCanvas.width !== w) targetCanvas.width = w;
      if (targetCanvas.height !== h) targetCanvas.height = h;
      const ctx = targetCanvas.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(sourceCanvas, 0, 0);
      targetCanvas.style.width = `${cssW}px`;
      targetCanvas.style.height = `${cssH}px`;
      targetCanvas.style.imageRendering = isPixelated ? "pixelated" : "auto";
    },

    _canvasToBlobUrl: function (cvs) {
      return new Promise((resolve) => {
        if (!cvs) return resolve("");
        cvs.toBlob((b) => resolve(b ? URL.createObjectURL(b) : ""), "image/png");
      });
    },

    renderPreview: async function (pageIndex) {
      if (this._isPrinting) return;
      const seq = ++this._driverPreviewSeq;
      const totalPages = this._getRollTotalPages();
      if (totalPages > 0) {
        pageIndex = Math.max(0, Math.min(pageIndex || 0, totalPages - 1));
      } else {
        pageIndex = 0;
      }
      editor.state.previewIndex = pageIndex;
      if (editor.printVars && editor.printVars.refreshDerivedPreview) editor.printVars.refreshDerivedPreview();

      const inp = document.getElementById("preview-counter-input");
      const tot = document.getElementById("preview-counter-total");
      if (inp) inp.value = pageIndex + 1;
      if (tot) tot.innerText = ` / ${totalPages}`;

      document.getElementById("btn-prev-label").disabled = pageIndex === 0;
      document.getElementById("btn-next-label").disabled = pageIndex >= totalPages - 1;

      if (totalPages === 0) {
        const previewEl = document.getElementById("print-preview-img");
        if (previewEl) {
          if (previewEl.tagName === "CANVAS") {
            previewEl.width = 0;
            previewEl.height = 0;
            previewEl.style.width = "0px";
            previewEl.style.height = "0px";
          } else {
            previewEl.src = "";
          }
        }
        this._updateDriverPreviewMeta(null, false);
        return;
      }

      const pageIndices = this._getRollPageAt(pageIndex);
      const rows = this.rows && this.rows.length ? this.rows : this.getRows();
      const loopFactor = this.getLoopFactor();
      const offsetX = parseFloat(editor.ui.$("print-offset-x").value) || 0;
      const offsetY = parseFloat(editor.ui.$("print-offset-y").value) || 0;
      const pxX = editor.utils.mmToPx(offsetX);
      const pxY = editor.utils.mmToPx(offsetY);

      const isRoll = !!editor.state.paper.matchLabel;
      const useDriverPreview = isRoll && this._isDriverPreviewActive();
      const resolvedLang = this.getResolvedLanguage();
      const zoom = editor.canvas.getZoom() || 1;
      const lblW = editor.state.widthMm;
      const lblH = editor.state.heightMm;
      const rot = editor.state.printRotation || 0;
      const cols = isRoll ? Math.min(100, Math.max(1, editor.state.printColumns || 1)) : 1;
      const gap = isRoll ? Math.max(0, editor.state.printColumnGap || 0) : 0;
      const effectiveLblW = rot === 90 || rot === -90 ? lblH : lblW;
      const effectiveLblH = rot === 90 || rot === -90 ? lblW : lblH;
      const pageWidthMm = effectiveLblW * cols + gap * (cols - 1);
      const pageHeightMm = effectiveLblH;

      const baseLabelPxW = Math.max(1, editor.utils.mmToPx(lblW));
      const initialBox = this._getPreviewDisplayBox("panel-single-preview", pageWidthMm, pageHeightMm, {
        minDim: 1280,
        maxDim: 2048,
      });
      const isThermal1Bit = useDriverPreview && resolvedLang !== "GDI";
      // Match display physical resolution 1:1 for vector preview (zero upscaling blur),
      // or exact native printer DPI (up to 300) for thermal 1-bit preview.
      const desiredPxPerMm = isThermal1Bit
        ? Math.min(this.getTargetDpi(resolvedLang), 300) / 25.4
        : initialBox.maxDim / Math.max(1, pageWidthMm, pageHeightMm);
      const previewDpi = desiredPxPerMm * 25.4;
      // Keep multi-column combined canvas well under Chromium's GPU max canvas dimension (even at 100 columns)
      const maxCombinedDimPx = 2400;
      const rawPagePxW = pageWidthMm * desiredPxPerMm;
      const rawPagePxH = pageHeightMm * desiredPxPerMm;
      const dimCapRatio = Math.min(1, maxCombinedDimPx / Math.max(1, rawPagePxW, rawPagePxH));
      const effectivePreviewDpi = Math.max(12, previewDpi * dimCapRatio);
      const linkedImageDpi = Math.min(450, Math.max(203, Math.round(effectivePreviewDpi)));
      const exactLabelPxW = Math.max(8, Math.round((lblW * effectivePreviewDpi) / 25.4));
      const scaleRes = Math.max(0.05, exactLabelPxW / (baseLabelPxW * zoom));
      const combinedScale = zoom * scaleRes;

      const canvases = [];
      let hasCanvasOverflow = false;
      let pageBounds = null;
      const accumulateBounds = (cb, colIdx) => {
        if (!cb) return;
        if (cb.hasOverflow) hasCanvasOverflow = true;
        if (!cb.hasContent) return;
        let rMinX = cb.minXMm, rMaxX = cb.maxXMm, rMinY = cb.minYMm, rMaxY = cb.maxYMm;
        if (rot === 90) {
          rMinX = lblH - cb.maxYMm;
          rMaxX = lblH - cb.minYMm;
          rMinY = cb.minXMm;
          rMaxY = cb.maxXMm;
        } else if (rot === -90 || rot === 270) {
          rMinX = cb.minYMm;
          rMaxX = cb.maxYMm;
          rMinY = lblW - cb.maxXMm;
          rMaxY = lblW - cb.minXMm;
        } else if (rot === 180) {
          rMinX = lblW - cb.maxXMm;
          rMaxX = lblW - cb.minXMm;
          rMinY = lblH - cb.maxYMm;
          rMaxY = lblH - cb.minYMm;
        }
        const colShiftX = colIdx * (effectiveLblW + gap);
        const cMinX = rMinX + colShiftX;
        const cMaxX = rMaxX + colShiftX;
        if (!pageBounds) pageBounds = { hasContentBounds: true, minXMm: cMinX, minYMm: rMinY, maxXMm: cMaxX, maxYMm: rMaxY };
        else {
          pageBounds.minXMm = Math.min(pageBounds.minXMm, cMinX);
          pageBounds.minYMm = Math.min(pageBounds.minYMm, rMinY);
          pageBounds.maxXMm = Math.max(pageBounds.maxXMm, cMaxX);
          pageBounds.maxYMm = Math.max(pageBounds.maxYMm, rMaxY);
        }
      };

      try {
        const captured = await this._runWithCanvasLock(async () => {
          if (seq !== this._driverPreviewSeq || this._isPrinting) return false;
          const hasDynamic = this._hasDynamicPrintContent();
          if (!hasDynamic) {
            // Ultra-fast path for static labels: zero JSON serialization/re-hydration, single capture reused across all columns
            const { canvas: singleCvs, cb } = this._captureSingleStaticLabelCanvas(scaleRes, pxX, pxY);
            for (let colIdx = 0; colIdx < pageIndices.length; colIdx++) {
              canvases.push(singleCvs);
              accumulateBounds(cb, colIdx);
            }
            return true;
          }

          const hasSerial = this._hasSerialContent();
          const slotCache = new Map();
          const json = editor.canvas.toJSON(editor.label.FABRIC_PROPS);
          const prevBg = editor.canvas.backgroundColor;
          editor.canvas.backgroundColor = this._getLabelBgColor(prevBg);
          try {
            if (editor.imageProps) {
              editor.imageProps._isPrintRenderContext = true;
              await editor.imageProps.prefetchBatchForPrint(
                editor.canvas.getObjects(),
                rows,
                pageIndices,
                loopFactor,
                editor.state.tempPrintVars,
                linkedImageDpi
              );
            }
            for (let colIdx = 0; colIdx < pageIndices.length; colIdx++) {
              if (seq !== this._driverPreviewSeq || this._isPrinting) break;
              const actualIdx = pageIndices[colIdx];
              const slotKey = hasSerial ? String(actualIdx) : String(Math.floor(actualIdx / loopFactor));
              let entry = !hasSerial ? slotCache.get(slotKey) : null;
              if (!entry) {
                const rowData = rows[Math.floor(actualIdx / loopFactor)];
                await editor.builder.refreshAllForContext(rowData, actualIdx, editor.state.tempPrintVars, {
                  isPrint: true,
                  dpi: linkedImageDpi,
                });
                const cb = this._getCanvasContentBoundsMm(pxX, pxY);
                if (pxX !== 0 || pxY !== 0) {
                  editor.canvas.getObjects().forEach((o) => o.set({ left: o.left + pxX, top: o.top + pxY }).setCoords());
                }
                const cvs = editor.canvas.toCanvasElement(scaleRes);
                if (pxX !== 0 || pxY !== 0) {
                  editor.canvas.getObjects().forEach((o) => o.set({ left: o.left - pxX, top: o.top - pxY }).setCoords());
                }
                entry = { canvas: cvs, cb };
                if (!hasSerial) slotCache.set(slotKey, entry);
              }
              canvases.push(entry.canvas);
              accumulateBounds(entry.cb, colIdx);
            }
          } finally {
            // Always await full loadFromJSON restoration before releasing the canvas lock
            await this._restoreCanvasFromJsonAsync(json, prevBg);
          }
          return seq === this._driverPreviewSeq && canvases.length > 0;
        });

        if (!captured || seq !== this._driverPreviewSeq) return;

        const previewImg = document.getElementById("print-preview-img");
        const isExcluded = editor.state.printExcludedPages.has(pageIndex);
        const includeCheckbox = document.getElementById("print-include-page");
        if (includeCheckbox) includeCheckbox.checked = !isExcluded;
        if (previewImg) {
          previewImg.style.opacity = isExcluded ? "0.3" : "1";
        }

        const selectedPaper = this._getSelectedPaperPreset();
        const hasExplicitPreset = !!(selectedPaper.paperName || selectedPaper.paperRawKind > 0);
        const reqLandscape = isRoll ? false : pageWidthMm > pageHeightMm;

        const renderWithMetrics = async (metrics) => {
          const paperW = metrics && metrics.driverPaperWidthMm > 0
            ? metrics.driverPaperWidthMm
            : (hasExplicitPreset && selectedPaper.preset ? selectedPaper.preset.widthMm : pageWidthMm);
          const paperH = metrics && metrics.driverPaperHeightMm > 0
            ? metrics.driverPaperHeightMm
            : (hasExplicitPreset && selectedPaper.preset ? selectedPaper.preset.heightMm : pageHeightMm);
          const isOverflow =
            (!metrics || metrics.mode !== "RAW_1BIT") &&
            this._isPageOverflowingPaper(pageWidthMm, pageHeightMm, paperW, paperH);
          const showPreviewBorder = this._shouldShowPreviewBorder(isOverflow);
          const labelShape = (editor.state && editor.state.labelShape) || "rect";
          let thinSlotRects = null;
          if (!showPreviewBorder && (cols >= 2 || labelShape !== "rect")) {
            thinSlotRects = [];
            for (let colIdx = 0; colIdx < cols; colIdx++) {
              thinSlotRects.push({
                xMm: colIdx * (effectiveLblW + gap),
                yMm: 0,
                wMm: effectiveLblW,
                hMm: effectiveLblH,
                isEmpty: colIdx >= canvases.length,
              });
            }
          }

          const totalWmm = Math.max(paperW, pageWidthMm);
          const totalHmm = Math.max(paperH, pageHeightMm);
          const displayBox = this._getPreviewDisplayBox("panel-single-preview", totalWmm, totalHmm, {
            minDim: 1280,
            maxDim: 2048,
          });
          const canReuseSingle = cols === 1 && rot === 0 && !showPreviewBorder && canvases.length === 1;
          const combinedCanvas = canReuseSingle
            ? canvases[0]
            : this._processCombinedCanvas(canvases, cols, gap, rot, combinedScale, showPreviewBorder);
          const composed = this._composeCommercialPreview(
            combinedCanvas,
            pageWidthMm,
            pageHeightMm,
            metrics,
            pageBounds,
            {
              hasExplicitPreset,
              resolvedLang,
              fallbackPaperW: paperW,
              fallbackPaperH: paperH,
              thinSlotRects,
              maxDim: displayBox.maxDim,
            }
          );
          if (!canReuseSingle) this._disposeCanvas(combinedCanvas);

          if (seq !== this._driverPreviewSeq) {
            this._disposeCanvas(composed.canvas);
            return;
          }
          this._clearSingleBlob();
          if (previewImg && composed.canvas) {
            if (previewImg.tagName === "CANVAS") {
              this._presentPreviewCanvas(
                previewImg,
                composed.canvas,
                displayBox.cssW,
                displayBox.cssH,
                composed.mode === "RAW_1BIT"
              );
              this._disposeCanvas(composed.canvas);
            } else {
              const url = await this._canvasToBlobUrl(composed.canvas);
              this._disposeCanvas(composed.canvas);
              if (seq !== this._driverPreviewSeq) {
                if (url) URL.revokeObjectURL(url);
                return;
              }
              this._singleBlobUrl = url;
              if (url) {
                previewImg.src = url;
                previewImg.style.imageRendering = composed.mode === "RAW_1BIT" ? "pixelated" : "";
              }
            }
          } else {
            this._disposeCanvas(composed.canvas);
          }
          this._updateDriverPreviewMeta({ warnings: composed.warnings }, hasCanvasOverflow);
        };

        if (useDriverPreview) {
          const cachedInfo = this._getCachedPaperMetrics(pageWidthMm, pageHeightMm, isRoll, reqLandscape);
          if (cachedInfo.cached) {
            // Instant single-pass render using cached driver paper metrics (~10-20ms)
            await renderWithMetrics(cachedInfo.metrics);
            return;
          }
          // Progressive instant display: show local preview immediately (~15ms), then refine with fast Win32 CreateIC metrics
          await renderWithMetrics(null);
          const fetchedMetrics = await this._fetchPaperMetrics(pageWidthMm, pageHeightMm, isRoll, reqLandscape, seq);
          if (seq !== this._driverPreviewSeq || !fetchedMetrics) return;
          await renderWithMetrics(fetchedMetrics);
        } else {
          await renderWithMetrics(null);
        }
      } finally {
        this._disposeCanvasList(canvases);
      }
    },

    renderLayoutPreview: async function (pageIndex = 0) {
      if (this._isPrinting) return;
      editor.state.layoutPageIndex = pageIndex;
      const seq = ++this._driverPreviewSeq;
      const container = document.getElementById("layout-preview-pages");
      const p = editor.state.paper;
      this._syncRollPaperPresetUI();

      const lblW = editor.state.widthMm;
      const lblH = editor.state.heightMm;
      const rot = editor.state.printRotation || 0;
      const effectiveLblW = rot === 90 || rot === -90 ? lblH : lblW;
      const effectiveLblH = rot === 90 || rot === -90 ? lblW : lblH;

      let pdfW = p.matchLabel ? effectiveLblW : p.width;
      let pdfH = p.matchLabel ? effectiveLblH : p.height;
      if (!p.matchLabel) {
        if (p.landscape && pdfW < pdfH) {
          pdfW = p.height;
          pdfH = p.width;
        }
        if (!p.landscape && pdfW > pdfH) {
          pdfW = p.height;
          pdfH = p.width;
        }
      }

      const startX = p.matchLabel ? 0 : p.marginLeft || 0;
      const startY = p.matchLabel ? 0 : p.marginTop || 0;
      const gapX = p.matchLabel ? 0 : p.gapX || 0;
      const gapY = p.matchLabel ? 0 : p.gapY || 0;

      let cols = 1;
      let rowsPerPage = 1;
      if (!p.matchLabel) {
        const marginR = p.marginRight || 0;
        const marginB = p.marginBottom || 0;
        cols = Math.max(1, Math.floor((pdfW - startX - marginR + gapX) / (effectiveLblW + gapX)));
        rowsPerPage = Math.max(1, Math.floor((pdfH - startY - marginB + gapY) / (effectiveLblH + gapY)));
      }

      const itemsPerPage = cols * rowsPerPage;
      const rows = this.rows && this.rows.length ? this.rows : this.getRows();
      const loopFactor = this.getLoopFactor();
      const { totalPages, safePage, pageIndices } = this._getLayoutPageSlice(pageIndex, itemsPerPage);
      pageIndex = safePage;
      editor.state.layoutPageIndex = pageIndex;

      const inp = document.getElementById("layout-counter-input");
      const tot = document.getElementById("layout-counter-total");
      if (inp) inp.value = pageIndex + 1;
      if (tot) tot.innerText = ` / ${totalPages}`;

      document.getElementById("btn-prev-layout").disabled = pageIndex === 0;
      document.getElementById("btn-next-layout").disabled = pageIndex >= totalPages - 1;

      const offsetX = parseFloat(editor.ui.$("print-offset-x").value) || 0;
      const offsetY = parseFloat(editor.ui.$("print-offset-y").value) || 0;
      const pxX = editor.utils.mmToPx(offsetX);
      const pxY = editor.utils.mmToPx(offsetY);

      // Full sheet content dimensions computed upfront so label capture matches final sheet density
      let gridMaxX = 0;
      let gridMaxY = 0;
      if (pageIndices.length > 0) {
        const usedCols = Math.min(cols, pageIndices.length);
        const usedRows = Math.ceil(pageIndices.length / cols);
        gridMaxX = startX + (usedCols - 1) * (effectiveLblW + gapX) + effectiveLblW;
        gridMaxY = startY + (usedRows - 1) * (effectiveLblH + gapY) + effectiveLblH;
      }
      const contentWidthMm = Math.max(pdfW, gridMaxX);
      const contentHeightMm = Math.max(pdfH, gridMaxY);
      const labelOverflowsSheet = !p.matchLabel && (gridMaxX > pdfW + 0.8 || gridMaxY > pdfH + 0.8);

      const zoom = editor.canvas.getZoom() || 1;
      const baseLabelPxW = Math.max(1, editor.utils.mmToPx(lblW));
      const initialLayoutBox = this._getPreviewDisplayBox("panel-layout-preview", contentWidthMm, contentHeightMm, {
        minDim: 1440,
        maxDim: 2200,
      });
      const baseSheetPxPerMm = initialLayoutBox.maxDim / Math.max(1, contentWidthMm, contentHeightMm);
      // Slight 1.25x supersampling over final sheet density for crisp text/barcodes, bounded to <= 1600px per label
      const maxLabelPxPerMm = 1600 / Math.max(1, lblW, lblH);
      const labelCapturePxPerMm = Math.min(maxLabelPxPerMm, Math.max(4, baseSheetPxPerMm * 1.25));
      const layoutDpi = Math.min(450, Math.max(150, Math.round(labelCapturePxPerMm * 25.4)));
      const exactLabelPxW = Math.max(16, Math.round(lblW * labelCapturePxPerMm));
      const scaleRes = Math.max(0.05, exactLabelPxW / (baseLabelPxW * zoom));
      const combinedScale = zoom * scaleRes;

      const labelCanvases = [];
      let hasCanvasOverflow = false;

      try {
        if (pageIndices.length > 0) {
          const captured = await this._runWithCanvasLock(async () => {
            if (seq !== this._driverPreviewSeq || this._isPrinting) return false;
            const hasDynamic = this._hasDynamicPrintContent();
            if (!hasDynamic) {
              // Ultra-fast path: render static label ONCE and reuse across all grid slots
              const { canvas: baseCvs, cb } = this._captureSingleStaticLabelCanvas(scaleRes, pxX, pxY);
              if (cb && cb.hasOverflow) hasCanvasOverflow = true;
              const rotatedCanvas = rot === 0 ? baseCvs : this._processCombinedCanvas([baseCvs], 1, 0, rot, combinedScale);
              if (rotatedCanvas !== baseCvs) this._disposeCanvas(baseCvs);
              for (let i = 0; i < pageIndices.length; i++) {
                labelCanvases.push(rotatedCanvas);
              }
              return true;
            }

            const hasSerial = this._hasSerialContent();
            const slotCache = new Map();
            const json = editor.canvas.toJSON(editor.label.FABRIC_PROPS);
            const prevBg = editor.canvas.backgroundColor;
            editor.canvas.backgroundColor = this._getLabelBgColor(prevBg);
            try {
              if (editor.imageProps) {
                editor.imageProps._isPrintRenderContext = true;
                await editor.imageProps.prefetchBatchForPrint(
                  editor.canvas.getObjects(),
                  rows,
                  pageIndices,
                  loopFactor,
                  editor.state.tempPrintVars,
                  layoutDpi
                );
              }
              for (let i = 0; i < pageIndices.length; i++) {
                if (seq !== this._driverPreviewSeq || this._isPrinting) break;
                const actualIdx = pageIndices[i];
                const slotKey = hasSerial ? String(actualIdx) : String(Math.floor(actualIdx / loopFactor));
                let entry = !hasSerial ? slotCache.get(slotKey) : null;
                if (!entry) {
                  const rowData = rows[Math.floor(actualIdx / loopFactor)];
                  await editor.builder.refreshAllForContext(rowData, actualIdx, editor.state.tempPrintVars, {
                    isPrint: true,
                    dpi: layoutDpi,
                  });
                  const overflow = this._hasCanvasOverflow(pxX, pxY);
                  if (pxX !== 0 || pxY !== 0) {
                    editor.canvas.getObjects().forEach((o) => o.set({ left: o.left + pxX, top: o.top + pxY }).setCoords());
                  }
                  const baseCvs = editor.canvas.toCanvasElement(scaleRes);
                  if (pxX !== 0 || pxY !== 0) {
                    editor.canvas.getObjects().forEach((o) => o.set({ left: o.left - pxX, top: o.top - pxY }).setCoords());
                  }
                  const rotatedCanvas = rot === 0 ? baseCvs : this._processCombinedCanvas([baseCvs], 1, 0, rot, combinedScale);
                  if (rotatedCanvas !== baseCvs) this._disposeCanvas(baseCvs);
                  entry = { canvas: rotatedCanvas, overflow };
                  if (!hasSerial) slotCache.set(slotKey, entry);
                }
                if (entry.overflow) hasCanvasOverflow = true;
                labelCanvases.push(entry.canvas);
              }
            } finally {
              await this._restoreCanvasFromJsonAsync(json, prevBg);
            }
            return seq === this._driverPreviewSeq;
          });
          if (!captured || seq !== this._driverPreviewSeq) return;
        }

        if (seq !== this._driverPreviewSeq) return;

        const useDriverPreview = this._isDriverPreviewActive();
        const resolvedLang = this.getResolvedLanguage();
        const selectedPaper = this._getSelectedPaperPreset();
        const hasExplicitPreset = !!(selectedPaper.paperName || selectedPaper.paperRawKind > 0);
        const reqLandscape = !p.matchLabel && !!p.landscape;

        const buildSheetCanvas = (drawBorder, targetMaxDim) => {
          const sheetPxPerMm = targetMaxDim / Math.max(1, contentWidthMm, contentHeightMm);
          const sheetCanvas = document.createElement("canvas");
          sheetCanvas.width = Math.max(32, Math.round(contentWidthMm * sheetPxPerMm));
          sheetCanvas.height = Math.max(32, Math.round(contentHeightMm * sheetPxPerMm));
          const sCtx = sheetCanvas.getContext("2d");
          sCtx.imageSmoothingEnabled = true;
          sCtx.imageSmoothingQuality = "high";
          sCtx.fillStyle = "#ffffff";
          sCtx.fillRect(0, 0, sheetCanvas.width, sheetCanvas.height);

          const uiScale = Math.max(1, targetMaxDim / 960);
          const sheetBorderW = Math.max(1, Math.round(1.2 * uiScale));
          const dashOn = Math.max(4, Math.round(sheetBorderW * 4));
          const dashOff = Math.max(3, Math.round(sheetBorderW * 3));
          let bounds = null;
          const slotRects = [];
          let slotIdx = 0;
          for (let r = 0; r < rowsPerPage && slotIdx < labelCanvases.length; r++) {
            for (let c = 0; c < cols && slotIdx < labelCanvases.length; c++) {
              const cvs = labelCanvases[slotIdx];
              if (cvs) {
                const xMm = startX + c * (effectiveLblW + gapX);
                const yMm = startY + r * (effectiveLblH + gapY);
                const dx = xMm * sheetPxPerMm;
                const dy = yMm * sheetPxPerMm;
                const dw = effectiveLblW * sheetPxPerMm;
                const dh = effectiveLblH * sheetPxPerMm;
                sCtx.drawImage(cvs, dx, dy, dw, dh);
                slotRects.push({ xMm, yMm, wMm: effectiveLblW, hMm: effectiveLblH, isEmpty: false });
                if (!bounds) {
                  bounds = { hasContentBounds: true, minXMm: xMm, minYMm: yMm, maxXMm: xMm + effectiveLblW, maxYMm: yMm + effectiveLblH };
                } else {
                  bounds.minXMm = Math.min(bounds.minXMm, xMm);
                  bounds.minYMm = Math.min(bounds.minYMm, yMm);
                  bounds.maxXMm = Math.max(bounds.maxXMm, xMm + effectiveLblW);
                  bounds.maxYMm = Math.max(bounds.maxYMm, yMm + effectiveLblH);
                }
              }
              slotIdx++;
            }
          }
          // 分割线在全部标签绘制完成后统一画：以边界为中心，0 间距时相邻边重合为一条线
          if (drawBorder && slotRects.length) {
            this._strokeCutLines(sCtx, slotRects, sheetPxPerMm, sheetPxPerMm, {
              lineWidth: sheetBorderW,
              color: "#2563eb",
              dash: [dashOn, dashOff],
              shape: (editor.state && editor.state.labelShape) || "rect",
            });
          }
          return { sheetCanvas, pageBounds: bounds, slotRects };
        };

        const renderLayoutWithMetrics = async (metrics) => {
          const paperW = metrics && metrics.driverPaperWidthMm > 0 ? metrics.driverPaperWidthMm : pdfW;
          const paperH = metrics && metrics.driverPaperHeightMm > 0 ? metrics.driverPaperHeightMm : pdfH;
          const isOverflow =
            labelOverflowsSheet ||
            this._isPageOverflowingPaper(contentWidthMm, contentHeightMm, paperW, paperH);
          const showLayoutBorder = this._shouldShowPreviewBorder(isOverflow);

          const totalWmm = Math.max(paperW, contentWidthMm);
          const totalHmm = Math.max(paperH, contentHeightMm);
          const displayBox = this._getPreviewDisplayBox("panel-layout-preview", totalWmm, totalHmm, {
            minDim: 1440,
            maxDim: 2200,
          });
          // Match sheet canvas pixel density directly to _composeCommercialPreview so it copies 1:1 with zero extra resample
          const sheetMaxDim = Math.max(
            32,
            Math.round(displayBox.maxDim * (Math.max(contentWidthMm, contentHeightMm) / Math.max(1, totalWmm, totalHmm)))
          );
          const built = buildSheetCanvas(showLayoutBorder, sheetMaxDim);
          const labelShape = (editor.state && editor.state.labelShape) || "rect";
          const thinSlotRects =
            !showLayoutBorder && (built.slotRects.length >= 2 || (labelShape !== "rect" && built.slotRects.length >= 1))
              ? built.slotRects
              : null;
          const composed = this._composeCommercialPreview(
            built.sheetCanvas,
            contentWidthMm,
            contentHeightMm,
            metrics,
            built.pageBounds,
            {
              hasExplicitPreset,
              resolvedLang,
              fallbackPaperW: pdfW,
              fallbackPaperH: pdfH,
              thinSlotRects,
              maxDim: displayBox.maxDim,
            }
          );
          this._disposeCanvas(built.sheetCanvas);

          if (seq !== this._driverPreviewSeq) {
            this._disposeCanvas(composed.canvas);
            return;
          }
          this._clearLayoutBlobs();

          if (container && composed.canvas) {
            let drvCanvas = container.querySelector("canvas[data-driver-layout-img]");
            if (!drvCanvas) {
              container.innerHTML = "";
              drvCanvas = document.createElement("canvas");
              drvCanvas.setAttribute("data-driver-layout-img", "1");
              drvCanvas.className = "bg-white shadow-xl flex-shrink-0 mb-8 block";
              container.appendChild(drvCanvas);
            }
            this._presentPreviewCanvas(
              drvCanvas,
              composed.canvas,
              displayBox.cssW,
              displayBox.cssH,
              composed.mode === "RAW_1BIT"
            );
          }
          this._disposeCanvas(composed.canvas);
          this._updateDriverPreviewMeta({ warnings: composed.warnings }, hasCanvasOverflow);
        };

        if (useDriverPreview) {
          const cachedInfo = this._getCachedPaperMetrics(pdfW, pdfH, !!p.matchLabel, reqLandscape);
          if (cachedInfo.cached) {
            await renderLayoutWithMetrics(cachedInfo.metrics);
            return;
          }
          // Progressive instant display, then refine with fast Win32 CreateIC metrics
          await renderLayoutWithMetrics(null);
          const fetchedMetrics = await this._fetchPaperMetrics(pdfW, pdfH, !!p.matchLabel, reqLandscape, seq);
          if (seq !== this._driverPreviewSeq || !fetchedMetrics) return;
          await renderLayoutWithMetrics(fetchedMetrics);
        } else {
          await renderLayoutWithMetrics(null);
        }
      } finally {
        this._disposeCanvasList(labelCanvases);
      }
    },

    _vecRound: function (v) {
      if (typeof v !== "number" || !Number.isFinite(v)) return 0;
      return Math.round(v * 10000) / 10000;
    },

    _vecRegisterImageElement: function (imgEl, assetsState) {
      if (!imgEl || !assetsState) return null;
      if (assetsState.elMap.has(imgEl)) return assetsState.elMap.get(imgEl);
      let dataUrl = "";
      try {
        if (imgEl.tagName === "CANVAS") {
          dataUrl = imgEl.toDataURL("image/png");
        } else {
          const w = imgEl.naturalWidth || imgEl.width || 0;
          const h = imgEl.naturalHeight || imgEl.height || 0;
          if (w <= 0 || h <= 0) return null;
          if (typeof imgEl.src === "string" && imgEl.src.startsWith("data:image/")) {
            dataUrl = imgEl.src;
          } else {
            const c = document.createElement("canvas");
            c.width = w;
            c.height = h;
            const ctx = c.getContext("2d");
            ctx.drawImage(imgEl, 0, 0, w, h);
            dataUrl = c.toDataURL("image/png");
            c.width = 0;
            c.height = 0;
          }
        }
      } catch (e) {
        return null;
      }
      if (!dataUrl) return null;
      if (assetsState.urlMap.has(dataUrl)) {
        const existingId = assetsState.urlMap.get(dataUrl);
        assetsState.elMap.set(imgEl, existingId);
        return existingId;
      }
      const id = `a${++assetsState.seq}`;
      assetsState.elMap.set(imgEl, id);
      assetsState.urlMap.set(dataUrl, id);
      assetsState.list.push({ id, data: dataUrl });
      return id;
    },

    _vecCreateAssetStore: function () {
      return { seq: 0, elMap: new Map(), urlMap: new Map(), list: [] };
    },

    _vecRasterizeFallback: function (obj, mat, opacity, assetsState, outItems) {
      try {
        const prevOpacity = obj.opacity;
        obj.opacity = 1;
        const dataUrl = obj.toDataURL({ format: "png", multiplier: 3 });
        obj.opacity = prevOpacity;
        if (!dataUrl) return;
        let id;
        if (assetsState.urlMap.has(dataUrl)) {
          id = assetsState.urlMap.get(dataUrl);
        } else {
          id = `a${++assetsState.seq}`;
          assetsState.urlMap.set(dataUrl, id);
          assetsState.list.push({ id, data: dataUrl });
        }
        const r4 = this._vecRound;
        outItems.push({
          type: "image",
          m: mat.map(r4),
          opacity: r4(opacity),
          w: r4(obj.width || 1),
          h: r4(obj.height || 1),
          cropX: 0,
          cropY: 0,
          cropW: 0,
          cropH: 0,
          assetId: id,
        });
      } catch (e) {}
    },

    _serializeObjectToVector: function (obj, parentMatrix, parentOpacity, assetsState, outItems) {
      if (!obj || obj.visible === false) return;
      const objOpacity = typeof obj.opacity === "number" ? obj.opacity : 1;
      const opacity = objOpacity * parentOpacity;
      if (opacity <= 0.001) return;
      if (obj.isTableCell) return;

      const r4 = this._vecRound;
      const own = obj.calcOwnMatrix();
      const mat = parentMatrix ? fabric.util.multiplyTransformMatrices(parentMatrix, own) : own;

      // Fallback for exotic effects (shadows, clipPaths, gradients/patterns, image filters)
      const hasNonStringFill = obj.fill && typeof obj.fill !== "string";
      const hasNonStringStroke = obj.stroke && typeof obj.stroke !== "string";
      const hasFilters = Array.isArray(obj.filters) && obj.filters.length > 0;
      if (obj.shadow || obj.clipPath || hasNonStringFill || hasNonStringStroke || hasFilters) {
        this._vecRasterizeFallback(obj, mat, opacity, assetsState, outItems);
        return;
      }

      const type = (obj.type || "").toLowerCase();

      if (type === "group" || type === "activeselection") {
        if (typeof obj.backgroundColor === "string" && obj.backgroundColor && obj.backgroundColor !== "transparent") {
          outItems.push({
            type: "rect",
            m: mat.map(r4),
            opacity: r4(opacity),
            fill: obj.backgroundColor,
            w: r4(obj.width || 0),
            h: r4(obj.height || 0),
            rx: 0,
            ry: 0,
          });
        }
        const children = obj.getObjects ? obj.getObjects() : (obj._objects || []);
        for (let i = 0; i < children.length; i++) {
          this._serializeObjectToVector(children[i], mat, opacity, assetsState, outItems);
        }
        return;
      }

      const commonStyle = {
        m: mat.map(r4),
        opacity: r4(opacity),
        fill: typeof obj.fill === "string" ? obj.fill : "",
        fillRule: obj.fillRule || "nonzero",
        stroke: typeof obj.stroke === "string" ? obj.stroke : "",
        strokeWidth: r4(obj.strokeWidth || 0),
        strokeUniform: !!obj.strokeUniform,
        strokeDash: Array.isArray(obj.strokeDashArray) && obj.strokeDashArray.length >= 2
          ? obj.strokeDashArray.map(r4)
          : null,
        strokeLineCap: obj.strokeLineCap || "butt",
        strokeLineJoin: obj.strokeLineJoin || "miter",
      };

      if (type === "rect") {
        outItems.push(Object.assign({
          type: "rect",
          w: r4(obj.width || 0),
          h: r4(obj.height || 0),
          rx: r4(obj.rx || 0),
          ry: r4(obj.ry || 0),
        }, commonStyle));
        return;
      }

      if (type === "circle") {
        const d = (obj.radius || 0) * 2;
        outItems.push(Object.assign({
          type: "ellipse",
          w: r4(d || obj.width || 0),
          h: r4(d || obj.height || 0),
        }, commonStyle));
        return;
      }

      if (type === "ellipse") {
        outItems.push(Object.assign({
          type: "ellipse",
          w: r4((obj.rx || 0) * 2 || obj.width || 0),
          h: r4((obj.ry || 0) * 2 || obj.height || 0),
        }, commonStyle));
        return;
      }

      if (type === "line") {
        const pts = obj.calcLinePoints ? obj.calcLinePoints() : { x1: 0, y1: 0, x2: 0, y2: 0 };
        outItems.push(Object.assign({
          type: "line",
          x1: r4(pts.x1),
          y1: r4(pts.y1),
          x2: r4(pts.x2),
          y2: r4(pts.y2),
        }, commonStyle));
        return;
      }

      if (type === "path") {
        const ox = (obj.pathOffset && obj.pathOffset.x) || 0;
        const oy = (obj.pathOffset && obj.pathOffset.y) || 0;
        const rawPath = Array.isArray(obj.path) ? obj.path : [];
        const cmds = [];
        for (let i = 0; i < rawPath.length; i++) {
          const seg = rawPath[i];
          if (!Array.isArray(seg) || seg.length === 0) continue;
          const cmd = String(seg[0]);
          if (cmd === "Z" || cmd === "z") {
            cmds.push({ t: "Z", a: null });
          } else if (cmd === "M" || cmd === "L") {
            cmds.push({ t: cmd, a: [r4(seg[1] - ox), r4(seg[2] - oy)] });
          } else if (cmd === "Q") {
            cmds.push({ t: "Q", a: [r4(seg[1] - ox), r4(seg[2] - oy), r4(seg[3] - ox), r4(seg[4] - oy)] });
          } else if (cmd === "C") {
            cmds.push({
              t: "C",
              a: [
                r4(seg[1] - ox), r4(seg[2] - oy),
                r4(seg[3] - ox), r4(seg[4] - oy),
                r4(seg[5] - ox), r4(seg[6] - oy),
              ],
            });
          }
        }
        if (cmds.length > 0) {
          outItems.push(Object.assign({ type: "path", cmds }, commonStyle));
        }
        return;
      }

      if (type === "polygon" || type === "polyline") {
        const ox = (obj.pathOffset && obj.pathOffset.x) || 0;
        const oy = (obj.pathOffset && obj.pathOffset.y) || 0;
        const rawPts = Array.isArray(obj.points) ? obj.points : [];
        const flat = [];
        for (let i = 0; i < rawPts.length; i++) {
          flat.push(r4(rawPts[i].x - ox), r4(rawPts[i].y - oy));
        }
        if (flat.length >= 4) {
          outItems.push(Object.assign({ type: type, pts: flat }, commonStyle));
        }
        return;
      }

      if (type === "text" || type === "i-text" || type === "textbox") {
        if (typeof obj.initDimensions === "function" && (!obj._textLines || obj._textLines.length === 0)) {
          obj.initDimensions();
        }
        const textLines = obj._textLines || [];
        if (textLines.length === 0) return;

        const leftOffset = typeof obj._getLeftOffset === "function" ? obj._getLeftOffset() : -(obj.width || 0) / 2;
        const topOffset = typeof obj._getTopOffset === "function" ? obj._getTopOffset() : -(obj.height || 0) / 2;
        const frac = typeof obj._fontSizeFraction === "number" ? obj._fontSizeFraction : 0.222;
        const lhMult = obj.lineHeight || 1.16;
        const alignRaw = String(obj.textAlign || "left").toLowerCase();
        const isJustify = alignRaw.indexOf("justify") !== -1;
        const hasCharSpacing = !!(obj.charSpacing && Math.abs(obj.charSpacing) > 0.01);
        const needCharPos = hasCharSpacing || isJustify;

        let yAcc = 0;
        const lines = [];
        const clipBoxBottom =
          type === "textbox" && typeof obj.boxHeight === "number" && obj.boxHeight > 0
            ? topOffset + obj.height
            : obj.isTableCellText
              ? (obj.height || 0) / 2
              : null;
        for (let i = 0; i < textLines.length; i++) {
          const lineChars = textLines[i];
          const lineStr = Array.isArray(lineChars) ? lineChars.join("") : String(lineChars || "");
          const lineH = typeof obj.getHeightOfLine === "function" ? obj.getHeightOfLine(i) : (obj.fontSize || 20) * 1.13 * lhMult;
          const actualH = lineH / lhMult;
          const lineLeftOff = typeof obj._getLineLeftOffset === "function" ? obj._getLineLeftOffset(i) : 0;
          const lineX = leftOffset + lineLeftOff;
          const lineTop = topOffset + yAcc;
          if (clipBoxBottom !== null && lineTop + actualH * 0.25 > clipBoxBottom) {
            break;
          }
          const baselineY = lineTop + actualH * (1 - frac);
          const lineW = typeof obj.getLineWidth === "function" ? obj.getLineWidth(i) : (obj.width || 0);

          let chars = null;
          if (needCharPos && obj.__charBounds && obj.__charBounds[i] && Array.isArray(lineChars)) {
            const cb = obj.__charBounds[i];
            chars = [];
            for (let c = 0; c < lineChars.length; c++) {
              const b = cb[c];
              if (!b) continue;
              chars.push({ c: lineChars[c], x: r4(lineX + b.left) });
            }
          }

          lines.push({
            text: lineStr,
            x: r4(lineX),
            top: r4(lineTop),
            baselineY: r4(baselineY),
            width: r4(lineW),
            height: r4(actualH),
            align: alignRaw.replace("justify-", ""),
            bgColor: typeof obj.textBackgroundColor === "string" ? obj.textBackgroundColor : "",
            chars: chars,
          });
          yAcc += lineH;
        }

        const rawBgColor = typeof obj.backgroundColor === "string" ? obj.backgroundColor : "";
        const hasObjBg = !!(rawBgColor && rawBgColor !== "transparent");
        const bgRect =
          hasObjBg && fabric.util && typeof fabric.util.getTextBgRect === "function"
            ? fabric.util.getTextBgRect(obj)
            : null;

        if (bgRect && bgRect.width > 0 && bgRect.height > 0) {
          const cx = bgRect.left + bgRect.width / 2;
          const cy = bgRect.top + bgRect.height / 2;
          const bgMat = [
            mat[0],
            mat[1],
            mat[2],
            mat[3],
            mat[0] * cx + mat[2] * cy + mat[4],
            mat[1] * cx + mat[3] * cy + mat[5],
          ];
          outItems.push({
            type: "rect",
            m: bgMat.map(r4),
            opacity: r4(opacity),
            fill: rawBgColor,
            w: r4(bgRect.width),
            h: r4(bgRect.height),
            rx: 0,
            ry: 0,
          });
        }

        outItems.push(Object.assign({
          type: "text",
          w: r4(obj.width || 0),
          h: r4(obj.height || 0),
          fontFamily: obj.fontFamily || "SimHei",
          fontSize: r4(obj.fontSize || 20),
          fontWeight: String(obj.fontWeight || "normal"),
          fontStyle: String(obj.fontStyle || "normal"),
          underline: !!obj.underline,
          linethrough: !!obj.linethrough,
          overline: !!obj.overline,
          bgColor: bgRect ? "" : rawBgColor,
          lines: lines,
        }, commonStyle));
        return;
      }

      if (type === "image") {
        const imgEl = obj._element || (obj.getElement && obj.getElement());
        const assetId = this._vecRegisterImageElement(imgEl, assetsState);
        if (!assetId) return;
        outItems.push({
          type: "image",
          m: mat.map(r4),
          opacity: r4(opacity),
          w: r4(obj.width || 0),
          h: r4(obj.height || 0),
          cropX: r4(obj.cropX || 0),
          cropY: r4(obj.cropY || 0),
          cropW: r4(obj.width || 0),
          cropH: r4(obj.height || 0),
          assetId: assetId,
        });
        return;
      }

      // Fallback for any other custom object
      this._vecRasterizeFallback(obj, mat, opacity, assetsState, outItems);
    },

    _hasInvertMaskObject: function (objs) {
      const list = objs || (editor.canvas ? editor.canvas.getObjects() : []);
      for (let i = 0; i < list.length; i++) {
        const o = list[i];
        if (!o || o.visible === false) continue;
        if (o.invertMask) return true;
        const kids = typeof o.getObjects === "function" ? o.getObjects() : o._objects;
        if (Array.isArray(kids) && kids.length && this._hasInvertMaskObject(kids)) return true;
      }
      return false;
    },

    // 反白 (difference-composited) shapes cannot be expressed as GDI vector primitives,
    // so the whole label is rasterized at printer DPI and sent as one image item.
    _extractRasterLabelItem: function (assetsState, dpi) {
      const cvs = editor.canvas;
      const zoom = cvs.getZoom() || 1;
      const w = editor.utils.mmToPx(editor.state.widthMm);
      const h = editor.utils.mmToPx(editor.state.heightMm);
      const targetDpi = Number(dpi) > 0 ? Number(dpi) : 300;
      const exactPxW = Math.max(16, Math.round((editor.state.widthMm * targetDpi) / 25.4));
      // toCanvasElement auto-crops to the label artboard (baseW * zoom * multiplier)
      const mult = Math.max(0.1, exactPxW / Math.max(1, w * zoom));
      const raster = cvs.toCanvasElement(mult);
      const dataUrl = raster.toDataURL("image/png");
      let id;
      if (assetsState.urlMap.has(dataUrl)) {
        id = assetsState.urlMap.get(dataUrl);
      } else {
        id = `a${++assetsState.seq}`;
        assetsState.urlMap.set(dataUrl, id);
        assetsState.list.push({ id, data: dataUrl });
      }
      const r4 = this._vecRound;
      return {
        type: "image",
        m: [1, 0, 0, 1, r4(w / 2), r4(h / 2)],
        opacity: 1,
        w: r4(w),
        h: r4(h),
        cropX: 0,
        cropY: 0,
        cropW: 0,
        cropH: 0,
        assetId: id,
      };
    },

    _extractVectorItems: function (assetsState, dpi) {
      const items = [];
      if (!editor.canvas) return items;
      if (this._hasInvertMaskObject()) {
        try {
          items.push(this._extractRasterLabelItem(assetsState, dpi));
          return items;
        } catch (e) {
          console.warn("Invert-mask raster fallback failed, using vector items", e);
        }
      }
      if (editor.canvas.backgroundImage) {
        this._serializeObjectToVector(editor.canvas.backgroundImage, null, 1, assetsState, items);
      }
      const objs = editor.canvas.getObjects();
      for (let i = 0; i < objs.length; i++) {
        this._serializeObjectToVector(objs[i], null, 1, assetsState, items);
      }
      return items;
    },

    executePrint: async function () {
      if (!this._hasNativePrinter()) {
        return this.exportPdf(true);
      }
      if (this._isPrinting) {
        toast.warning("正在打印中，请稍候...");
        return;
      }

      // Sync latest UI values even if user clicked Print without blurring an input
      editor.state.printOffsetX = parseFloat(document.getElementById("print-offset-x")?.value) || 0;
      editor.state.printOffsetY = parseFloat(document.getElementById("print-offset-y")?.value) || 0;
      editor.state.printMode = document.querySelector("input[name=print-mode]:checked")?.value || "all";
      editor.state.printRange = document.getElementById("print-range-input")?.value || "";
      editor.state.printCopies = Math.min(100000, Math.max(1, parseInt(document.getElementById("print-copies")?.value, 10) || 1));
      editor.state.printColumns = Math.min(100, Math.max(1, parseInt(document.getElementById("print-columns")?.value, 10) || 1));
      editor.state.printColumnGap = Math.max(0, parseFloat(document.getElementById("print-col-gap")?.value) || 0);
      this._syncRollPaperPresetUI();

      // Wait for any in-flight preview canvas capture/restore to settle before printing
      this._driverPreviewSeq++;
      await (this._canvasRenderChain || Promise.resolve());

      const rollPagesAll = this._getRollPages();
      const validRollPages = [];
      const indices = [];
      for (let pIdx = 0; pIdx < rollPagesAll.length; pIdx++) {
        if (!editor.state.printExcludedPages.has(pIdx)) {
          const rp = rollPagesAll[pIdx];
          validRollPages.push(rp);
          for (let k = 0; k < rp.length; k++) indices.push(rp[k]);
        }
      }
      if (indices.length === 0) {
        toast.warning("没有可打印的页面");
        return;
      }

      const printerName = document.getElementById("print-printer-select")?.value || "";
      if (!printerName) {
        toast.warning("请先选择一台目标打印机");
        return;
      }

      this.savePrinterPrefs();
      this._isPrinting = true;
      const btnPrint = document.getElementById("btn-execute-print");
      if (btnPrint) btnPrint.disabled = true;

      const p = editor.state.paper;
      const lblW = editor.state.widthMm;
      const lblH = editor.state.heightMm;
      const rot = editor.state.printRotation || 0;
      const effectiveLblW = rot === 90 || rot === -90 ? lblH : lblW;
      const effectiveLblH = rot === 90 || rot === -90 ? lblW : lblH;

      const resolvedLang = this.getResolvedLanguage();
      const dpi = this.getTargetDpi(resolvedLang);
      const gapMm = parseFloat(document.getElementById("print-gap-mm")?.value || "2");
      const paperType = document.getElementById("print-paper-type")?.value || "gap";
      const density = parseInt(document.getElementById("print-density")?.value || "8", 10) || 8;
      const speed = parseInt(document.getElementById("print-speed")?.value || "4", 10) || 4;
      const dither = document.getElementById("print-dither")?.value || "threshold";
      const threshold = parseInt(document.getElementById("print-threshold")?.value || "128", 10) || 128;
      const cut = !!document.getElementById("print-cut")?.checked;

      const currentTab = editor.label.list.find((t) => t.id === editor.label.activeId);
      const jobName = currentTab && currentTab.name ? currentTab.name : "打印文件";

      // Exact zoom-independent 1:1 DPI scale: canvas.width = mmToPx(lblW) * zoom
      const zoom = editor.canvas.getZoom() || 1;
      const baseLabelPxW = editor.utils.mmToPx(lblW);
      const exactLabelPxW = Math.max(16, Math.round((lblW * dpi) / 25.4));
      const scaleRes = Math.max(0.1, exactLabelPxW / (baseLabelPxW * zoom));
      const combinedScale = zoom * scaleRes; // exact px / mmToPx(1) for _processCombinedCanvas

      const rows = this.rows || this.getRows();
      const loopFactor = this.getLoopFactor();
      const json = editor.canvas.toJSON(editor.label.FABRIC_PROPS);
      const prevBg = editor.canvas.backgroundColor;
      const effectiveBg = this._getLabelBgColor(prevBg);
      const vectorBgColor = typeof effectiveBg === "string" ? effectiveBg : "#ffffff";
      editor.canvas.backgroundColor = effectiveBg;

      const offsetX = editor.state.printOffsetX;
      const offsetY = editor.state.printOffsetY;
      const pxX = editor.utils.mmToPx(offsetX);
      const pxY = editor.utils.mmToPx(offsetY);

      const renderedPages = [];
      const renderedPageCopies = [];
      let pageWidthMm = effectiveLblW;
      let pageHeightMm = effectiveLblH;
      let isLandscape = false;
      let processedCount = 0;

      // Detect whether any object or table cell contains a serial number (which varies per copy index)
      const hasSerial = this._hasSerialContent();
      const getSlotKey = (actualIdx) => (hasSerial ? String(actualIdx) : String(Math.floor(actualIdx / loopFactor)));

      const useVectorGdi = resolvedLang === "GDI";
      const jobAssetStore = useVectorGdi ? this._vecCreateAssetStore() : null;
      const collectBatchAssets = (vecPages) => {
        if (!jobAssetStore || !vecPages || !vecPages.length) return [];
        const needed = new Set();
        for (let i = 0; i < vecPages.length; i++) {
          const slots = vecPages[i] && vecPages[i].slots;
          if (!slots) continue;
          for (let s = 0; s < slots.length; s++) {
            const items = slots[s] && slots[s].items;
            if (!items) continue;
            for (let k = 0; k < items.length; k++) {
              if (items[k] && items[k].assetId) needed.add(items[k].assetId);
            }
          }
        }
        if (needed.size === 0) return [];
        return jobAssetStore.list.filter((a) => needed.has(a.id));
      };

      const printToFile = !!document.getElementById("print-to-file")?.checked;
      const streamBatchSize = printToFile ? Number.MAX_SAFE_INTEGER : (p.matchLabel ? 40 : (useVectorGdi ? 20 : 8));
      let totalLogicalPages = 0;
      let sentLogicalPages = 0;
      let totalPrinted = 0;
      let totalBytesSent = 0;
      let finalOutputFilePath = "";
      let finalLang = resolvedLang;
      let finalDpi = dpi;
      let finalMessage = "";
      let cancelled = false;
      let printSucceeded = false;

      const flushPrintBatch = async (force = false) => {
        if (cancelled || renderedPages.length === 0) return;
        if (!force && renderedPages.length < streamBatchSize) return;

        const batch = renderedPages.splice(0, renderedPages.length);
        const batchCopies = renderedPageCopies.splice(0, renderedPageCopies.length);
        const batchLogicalCount = batchCopies.reduce((sum, n) => sum + n, 0);
        sentLogicalPages += batchLogicalCount;

        const selectedPaperPreset = this._getSelectedPaperPreset();
        const selectedPaperSource = this._getSelectedPaperSource();
        const isSingleUniquePage = batch.length === 1;
        const jobPayload = {
          printerName: printerName,
          language: resolvedLang,
          dpi: dpi,
          widthMm: pageWidthMm,
          heightMm: pageHeightMm,
          gapMm: isNaN(gapMm) ? 2 : gapMm,
          paperType: paperType,
          paperName: selectedPaperPreset.paperName,
          paperRawKind: selectedPaperPreset.paperRawKind,
          paperSourceName: selectedPaperSource.paperSourceName,
          paperSourceRawKind: selectedPaperSource.paperSourceRawKind,
          duplex: this._getSelectedDuplex(),
          density: density,
          speed: speed,
          dither: dither,
          threshold: threshold,
          copies: isSingleUniquePage ? batchCopies[0] : 1,
          pageCopies: isSingleUniquePage ? [1] : batchCopies,
          cut: cut,
          landscape: isLandscape,
          isRoll: !!p.matchLabel,
          printToFile: printToFile,
          jobName: jobName,
        };
        if (useVectorGdi) {
          jobPayload.vectorPages = batch;
          jobPayload.vectorAssets = collectBatchAssets(batch);
        } else {
          jobPayload.pages = batch;
        }
        const res = await window.HostBridge.printer.print(jobPayload);

        if (res && res.cancelled) {
          cancelled = true;
          return;
        }
        if (res && res.ok === false) {
          throw new Error(res.message || "打印指令发送失败");
        }

        totalPrinted += (res && res.pagesPrinted) ? res.pagesPrinted : batchLogicalCount;
        if (res && res.bytesSent) totalBytesSent += res.bytesSent;
        if (res && res.outputFilePath) finalOutputFilePath = res.outputFilePath;
        if (res && res.languageUsed) finalLang = res.languageUsed;
        if (res && res.dpiUsed) finalDpi = res.dpiUsed;
        if (res && res.message) finalMessage = res.message;

        await new Promise((r) => setTimeout(r, 0));
      };

      const clearCanvasCache = (cacheMap) => {
        if (!cacheMap) return;
        for (const c of cacheMap.values()) this._disposeCanvas(c);
        cacheMap.clear();
      };

      try {
        if (editor.imageProps) editor.imageProps._isPrintRenderContext = true;
        if (p.matchLabel) {
          const cols = editor.state.printColumns || 1;
          const colGapMm = editor.state.printColumnGap || 0;
          pageWidthMm = effectiveLblW * cols + colGapMm * (cols - 1);
          pageHeightMm = effectiveLblH;
          isLandscape = false;

          // Group consecutive identical roll pages before rendering so multi-copy static/row labels render only once
          const groupedRollPages = [];
          for (let pIdx = 0; pIdx < validRollPages.length; pIdx++) {
            const pageIndices = validRollPages[pIdx];
            const pageKey = pageIndices.map(getSlotKey).join("|");
            const prev = groupedRollPages[groupedRollPages.length - 1];
            if (prev && prev.key === pageKey) {
              prev.count++;
            } else {
              groupedRollPages.push({ key: pageKey, pageIndices, count: 1 });
            }
          }
          totalLogicalPages = groupedRollPages.reduce((sum, g) => sum + g.count, 0);

          let rollPrefetcher = null;
          if (editor.imageProps) {
            const uniqueRollIndices = [];
            const seenRollKeys = new Set();
            for (const grp of groupedRollPages) {
              for (const idx of grp.pageIndices) {
                const k = getSlotKey(idx);
                if (!seenRollKeys.has(k)) {
                  seenRollKeys.add(k);
                  uniqueRollIndices.push(idx);
                }
              }
            }
            rollPrefetcher = editor.imageProps.createPrintWindowPrefetcher(
              editor.canvas.getObjects(),
              rows,
              uniqueRollIndices,
              loopFactor,
              editor.state.tempPrintVars,
              dpi,
              36
            );
          }

          const slotCanvasCache = new Map();
          const slotVectorCache = new Map();
          const renderSlotVector = async (actualIdx) => {
            const key = getSlotKey(actualIdx);
            if (!hasSerial && slotVectorCache.has(key)) return slotVectorCache.get(key);
            if (rollPrefetcher) await rollPrefetcher.ensureForIndex(actualIdx);
            const rowData = rows[Math.floor(actualIdx / loopFactor)];
            await editor.builder.refreshAllForContext(rowData, actualIdx, editor.state.tempPrintVars, {
              isPrint: true,
              dpi,
            });
            const items = this._extractVectorItems(jobAssetStore, dpi);
            if (!hasSerial) {
              if (slotVectorCache.size >= 32) slotVectorCache.clear();
              slotVectorCache.set(key, items);
            }
            return items;
          };
          const renderSlotCanvas = async (actualIdx) => {
            const key = getSlotKey(actualIdx);
            if (!hasSerial && slotCanvasCache.has(key)) return slotCanvasCache.get(key);
            if (rollPrefetcher) await rollPrefetcher.ensureForIndex(actualIdx);
            const rowData = rows[Math.floor(actualIdx / loopFactor)];
            await editor.builder.refreshAllForContext(rowData, actualIdx, editor.state.tempPrintVars, {
              isPrint: true,
              dpi,
            });
            if (pxX !== 0 || pxY !== 0) {
              editor.canvas.getObjects().forEach((o) => o.set({ left: o.left + pxX, top: o.top + pxY }).setCoords());
            }
            editor.canvas.requestRenderAll();
            const cvs = editor.canvas.toCanvasElement(scaleRes);
            if (pxX !== 0 || pxY !== 0) {
              editor.canvas.getObjects().forEach((o) => o.set({ left: o.left - pxX, top: o.top - pxY }).setCoords());
            }
            if (!hasSerial) {
              if (slotCanvasCache.size >= 8) clearCanvasCache(slotCanvasCache);
              slotCanvasCache.set(key, cvs);
            }
            return cvs;
          };

          try {
            for (let gIdx = 0; gIdx < groupedRollPages.length && !cancelled; gIdx++) {
              const grp = groupedRollPages[gIdx];
              if (useVectorGdi) {
                const slots = [];
                for (let colIdx = 0; colIdx < grp.pageIndices.length; colIdx++) {
                  const items = await renderSlotVector(grp.pageIndices[colIdx]);
                  slots.push({
                    xMm: this._vecRound(colIdx * (effectiveLblW + colGapMm)),
                    yMm: 0,
                    labelWidthMm: this._vecRound(lblW),
                    labelHeightMm: this._vecRound(lblH),
                    rotation: rot,
                    offsetXMm: this._vecRound(offsetX),
                    offsetYMm: this._vecRound(offsetY),
                    showBorder: false,
                    bgColor: vectorBgColor,
                    items: items,
                  });
                }
                renderedPages.push({
                  widthMm: this._vecRound(pageWidthMm),
                  heightMm: this._vecRound(pageHeightMm),
                  slots: slots,
                });
                renderedPageCopies.push(grp.count);
              } else {
                const canvases = [];
                for (const actualIdx of grp.pageIndices) {
                  canvases.push(await renderSlotCanvas(actualIdx));
                }
                const combinedCanvas = this._processCombinedCanvas(canvases, cols, colGapMm, rot, combinedScale);
                renderedPages.push(combinedCanvas.toDataURL("image/png"));
                renderedPageCopies.push(grp.count);
                this._disposeCanvas(combinedCanvas);
                if (hasSerial) {
                  for (const c of canvases) this._disposeCanvas(c);
                }
              }

              processedCount += grp.pageIndices.length * grp.count;
              if (renderedPages.length >= streamBatchSize) {
                await flushPrintBatch(false);
              } else if (gIdx % 3 === 0 || gIdx === groupedRollPages.length - 1) {
                await new Promise((r) => setTimeout(r, 0));
              }
            }
            await flushPrintBatch(true);
          } finally {
            clearCanvasCache(slotCanvasCache);
          }
        } else {
          // 平张 / A4 排版模式：按目标 DPI 流式合成每批页位图，边渲染边发送并释放内存
          let sheetW = p.width;
          let sheetH = p.height;
          if (p.landscape && sheetW < sheetH) {
            sheetW = p.height;
            sheetH = p.width;
          }
          if (!p.landscape && sheetW > sheetH) {
            sheetW = p.height;
            sheetH = p.width;
          }
          pageWidthMm = sheetW;
          pageHeightMm = sheetH;
          isLandscape = sheetW > sheetH;

          const startX = p.marginLeft || 0;
          const startY = p.marginTop || 0;
          const gapX = p.gapX || 0;
          const gapY = p.gapY || 0;
          const marginR = p.marginRight || 0;
          const marginB = p.marginBottom || 0;

          const colsGrid = Math.max(1, Math.floor((sheetW - startX - marginR + gapX) / (effectiveLblW + gapX)));
          const rowsPerPage = Math.max(1, Math.floor((sheetH - startY - marginB + gapY) / (effectiveLblH + gapY)));
          const itemsPerPage = colsGrid * rowsPerPage;

          const sheetDpi = Math.min(dpi, 300);
          const mmToSheetPx = (mm) => (mm * sheetDpi) / 25.4;
          const pagePxW = Math.max(16, Math.round(mmToSheetPx(sheetW)));
          const pagePxH = Math.max(16, Math.round(mmToSheetPx(sheetH)));
          const lblScale = Math.max(0.1, mmToSheetPx(lblW) / (baseLabelPxW * zoom));
          const lblCombinedScale = zoom * lblScale;
          const showBorder = !!editor.ui.$("print-show-border")?.checked;

          // Group consecutive identical sheets before rendering
          const groupedSheets = [];
          for (let sStart = 0; sStart < indices.length; sStart += itemsPerPage) {
            const slice = indices.slice(sStart, sStart + itemsPerPage);
            const sheetKey = slice.map(getSlotKey).join("|");
            const prev = groupedSheets[groupedSheets.length - 1];
            if (prev && prev.key === sheetKey) {
              prev.count++;
            } else {
              groupedSheets.push({ key: sheetKey, slice, count: 1 });
            }
          }
          totalLogicalPages = groupedSheets.reduce((sum, g) => sum + g.count, 0);

          let sheetPrefetcher = null;
          if (editor.imageProps) {
            const uniqueSheetIndices = [];
            const seenSheetKeys = new Set();
            for (const grp of groupedSheets) {
              for (const idx of grp.slice) {
                const k = getSlotKey(idx);
                if (!seenSheetKeys.has(k)) {
                  seenSheetKeys.add(k);
                  uniqueSheetIndices.push(idx);
                }
              }
            }
            sheetPrefetcher = editor.imageProps.createPrintWindowPrefetcher(
              editor.canvas.getObjects(),
              rows,
              uniqueSheetIndices,
              loopFactor,
              editor.state.tempPrintVars,
              sheetDpi,
              36
            );
          }

          const slotCanvasCache = new Map();
          const slotVectorCache = new Map();
          const renderSheetSlotVector = async (actualIdx) => {
            const key = getSlotKey(actualIdx);
            if (!hasSerial && slotVectorCache.has(key)) return slotVectorCache.get(key);
            if (sheetPrefetcher) await sheetPrefetcher.ensureForIndex(actualIdx);
            const rowData = rows[Math.floor(actualIdx / loopFactor)];
            await editor.builder.refreshAllForContext(rowData, actualIdx, editor.state.tempPrintVars, {
              isPrint: true,
              dpi: sheetDpi,
            });
            const items = this._extractVectorItems(jobAssetStore, dpi);
            if (!hasSerial) {
              if (slotVectorCache.size >= 32) slotVectorCache.clear();
              slotVectorCache.set(key, items);
            }
            return items;
          };
          const renderRotatedLabel = async (actualIdx) => {
            const key = getSlotKey(actualIdx);
            if (!hasSerial && slotCanvasCache.has(key)) return slotCanvasCache.get(key);
            if (sheetPrefetcher) await sheetPrefetcher.ensureForIndex(actualIdx);
            const rowData = rows[Math.floor(actualIdx / loopFactor)];
            await editor.builder.refreshAllForContext(rowData, actualIdx, editor.state.tempPrintVars, {
              isPrint: true,
              dpi: sheetDpi,
            });
            if (pxX !== 0 || pxY !== 0) {
              editor.canvas.getObjects().forEach((o) => o.set({ left: o.left + pxX, top: o.top + pxY }).setCoords());
            }
            editor.canvas.requestRenderAll();
            const baseCanvas = editor.canvas.toCanvasElement(lblScale);
            const rotatedCanvas = this._processCombinedCanvas([baseCanvas], 1, 0, rot, lblCombinedScale);
            this._disposeCanvas(baseCanvas);
            if (pxX !== 0 || pxY !== 0) {
              editor.canvas.getObjects().forEach((o) => o.set({ left: o.left - pxX, top: o.top - pxY }).setCoords());
            }
            if (!hasSerial) {
              if (slotCanvasCache.size >= 8) clearCanvasCache(slotCanvasCache);
              slotCanvasCache.set(key, rotatedCanvas);
            }
            return rotatedCanvas;
          };

          try {
            for (let gIdx = 0; gIdx < groupedSheets.length && !cancelled; gIdx++) {
              const grp = groupedSheets[gIdx];
              if (useVectorGdi) {
                const slots = [];
                for (let posIdx = 0; posIdx < grp.slice.length; posIdx++) {
                  const items = await renderSheetSlotVector(grp.slice[posIdx]);
                  const xMm = startX + (posIdx % colsGrid) * (effectiveLblW + gapX);
                  const yMm = startY + Math.floor(posIdx / colsGrid) * (effectiveLblH + gapY);
                  slots.push({
                    xMm: this._vecRound(xMm),
                    yMm: this._vecRound(yMm),
                    labelWidthMm: this._vecRound(lblW),
                    labelHeightMm: this._vecRound(lblH),
                    rotation: rot,
                    offsetXMm: this._vecRound(offsetX),
                    offsetYMm: this._vecRound(offsetY),
                    showBorder: showBorder,
                    bgColor: vectorBgColor,
                    items: items,
                  });
                }
                renderedPages.push({
                  widthMm: this._vecRound(sheetW),
                  heightMm: this._vecRound(sheetH),
                  slots: slots,
                });
                renderedPageCopies.push(grp.count);
              } else {
                const sheetCanvas = document.createElement("canvas");
                sheetCanvas.width = pagePxW;
                sheetCanvas.height = pagePxH;
                const sheetCtx = sheetCanvas.getContext("2d");
                sheetCtx.fillStyle = "#ffffff";
                sheetCtx.fillRect(0, 0, pagePxW, pagePxH);
                const cutRects = [];

                for (let posIdx = 0; posIdx < grp.slice.length; posIdx++) {
                  const rotatedCanvas = await renderRotatedLabel(grp.slice[posIdx]);
                  const xMm = startX + (posIdx % colsGrid) * (effectiveLblW + gapX);
                  const yMm = startY + Math.floor(posIdx / colsGrid) * (effectiveLblH + gapY);
                  const dx = Math.round(mmToSheetPx(xMm));
                  const dy = Math.round(mmToSheetPx(yMm));
                  const dw = Math.round(mmToSheetPx(effectiveLblW));
                  const dh = Math.round(mmToSheetPx(effectiveLblH));
                  sheetCtx.drawImage(rotatedCanvas, dx, dy, dw, dh);
                  if (hasSerial) this._disposeCanvas(rotatedCanvas);
                  if (showBorder) cutRects.push({ xMm, yMm, wMm: effectiveLblW, hMm: effectiveLblH });
                }

                if (showBorder && cutRects.length) {
                  const lw = Math.max(1, Math.round(sheetDpi / 240));
                  this._strokeCutLines(sheetCtx, cutRects, sheetDpi / 25.4, sheetDpi / 25.4, {
                    lineWidth: lw,
                    color: "#2563eb",
                    dash: [Math.max(4, lw * 4), Math.max(3, lw * 3)],
                    shape: "rect",
                  });
                }

                renderedPages.push(sheetCanvas.toDataURL("image/png"));
                renderedPageCopies.push(grp.count);
                this._disposeCanvas(sheetCanvas);
              }

              processedCount += grp.slice.length * grp.count;
              if (renderedPages.length >= streamBatchSize) {
                await flushPrintBatch(false);
              } else if (gIdx % 2 === 0 || gIdx === groupedSheets.length - 1) {
                await new Promise((r) => setTimeout(r, 0));
              }
            }
            await flushPrintBatch(true);
          } finally {
            clearCanvasCache(slotCanvasCache);
          }
        }

        if (cancelled) return;
        printSucceeded = totalPrinted > 0;
      } catch (err) {
        toast.error("打印失败：" + (err && err.message ? err.message : err), { duration: 7000 });
      } finally {
        if (editor.imageProps) editor.imageProps._isPrintRenderContext = false;
        editor.canvas.backgroundColor = prevBg;
        const restoreJson = editor.imageProps ? editor.imageProps.prepareLoadedJSON(json) : json;
        editor.canvas.loadFromJSON(restoreJson, () => {
          if (editor.shapes) editor.shapes.restoreLoadedShapes(editor.canvas);
          editor.builder.refreshAllText();
          editor.canvas.requestRenderAll();
        });
        this._isPrinting = false;
        if (btnPrint) btnPrint.disabled = false;
        if (printSucceeded) {
          const printSummary = {
            ok: true,
            printerName,
            languageUsed: finalLang || resolvedLang,
            dpiUsed: finalDpi || dpi,
            pagesPrinted: totalPrinted,
            bytesSent: totalBytesSent,
            outputFilePath: finalOutputFilePath,
            printToFile,
            message: finalMessage,
          };
          if (this._isModalOpen()) {
            this.closeModal();
          }
          if (typeof this.onPrintComplete === "function") {
            try {
              this.onPrintComplete(printSummary);
            } catch (_) {}
          }
          window.dispatchEvent(new CustomEvent("novalabel:print-complete", { detail: printSummary }));
        }
      }
    },

    _hasPdfHost: function () {
      return !!(window.HostBridge && window.HostBridge.pdf && typeof window.HostBridge.pdf.begin === "function" &&
        (typeof window.HostBridge.available !== "function" || window.HostBridge.available()));
    },

    _fmtMm: function (v) {
      return (Math.round((Number(v) || 0) * 1000) / 1000) + "mm";
    },

    _escapeAttr: function (s) {
      return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
    },

    _blobToDataUrl: function (blob) {
      return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => reject(r.error || new Error("读取图片失败"));
        r.readAsDataURL(blob);
      });
    },

    // 把 SVG 中非 data: 的图片地址（blob: / https://app.local/...）内联为 data URL，
    // 因为 PDF 渲染在独立的隐藏 WebView 中进行，访问不到主页面的 blob 与虚拟主机资源。
    _inlineSvgImages: async function (svg, cache) {
      const re = /(<image\b[^>]*?\s(?:xlink:)?href=")([^"]+)(")/g;
      const pending = new Set();
      let m;
      while ((m = re.exec(svg))) {
        const raw = m[2];
        if (!/^data:/i.test(raw) && !cache.has(raw)) pending.add(raw);
      }
      for (const raw of pending) {
        const url = raw.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
        try {
          const resp = await fetch(url);
          if (!resp.ok) throw new Error("HTTP " + resp.status);
          cache.set(raw, await this._blobToDataUrl(await resp.blob()));
        } catch (_) {
          cache.set(raw, raw);
        }
      }
      return svg.replace(re, (all, pre, href, post) => pre + (cache.get(href) || href) + post);
    },

    // 相同图片只在文档中保存一份：<image> 移入共享 <defs>，各标签以 <use> 引用，避免 PDF 体积随数量线性膨胀
    _dedupeSvgImages: function (svg, state) {
      return svg.replace(/<image\b[^>]*?(?:\/>|>\s*<\/image>)/g, (el) => {
        let id = state.map.get(el);
        if (!id) {
          id = "ltimg" + state.map.size;
          state.map.set(el, id);
          state.defs.push(el.replace(/\sid="[^"]*"/, "").replace(/^<image\b/, `<image id="${id}"`));
        }
        return `<use xlink:href="#${id}" href="#${id}"></use>`;
      });
    },

    // 当前画布（已按某条记录刷新）→ 标签 SVG（label 坐标系，偏移通过 viewBox 实现）
    _currentLabelSvg: function (pxX, pxY) {
      const baseW = editor.utils.mmToPx(editor.state.widthMm);
      const baseH = editor.utils.mmToPx(editor.state.heightMm);
      let svg = editor.canvas.toSVG({
        suppressPreamble: true,
        width: this._fmtMm(editor.state.widthMm),
        height: this._fmtMm(editor.state.heightMm),
        viewBox: { x: -pxX, y: -pxY, width: baseW, height: baseH },
      });
      if ((pxX !== 0 || pxY !== 0) && editor.canvas.backgroundColor) {
        svg = svg.replace(
          /<rect x="0" y="0" width="100%" height="100%"/,
          `<rect x="${-pxX}" y="${-pxY}" width="100%" height="100%"`
        );
      }
      return svg;
    },

    _labelSlotHtml: function (svg, xMm, yMm, effW, effH, rot, border) {
      const lblW = editor.state.widthMm;
      const lblH = editor.state.heightMm;
      const svgStyled = svg.replace(
        /^<svg\b/,
        `<svg style="position:absolute;left:50%;top:50%;width:${this._fmtMm(lblW)};height:${this._fmtMm(lblH)};transform:translate(-50%,-50%) rotate(${rot || 0}deg)"`
      );
      return (
        `<div class="lb" style="left:${this._fmtMm(xMm)};top:${this._fmtMm(yMm)};width:${this._fmtMm(effW)};height:${this._fmtMm(effH)}">` +
        svgStyled +
        (border ? '<div class="bd"></div>' : "") +
        "</div>"
      );
    },

    _pdfDocumentHead: function (pageW, pageH, clipSlot = false) {
      const fontCss = (document.getElementById("local-fonts-style") || {}).textContent || "";
      const slotOverflow = clipSlot ? "hidden" : "visible";
      const pageOverflow = clipSlot ? "hidden" : "visible";
      return (
        '<!doctype html><html><head><meta charset="utf-8"><title>NovaLabel PDF</title><style>' +
        `@page{size:${this._fmtMm(pageW)} ${this._fmtMm(pageH)};margin:0}` +
        "html,body{margin:0;padding:0;background:transparent}" +
        `.pg{position:relative;width:${this._fmtMm(pageW)};height:calc(${this._fmtMm(pageH)} - 0.02mm);overflow:${pageOverflow};break-after:page;page-break-after:always}` +
        "div.pg:last-of-type{break-after:auto;page-break-after:auto}" +
        `.lb{position:absolute;overflow:${slotOverflow}}` +
        `.lb>svg{overflow:${slotOverflow}}` +
        ".bd{position:absolute;left:0;top:0;right:0;bottom:0;border:0.3mm dashed #2563eb;box-sizing:border-box}" +
        ".cut{position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible;pointer-events:none}" +
        "svg text{text-rendering:geometricPrecision}" +
        fontCss +
        "</style><script>window.__pdfReady=false;window.addEventListener('load',function(){(document.fonts?document.fonts.ready:Promise.resolve()).then(function(){window.__pdfReady=true;},function(){window.__pdfReady=true;});});</script>" +
        "</head><body>"
      );
    },

    // 矢量 PDF：每张标签由 fabric 导出为 SVG，排版成 HTML 后交给宿主（WebView2 PrintToPdf）生成
    exportPdf: async function (triggerBrowserPrint = false) {
      if (!this._hasPdfHost()) {
        toast.error(triggerBrowserPrint ? "未检测到可用的打印机宿主，无法打印" : "导出 PDF 需要桌面版宿主（HostBridge.pdf）");
        return;
      }
      if (this._isExportingPdf) {
        toast.warning("正在导出 PDF，请稍候...");
        return;
      }
      if (editor.table && editor.table.isEditing) editor.table.exitEditMode();

      // Wait for any in-flight preview canvas capture/restore to finish before touching canvas
      this._driverPreviewSeq++;
      await (this._canvasRenderChain || Promise.resolve());

      const rollPagesAll = this._getRollPages();
      const validRollPages = [];
      const indices = [];
      for (let pIdx = 0; pIdx < rollPagesAll.length; pIdx++) {
        if (!editor.state.printExcludedPages.has(pIdx)) {
          const rp = rollPagesAll[pIdx];
          validRollPages.push(rp);
          for (let k = 0; k < rp.length; k++) indices.push(rp[k]);
        }
      }
      if (indices.length === 0) {
        toast.warning("没有可导出的页面");
        return;
      }

      const currentTab = editor.label.list.find((t) => t.id === editor.label.activeId);
      const projectName = currentTab && currentTab.name ? currentTab.name : "打印文件";
      const fileName = `${projectName}.pdf`;

      // 先选保存位置，避免用户在长时间排版后才取消
      const host = window.HostBridge.pdf;
      let target;
      try {
        target = await host.pickPath({ suggestedName: fileName, title: "导出 PDF" });
      } catch (e) {
        toast.error("无法打开保存对话框：" + ((e && e.message) || e));
        return;
      }
      if (!target || target.cancelled || !target.path) return;

      const p = editor.state.paper;
      const lblW = editor.state.widthMm;
      const lblH = editor.state.heightMm;
      const rot = editor.state.printRotation || 0;
      const effW = rot === 90 || rot === -90 ? lblH : lblW;
      const effH = rot === 90 || rot === -90 ? lblW : lblH;

      const rows = this.rows || this.getRows();
      const loopFactor = this.getLoopFactor();
      editor.canvas.discardActiveObject();
      const json = editor.canvas.toJSON(editor.label.FABRIC_PROPS);
      const prevBg = editor.canvas.backgroundColor;
      const bgNorm = typeof prevBg === "string" ? prevBg.trim().toLowerCase().replace(/\s+/g, "") : "";
      const isPlainWhiteBg = !bgNorm || bgNorm === "transparent" || bgNorm === "none" || bgNorm === "#fff" || bgNorm === "#ffffff" || bgNorm === "white" || bgNorm === "rgb(255,255,255)" || bgNorm === "rgba(255,255,255,1)";
      // 源头不生成与标签等大的纯白底 <rect>，仅保留用户显式设置的非白背景色
      editor.canvas.backgroundColor = isPlainWhiteBg ? "" : prevBg;

      const offsetX = parseFloat(editor.ui.$("print-offset-x").value) || 0;
      const offsetY = parseFloat(editor.ui.$("print-offset-y").value) || 0;
      const pxX = editor.utils.mmToPx(offsetX);
      const pxY = editor.utils.mmToPx(offsetY);
      const pdfDpi = 300;

      // 页面几何
      let pageW, pageH, placeOf;
      if (p.matchLabel) {
        const cols = editor.state.printColumns || 1;
        const gapMm = editor.state.printColumnGap || 0;
        pageW = effW * cols + gapMm * (cols - 1);
        pageH = effH;
      } else {
        pageW = p.width;
        pageH = p.height;
        if ((p.landscape && pageW < pageH) || (!p.landscape && pageW > pageH)) {
          const t = pageW;
          pageW = pageH;
          pageH = t;
        }
        const colsGrid = Math.max(1, Math.floor((pageW - p.marginLeft - (p.marginRight || 0) + p.gapX) / (effW + p.gapX)));
        const rowsPerPage = Math.max(1, Math.floor((pageH - p.marginTop - (p.marginBottom || 0) + p.gapY) / (effH + p.gapY)));
        const perPage = colsGrid * rowsPerPage;
        placeOf = (n) => {
          const pos = n % perPage;
          return {
            newPage: pos === 0,
            x: p.marginLeft + (pos % colsGrid) * (effW + p.gapX),
            y: p.marginTop + Math.floor(pos / colsGrid) * (effH + p.gapY),
          };
        };
      }
      const showBorder = !p.matchLabel && !!editor.ui.$("print-show-border")?.checked;

      this._isExportingPdf = true;
      toast.custom("toast-print-progress", {}, { duration: 999999 });
      const titleEl = document.getElementById("print-progress-title");
      if (titleEl) titleEl.textContent = "正在生成 PDF...";
      const setProgress = (pct) => {
        const el = document.getElementById("print-progress");
        if (el) el.textContent = Math.max(0, Math.min(100, Math.floor(pct)));
      };

      let jobId = null;
      let buffer = "";
      const FLUSH_AT = 1536 * 1024;
      const flush = async (force) => {
        if (!buffer || (!force && buffer.length < FLUSH_AT)) return;
        const part = buffer;
        buffer = "";
        await host.append(jobId, part);
      };
      const imgCache = new Map();
      const dedupe = { map: new Map(), defs: [] };
      let restored = false;
      const restoreCanvas = () =>
        new Promise((resolve) => {
          if (restored) return resolve();
          restored = true;
          if (editor.imageProps) editor.imageProps._isPrintRenderContext = false;
          editor.canvas.backgroundColor = prevBg;
          const restoreJson = editor.imageProps ? editor.imageProps.prepareLoadedJSON(json) : json;
          editor.canvas.loadFromJSON(restoreJson, () => {
            if (editor.shapes) editor.shapes.restoreLoadedShapes(editor.canvas);
            editor.builder.refreshAllText();
            editor.canvas.requestRenderAll();
            resolve();
          });
        });

      try {
        jobId = (await host.begin()).jobId;
        const multiSlotPerPage = !p.matchLabel || (editor.state.printColumns || 1) > 1;
        const clipSlot = multiSlotPerPage && this._hasCanvasOverflow(pxX, pxY);
        buffer += this._pdfDocumentHead(pageW, pageH, clipSlot);

        let prefetcher = null;
        if (editor.imageProps) {
          editor.imageProps._isPrintRenderContext = true;
          prefetcher = editor.imageProps.createPrintWindowPrefetcher(
            editor.canvas.getObjects(), rows, indices, loopFactor, editor.state.tempPrintVars, pdfDpi, 36
          );
        }

        const renderOne = async (actualIdx) => {
          if (prefetcher) await prefetcher.ensureForIndex(actualIdx);
          const rowData = rows[Math.floor(actualIdx / loopFactor)];
          await editor.builder.refreshAllForContext(rowData, actualIdx, editor.state.tempPrintVars, { isPrint: true, dpi: pdfDpi });
          let svg = this._currentLabelSvg(pxX, pxY);
          svg = await this._inlineSvgImages(svg, imgCache);
          return this._dedupeSvgImages(svg, dedupe);
        };

        let done = 0;
        const tick = async () => {
          done++;
          if (done % 5 === 0 || done === indices.length) {
            setProgress((done / indices.length) * 95);
            await new Promise((r) => setTimeout(r, 0));
          }
        };

        if (p.matchLabel) {
          const gapMm = editor.state.printColumnGap || 0;
          for (const pageIndices of validRollPages) {
            let html = '<div class="pg">';
            for (let c = 0; c < pageIndices.length; c++) {
              const svg = await renderOne(pageIndices[c]);
              html += this._labelSlotHtml(svg, c * (effW + gapMm), 0, effW, effH, rot, false);
              await tick();
            }
            buffer += html + "</div>";
            await flush(false);
          }
        } else {
          let open = false;
          let pageRects = [];
          // 分割线按整页统一输出（去重合并），0 间距时相邻标签的边重合为一条线
          const closePage = () => {
            if (showBorder) buffer += this._cutLinesSvg(pageRects, pageW, pageH);
            buffer += "</div>";
            pageRects = [];
          };
          for (let i = 0; i < indices.length; i++) {
            const place = placeOf(i);
            if (place.newPage) {
              if (open) closePage();
              buffer += '<div class="pg">';
              open = true;
            }
            const svg = await renderOne(indices[i]);
            buffer += this._labelSlotHtml(svg, place.x, place.y, effW, effH, rot, false);
            if (showBorder) pageRects.push({ xMm: place.x, yMm: place.y, wMm: effW, hMm: effH });
            await tick();
            await flush(false);
          }
          if (open) closePage();
        }

        await restoreCanvas();
        buffer +=
          '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="0" height="0" style="position:absolute;width:0;height:0;overflow:hidden" aria-hidden="true"><defs>' +
          dedupe.defs.join("") +
          "</defs></svg></body></html>";
        await flush(true);

        if (titleEl) titleEl.textContent = "正在由 WebView2 输出 PDF...";
        setProgress(96);
        const res = await host.finish(jobId, { path: target.path, pageWidthMm: pageW, pageHeightMm: pageH, title: "导出 PDF" });
        jobId = null;
        (document.getElementById("sonner-toast-container") || { innerHTML: "" }).innerHTML = "";
        if (res && !res.cancelled) {
          const kb = res.bytes ? ` (${(res.bytes / 1024).toFixed(res.bytes > 1048576 ? 0 : 1)} KB)` : "";
          toast.success(`PDF 已导出：${res.path || fileName}${kb}`, { duration: 5000 });
        }
      } catch (err) {
        (document.getElementById("sonner-toast-container") || { innerHTML: "" }).innerHTML = "";
        toast.error("导出 PDF 失败：" + ((err && err.message) || err), { duration: 7000 });
        if (jobId) host.abort(jobId).catch(() => {});
      } finally {
        await restoreCanvas();
        this._isExportingPdf = false;
      }
    },
  },

};
