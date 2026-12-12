import { editor } from "./editor-instance.js";

export const ocrModule = {
  imgOcr: {
    _rawImgEl: null,
    _rawObjectUrl: null,
    _workImgEl: null,
    _workObjectUrl: null,
    _imgEl: null,
    _fileName: "",
    _lastResult: null,
    _isRunning: false,
    _eventsBound: false,
    _loadSeq: 0,
    _cropMode: false,
    _cropQuad: null,
    _cropDrag: null,
    _cropView: null,
    _viewMode: "annotated",
    _splitRatio: 0.5,
    _splitDragging: false,
    _reconCanvas: null,
    _selectedItem: null,
    _selectedItems: [],
    _marqueeDrag: null,
    _deleteBadgeRect: null,
    MAX_IMAGE_BYTES: 2 * 1024 * 1024,
    _OCR_IDLE_TERMINATE_MS: 20 * 1000,
    _ocrWorker: null,
    _ocrWorkerSeq: 0,
    _ocrWorkerPending: null,
    _ocrIdleTimer: null,
    _unloadBound: false,

    _supportsOcrWorker: function () {
      return (
        typeof Worker === "function" &&
        typeof OffscreenCanvas === "function" &&
        typeof createImageBitmap === "function"
      );
    },

    _cancelWorkerIdleRelease: function () {
      if (this._ocrIdleTimer) {
        clearTimeout(this._ocrIdleTimer);
        this._ocrIdleTimer = null;
      }
    },

    _scheduleWorkerIdleRelease: function () {
      this._cancelWorkerIdleRelease();
      if (!this._ocrWorker && !(window.LabelOcrEngine && window.LabelOcrEngine.isLoaded && window.LabelOcrEngine.isLoaded())) {
        return;
      }
      this._ocrIdleTimer = setTimeout(() => {
        this._ocrIdleTimer = null;
        const modal = document.getElementById("img-ocr-modal");
        const isModalOpen = !!(modal && !modal.classList.contains("hidden"));
        if (this._isRunning || isModalOpen) return;
        this.disposeOcrWorker();
      }, this._OCR_IDLE_TERMINATE_MS);
    },

    _ensureOcrWorker: function () {
      if (this._ocrWorker) return this._ocrWorker;
      const worker = new Worker("./static/ocr-worker.js");
      const pending = new Map();
      this._ocrWorker = worker;
      this._ocrWorkerPending = pending;

      worker.onmessage = (ev) => {
        const msg = ev && ev.data;
        if (!msg || typeof msg !== "object") return;
        const req = pending.get(msg.id);
        if (!req) return;
        if (msg.type === "progress") {
          if (typeof req.onProgress === "function") req.onProgress(msg.msg, msg.pct);
          return;
        }
        pending.delete(msg.id);
        if (msg.type === "result") {
          req.resolve(msg);
        } else {
          req.reject(new Error(msg.error || "OCR Worker 推理失败"));
        }
      };

      worker.onerror = (err) => {
        const reason = new Error((err && err.message) || "OCR Worker 运行异常");
        for (const req of pending.values()) {
          req.reject(reason);
        }
        pending.clear();
        if (this._ocrWorker === worker) {
          this._ocrWorker = null;
          this._ocrWorkerPending = null;
        }
        try { worker.terminate(); } catch (_) {}
      };

      if (!this._unloadBound && typeof window !== "undefined") {
        this._unloadBound = true;
        window.addEventListener("beforeunload", () => {
          if (this._ocrWorker) {
            try { this._ocrWorker.terminate(); } catch (_) {}
            this._ocrWorker = null;
          }
        });
      }

      return worker;
    },

    _recognizeViaWorker: async function (imgEl, opts, onProgress) {
      const worker = this._ensureOcrWorker();
      const pending = this._ocrWorkerPending;
      const id = ++this._ocrWorkerSeq;
      const bitmap = await createImageBitmap(imgEl);
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject, onProgress });
        try {
          worker.postMessage({ id, type: "recognize", imageBitmap: bitmap, options: opts }, [bitmap]);
        } catch (err) {
          pending.delete(id);
          try { bitmap.close(); } catch (_) {}
          reject(err);
        }
      });
    },

    disposeOcrWorker: async function () {
      this._cancelWorkerIdleRelease();
      const worker = this._ocrWorker;
      const pending = this._ocrWorkerPending;
      // Detach immediately so any newly opened OCR session cleanly spawns a fresh worker without race
      this._ocrWorker = null;
      this._ocrWorkerPending = null;

      if (worker) {
        if (pending && pending.size > 0) {
          const cancelErr = new Error("识别已取消");
          for (const req of pending.values()) {
            req.reject(cancelErr);
          }
          pending.clear();
        }
        // Gracefully release ONNX WebGPU buffers/sessions (max 1.5s), then terminate() to return 100% WASM heap to OS
        try {
          await new Promise((resolve) => {
            const relId = ++this._ocrWorkerSeq;
            const timer = setTimeout(resolve, 1500);
            const prevOnMsg = worker.onmessage;
            worker.onmessage = (ev) => {
              const m = ev && ev.data;
              if (m && m.id === relId) {
                clearTimeout(timer);
                resolve();
              } else if (typeof prevOnMsg === "function") {
                prevOnMsg(ev);
              }
            };
            try {
              worker.postMessage({ id: relId, type: "release" });
            } catch (_) {
              clearTimeout(timer);
              resolve();
            }
          });
        } catch (_) {}
        try { worker.terminate(); } catch (_) {}
      }

      // Also release any main-thread fallback sessions if ever initialized
      if (window.LabelOcrEngine && typeof window.LabelOcrEngine.releaseSessions === "function") {
        try { await window.LabelOcrEngine.releaseSessions(); } catch (_) {}
      }
    },

    _releaseReconCanvas: function () {
      if (this._reconCanvas) {
        try {
          this._reconCanvas.width = 0;
          this._reconCanvas.height = 0;
        } catch (_) {}
        this._reconCanvas = null;
      }
    },

    _clearImgEl: function (el) {
      if (!el) return;
      el.onload = null;
      el.onerror = null;
      el.src = "";
    },

    _revokeWorkImage: function () {
      if (this._workImgEl) {
        this._clearImgEl(this._workImgEl);
        this._workImgEl = null;
      }
      if (this._workObjectUrl) {
        try { URL.revokeObjectURL(this._workObjectUrl); } catch (_) {}
        this._workObjectUrl = null;
      }
    },

    _revokeAllImages: function () {
      this._revokeWorkImage();
      if (this._rawImgEl) {
        this._clearImgEl(this._rawImgEl);
        this._rawImgEl = null;
      }
      if (this._rawObjectUrl) {
        try { URL.revokeObjectURL(this._rawObjectUrl); } catch (_) {}
        this._rawObjectUrl = null;
      }
      this._imgEl = null;
    },

    _imgToDataUrl: function (img) {
      if (!img) return null;
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (!w || !h) return null;
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      try {
        const ctx = c.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);
        return c.toDataURL("image/jpeg", 0.85);
      } finally {
        c.width = 0;
        c.height = 0;
      }
    },

    _syncHeightByAspect: function (img) {
      if (!img || !img.naturalWidth) return;
      const wInput = document.getElementById("img-ocr-width");
      const hInput = document.getElementById("img-ocr-height");
      const curW = parseFloat(wInput?.value) || 100;
      if (hInput) {
        const estH = Math.max(10, Math.min(500, Math.round((curW * img.naturalHeight / img.naturalWidth) * 2) / 2));
        hInput.value = estH;
      }
    },

    _syncActionButtons: function () {
      const hasImg = !!this._imgEl;
      const hasWork = !!this._workImgEl;
      const hasRes = !!this._lastResult;
      const cropBtn = document.getElementById("btn-img-ocr-crop");
      const restoreBtn = document.getElementById("btn-img-ocr-restore");
      const pickBtn = document.getElementById("btn-img-ocr-pick");
      const primaryBtn = document.getElementById("btn-img-ocr-primary");
      const gpuCb = document.getElementById("img-ocr-opt-gpu");
      const viewTabs = document.getElementById("img-ocr-view-tabs");
      const legend = document.getElementById("img-ocr-legend");
      const mergeBtn = document.getElementById("btn-img-ocr-merge-para");
      const delBtn = document.getElementById("btn-img-ocr-del-item");

      const selList = Array.isArray(this._selectedItems) ? this._selectedItems : [];
      const selTextCount = selList.filter((it) => it && it.type === "text").length;
      const inAnnotated = hasRes && !this._cropMode && this._viewMode === "annotated";

      if (cropBtn) cropBtn.classList.toggle("hidden", !hasImg);
      if (restoreBtn) restoreBtn.classList.toggle("hidden", !hasWork);
      if (pickBtn) pickBtn.classList.toggle("hidden", !hasImg);
      if (viewTabs) viewTabs.classList.toggle("hidden", !hasRes || this._cropMode);
      if (legend) legend.classList.toggle("hidden", hasRes && this._viewMode !== "annotated");
      if (mergeBtn) {
        mergeBtn.classList.toggle("hidden", !(inAnnotated && selTextCount >= 2));
        if (selTextCount >= 2) mergeBtn.textContent = `合并段落 (${selTextCount})`;
      }
      if (delBtn) delBtn.classList.toggle("hidden", !(inAnnotated && selList.length > 0));
      if (primaryBtn) {
        primaryBtn.textContent = hasRes ? "生成标签" : "开始识别";
        primaryBtn.disabled = this._cropMode || this._isRunning || (!hasRes && !hasImg);
      }
      if (gpuCb && this._gpuSupportInfo) {
        gpuCb.disabled = !this._gpuSupportInfo.supported || this._isRunning;
      }

      if (viewTabs) {
        viewTabs.querySelectorAll("[data-ocr-view]").forEach((btn) => {
          const active = btn.getAttribute("data-ocr-view") === this._viewMode;
          btn.className = active
            ? "px-2 py-0.5 rounded text-[11px] font-medium transition cursor-pointer bg-white text-slate-800 shadow-sm"
            : "px-2 py-0.5 rounded text-[11px] font-medium transition cursor-pointer text-slate-500 hover:text-slate-700";
        });
      }
    },

    setViewMode: function (mode) {
      if (!this._lastResult || this._cropMode) return;
      this._viewMode = mode || "annotated";
      this._splitDragging = false;
      if (this._viewMode !== "annotated") {
        this._selectedItem = null;
        this._selectedItems = [];
        this._marqueeDrag = null;
        this._deleteBadgeRect = null;
      }
      this._syncActionButtons();
      this._drawPreview(this._imgEl, this._lastResult);
    },

    _updateSummaryText: function (res) {
      const sum = document.getElementById("img-ocr-summary");
      if (!sum || !res) return;
      const cellTextCount = (res.tables || []).reduce((acc, t) => {
        let n = 0;
        for (let r = 0; r < t.rows; r++) {
          for (let c = 0; c < t.cols; c++) if (t.cells[r][c].text) n++;
        }
        return acc + n;
      }, 0);
      const modeTag = res.provider === "webgpu" ? "GPU" : "CPU";
      const filledCount = (res.rects || []).filter((r) => r.isFilled).length;
      const strokeShapeCount = (res.lines || []).length + (res.rects || []).length - filledCount;
      const blockPart = filledCount > 0 ? ` · 色块 ${filledCount}` : "";
      sum.textContent = `表格 ${res.tables.length}${blockPart} · 文本 ${res.texts.length + cellTextCount} · 码 ${res.barcodes.length} · 线条 ${strokeShapeCount} (${modeTag} · ${(res.elapsedMs / 1000).toFixed(1)}s)`;
    },

    _getItemBounds: function (item) {
      if (!item || !this._lastResult) return null;
      const res = this._lastResult;
      if (item.type === "text") {
        const t = res.texts[item.index];
        return t ? { x1: t.x1, y1: t.y1, x2: t.x2, y2: t.y2 } : null;
      }
      if (item.type === "barcode") {
        const b = res.barcodes[item.index];
        return b ? { x1: b.x1, y1: b.y1, x2: b.x2, y2: b.y2 } : null;
      }
      if (item.type === "table") {
        const tbl = res.tables[item.index];
        return tbl ? { x1: tbl.x, y1: tbl.y, x2: tbl.x + tbl.w, y2: tbl.y + tbl.h } : null;
      }
      if (item.type === "rect") {
        const r = res.rects[item.index];
        return r ? { x1: r.x, y1: r.y, x2: r.x + r.w, y2: r.y + r.h } : null;
      }
      if (item.type === "line") {
        const l = res.lines[item.index];
        return l ? { x1: Math.min(l.x1, l.x2), y1: Math.min(l.y1, l.y2), x2: Math.max(l.x1, l.x2), y2: Math.max(l.y1, l.y2) } : null;
      }
      return null;
    },

    _hitTestRecognizedItem: function (ix, iy) {
      const res = this._lastResult;
      if (!res) return null;
      const tol = Math.max(8, Math.round(Math.max(res.width, res.height) * 0.014));

      // 1. Standalone lines (point-to-segment distance)
      for (let i = (res.lines || []).length - 1; i >= 0; i--) {
        const l = res.lines[i];
        const dx = l.x2 - l.x1, dy = l.y2 - l.y1;
        const len2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((ix - l.x1) * dx + (iy - l.y1) * dy) / len2));
        const px = l.x1 + t * dx, py = l.y1 + t * dy;
        if (Math.hypot(ix - px, iy - py) <= tol) return { type: "line", index: i };
      }
      // 2. Standalone texts
      for (let i = (res.texts || []).length - 1; i >= 0; i--) {
        const t = res.texts[i];
        if (ix >= t.x1 - 4 && ix <= t.x2 + 4 && iy >= t.y1 - 4 && iy <= t.y2 + 4) return { type: "text", index: i };
      }
      // 3. Barcodes / QR codes
      for (let i = (res.barcodes || []).length - 1; i >= 0; i--) {
        const b = res.barcodes[i];
        if (ix >= b.x1 - 4 && ix <= b.x2 + 4 && iy >= b.y1 - 4 && iy <= b.y2 + 4) return { type: "barcode", index: i };
      }
      // 4. Standalone rects
      for (let i = (res.rects || []).length - 1; i >= 0; i--) {
        const r = res.rects[i];
        if (ix >= r.x - 4 && ix <= r.x + r.w + 4 && iy >= r.y - 4 && iy <= r.y + r.h + 4) return { type: "rect", index: i };
      }
      // 5. Tables
      for (let i = (res.tables || []).length - 1; i >= 0; i--) {
        const tbl = res.tables[i];
        if (ix >= tbl.x - 4 && ix <= tbl.x + tbl.w + 4 && iy >= tbl.y - 4 && iy <= tbl.y + tbl.h + 4) return { type: "table", index: i };
      }
      return null;
    },

    deleteSelectedItem: function () {
      if (!this._lastResult) return;
      const items = (this._selectedItems && this._selectedItems.length)
        ? this._selectedItems.slice()
        : (this._selectedItem ? [this._selectedItem] : []);
      if (!items.length) return;

      const map = { text: "texts", barcode: "barcodes", table: "tables", line: "lines", rect: "rects" };
      const byType = Object.create(null);
      for (const it of items) {
        if (!it || !map[it.type]) continue;
        if (!byType[it.type]) byType[it.type] = new Set();
        byType[it.type].add(it.index);
      }
      for (const type of Object.keys(byType)) {
        const arr = this._lastResult[map[type]];
        if (!Array.isArray(arr)) continue;
        const sortedIdx = Array.from(byType[type]).sort((a, b) => b - a);
        for (const idx of sortedIdx) {
          if (idx >= 0 && idx < arr.length) arr.splice(idx, 1);
        }
      }

      this._selectedItem = null;
      this._selectedItems = [];
      this._marqueeDrag = null;
      this._deleteBadgeRect = null;
      this._buildReconstructedCanvas(this._lastResult);
      this._updateSummaryText(this._lastResult);
      this._syncActionButtons();
      this._drawPreview(this._imgEl, this._lastResult);
    },

    mergeSelectedTextsToParagraph: function () {
      const res = this._lastResult;
      if (!res || !Array.isArray(res.texts)) return;

      const selectedIndices = Array.from(
        new Set(
          (this._selectedItems || [])
            .filter((it) => it && it.type === "text" && it.index >= 0 && it.index < res.texts.length)
            .map((it) => it.index)
        )
      );
      if (selectedIndices.length < 2) {
        toast.warning("请先拖框或按住 Ctrl 点击选中至少 2 段文本");
        return;
      }

      // Flatten selected items (supporting incremental merge if one is already a paragraph)
      const rawPieces = [];
      for (const idx of selectedIndices) {
        const it = res.texts[idx];
        if (!it) continue;
        if (it.isParagraph && Array.isArray(it.previewLines) && it.previewLines.length) {
          for (const pl of it.previewLines) {
            rawPieces.push({
              text: pl.text,
              x1: pl.x1,
              y1: pl.y1,
              x2: pl.x2,
              y2: pl.y2,
              w: pl.x2 - pl.x1,
              h: pl.y2 - pl.y1,
              color: it.color || "#000000",
            });
          }
        } else {
          rawPieces.push({
            text: it.text || "",
            x1: it.x1,
            y1: it.y1,
            x2: it.x2,
            y2: it.y2,
            w: it.w || (it.x2 - it.x1),
            h: it.h || (it.y2 - it.y1),
            color: it.color || "#000000",
          });
        }
      }
      if (!rawPieces.length) return;

      const sortedH = rawPieces.map((p) => p.h).sort((a, b) => a - b);
      const medianH = sortedH[Math.floor(sortedH.length / 2)] || 18;

      // Sort top-to-bottom, left-to-right and group into visual lines
      rawPieces.sort((a, b) => {
        const cya = (a.y1 + a.y2) / 2;
        const cyb = (b.y1 + b.y2) / 2;
        if (Math.abs(cya - cyb) <= medianH * 0.52) return a.x1 - b.x1;
        return a.y1 - b.y1;
      });

      const lineGroups = [];
      for (const p of rawPieces) {
        const cy = (p.y1 + p.y2) / 2;
        const last = lineGroups[lineGroups.length - 1];
        if (last && Math.abs(cy - last.cy) <= medianH * 0.55) {
          last.items.push(p);
          last.cy = last.items.reduce((s, x) => s + (x.y1 + x.y2) / 2, 0) / last.items.length;
        } else {
          lineGroups.push({ cy, items: [p] });
        }
      }

      const isCjkChar = (ch) => /[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/.test(ch || "");
      const visualLines = lineGroups.map((lg) => {
        lg.items.sort((a, b) => a.x1 - b.x1);
        let lineText = "";
        for (let i = 0; i < lg.items.length; i++) {
          const cur = lg.items[i];
          const t = String(cur.text || "").trim();
          if (!t) continue;
          if (lineText) {
            const prev = lg.items[i - 1];
            const gap = cur.x1 - prev.x2;
            const lastCh = lineText[lineText.length - 1];
            const firstCh = t[0];
            if ((isCjkChar(lastCh) || isCjkChar(firstCh)) && gap < medianH * 0.65) {
              lineText += t;
            } else {
              lineText += " " + t;
            }
          } else {
            lineText = t;
          }
        }
        const x1 = Math.min(...lg.items.map((x) => x.x1));
        const y1 = Math.min(...lg.items.map((x) => x.y1));
        const x2 = Math.max(...lg.items.map((x) => x.x2));
        const y2 = Math.max(...lg.items.map((x) => x.y2));
        return { text: lineText, x1, y1, x2, y2, w: x2 - x1, h: y2 - y1 };
      }).filter((l) => l.text);

      if (!visualLines.length) return;

      const boxX1 = Math.min(...visualLines.map((l) => l.x1));
      const boxY1 = Math.min(...visualLines.map((l) => l.y1));
      const boxX2 = Math.max(...visualLines.map((l) => l.x2));
      const boxY2 = Math.max(...visualLines.map((l) => l.y2));
      const boxW = Math.max(8, boxX2 - boxX1);
      const boxH = Math.max(8, boxY2 - boxY1);

      // Join lines: soft-wrap lines reaching near right edge without terminal punctuation; preserve hard newlines otherwise
      let mergedText = visualLines[0].text;
      for (let i = 1; i < visualLines.length; i++) {
        const prev = visualLines[i - 1];
        const cur = visualLines[i];
        const reachesRight = prev.x2 >= boxX2 - medianH * 1.45;
        const endsWithBreakPunct = /[。！？.!?：:]$/.test(prev.text);
        if (reachesRight && !endsWithBreakPunct) {
          const lastCh = prev.text[prev.text.length - 1];
          const firstCh = cur.text[0];
          mergedText += (isCjkChar(lastCh) || isCjkChar(firstCh)) ? cur.text : (" " + cur.text);
        } else {
          mergedText += "\n" + cur.text;
        }
      }

      // Compute font size (image px), lineHeightRatio, and auto-adapted charSpacing (Fabric 1/1000 em)
      const fontPx = Math.max(9, Math.min(72, Math.round(medianH * 0.78)));
      let lineHeightRatio = 1.25;
      if (visualLines.length >= 2) {
        const pitches = [];
        for (let i = 1; i < visualLines.length; i++) {
          const p = (visualLines[i].y1 + visualLines[i].y2) / 2 - (visualLines[i - 1].y1 + visualLines[i - 1].y2) / 2;
          if (p > 0) pitches.push(p);
        }
        if (pitches.length) {
          pitches.sort((a, b) => a - b);
          const medPitch = pitches[Math.floor(pitches.length / 2)];
          // Fabric.js Textbox line pitch = fontSize * lineHeight * 1.13
          lineHeightRatio = Math.max(1.0, Math.min(2.2, Math.round((medPitch / (fontPx * 1.13)) * 100) / 100));
        }
      }

      // Measure natural text width via offscreen Canvas 2D to auto-adapt charSpacing
      let charSpacing = 0;
      try {
        const mc = document.createElement("canvas");
        const mctx = mc.getContext("2d");
        mctx.font = `${fontPx}px SimHei, "Microsoft YaHei", sans-serif`;
        const spacingSamples = [];
        for (const l of visualLines) {
          const chars = Array.from(l.text);
          if (chars.length < 4 || l.w < boxW * 0.65) continue;
          const naturalW = mctx.measureText(l.text).width;
          if (naturalW <= 0) continue;
          const rawCs = ((l.w - naturalW) / (fontPx * (chars.length - 1))) * 1000;
          spacingSamples.push(rawCs);
        }
        if (spacingSamples.length) {
          spacingSamples.sort((a, b) => a - b);
          const medCs = spacingSamples[Math.floor(spacingSamples.length / 2)];
          charSpacing = Math.abs(medCs) < 12 ? 0 : Math.max(-80, Math.min(400, Math.round(medCs)));
        }
      } catch (_) {}

      const primaryColor = rawPieces[0].color || "#000000";
      const mergedItem = {
        isParagraph: true,
        text: mergedText,
        previewLines: visualLines,
        x1: boxX1,
        y1: boxY1,
        x2: boxX2,
        y2: boxY2,
        w: boxW,
        h: boxH,
        lineH: medianH,
        fontPx: fontPx,
        lineHeightRatio: lineHeightRatio,
        charSpacing: charSpacing,
        bold: false,
        color: primaryColor,
      };

      // Remove merged source indices (descending) and insert the new paragraph
      const desc = selectedIndices.slice().sort((a, b) => b - a);
      const insertAt = desc[desc.length - 1];
      for (const idx of desc) {
        res.texts.splice(idx, 1);
      }
      res.texts.splice(insertAt, 0, mergedItem);

      const newSel = { type: "text", index: insertAt };
      this._selectedItem = newSel;
      this._selectedItems = [newSel];
      this._deleteBadgeRect = null;
      this._buildReconstructedCanvas(res);
      this._updateSummaryText(res);
      this._syncActionButtons();
      this._drawPreview(this._imgEl, res);
      toast.success(`已合并 ${selectedIndices.length} 段文字为段落（已自适应字间距与行高）`);
    },

    _initGpuOption: async function (forceRefresh = false) {
      const cb = document.getElementById("img-ocr-opt-gpu");
      const label = document.getElementById("img-ocr-opt-gpu-label");
      if (!cb) return null;

      let info = this._gpuSupportInfo;
      if (!info || forceRefresh) {
        if (window.LabelOcrEngine && typeof window.LabelOcrEngine.detectGpuSupport === "function") {
          try {
            info = await window.LabelOcrEngine.detectGpuSupport();
          } catch (_) {
            info = { supported: false, provider: "wasm", reason: "GPU 检测失败，已使用 CPU" };
          }
        } else {
          info = { supported: false, provider: "wasm", reason: "识别引擎未加载" };
        }
        this._gpuSupportInfo = info;
      }

      const supported = !!(info && info.supported);
      cb.disabled = !supported || this._isRunning;
      if (!supported) {
        cb.checked = false;
        if (label) {
          label.classList.add("opacity-50", "cursor-not-allowed");
          label.classList.remove("cursor-pointer");
          label.title = `当前系统不支持 GPU 加速（${info.reason || "GPU 不可用"}），已自动使用 CPU`;
        }
      } else {
        if (!this._gpuUserToggled) {
          cb.checked = true;
        }
        if (label) {
          label.classList.remove("opacity-50", "cursor-not-allowed");
          label.classList.add("cursor-pointer");
          label.title = "已检测到系统支持 GPU，默认启用 GPU 加速；取消勾选则使用 CPU";
        }
      }
      return info;
    },

    _ensureEvents: function () {
      if (this._eventsBound) return;
      this._eventsBound = true;

      const gpuCb = document.getElementById("img-ocr-opt-gpu");
      if (gpuCb) {
        gpuCb.addEventListener("change", () => {
          this._gpuUserToggled = true;
        });
      }

      const dz = document.getElementById("img-ocr-dropzone");
      if (dz) {
        dz.addEventListener("dragover", (e) => {
          if (this._cropMode) return;
          e.preventDefault();
          dz.classList.add("ring-2", "ring-inset", "ring-blue-400", "bg-blue-50/40");
        });
        dz.addEventListener("dragleave", (e) => {
          if (e.relatedTarget && dz.contains(e.relatedTarget)) return;
          dz.classList.remove("ring-2", "ring-inset", "ring-blue-400", "bg-blue-50/40");
        });
        dz.addEventListener("drop", (e) => {
          if (this._cropMode) return;
          e.preventDefault();
          e.stopPropagation();
          dz.classList.remove("ring-2", "ring-inset", "ring-blue-400", "bg-blue-50/40");
          const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
          if (file && file.type && file.type.startsWith("image/")) {
            this.loadImageFile(file);
          } else {
            toast.warning("请拖入图片文件（PNG / JPG / BMP / WebP）");
          }
        });
      }

      const canvas = document.getElementById("img-ocr-preview-canvas");
      if (canvas) {
        canvas.addEventListener("pointerdown", (e) => this._onCropPointerDown(e));
        canvas.addEventListener("pointermove", (e) => this._onCropPointerMove(e));
        canvas.addEventListener("pointerup", (e) => this._onCropPointerUp(e));
        canvas.addEventListener("pointercancel", (e) => this._onCropPointerUp(e));
      }

      document.addEventListener("keydown", (e) => {
        if (e.key !== "Delete" && e.key !== "Backspace") return;
        const modal = document.getElementById("img-ocr-modal");
        if (!modal || modal.classList.contains("hidden") || this._cropMode) return;
        const tag = (document.activeElement && document.activeElement.tagName || "").toUpperCase();
        if (tag === "INPUT" || tag === "TEXTAREA") return;
        if (this._viewMode === "annotated" && ((this._selectedItems && this._selectedItems.length > 0) || this._selectedItem)) {
          e.preventDefault();
          this.deleteSelectedItem();
        }
      });

      document.addEventListener("paste", (e) => {
        const modal = document.getElementById("img-ocr-modal");
        if (!modal || modal.classList.contains("hidden") || this._cropMode) return;
        const items = e.clipboardData && e.clipboardData.items;
        if (!items) return;
        for (let i = 0; i < items.length; i++) {
          if (items[i].type && items[i].type.startsWith("image/")) {
            const f = items[i].getAsFile();
            if (f) {
              e.preventDefault();
              this.loadImageFile(f);
              return;
            }
          }
        }
      });
    },

    resetState: function () {
      this._loadSeq++;
      this._cropMode = false;
      this._cropQuad = null;
      this._cropDrag = null;
      this._cropView = null;
      this._viewMode = "annotated";
      this._splitRatio = 0.5;
      this._splitDragging = false;
      this._selectedItem = null;
      this._selectedItems = [];
      this._marqueeDrag = null;
      this._deleteBadgeRect = null;
      this._releaseReconCanvas();
      this._fileName = "";
      this._revokeAllImages();
      this._lastResult = null;

      document.getElementById("img-ocr-normal-bar")?.classList.remove("hidden");
      document.getElementById("img-ocr-crop-bar")?.classList.add("hidden");

      const fileInput = document.getElementById("img-ocr-file-input");
      if (fileInput) fileInput.value = "";
      const wInput = document.getElementById("img-ocr-width");
      const hInput = document.getElementById("img-ocr-height");
      if (wInput) wInput.value = "100";
      if (hInput) hInput.value = "60";

      const canvas = document.getElementById("img-ocr-preview-canvas");
      if (canvas) {
        canvas.classList.add("hidden");
        canvas.style.width = "";
        canvas.style.height = "";
        canvas.style.cursor = "";
        const ctx = canvas.getContext("2d");
        if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
        canvas.width = 0;
        canvas.height = 0;
      }
      const hint = document.getElementById("img-ocr-empty-hint");
      if (hint) hint.classList.remove("hidden");

      const sum = document.getElementById("img-ocr-summary");
      if (sum) sum.textContent = "未导入图片";
      this._setProgress("准备就绪", 0, false);
      this._syncActionButtons();
    },

    openModal: function () {
      if (editor.label.list.length >= editor.label.maxLimit) {
        return toast.warning(`数量限制，最多只能同时打开 ${editor.label.maxLimit} 个标签`);
      }
      this._cancelWorkerIdleRelease();
      this._ensureEvents();
      this.resetState();
      this._initGpuOption();
      const nameInput = document.getElementById("img-ocr-name");
      if (nameInput) nameInput.value = `识别标签 ${editor.label._untitledCounter}`;
      document.getElementById("img-ocr-modal")?.classList.remove("hidden");
    },

    closeModal: function () {
      if (this._isRunning) return;
      document.getElementById("img-ocr-modal")?.classList.add("hidden");
      this.resetState();
      this._scheduleWorkerIdleRelease();
    },

    handleFileInput: function (input) {
      const file = input && input.files && input.files[0];
      if (file) this.loadImageFile(file);
      if (input) input.value = "";
    },

    loadImageFile: function (file) {
      if (!file) return;
      if (file.size > this.MAX_IMAGE_BYTES) {
        const mb = (file.size / (1024 * 1024)).toFixed(2);
        toast.warning(`图片大小（${mb} MB） 超过 2MB 限制，请压缩或裁剪后再导入`);
        return;
      }

      if (this._cropMode) this.exitCropMode(true);

      const seq = ++this._loadSeq;
      const objectUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        if (seq !== this._loadSeq) {
          try { URL.revokeObjectURL(objectUrl); } catch (_) {}
          return;
        }
        this._revokeAllImages();
        this._rawObjectUrl = objectUrl;
        this._rawImgEl = img;
        this._imgEl = img;
        this._fileName = file.name || "剪贴板截图";
        this._lastResult = null;
        this._viewMode = "annotated";
        this._releaseReconCanvas();

        this._syncHeightByAspect(img);
        this._drawPreview(img, null);
        this._syncActionButtons();

        const sum = document.getElementById("img-ocr-summary");
        if (sum) sum.textContent = `${this._fileName} (${img.naturalWidth} × ${img.naturalHeight} px)`;
      };
      img.onerror = () => {
        try { URL.revokeObjectURL(objectUrl); } catch (_) {}
        toast.error("图片解析失败，请确认文件格式有效");
      };
      img.src = objectUrl;
    },

    // ---------- Interactive 4-Corner Crop & Perspective Deskew ----------
    enterCropMode: function () {
      if (!this._imgEl || this._isRunning) return;
      this._cropMode = true;
      this._cropDrag = null;
      this._selectedItem = null;
      this._selectedItems = [];
      this._marqueeDrag = null;
      this._deleteBadgeRect = null;
      this.resetCropQuad(false);
      document.getElementById("img-ocr-normal-bar")?.classList.add("hidden");
      document.getElementById("img-ocr-crop-bar")?.classList.remove("hidden");
      this._syncActionButtons();
      this._drawCropOverlay();
    },

    exitCropMode: function (silent = false) {
      this._cropMode = false;
      this._cropDrag = null;
      this._cropView = null;
      document.getElementById("img-ocr-crop-bar")?.classList.add("hidden");
      document.getElementById("img-ocr-normal-bar")?.classList.remove("hidden");
      const canvas = document.getElementById("img-ocr-preview-canvas");
      if (canvas) {
        canvas.style.width = "";
        canvas.style.height = "";
        canvas.style.cursor = "";
      }
      if (!silent && this._imgEl) {
        this._drawPreview(this._imgEl, this._lastResult);
      }
      this._syncActionButtons();
    },

    resetCropQuad: function (redraw = true) {
      if (!this._imgEl) return;
      const W = this._imgEl.naturalWidth || this._imgEl.width;
      const H = this._imgEl.naturalHeight || this._imgEl.height;
      this._cropQuad = [
        { x: 0, y: 0 },
        { x: W, y: 0 },
        { x: W, y: H },
        { x: 0, y: H },
      ];
      if (redraw && this._cropMode) this._drawCropOverlay();
    },

    _setWorkingImageFromBlob: function (blob, labelSuffix) {
      return new Promise((resolve, reject) => {
        const seq = ++this._loadSeq;
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => {
          if (seq !== this._loadSeq) {
            try { URL.revokeObjectURL(url); } catch (_) {}
            return resolve(false);
          }
          this._revokeWorkImage();
          this._workObjectUrl = url;
          this._workImgEl = img;
          this._imgEl = img;
          this._lastResult = null;
          this._viewMode = "annotated";
          this._releaseReconCanvas();
          this._syncHeightByAspect(img);
          const sum = document.getElementById("img-ocr-summary");
          if (sum) sum.textContent = `${this._fileName || "图片"}${labelSuffix ? " · " + labelSuffix : ""} (${img.naturalWidth} × ${img.naturalHeight} px)`;
          resolve(true);
        };
        img.onerror = () => {
          try { URL.revokeObjectURL(url); } catch (_) {}
          reject(new Error("处理后图片加载失败"));
        };
        img.src = url;
      });
    },

    rotateCropSource: async function () {
      if (!this._imgEl || !window.LabelOcrEngine?.rotateImage90ToBlob) return;
      try {
        const { blob } = await window.LabelOcrEngine.rotateImage90ToBlob(this._imgEl, true);
        const ok = await this._setWorkingImageFromBlob(blob, "已旋转");
        if (ok && this._cropMode) {
          this.resetCropQuad(true);
        }
      } catch (err) {
        toast.error("旋转失败：" + ((err && err.message) || err));
      }
    },

    applyCropAndDeskew: async function () {
      if (!this._imgEl || !this._cropQuad || !window.LabelOcrEngine?.warpPerspectiveToBlob) return;
      try {
        const { blob } = await window.LabelOcrEngine.warpPerspectiveToBlob(this._imgEl, this._cropQuad);
        const ok = await this._setWorkingImageFromBlob(blob, "已裁剪摆正");
        if (ok) {
          this.exitCropMode(false);
          toast.success("已应用裁剪与摆正");
        }
      } catch (err) {
        toast.warning((err && err.message) || "裁剪失败");
      }
    },

    restoreOriginalImage: function () {
      if (!this._rawImgEl || this._isRunning) return;
      if (this._cropMode) this.exitCropMode(true);
      this._revokeWorkImage();
      this._imgEl = this._rawImgEl;
      this._lastResult = null;
      this._viewMode = "annotated";
      this._releaseReconCanvas();
      this._syncHeightByAspect(this._imgEl);
      this._drawPreview(this._imgEl, null);
      this._syncActionButtons();
      const sum = document.getElementById("img-ocr-summary");
      if (sum) sum.textContent = `${this._fileName || "图片"} (${this._imgEl.naturalWidth} × ${this._imgEl.naturalHeight} px)`;
    },

    _drawCropOverlay: function () {
      const canvas = document.getElementById("img-ocr-preview-canvas");
      const dz = document.getElementById("img-ocr-dropzone");
      const img = this._imgEl;
      const quad = this._cropQuad;
      if (!canvas || !dz || !img || !quad) return;

      const imgW = img.naturalWidth || img.width;
      const imgH = img.naturalHeight || img.height;
      const pad = 24;
      const availW = Math.max(240, dz.clientWidth - 40);
      const availH = Math.max(200, dz.clientHeight - 40);
      const scale = Math.min((availW - pad * 2) / imgW, (availH - pad * 2) / imgH, 1.5);
      const dispW = Math.round(imgW * scale);
      const dispH = Math.round(imgH * scale);
      const cssW = dispW + pad * 2;
      const cssH = dispH + pad * 2;
      const dpr = Math.min(2, window.devicePixelRatio || 1);

      this._cropView = { pad, scale, dispW, dispH, imgW, imgH, cssW, cssH };

      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;

      const ctx = canvas.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Stage backdrop + image
      ctx.fillStyle = "#f1f5f9";
      ctx.fillRect(0, 0, cssW, cssH);
      ctx.drawImage(img, pad, pad, dispW, dispH);

      const toC = (p) => ({ x: pad + p.x * scale, y: pad + p.y * scale });
      const cPts = quad.map(toC);

      // Dim outside of quad using even-odd clip
      ctx.save();
      ctx.beginPath();
      ctx.rect(pad, pad, dispW, dispH);
      ctx.moveTo(cPts[0].x, cPts[0].y);
      ctx.lineTo(cPts[1].x, cPts[1].y);
      ctx.lineTo(cPts[2].x, cPts[2].y);
      ctx.lineTo(cPts[3].x, cPts[3].y);
      ctx.closePath();
      ctx.fillStyle = "rgba(15, 23, 42, 0.48)";
      ctx.fill("evenodd");
      ctx.restore();

      // Subtle 3x3 perspective alignment grid inside quad
      ctx.save();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.5)";
      ctx.lineWidth = 1;
      for (const t of [1 / 3, 2 / 3]) {
        const topP = { x: cPts[0].x + (cPts[1].x - cPts[0].x) * t, y: cPts[0].y + (cPts[1].y - cPts[0].y) * t };
        const botP = { x: cPts[3].x + (cPts[2].x - cPts[3].x) * t, y: cPts[3].y + (cPts[2].y - cPts[3].y) * t };
        ctx.beginPath();
        ctx.moveTo(topP.x, topP.y);
        ctx.lineTo(botP.x, botP.y);
        ctx.stroke();

        const leftP = { x: cPts[0].x + (cPts[3].x - cPts[0].x) * t, y: cPts[0].y + (cPts[3].y - cPts[0].y) * t };
        const rightP = { x: cPts[1].x + (cPts[2].x - cPts[1].x) * t, y: cPts[1].y + (cPts[2].y - cPts[1].y) * t };
        ctx.beginPath();
        ctx.moveTo(leftP.x, leftP.y);
        ctx.lineTo(rightP.x, rightP.y);
        ctx.stroke();
      }
      ctx.restore();

      // Crisp quad outline
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cPts[0].x, cPts[0].y);
      ctx.lineTo(cPts[1].x, cPts[1].y);
      ctx.lineTo(cPts[2].x, cPts[2].y);
      ctx.lineTo(cPts[3].x, cPts[3].y);
      ctx.closePath();
      ctx.strokeStyle = "#2563eb";
      ctx.lineWidth = 1.75;
      ctx.stroke();
      ctx.restore();

      // 4 edge midpoint handles (for straight edge cropping)
      for (let i = 0; i < 4; i++) {
        const a = cPts[i];
        const b = cPts[(i + 1) % 4];
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        const active = this._cropDrag && this._cropDrag.type === "edge" && this._cropDrag.index === i;
        ctx.save();
        ctx.translate(mx, my);
        ctx.rotate(ang);
        ctx.fillStyle = active ? "#2563eb" : "#ffffff";
        ctx.strokeStyle = "#2563eb";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(-8, -3, 16, 6, 3);
        else ctx.rect(-8, -3, 16, 6);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // 4 corner handles (for 4-corner perspective correction)
      for (let i = 0; i < 4; i++) {
        const p = cPts[i];
        const active = this._cropDrag && this._cropDrag.type === "corner" && this._cropDrag.index === i;
        ctx.save();
        ctx.beginPath();
        ctx.arc(p.x, p.y, active ? 8 : 6.5, 0, Math.PI * 2);
        ctx.fillStyle = active ? "#2563eb" : "#ffffff";
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = "#2563eb";
        ctx.stroke();
        ctx.restore();
      }

      // Precision 2.5x magnifier loupe while dragging a corner
      if (this._cropDrag && this._cropDrag.type === "corner") {
        const pt = quad[this._cropDrag.index];
        const cPt = cPts[this._cropDrag.index];
        const r = 44;
        const margin = 12;
        const lx = cPt.x < cssW / 2 ? cssW - r - margin : r + margin;
        const ly = r + margin;
        const srcSpan = Math.max(24, Math.round(r * 2 / (scale * 2.5)));

        ctx.save();
        ctx.beginPath();
        ctx.arc(lx, ly, r, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.clip();
        ctx.drawImage(
          img,
          pt.x - srcSpan / 2,
          pt.y - srcSpan / 2,
          srcSpan,
          srcSpan,
          lx - r,
          ly - r,
          r * 2,
          r * 2
        );
        // Crosshair
        ctx.strokeStyle = "rgba(37, 99, 235, 0.85)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(lx - 12, ly);
        ctx.lineTo(lx + 12, ly);
        ctx.moveTo(lx, ly - 12);
        ctx.lineTo(lx, ly + 12);
        ctx.stroke();
        ctx.restore();

        ctx.save();
        ctx.beginPath();
        ctx.arc(lx, ly, r, 0, Math.PI * 2);
        ctx.strokeStyle = "#2563eb";
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      }
    },

    _hitTestCrop: function (cx, cy) {
      const v = this._cropView;
      const quad = this._cropQuad;
      if (!v || !quad) return null;
      const cPts = quad.map((p) => ({ x: v.pad + p.x * v.scale, y: v.pad + p.y * v.scale }));

      // 1. Corners
      for (let i = 0; i < 4; i++) {
        if (Math.hypot(cx - cPts[i].x, cy - cPts[i].y) <= 15) {
          return { type: "corner", index: i };
        }
      }
      // 2. Edge midpoints
      for (let i = 0; i < 4; i++) {
        const a = cPts[i], b = cPts[(i + 1) % 4];
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        if (Math.hypot(cx - mx, cy - my) <= 14) {
          return { type: "edge", index: i };
        }
      }
      // 3. Inside quad (move entire quad)
      let inside = false;
      for (let i = 0, j = 3; i < 4; j = i++) {
        const xi = cPts[i].x, yi = cPts[i].y;
        const xj = cPts[j].x, yj = cPts[j].y;
        const intersect = ((yi > cy) !== (yj > cy)) && (cx < ((xj - xi) * (cy - yi)) / ((yj - yi) || 1e-6) + xi);
        if (intersect) inside = !inside;
      }
      if (inside) return { type: "move", index: -1 };
      return null;
    },

    _getCanvasLocalCoords: function (e) {
      const canvas = document.getElementById("img-ocr-preview-canvas");
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    },

    _onCropPointerDown: function (e) {
      if (!this._cropMode && this._viewMode === "annotated" && this._lastResult) {
        const canvas = e.currentTarget;
        const rect = canvas.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const ix = ((e.clientX - rect.left) / rect.width) * canvas.width;
          const iy = ((e.clientY - rect.top) / rect.height) * canvas.height;
          // Direct click on red X delete badge deletes immediately
          const db = this._deleteBadgeRect;
          if (db && this._selectedItem && Math.hypot(ix - db.cx, iy - db.cy) <= db.r + 6) {
            e.preventDefault();
            this.deleteSelectedItem();
            return;
          }
          e.preventDefault();
          try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
          this._marqueeDrag = {
            startX: ix,
            startY: iy,
            curX: ix,
            curY: iy,
            moved: false,
            additive: !!(e.ctrlKey || e.metaKey || e.shiftKey),
          };
        }
        return;
      }
      if (!this._cropMode && this._viewMode === "split" && this._lastResult) {
        const canvas = e.currentTarget;
        const rect = canvas.getBoundingClientRect();
        if (rect.width > 0) {
          e.preventDefault();
          try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
          this._splitDragging = true;
          this._splitRatio = Math.max(0.02, Math.min(0.98, (e.clientX - rect.left) / rect.width));
          canvas.style.cursor = "ew-resize";
          this._drawPreview(this._imgEl, this._lastResult);
        }
        return;
      }
      if (!this._cropMode || !this._cropView || !this._cropQuad) return;
      const { x, y } = this._getCanvasLocalCoords(e);
      const hit = this._hitTestCrop(x, y);
      if (!hit) return;
      e.preventDefault();
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) {}
      this._cropDrag = {
        type: hit.type,
        index: hit.index,
        startX: x,
        startY: y,
        origQuad: this._cropQuad.map((p) => ({ x: p.x, y: p.y })),
      };
      e.currentTarget.style.cursor = "grabbing";
      this._drawCropOverlay();
    },

    _onCropPointerMove: function (e) {
      if (!this._cropMode && this._viewMode === "annotated" && this._lastResult) {
        const canvas = e.currentTarget;
        const rect = canvas.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const ix = ((e.clientX - rect.left) / rect.width) * canvas.width;
          const iy = ((e.clientY - rect.top) / rect.height) * canvas.height;
          if (this._marqueeDrag) {
            this._marqueeDrag.curX = ix;
            this._marqueeDrag.curY = iy;
            if (!this._marqueeDrag.moved && Math.hypot(ix - this._marqueeDrag.startX, iy - this._marqueeDrag.startY) >= 6) {
              this._marqueeDrag.moved = true;
            }
            if (this._marqueeDrag.moved) {
              canvas.style.cursor = "crosshair";
              this._drawPreview(this._imgEl, this._lastResult);
            }
            return;
          }
          const db = this._deleteBadgeRect;
          const onBadge = db && this._selectedItem && Math.hypot(ix - db.cx, iy - db.cy) <= db.r + 6;
          canvas.style.cursor = onBadge || this._hitTestRecognizedItem(ix, iy) ? "pointer" : "crosshair";
        }
        return;
      }
      if (!this._cropMode && this._viewMode === "split" && this._lastResult) {
        const canvas = e.currentTarget;
        canvas.style.cursor = "ew-resize";
        if (!this._splitDragging) return;
        const rect = canvas.getBoundingClientRect();
        if (rect.width > 0) {
          e.preventDefault();
          this._splitRatio = Math.max(0.02, Math.min(0.98, (e.clientX - rect.left) / rect.width));
          this._drawPreview(this._imgEl, this._lastResult);
        }
        return;
      }
      if (!this._cropMode || !this._cropView || !this._cropQuad) return;
      const { x, y } = this._getCanvasLocalCoords(e);
      const v = this._cropView;

      if (!this._cropDrag) {
        const hit = this._hitTestCrop(x, y);
        e.currentTarget.style.cursor = hit ? (hit.type === "move" ? "move" : "grab") : "default";
        return;
      }

      e.preventDefault();
      const dxImg = (x - this._cropDrag.startX) / v.scale;
      const dyImg = (y - this._cropDrag.startY) / v.scale;
      const clampX = (val) => Math.max(0, Math.min(v.imgW, val));
      const clampY = (val) => Math.max(0, Math.min(v.imgH, val));
      const orig = this._cropDrag.origQuad;

      if (this._cropDrag.type === "corner") {
        const idx = this._cropDrag.index;
        this._cropQuad[idx] = {
          x: clampX(orig[idx].x + dxImg),
          y: clampY(orig[idx].y + dyImg),
        };
      } else if (this._cropDrag.type === "edge") {
        const i1 = this._cropDrag.index;
        const i2 = (i1 + 1) % 4;
        // Top(0) & Bottom(2) constrain primarily Y; Left(3) & Right(1) constrain primarily X
        const moveX = i1 === 1 || i1 === 3;
        const moveY = i1 === 0 || i1 === 2;
        this._cropQuad[i1] = {
          x: moveX ? clampX(orig[i1].x + dxImg) : orig[i1].x,
          y: moveY ? clampY(orig[i1].y + dyImg) : orig[i1].y,
        };
        this._cropQuad[i2] = {
          x: moveX ? clampX(orig[i2].x + dxImg) : orig[i2].x,
          y: moveY ? clampY(orig[i2].y + dyImg) : orig[i2].y,
        };
      } else if (this._cropDrag.type === "move") {
        const minX = Math.min(...orig.map((p) => p.x));
        const maxX = Math.max(...orig.map((p) => p.x));
        const minY = Math.min(...orig.map((p) => p.y));
        const maxY = Math.max(...orig.map((p) => p.y));
        const clampedDx = Math.max(-minX, Math.min(v.imgW - maxX, dxImg));
        const clampedDy = Math.max(-minY, Math.min(v.imgH - maxY, dyImg));
        for (let i = 0; i < 4; i++) {
          this._cropQuad[i] = { x: orig[i].x + clampedDx, y: orig[i].y + clampedDy };
        }
      }
      this._drawCropOverlay();
    },

    _onCropPointerUp: function (e) {
      if (this._marqueeDrag) {
        const drag = this._marqueeDrag;
        this._marqueeDrag = null;
        try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (_) {}

        const res = this._lastResult;
        if (res && this._viewMode === "annotated") {
          if (drag.moved) {
            const mx1 = Math.min(drag.startX, drag.curX);
            const my1 = Math.min(drag.startY, drag.curY);
            const mx2 = Math.max(drag.startX, drag.curX);
            const my2 = Math.max(drag.startY, drag.curY);
            const matched = [];
            for (let i = 0; i < (res.texts || []).length; i++) {
              const t = res.texts[i];
              if (!(t.x2 < mx1 || t.x1 > mx2 || t.y2 < my1 || t.y1 > my2)) {
                matched.push({ type: "text", index: i });
              }
            }
            if (drag.additive) {
              const existing = (this._selectedItems || []).slice();
              for (const m of matched) {
                if (!existing.some((x) => x.type === m.type && x.index === m.index)) existing.push(m);
              }
              this._selectedItems = existing;
            } else {
              this._selectedItems = matched;
            }
          } else {
            const hit = this._hitTestRecognizedItem(drag.startX, drag.startY);
            if (!hit) {
              if (!drag.additive) this._selectedItems = [];
            } else if (drag.additive) {
              const list = (this._selectedItems || []).slice();
              const pos = list.findIndex((x) => x.type === hit.type && x.index === hit.index);
              if (pos >= 0) list.splice(pos, 1);
              else list.push(hit);
              this._selectedItems = list;
            } else {
              this._selectedItems = [hit];
            }
          }
          this._selectedItem = this._selectedItems.length === 1 ? this._selectedItems[0] : null;
          this._deleteBadgeRect = null;
          this._syncActionButtons();
          this._drawPreview(this._imgEl, res);
        }
        return;
      }
      if (this._splitDragging) {
        this._splitDragging = false;
        try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (_) {}
        return;
      }
      if (!this._cropDrag) return;
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (_) {}
      this._cropDrag = null;
      e.currentTarget.style.cursor = "default";
      this._drawCropOverlay();
    },

    _buildReconstructedCanvas: function (res) {
      this._releaseReconCanvas();
      if (!res) return null;
      const W = Math.max(32, res.width || 400);
      const H = Math.max(32, res.height || 300);
      const c = document.createElement("canvas");
      c.width = W;
      c.height = H;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, W, H);

      // 1. Standalone Rects (filled background color blocks first, then stroked frames) & Lines
      ctx.save();
      for (const r of res.rects || []) {
        const isFilled = !!(r.isFilled || (r.fill && r.fill !== "transparent"));
        if (isFilled) {
          ctx.fillStyle = r.fill || "#000000";
          ctx.fillRect(r.x, r.y, r.w, r.h);
        }
        if (!isFilled || (r.stroke && r.stroke !== "transparent" && r.strokeWidth > 0)) {
          ctx.strokeStyle = r.stroke && r.stroke !== "transparent" ? r.stroke : "#000000";
          ctx.lineWidth = Math.max(1, Math.min(3, r.strokeWidth || 1.5));
          ctx.strokeRect(r.x, r.y, r.w, r.h);
        }
      }
      ctx.strokeStyle = "#000000";
      for (const l of res.lines || []) {
        ctx.lineWidth = Math.max(1, Math.min(3, l.strokeWidth || 1.5));
        ctx.beginPath();
        ctx.moveTo(l.x1, l.y1);
        ctx.lineTo(l.x2, l.y2);
        ctx.stroke();
      }
      ctx.restore();

      // 2. Bordered Tables + cell background fill + cell text
      for (const tbl of res.tables || []) {
        ctx.save();
        ctx.strokeStyle = "#000000";
        ctx.lineWidth = Math.max(1, Math.min(2.5, tbl.strokeWidth || 1.5));
        for (let r = 0; r < tbl.rows; r++) {
          for (let col = 0; col < tbl.cols; col++) {
            const cell = tbl.cells[r][col];
            if (cell.hidden) continue;
            const cw = cell.x2 - cell.x1;
            const ch = cell.y2 - cell.y1;
            if (cell.fill && cell.fill !== "transparent") {
              ctx.fillStyle = cell.fill;
              ctx.fillRect(cell.x1, cell.y1, cw, ch);
            }
            ctx.strokeRect(cell.x1, cell.y1, cw, ch);
            if (cell.text) {
              ctx.save();
              ctx.beginPath();
              ctx.rect(cell.x1 + 2, cell.y1 + 2, Math.max(1, cw - 4), Math.max(1, ch - 4));
              ctx.clip();
              const fs = Math.max(9, Math.min(40, Math.round((cell.avgTextH || 16) * 0.78)));
              ctx.font = `${cell.bold ? "bold " : ""}${fs}px SimHei, "Microsoft YaHei", sans-serif`;
              ctx.fillStyle = cell.textFill || "#000000";
              ctx.textBaseline = "middle";
              const align = cell.textAlign || "center";
              ctx.textAlign = align;
              const tx = align === "left" ? cell.x1 + 6 : align === "right" ? cell.x2 - 6 : (cell.x1 + cell.x2) / 2;
              const lines = String(cell.text).split("\n");
              const lineH = fs * 1.2;
              const startY = (cell.y1 + cell.y2) / 2 - ((lines.length - 1) * lineH) / 2;
              for (let li = 0; li < lines.length; li++) {
                ctx.fillText(lines[li], tx, startY + li * lineH);
              }
              ctx.restore();
            }
          }
        }
        ctx.restore();
      }

      // 3. Standalone Texts & Merged Paragraphs
      const drawSpacedLine = (str, x, y, extraPx) => {
        if (!extraPx || Math.abs(extraPx) < 0.15) {
          ctx.fillText(str, x, y);
          return;
        }
        let cx = x;
        for (const ch of Array.from(str)) {
          ctx.fillText(ch, cx, y);
          cx += ctx.measureText(ch).width + extraPx;
        }
      };

      ctx.save();
      ctx.textBaseline = "top";
      ctx.textAlign = "left";
      for (const t of res.texts || []) {
        if (t.isParagraph) {
          const fs = t.fontPx || Math.max(9, Math.min(72, Math.round((t.lineH || t.h) * 0.78)));
          const extraPx = ((t.charSpacing || 0) / 1000) * fs;
          const lineStep = fs * (t.lineHeightRatio || 1.25) * 1.13;
          ctx.font = `${fs}px SimHei, "Microsoft YaHei", sans-serif`;
          ctx.fillStyle = t.color || "#000000";
          const linesToDraw = (Array.isArray(t.previewLines) && t.previewLines.length)
            ? t.previewLines
            : String(t.text || "").split("\n").map((lineStr, idx) => ({
                text: lineStr,
                x1: t.x1,
                y1: t.y1 + idx * lineStep,
              }));
          for (const ln of linesToDraw) {
            drawSpacedLine(ln.text, ln.x1, ln.y1, extraPx);
          }
        } else {
          const fs = Math.max(9, Math.min(72, Math.round(t.h * 0.78)));
          ctx.font = `${fs}px SimHei, "Microsoft YaHei", sans-serif`;
          ctx.fillStyle = t.color || "#000000";
          ctx.fillText(t.text, t.x1, t.y1);
        }
      }
      ctx.restore();

      // 4. Barcodes & QR Codes (real bwip-js render into short-lived temp canvas)
      for (const bc of res.barcodes || []) {
        let drawn = false;
        if (window.bwipjs && typeof window.bwipjs.toCanvas === "function") {
          const tmp = document.createElement("canvas");
          try {
            if (bc.kind === "qrcode") {
              window.bwipjs.toCanvas(tmp, {
                bcid: bc.codeType || "qrcode",
                text: bc.text || "https://example.com",
                scale: 2,
                paddingwidth: 0,
                paddingheight: 0,
              });
              ctx.imageSmoothingEnabled = false;
              ctx.drawImage(tmp, bc.x1, bc.y1, bc.w, bc.h);
              ctx.imageSmoothingEnabled = true;
              drawn = true;
            } else {
              window.bwipjs.toCanvas(tmp, {
                bcid: bc.format || "code128",
                text: bc.text || "123456789012",
                scale: 2,
                height: 12,
                includetext: !!bc.hasHumanText,
                textxalign: "center",
              });
              const totalH = bc.hasHumanText ? bc.h + Math.min(24, Math.max(14, bc.h * 0.24)) : bc.h;
              ctx.drawImage(tmp, bc.x1, bc.y1, bc.w, totalH);
              drawn = true;
            }
          } catch (_) {
            drawn = false;
          } finally {
            tmp.width = 0;
            tmp.height = 0;
          }
        }
        if (!drawn) {
          ctx.save();
          ctx.strokeStyle = "#334155";
          ctx.fillStyle = "#f8fafc";
          ctx.lineWidth = 1.5;
          ctx.fillRect(bc.x1, bc.y1, bc.w, bc.h);
          ctx.strokeRect(bc.x1, bc.y1, bc.w, bc.h);
          ctx.fillStyle = "#334155";
          ctx.font = "12px Consolas, monospace";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(bc.text || (bc.kind === "qrcode" ? "QR" : "BARCODE"), bc.x1 + bc.w / 2, bc.y1 + bc.h / 2);
          ctx.restore();
        }
      }

      this._reconCanvas = c;
      return c;
    },

    _drawCornerTag: function (ctx, text, x, y, alignRight = false) {
      ctx.save();
      ctx.font = '11px "Microsoft YaHei", sans-serif';
      const padX = 7;
      const tw = ctx.measureText(text).width;
      const bw = tw + padX * 2;
      const bh = 20;
      const rx = alignRight ? x - bw : x;
      ctx.fillStyle = "rgba(15, 23, 42, 0.65)";
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(rx, y, bw, bh, 4);
      else ctx.rect(rx, y, bw, bh);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(text, rx + padX, y + bh / 2);
      ctx.restore();
    },

    _drawPreview: function (img, res) {
      const canvas = document.getElementById("img-ocr-preview-canvas");
      const hint = document.getElementById("img-ocr-empty-hint");
      if (!canvas || !img) return;
      if (hint) hint.classList.add("hidden");
      canvas.classList.remove("hidden");
      canvas.style.width = "";
      canvas.style.height = "";
      canvas.style.cursor = res && this._viewMode === "split" ? "ew-resize" : "";

      const W = res ? res.width : (img.naturalWidth || img.width);
      const H = res ? res.height : (img.naturalHeight || img.height);

      // Side-by-side comparison mode (原图 | 识别还原)
      if (res && this._viewMode === "side") {
        const recon = this._reconCanvas || this._buildReconstructedCanvas(res);
        const gap = Math.max(12, Math.round(W * 0.025));
        const labelH = Math.max(24, Math.round(Math.min(W, H) * 0.055));
        canvas.width = W * 2 + gap;
        canvas.height = H + labelH;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#f1f5f9";
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        // Top labels
        ctx.fillStyle = "#475569";
        ctx.font = `600 ${Math.max(12, Math.min(16, Math.round(labelH * 0.52)))}px "Microsoft YaHei", sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("原图", W / 2, labelH / 2);
        ctx.fillText("识别还原预览", W + gap + W / 2, labelH / 2);

        // Left: original
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, labelH, W, H);
        ctx.drawImage(img, 0, labelH, W, H);
        ctx.strokeStyle = "#cbd5e1";
        ctx.lineWidth = 1;
        ctx.strokeRect(0.5, labelH + 0.5, W - 1, H - 1);

        // Right: reconstructed
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(W + gap, labelH, W, H);
        if (recon) ctx.drawImage(recon, W + gap, labelH, W, H);
        ctx.strokeRect(W + gap + 0.5, labelH + 0.5, W - 1, H - 1);
        return;
      }

      // Split curtain comparison mode (interactive wipe)
      if (res && this._viewMode === "split") {
        const recon = this._reconCanvas || this._buildReconstructedCanvas(res);
        canvas.width = W;
        canvas.height = H;
        const ctx = canvas.getContext("2d");
        const splitX = Math.round(W * this._splitRatio);

        // Left side: original image
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, splitX, H);
        ctx.clip();
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, W, H);
        ctx.drawImage(img, 0, 0, W, H);
        ctx.restore();

        // Right side: reconstructed preview
        ctx.save();
        ctx.beginPath();
        ctx.rect(splitX, 0, W - splitX, H);
        ctx.clip();
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, W, H);
        if (recon) ctx.drawImage(recon, 0, 0, W, H);
        ctx.restore();

        // Corner tags
        if (splitX > 56) this._drawCornerTag(ctx, "原图", 10, 10, false);
        if (W - splitX > 76) this._drawCornerTag(ctx, "识别还原", W - 10, 10, true);

        // Vertical divider & circular drag handle
        const lw = Math.max(2, Math.round(Math.max(W, H) / 400));
        const hr = Math.max(12, Math.round(Math.min(W, H) * 0.03));
        ctx.save();
        ctx.strokeStyle = "#2563eb";
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.moveTo(splitX, 0);
        ctx.lineTo(splitX, H);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(splitX, H / 2, hr, 0, Math.PI * 2);
        ctx.fillStyle = "#2563eb";
        ctx.fill();
        ctx.lineWidth = Math.max(1.5, lw * 0.9);
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();

        // Left/right arrows inside handle
        const a = hr * 0.38;
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.moveTo(splitX - a * 1.45, H / 2);
        ctx.lineTo(splitX - a * 0.45, H / 2 - a * 0.85);
        ctx.lineTo(splitX - a * 0.45, H / 2 + a * 0.85);
        ctx.closePath();
        ctx.fill();

        ctx.beginPath();
        ctx.moveTo(splitX + a * 1.45, H / 2);
        ctx.lineTo(splitX + a * 0.45, H / 2 - a * 0.85);
        ctx.lineTo(splitX + a * 0.45, H / 2 + a * 0.85);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        return;
      }

      // Default: Annotated overlay mode
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, W, H);
      ctx.drawImage(img, 0, 0, W, H);

      if (!res) return;

      const lw = Math.max(1.5, Math.round(Math.max(W, H) / 400));

      // 1. Tables (green)
      ctx.save();
      for (const tbl of res.tables || []) {
        ctx.strokeStyle = "rgba(16, 185, 129, 0.95)";
        ctx.fillStyle = "rgba(16, 185, 129, 0.08)";
        ctx.lineWidth = lw * 1.4;
        ctx.fillRect(tbl.x, tbl.y, tbl.w, tbl.h);
        ctx.strokeRect(tbl.x, tbl.y, tbl.w, tbl.h);
        ctx.lineWidth = lw * 0.9;
        for (let r = 0; r < tbl.rows; r++) {
          for (let c = 0; c < tbl.cols; c++) {
            const cell = tbl.cells[r][c];
            if (cell.hidden) continue;
            ctx.strokeRect(cell.x1, cell.y1, cell.x2 - cell.x1, cell.y2 - cell.y1);
          }
        }
      }
      ctx.restore();

      // 2. Standalone rects (filled color blocks & stroked frames) & lines (amber)
      ctx.save();
      ctx.strokeStyle = "rgba(245, 158, 11, 0.95)";
      ctx.lineWidth = lw * 1.4;
      for (const r of res.rects || []) {
        if (r.isFilled) {
          ctx.fillStyle = "rgba(245, 158, 11, 0.14)";
          ctx.setLineDash([6, 4]);
          ctx.fillRect(r.x, r.y, r.w, r.h);
          ctx.strokeRect(r.x, r.y, r.w, r.h);
          ctx.setLineDash([]);
        } else {
          ctx.strokeRect(r.x, r.y, r.w, r.h);
        }
      }
      for (const l of res.lines || []) {
        ctx.beginPath();
        ctx.moveTo(l.x1, l.y1);
        ctx.lineTo(l.x2, l.y2);
        ctx.stroke();
      }
      ctx.restore();

      // 3. Standalone texts (blue) & merged paragraphs (cyan dashed + tag)
      ctx.save();
      for (const t of res.texts || []) {
        if (t.isParagraph) {
          ctx.strokeStyle = "rgba(8, 145, 178, 0.95)";
          ctx.fillStyle = "rgba(8, 145, 178, 0.10)";
          ctx.lineWidth = lw * 1.4;
          ctx.setLineDash([7, 4]);
          ctx.fillRect(t.x1, t.y1, t.w, t.h);
          ctx.strokeRect(t.x1, t.y1, t.w, t.h);
          ctx.setLineDash([]);
          const tagH = Math.max(14, Math.min(20, Math.round(Math.max(W, H) * 0.024)));
          const tagW = tagH * 2.2;
          ctx.fillStyle = "rgba(8, 145, 178, 0.92)";
          ctx.fillRect(t.x1, Math.max(0, t.y1 - tagH), tagW, tagH);
          ctx.fillStyle = "#ffffff";
          ctx.font = `600 ${Math.round(tagH * 0.65)}px sans-serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("段落", t.x1 + tagW / 2, Math.max(0, t.y1 - tagH) + tagH / 2);
        } else {
          ctx.strokeStyle = "rgba(37, 99, 235, 0.9)";
          ctx.fillStyle = "rgba(37, 99, 235, 0.08)";
          ctx.lineWidth = lw;
          ctx.fillRect(t.x1, t.y1, t.w, t.h);
          ctx.strokeRect(t.x1, t.y1, t.w, t.h);
        }
      }
      ctx.restore();

      // 4. Barcodes / QR codes (purple; dashed border for visual placeholders)
      ctx.save();
      ctx.strokeStyle = "rgba(147, 51, 234, 0.95)";
      ctx.fillStyle = "rgba(147, 51, 234, 0.12)";
      ctx.lineWidth = lw * 1.4;
      for (const b of res.barcodes || []) {
        ctx.setLineDash(b.isPlaceholder ? [6, 4] : []);
        ctx.fillRect(b.x1, b.y1, b.w, b.h);
        ctx.strokeRect(b.x1, b.y1, b.w, b.h);
      }
      ctx.setLineDash([]);
      ctx.restore();

      // 5. Selected element(s) highlight + direct clickable delete (X) badge for single selection
      this._deleteBadgeRect = null;
      const selItems = (this._selectedItems && this._selectedItems.length)
        ? this._selectedItems
        : (this._selectedItem ? [this._selectedItem] : []);
      for (const sel of selItems) {
        const b = this._getItemBounds(sel);
        if (!b) continue;
        const pad = Math.max(3, lw * 2);
        const rx = Math.max(1, b.x1 - pad);
        const ry = Math.max(1, b.y1 - pad);
        const rw = Math.max(8, b.x2 - b.x1 + pad * 2);
        const rh = Math.max(8, b.y2 - b.y1 + pad * 2);

        ctx.save();
        const isMulti = selItems.length > 1;
        ctx.strokeStyle = isMulti ? "#2563eb" : "#dc2626";
        ctx.fillStyle = isMulti ? "rgba(37, 99, 235, 0.16)" : "rgba(220, 38, 38, 0.12)";
        ctx.lineWidth = Math.max(2, lw * 1.6);
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeRect(rx, ry, rw, rh);

        if (!isMulti) {
          const br = Math.max(9, Math.min(14, Math.round(Math.max(W, H) * 0.016)));
          const cx = Math.min(W - br - 2, rx + rw);
          const cy = Math.max(br + 2, ry);
          this._deleteBadgeRect = { cx, cy, r: br };

          ctx.beginPath();
          ctx.arc(cx, cy, br, 0, Math.PI * 2);
          ctx.fillStyle = "#dc2626";
          ctx.fill();
          ctx.lineWidth = Math.max(1.5, br * 0.18);
          ctx.strokeStyle = "#ffffff";
          ctx.stroke();

          const d = br * 0.42;
          ctx.beginPath();
          ctx.moveTo(cx - d, cy - d);
          ctx.lineTo(cx + d, cy + d);
          ctx.moveTo(cx + d, cy - d);
          ctx.lineTo(cx - d, cy + d);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 6. Active marquee drag box
      if (this._marqueeDrag && this._marqueeDrag.moved) {
        const mx = Math.min(this._marqueeDrag.startX, this._marqueeDrag.curX);
        const my = Math.min(this._marqueeDrag.startY, this._marqueeDrag.curY);
        const mw = Math.abs(this._marqueeDrag.curX - this._marqueeDrag.startX);
        const mh = Math.abs(this._marqueeDrag.curY - this._marqueeDrag.startY);
        ctx.save();
        ctx.fillStyle = "rgba(37, 99, 235, 0.12)";
        ctx.strokeStyle = "rgba(37, 99, 235, 0.9)";
        ctx.lineWidth = Math.max(1.5, lw);
        ctx.setLineDash([6, 4]);
        ctx.fillRect(mx, my, mw, mh);
        ctx.strokeRect(mx, my, mw, mh);
        ctx.restore();
      }
    },

    _setProgress: function (text, pct, visible = true) {
      const wrap = document.getElementById("img-ocr-progress-wrap");
      const status = document.getElementById("img-ocr-status");
      const pctEl = document.getElementById("img-ocr-pct");
      const bar = document.getElementById("img-ocr-progress-bar");
      if (wrap) wrap.classList.toggle("hidden", !visible);
      if (status) status.textContent = text || "";
      const clamped = Math.max(0, Math.min(100, Math.round(pct || 0)));
      if (pctEl) pctEl.textContent = `${clamped}%`;
      if (bar) bar.style.width = `${clamped}%`;
    },

    handlePrimaryAction: function () {
      if (this._isRunning || this._cropMode) return;
      if (this._lastResult) {
        return this.applyToNewLabel();
      }
      if (this._imgEl) {
        return this.runRecognize();
      }
    },

    runRecognize: async function () {
      if (!this._imgEl || this._isRunning || this._cropMode) return;
      if (!window.LabelOcrEngine) {
        toast.error("识别引擎脚本未加载");
        return;
      }

      this._cancelWorkerIdleRelease();
      this._isRunning = true;
      this._syncActionButtons();
      this._setProgress("正在准备识别...", 2, true);

      try {
        await this._initGpuOption();
        const opts = {
          text: !!document.getElementById("img-ocr-opt-text")?.checked,
          barcode: !!document.getElementById("img-ocr-opt-barcode")?.checked,
          table: !!document.getElementById("img-ocr-opt-table")?.checked,
          useGpu: !!document.getElementById("img-ocr-opt-gpu")?.checked,
        };
        let res;
        let workerGpuSupport = null;
        if (this._supportsOcrWorker()) {
          const payload = await this._recognizeViaWorker(this._imgEl, opts, (msg, pct) => {
            this._setProgress(msg, pct, true);
          });
          res = payload.result;
          workerGpuSupport = payload.gpuSupport || null;
        } else {
          res = await window.LabelOcrEngine.recognize(this._imgEl, opts, (msg, pct) => {
            this._setProgress(msg, pct, true);
          });
        }
        if (opts.useGpu && res && res.provider === "wasm") {
          if (workerGpuSupport) {
            this._gpuSupportInfo = workerGpuSupport;
            await this._initGpuOption(false);
          } else {
            await this._initGpuOption(true);
          }
        }
        this._lastResult = res;
        this._selectedItem = null;
        this._selectedItems = [];
        this._marqueeDrag = null;
        this._deleteBadgeRect = null;
        this._buildReconstructedCanvas(res);
        this._splitRatio = 0.5;
        this._drawPreview(this._imgEl, res);
        this._updateSummaryText(res);
        toast.success("识别完成，点击「生成标签」进入编辑");
      } catch (err) {
        console.error("[imgOcr] recognize error:", err);
        this._setProgress("识别失败", 0, false);
        toast.error("图片识别失败：" + ((err && err.message) || err), { duration: 5000 });
      } finally {
        this._isRunning = false;
        this._syncActionButtons();
      }
    },

    applyToNewLabel: async function () {
      const res = this._lastResult;
      if (!res) return;

      const name = (document.getElementById("img-ocr-name")?.value || "").trim() || `识别标签 ${editor.label._untitledCounter++}`;
      const widthMm = Math.max(10, parseFloat(document.getElementById("img-ocr-width")?.value) || 100);
      const heightMm = Math.max(10, parseFloat(document.getElementById("img-ocr-height")?.value) || 60);
      const keepBg = !!document.getElementById("img-ocr-opt-bg")?.checked;
      const bgDataUrl = keepBg ? this._imgToDataUrl(this._imgEl) : null;

      const activePrinter = (editor.print && editor.print.getActivePrinterName) ? editor.print.getActivePrinterName() : "";
      const newTab = {
        id: "tab_" + Date.now(),
        name: name,
        widthMm: widthMm,
        heightMm: heightMm,
        labelShape: "rect",
        paper: {
          matchLabel: true,
          preset: "match",
          width: widthMm,
          height: heightMm,
          landscape: false,
          marginTop: 0,
          marginBottom: 0,
          marginLeft: 0,
          marginRight: 0,
          gapX: 0,
          gapY: 0,
        },
        variables: [],
        dataRows: [],
        headers: [],
        fabricJSON: null,
        viewZoom: 1,
        viewPanX: 0,
        viewPanY: 0,
        printOffsetX: 0,
        printOffsetY: 0,
        printCopies: 1,
        printShowBorder: false,
        printMode: "all",
        printRange: "",
        printColumns: 1,
        printColumnGap: 2,
        printRotation: 0,
        printExcludedPages: [],
        printerSettings: activePrinter
          ? Object.assign({}, (editor.print && editor.print._loadPrinterPrefs ? editor.print._loadPrinterPrefs() : {}), {
              printerName: activePrinter,
              paperPreset: "",
              language: "AUTO",
            })
          : null,
        canvasPreviewIndex: 0,
        excelData: {
          workbook: null,
          sheetNames: [],
          currentSheet: "",
          sheetCache: {},
          allHeaders: {},
          firstRowAsHeader: true,
        },
        history: { undo: [], redo: [] },
      };

      editor.label.list.push(newTab);
      document.getElementById("img-ocr-modal")?.classList.add("hidden");
      this.resetState();
      this._scheduleWorkerIdleRelease();
      editor.label.switchTab(newTab.id);

      // Wait a tick for canvas reset to finish
      await new Promise((r) => setTimeout(r, 60));

      const canvasW = editor.utils.mmToPx(widthMm);
      const canvasH = editor.utils.mmToPx(heightMm);
      const sx = canvasW / Math.max(1, res.width);
      const sy = canvasH / Math.max(1, res.height);
      const sAvg = (sx + sy) / 2;

      editor.history.isProcessing = true;
      try {
        // Optional semi-transparent original image as reference background
        if (keepBg && bgDataUrl) {
          await new Promise((resolve) => {
            fabric.Image.fromURL(bgDataUrl, (bgImg) => {
              if (bgImg) {
                editor.canvas.setBackgroundImage(
                  bgImg,
                  () => {
                    editor.background.syncUI();
                    resolve();
                  },
                  {
                    originX: "left",
                    originY: "top",
                    scaleX: canvasW / Math.max(1, bgImg.width),
                    scaleY: canvasH / Math.max(1, bgImg.height),
                    opacity: 0.28,
                  }
                );
              } else {
                resolve();
              }
            });
          });
        }

        // 1. Standalone Rects (filled background color blocks & stroked frames)
        for (const r of res.rects || []) {
          const isFilled = !!(r.isFilled || (r.fill && r.fill !== "transparent"));
          editor.canvas.add(
            new fabric.Rect({
              left: r.x * sx,
              top: r.y * sy,
              width: Math.max(4, r.w * sx),
              height: Math.max(4, r.h * sy),
              fill: isFilled ? (r.fill || "#000000") : "transparent",
              stroke: isFilled
                ? (r.stroke && r.stroke !== "transparent" ? r.stroke : "transparent")
                : (r.stroke || "#000000"),
              strokeWidth: isFilled
                ? (r.stroke && r.stroke !== "transparent" && r.strokeWidth ? Math.max(1, Math.min(3, r.strokeWidth * sAvg)) : 0)
                : Math.max(1, Math.min(3, (r.strokeWidth || 1.5) * sAvg)),
              strokeUniform: true,
            })
          );
        }

        // 2. Standalone Lines
        for (const l of res.lines || []) {
          editor.canvas.add(
            new fabric.Line([l.x1 * sx, l.y1 * sy, l.x2 * sx, l.y2 * sy], {
              stroke: "#000000",
              strokeWidth: Math.max(1, Math.min(3, l.strokeWidth * sAvg)),
              strokeUniform: true,
            })
          );
        }

        // 3. Bordered Tables (mapped directly to native editor.table schema)
        for (const tbl of res.tables || []) {
          const colWidths = tbl.colWidths.map((w) => Math.max(14, Math.round(w * sx * 10) / 10));
          const rowHeights = tbl.rowHeights.map((h) => Math.max(14, Math.round(h * sy * 10) / 10));
          const tableData = {
            rows: tbl.rows,
            cols: tbl.cols,
            left: tbl.x * sx,
            top: tbl.y * sy,
            angle: 0,
            colWidths: colWidths,
            rowHeights: rowHeights,
            data: [],
            selectedCells: [],
          };

          const strokeW = Math.max(1, Math.min(2.5, Math.round(tbl.strokeWidth * sAvg * 10) / 10));
          for (let r = 0; r < tbl.rows; r++) {
            const rowArr = [];
            for (let c = 0; c < tbl.cols; c++) {
              const srcCell = tbl.cells[r][c];
              const cell = editor.table._makeCell(r, c);
              cell.rowspan = srcCell.rowspan || 1;
              cell.colspan = srcCell.colspan || 1;
              cell.hidden = !!srcCell.hidden;
              cell.stroke = "#000000";
              cell.strokeWidth = strokeW;
              cell.fill = srcCell.fill || "transparent";
              cell.textFill = srcCell.textFill || "#000000";
              cell.fontFamily = "SimHei";
              if (!cell.hidden && srcCell.text) {
                cell.text = srcCell.text;
                const estFont = Math.max(8, Math.min(36, Math.round((srcCell.avgTextH || 16) * sy * 0.72)));
                cell.fontSize = estFont;
                cell.fontWeight = "normal";
                cell.textAlign = srcCell.textAlign || "center";
                cell.smartConfig = { segments: [{ type: "fixed", value: srcCell.text }] };
              }
              rowArr.push(cell);
            }
            tableData.data.push(rowArr);
          }
          editor.table.renderGroupMode(tableData);
        }

        // 4. Standalone Texts & Merged Paragraphs
        for (const t of res.texts || []) {
          if (t.isParagraph) {
            const baseLineH = t.lineH || t.h;
            const estFont = Math.max(8, Math.min(72, Math.round(baseLineH * sy * 0.78)));
            const aspectAdj = sy > 0 ? sx / sy : 1;
            let adaptedCharSpacing = typeof t.charSpacing === "number" ? t.charSpacing : 0;
            if (Math.abs(aspectAdj - 1) > 0.03) {
              adaptedCharSpacing = Math.max(-80, Math.min(450, Math.round(adaptedCharSpacing * aspectAdj + (aspectAdj - 1) * 1000)));
            }
            const paraObj = new fabric.Textbox(t.text, {
              left: t.x1 * sx,
              top: t.y1 * sy,
              width: Math.max(24, t.w * sx + estFont * 0.35),
              fontSize: estFont,
              fontWeight: "normal",
              fontFamily: "SimHei",
              lineHeight: t.lineHeightRatio || 1.25,
              charSpacing: adaptedCharSpacing,
              splitByGrapheme: true,
              editable: false,
              fill: t.color || "#000000",
              smartConfig: { segments: [{ type: "fixed", value: t.text }] },
            });
            editor.canvas.add(paraObj);
          } else {
            const estFont = Math.max(8, Math.min(72, Math.round(t.h * sy * 0.78)));
            const textObj = new fabric.Text(t.text, {
              left: t.x1 * sx,
              top: t.y1 * sy,
              fontSize: estFont,
              fontWeight: "normal",
              fontFamily: "SimHei",
              fill: t.color || "#000000",
              smartConfig: { segments: [{ type: "fixed", value: t.text }] },
            });
            editor.canvas.add(textObj);
          }
        }

        // 5. Barcodes & QR Codes
        for (const bc of res.barcodes || []) {
          const targetW = Math.max(16, bc.w * sx);
          const targetH = Math.max(16, bc.h * sy);
          if (bc.kind === "qrcode") {
            const cfg = { codeType: bc.codeType || "qrcode", ecLevel: "M", darkColor: "#000000" };
            const group = await editor.utils.renderCodeVectorAsync(bc.text, cfg);
            if (group) {
              const side = Math.max(targetW, targetH);
              const sc = side / Math.max(1, group.width);
              group.set({
                left: bc.x1 * sx,
                top: bc.y1 * sy,
                scaleX: sc,
                scaleY: sc,
                customType: "qrcode",
                qrcodeConfig: cfg,
                lockUniScaling: true,
                smartConfig: { segments: [{ type: "fixed", value: bc.text }] },
              });
              group.setControlsVisibility({ mt: false, mb: false, ml: false, mr: false });
              editor.canvas.add(group);
            }
          } else {
            const fmt = bc.format || "code128";
            const isNotched = editor.utils.isNotchedBarcode(fmt);
            const cfg = {
              format: fmt,
              lineColor: "#000000",
              bgColor: "transparent",
              barHeight: 30,
              showText: bc.hasHumanText !== false,
              fontFamily: "SimHei",
              fontSize: isNotched ? 10 : 16,
              textPosition: "bottom",
              textAlign: "center",
              textGap: 2,
            };
            const probeGroup = await editor.utils.renderBarcodeVectorAsync(bc.text, cfg, 1);
            if (probeGroup) {
              const scX = targetW / Math.max(1, probeGroup.width);
              const scY = targetH / Math.max(1, probeGroup.height);
              cfg.barHeight = Math.max(10, Math.round(cfg.barHeight * scY));
              if (!isNotched) {
                cfg.fontSize = Math.max(6, Math.round(cfg.fontSize * scX));
              }
              const group = (await editor.utils.renderBarcodeVectorAsync(bc.text, cfg, scX)) || probeGroup;
              group.set({
                left: bc.x1 * sx,
                top: bc.y1 * sy,
                scaleX: scX,
                scaleY: scX,
                angle: bc.angle || 0,
                customType: "barcode",
                barcodeConfig: cfg,
                smartConfig: { segments: [{ type: "fixed", value: bc.text }] },
                lastScaleX: scX,
                lastScaleY: scX,
              });
              editor.canvas.add(group);
            }
          }
        }

        editor.canvas.requestRenderAll();
        editor.actions.zoomToFit();
      } finally {
        editor.history.isProcessing = false;
        if (editor.history) editor.history.saveState();
      }
      toast.success(`已生成可编辑标签「${name}」`);
    },
  },

};
