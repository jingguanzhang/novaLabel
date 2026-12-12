(function (global) {
  "use strict";

  const IS_WORKER = typeof importScripts === "function" && typeof document === "undefined";
  const WEIGHT_BASE = global.__OCR_WEIGHT_BASE || (IS_WORKER ? "../weight" : "./weight");
  const RUNTIME_BASE = `${WEIGHT_BASE}/runtime`;

  function createCanvas(w, h) {
    const cw = Math.max(1, Math.round(w || 1));
    const ch = Math.max(1, Math.round(h || 1));
    if (IS_WORKER && typeof OffscreenCanvas !== "undefined") {
      return new OffscreenCanvas(cw, ch);
    }
    const c = document.createElement("canvas");
    c.width = cw;
    c.height = ch;
    return c;
  }

  function resolveBaseUrl(relPath) {
    try {
      if (global.location && global.location.href) {
        return new URL(relPath.endsWith("/") ? relPath : relPath + "/", global.location.href).href;
      }
    } catch (_) {}
    return relPath.endsWith("/") ? relPath : relPath + "/";
  }

  const IDLE_RELEASE_MS = 5 * 60 * 1000;

  const state = {
    ortLoaded: false,
    hasWebGpuRuntime: null,
    gpuSupportPromise: null,
    gpuSupport: null,
    gpuRuntimeFailed: false,
    activeProvider: null,
    zxingLoaded: false,
    detSession: null,
    recSession: null,
    dict: null,
    initPromise: null,
    initProvider: null,
    idleTimer: null,
  };

  function releaseCanvas(c) {
    if (!c) return;
    try {
      c.width = 0;
      c.height = 0;
    } catch (_) {}
  }

  function disposeTensor(t) {
    if (t && typeof t.dispose === "function") {
      try {
        t.dispose();
      } catch (_) {}
    }
  }

  function disposeOutMap(outMap) {
    if (!outMap || typeof outMap !== "object") return;
    for (const k of Object.keys(outMap)) {
      disposeTensor(outMap[k]);
    }
  }

  function clearIdleTimer() {
    if (state.idleTimer) {
      clearTimeout(state.idleTimer);
      state.idleTimer = null;
    }
  }

  function scheduleIdleRelease() {
    if (IS_WORKER) return; // Worker lifetime is controlled directly by main-thread worker.terminate()
    clearIdleTimer();
    if (typeof setTimeout === "function") {
      state.idleTimer = setTimeout(() => {
        state.idleTimer = null;
        releaseSessions();
      }, IDLE_RELEASE_MS);
    }
  }

  async function releaseOcrSessionsOnly() {
    const det = state.detSession;
    const rec = state.recSession;
    state.detSession = null;
    state.recSession = null;
    state.activeProvider = null;
    state.initPromise = null;
    state.initProvider = null;
    try {
      if (det && typeof det.release === "function") await det.release();
    } catch (_) {}
    try {
      if (rec && typeof rec.release === "function") await rec.release();
    } catch (_) {}
  }

  async function releaseSessions() {
    clearIdleTimer();
    await releaseOcrSessionsOnly();
    try {
      if (global.ZXingWASM && typeof global.ZXingWASM.purgeZXingModule === "function") {
        global.ZXingWASM.purgeZXingModule();
        state.zxingLoaded = false;
      }
    } catch (_) {}
  }

  function loadScriptOnce(src, checkGlobal) {
    if (checkGlobal && checkGlobal()) return Promise.resolve();
    if (IS_WORKER) {
      return new Promise((resolve, reject) => {
        try {
          importScripts(src);
          resolve();
        } catch (err) {
          reject(new Error(`无法加载运行时脚本: ${src}（${(err && err.message) || err}）`));
        }
      });
    }
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[data-ocr-src="${src}"]`);
      if (existing) {
        if (checkGlobal && checkGlobal()) return resolve();
        existing.addEventListener("load", () => resolve(), { once: true });
        existing.addEventListener("error", () => reject(new Error(`加载脚本失败: ${src}`)), { once: true });
        return;
      }
      const s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.setAttribute("data-ocr-src", src);
      s.onload = () => resolve();
      s.onerror = () => reject(new Error(`无法加载运行时脚本: ${src}（请确认 EXE 同级存在 weight/runtime 目录）`));
      document.head.appendChild(s);
    });
  }

  async function fetchBinary(url, label, onProgress) {
    const resp = await fetch(url);
    if (!resp.ok) {
      throw new Error(`找不到 ${label} (${url} -> HTTP ${resp.status})，请确认 EXE 同级存在 weight 目录及对应模型文件`);
    }
    if (!resp.body || !onProgress) {
      return new Uint8Array(await resp.arrayBuffer());
    }
    const total = parseInt(resp.headers.get("content-length") || "0", 10) || 0;
    const reader = resp.body.getReader();
    const chunks = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      if (total > 0) {
        onProgress(received / total);
      }
    }
    const merged = new Uint8Array(received);
    let offset = 0;
    for (let i = 0; i < chunks.length; i++) {
      merged.set(chunks[i], offset);
      offset += chunks[i].length;
      chunks[i] = null;
    }
    chunks.length = 0;
    return merged;
  }

  async function ensureZxingReady() {
    if (state.zxingLoaded && global.ZXingWASM) return global.ZXingWASM;
    await loadScriptOnce(`${RUNTIME_BASE}/zxing-reader.js`, () => !!global.ZXingWASM);
    if (!global.ZXingWASM) throw new Error("ZXing WASM 模块加载失败");
    if (typeof global.ZXingWASM.prepareZXingModule === "function") {
      const runtimeUrl = resolveBaseUrl(RUNTIME_BASE);
      global.ZXingWASM.prepareZXingModule({
        overrides: {
          locateFile: (path) => {
            if (path.endsWith(".wasm")) return `${runtimeUrl}zxing_reader.wasm`;
            return `${runtimeUrl}${path}`;
          },
        },
      });
    }
    state.zxingLoaded = true;
    return global.ZXingWASM;
  }

  async function detectGpuSupport() {
    if (state.gpuRuntimeFailed) {
      state.gpuSupport = { supported: false, provider: "wasm", reason: "GPU 推理初始化失败，已自动回退 CPU" };
      return state.gpuSupport;
    }
    if (state.gpuSupport) return state.gpuSupport;
    if (state.gpuSupportPromise) return state.gpuSupportPromise;

    state.gpuSupportPromise = (async () => {
      if (typeof navigator === "undefined" || !navigator.gpu || typeof navigator.gpu.requestAdapter !== "function") {
        state.gpuSupport = { supported: false, provider: "wasm", reason: "当前环境不支持 GPU" };
        return state.gpuSupport;
      }
      try {
        let adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
        if (!adapter) {
          adapter = await navigator.gpu.requestAdapter();
        }
        if (!adapter) {
          state.gpuSupport = { supported: false, provider: "wasm", reason: "未检测到可用 GPU 适配器" };
          return state.gpuSupport;
        }
        if (adapter.isFallbackAdapter) {
          state.gpuSupport = { supported: false, provider: "wasm", reason: "仅检测到软件渲染器，自动使用 CPU" };
          return state.gpuSupport;
        }
        const device = await adapter.requestDevice();
        if (!device) {
          state.gpuSupport = { supported: false, provider: "wasm", reason: "无法创建 GPU 设备" };
          return state.gpuSupport;
        }
        try {
          if (typeof device.destroy === "function") device.destroy();
        } catch (_) {}
        state.gpuSupport = { supported: true, provider: "webgpu", reason: "支持 GPU 硬件加速" };
        return state.gpuSupport;
      } catch (err) {
        state.gpuSupport = {
          supported: false,
          provider: "wasm",
          reason: (err && err.message) ? err.message : "GPU 检测失败",
        };
        return state.gpuSupport;
      }
    })();

    return state.gpuSupportPromise;
  }

  async function loadOrtRuntime() {
    if (global.ort) {
      if (state.hasWebGpuRuntime === null) {
        state.hasWebGpuRuntime = !IS_WORKER && !!document.querySelector(`script[data-ocr-src="${RUNTIME_BASE}/ort.webgpu.min.js"]`);
      }
      return global.ort;
    }
    try {
      await loadScriptOnce(`${RUNTIME_BASE}/ort.webgpu.min.js`, () => !!global.ort);
      if (global.ort) {
        state.hasWebGpuRuntime = true;
        return global.ort;
      }
    } catch (err) {
      console.warn("[LabelOcrEngine] ort.webgpu.min.js unavailable, falling back to ort.wasm.min.js:", err);
    }
    await loadScriptOnce(`${RUNTIME_BASE}/ort.wasm.min.js`, () => !!global.ort);
    if (!global.ort) throw new Error("ONNX Runtime Web 加载失败");
    state.hasWebGpuRuntime = false;
    return global.ort;
  }

  async function ensureOcrReady(onProgress, options = {}) {
    let wantGpu = false;
    if (options.useGpu === false) {
      wantGpu = false;
    } else {
      const gpuInfo = await detectGpuSupport();
      wantGpu = !!(gpuInfo && gpuInfo.supported && !state.gpuRuntimeFailed);
    }
    const desiredProvider = wantGpu ? "webgpu" : "wasm";

    if (state.detSession && state.recSession && state.dict) {
      if (state.activeProvider === desiredProvider || (!wantGpu && state.activeProvider === "wasm")) {
        return state.activeProvider;
      }
      await releaseOcrSessionsOnly();
    }
    if (state.initPromise) {
      if (state.initProvider === desiredProvider) {
        return state.initPromise;
      }
      try {
        await state.initPromise;
      } catch (_) {}
      if (state.activeProvider === desiredProvider) {
        return state.activeProvider;
      }
      await releaseOcrSessionsOnly();
    }

    state.initProvider = desiredProvider;
    state.initPromise = (async () => {
      try {
        if (onProgress) {
          onProgress(wantGpu ? "正在加载 ONNX Runtime (GPU)..." : "正在加载 ONNX Runtime (CPU)...", 5);
        }
        const ort = await loadOrtRuntime();
        ort.env.wasm.numThreads = 1;
        ort.env.wasm.wasmPaths = resolveBaseUrl(RUNTIME_BASE);
        state.ortLoaded = true;

        let effectiveGpu = wantGpu && state.hasWebGpuRuntime !== false;
        let detProvider = "wasm";
        let recProvider = "wasm";

        if (!state.dict) {
          if (onProgress) onProgress("正在加载 PP-OCRv6 字典...", 10);
          const dictResp = await fetch(`${WEIGHT_BASE}/ppocrv6_dict.txt`);
          if (!dictResp.ok) throw new Error("找不到字典文件 weight/ppocrv6_dict.txt");
          const rawDict = (await dictResp.text()).replace(/\r\n/g, "\n");
          const lines = rawDict.split("\n");
          if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
          state.dict = ["", ...lines, " "];
        }

        const createSession = async (bytes, modelLabel) => {
          if (effectiveGpu) {
            try {
              const session = await ort.InferenceSession.create(bytes, { executionProviders: ["webgpu"] });
              return { session, provider: "webgpu" };
            } catch (err) {
              console.warn(`[LabelOcrEngine] ${modelLabel} WebGPU 初始化失败，自动回退 WASM:`, err);
              effectiveGpu = false;
              state.gpuRuntimeFailed = true;
              state.gpuSupport = { supported: false, provider: "wasm", reason: "GPU 初始化失败，已自动回退 CPU" };
            }
          }
          const session = await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] });
          return { session, provider: "wasm" };
        };

        if (!state.detSession) {
          if (onProgress) onProgress("首次加载文本检测模型 det.onnx (约 62MB)...", 15);
          let detBytes = await fetchBinary(`${WEIGHT_BASE}/det.onnx`, "det.onnx", (p) => {
            if (onProgress) onProgress(`读取 det.onnx (${Math.round(p * 100)}%)...`, 15 + Math.round(p * 15));
          });
          if (onProgress) onProgress(`正在初始化 det.onnx 会话 (${effectiveGpu ? "GPU" : "CPU"})...`, 32);
          const detRes = await createSession(detBytes, "det.onnx");
          state.detSession = detRes.session;
          detProvider = detRes.provider;
          detBytes = null;
        }

        if (!state.recSession) {
          if (onProgress) onProgress("首次加载文字识别模型 rec.onnx (约 76MB)...", 36);
          let recBytes = await fetchBinary(`${WEIGHT_BASE}/rec.onnx`, "rec.onnx", (p) => {
            if (onProgress) onProgress(`读取 rec.onnx (${Math.round(p * 100)}%)...`, 36 + Math.round(p * 18));
          });
          if (onProgress) onProgress(`正在初始化 rec.onnx 会话 (${effectiveGpu ? "GPU" : "CPU"})...`, 56);
          const recRes = await createSession(recBytes, "rec.onnx");
          state.recSession = recRes.session;
          recProvider = recRes.provider;
          recBytes = null;
        }

        state.activeProvider = (detProvider === "webgpu" && recProvider === "webgpu") ? "webgpu" : "wasm";
        return state.activeProvider;
      } catch (err) {
        state.initPromise = null;
        state.initProvider = null;
        throw err;
      }
    })();

    return state.initPromise;
  }

  // =========================================================================
  // Stage 1: Barcode & QR Detection via zxing-wasm
  // =========================================================================
  function mapZxingFormat(fmt) {
    const f = String(fmt || "").toLowerCase().replace(/[\s_-]/g, "");
    if (f === "qrcode" || f === "microqrcode" || f === "rmqrcode") return { kind: "qrcode", codeType: "qrcode" };
    if (f === "datamatrix") return { kind: "qrcode", codeType: "datamatrix" };
    if (f === "pdf417") return { kind: "qrcode", codeType: "pdf417" };
    if (f === "aztec") return { kind: "qrcode", codeType: "aztec" };
    if (f === "ean13") return { kind: "barcode", format: "ean13" };
    if (f === "ean8") return { kind: "barcode", format: "ean8" };
    if (f === "upca") return { kind: "barcode", format: "upca" };
    if (f === "upce") return { kind: "barcode", format: "upce" };
    if (f === "code39") return { kind: "barcode", format: "code39" };
    if (f === "code93") return { kind: "barcode", format: "code93" };
    if (f === "itf") return { kind: "barcode", format: "interleaved2of5" };
    if (f === "codabar") return { kind: "barcode", format: "codabar" };
    return { kind: "barcode", format: "code128" };
  }

  async function detectBarcodes(imageData) {
    try {
      const zxing = await ensureZxingReady();
      const rawResults = await zxing.readBarcodes(imageData, {
        tryHarder: true,
        tryRotate: true,
        tryInvert: true,
        tryDownscale: true,
        maxNumberOfSymbols: 24,
      });
      if (!Array.isArray(rawResults)) return [];

      const W = imageData.width;
      const H = imageData.height;
      const out = [];
      for (const r of rawResults) {
        if (!r || !r.text) continue;
        const pos = r.position;
        if (!pos) continue;
        const xs = [pos.topLeft.x, pos.topRight.x, pos.bottomRight.x, pos.bottomLeft.x];
        const ys = [pos.topLeft.y, pos.topRight.y, pos.bottomRight.y, pos.bottomLeft.y];
        const x1 = Math.max(0, Math.min(...xs));
        const y1 = Math.max(0, Math.min(...ys));
        const x2 = Math.min(W - 1, Math.max(...xs));
        const y2 = Math.min(H - 1, Math.max(...ys));
        if (x2 - x1 < 8 || y2 - y1 < 8) continue;

        const mapped = mapZxingFormat(r.format);
        // Estimate orientation for 1D vertical barcodes
        let angle = 0;
        if (mapped.kind === "barcode" && (y2 - y1) > (x2 - x1) * 1.4) {
          angle = 90;
        }
        out.push({
          kind: mapped.kind,
          format: mapped.format || null,
          codeType: mapped.codeType || null,
          rawFormat: r.format || "",
          text: String(r.text),
          x1,
          y1,
          x2,
          y2,
          w: x2 - x1,
          h: y2 - y1,
          angle,
        });
      }
      return out;
    } catch (e) {
      console.warn("[LabelOcrEngine] Barcode detection skipped:", e);
      return [];
    }
  }

  // =========================================================================
  // Stage 1.5: Visual Fallback Detector for Undecoded Barcodes & QR Codes
  // =========================================================================
  function buildBinaryMask(imageData) {
    const W = imageData.width;
    const H = imageData.height;
    const rgba = imageData.data;
    const gray = new Uint8Array(W * H);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      gray[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
    }
    const thresh = computeOtsuThreshold(gray);
    const dark = new Uint8Array(W * H);
    for (let i = 0; i < dark.length; i++) {
      dark[i] = gray[i] < thresh ? 1 : 0;
    }
    return { dark, thresh };
  }

  function isFinderRatio(r0, r1, r2, r3, r4) {
    const total = r0 + r1 + r2 + r3 + r4;
    if (total < 10 || total > 240) return false;
    const m = total / 7;
    const tol = m * 0.52;
    return (
      Math.abs(r0 - m) <= tol &&
      Math.abs(r1 - m) <= tol &&
      Math.abs(r2 - 3 * m) <= tol * 1.4 &&
      Math.abs(r3 - m) <= tol &&
      Math.abs(r4 - m) <= tol
    );
  }

  function verifyVerticalFinder(dark, W, H, cx, cy, approxMod) {
    const x = Math.max(0, Math.min(W - 1, Math.round(cx)));
    let y = Math.max(0, Math.min(H - 1, Math.round(cy)));
    if (!dark[y * W + x]) return false;
    // Expand center dark run (r2)
    let yTop = y;
    while (yTop > 0 && dark[(yTop - 1) * W + x]) yTop--;
    let yBot = y;
    while (yBot < H - 1 && dark[(yBot + 1) * W + x]) yBot++;
    const r2 = yBot - yTop + 1;
    // Scan up for r1 (white), r0 (black)
    let u = yTop - 1, r1 = 0, r0 = 0;
    while (u >= 0 && !dark[u * W + x]) { r1++; u--; }
    while (u >= 0 && dark[u * W + x]) { r0++; u--; }
    // Scan down for r3 (white), r4 (black)
    let d = yBot + 1, r3 = 0, r4 = 0;
    while (d < H && !dark[d * W + x]) { r3++; d++; }
    while (d < H && dark[d * W + x]) { r4++; d++; }
    if (!isFinderRatio(r0, r1, r2, r3, r4)) return false;
    const vMod = (r0 + r1 + r2 + r3 + r4) / 7;
    return Math.abs(vMod - approxMod) <= Math.max(2, approxMod * 0.45);
  }

  function detectFallbackBarcodes(dark, W, H, existingBarcodes) {
    const results = [];
    const overlapsExisting = (box, pad = 6) => {
      for (const b of existingBarcodes) {
        if (overlapRatio(box, b) > 0.25 || overlapRatio(b, box) > 0.25 || isOverlapping(box, b, -pad)) {
          if (overlapRatio(box, b) > 0.15 || overlapRatio(b, box) > 0.15) return true;
        }
      }
      for (const b of results) {
        if (overlapRatio(box, b) > 0.15 || overlapRatio(b, box) > 0.15) return true;
      }
      return false;
    };

    // --- A1. QR Finder Pattern (1:1:3:1:1) Detector ---
    const finderHits = [];
    for (let y = 4; y < H - 4; y += 2) {
      const off = y * W;
      const runs = [];
      let curVal = dark[off];
      let curLen = 1;
      let runStart = 0;
      for (let x = 1; x < W; x++) {
        const v = dark[off + x];
        if (v === curVal) {
          curLen++;
        } else {
          runs.push({ v: curVal, len: curLen, x1: runStart, x2: x - 1 });
          curVal = v;
          curLen = 1;
          runStart = x;
        }
      }
      runs.push({ v: curVal, len: curLen, x1: runStart, x2: W - 1 });

      for (let i = 0; i + 4 < runs.length; i++) {
        if (runs[i].v !== 1) continue;
        const r0 = runs[i].len, r1 = runs[i + 1].len, r2 = runs[i + 2].len, r3 = runs[i + 3].len, r4 = runs[i + 4].len;
        if (isFinderRatio(r0, r1, r2, r3, r4)) {
          const mod = (r0 + r1 + r2 + r3 + r4) / 7;
          const cx = (runs[i + 2].x1 + runs[i + 2].x2) / 2;
          if (verifyVerticalFinder(dark, W, H, cx, y, mod)) {
            finderHits.push({ cx, cy: y, mod });
          }
        }
      }
    }

    // Cluster finder hits into distinct finder centers
    const finders = [];
    for (const h of finderHits) {
      let merged = false;
      for (const f of finders) {
        const dist = Math.hypot(h.cx - f.cx, h.cy - f.cy);
        if (dist <= Math.max(10, f.mod * 4.5)) {
          const n = f.count + 1;
          f.cx = (f.cx * f.count + h.cx) / n;
          f.cy = (f.cy * f.count + h.cy) / n;
          f.mod = (f.mod * f.count + h.mod) / n;
          f.count = n;
          merged = true;
          break;
        }
      }
      if (!merged) finders.push({ cx: h.cx, cy: h.cy, mod: h.mod, count: 1 });
    }
    const validFinders = finders.filter((f) => f.count >= 2);
    const usedFinder = new Uint8Array(validFinders.length);

    // Match triples of finders forming an L-shaped QR corner set
    for (let i = 0; i < validFinders.length; i++) {
      if (usedFinder[i]) continue;
      for (let j = i + 1; j < validFinders.length; j++) {
        if (usedFinder[j]) continue;
        for (let k = j + 1; k < validFinders.length; k++) {
          if (usedFinder[k]) continue;
          const pts = [validFinders[i], validFinders[j], validFinders[k]];
          const maxMod = Math.max(pts[0].mod, pts[1].mod, pts[2].mod);
          const minMod = Math.min(pts[0].mod, pts[1].mod, pts[2].mod);
          if (maxMod > minMod * 1.9) continue;

          const d01 = Math.hypot(pts[0].cx - pts[1].cx, pts[0].cy - pts[1].cy);
          const d12 = Math.hypot(pts[1].cx - pts[2].cx, pts[1].cy - pts[2].cy);
          const d02 = Math.hypot(pts[0].cx - pts[2].cx, pts[0].cy - pts[2].cy);
          const edges = [
            { d: d01, opp: 2 },
            { d: d12, opp: 0 },
            { d: d02, opp: 1 },
          ].sort((a, b) => a.d - b.d);

          const leg1 = edges[0].d;
          const leg2 = edges[1].d;
          const diag = edges[2].d;
          if (leg1 < 18 || leg2 > leg1 * 1.35) continue;
          const expectedDiag = Math.hypot(leg1, leg2);
          if (Math.abs(diag - expectedDiag) > expectedDiag * 0.16) continue;

          const avgMod = (pts[0].mod + pts[1].mod + pts[2].mod) / 3;
          if (leg1 < avgMod * 9 || leg1 > avgMod * 160) continue;

          const pad = Math.round(avgMod * 3.6);
          const x1 = Math.max(0, Math.round(Math.min(pts[0].cx, pts[1].cx, pts[2].cx) - pad));
          const y1 = Math.max(0, Math.round(Math.min(pts[0].cy, pts[1].cy, pts[2].cy) - pad));
          const x2 = Math.min(W - 1, Math.round(Math.max(pts[0].cx, pts[1].cx, pts[2].cx) + pad));
          const y2 = Math.min(H - 1, Math.round(Math.max(pts[0].cy, pts[1].cy, pts[2].cy) + pad));
          const box = { x1, y1, x2, y2, w: x2 - x1, h: y2 - y1 };
          if (box.w >= 34 && box.h >= 34 && !overlapsExisting(box)) {
            usedFinder[i] = usedFinder[j] = usedFinder[k] = 1;
            results.push({
              kind: "qrcode",
              format: null,
              codeType: "qrcode",
              rawFormat: "Placeholder",
              text: "https://example.com",
              isPlaceholder: true,
              x1: box.x1,
              y1: box.y1,
              x2: box.x2,
              y2: box.y2,
              w: box.w,
              h: box.h,
              angle: 0,
            });
            break;
          }
        }
        if (usedFinder[i]) break;
      }
    }

    // --- A2. Blurry/Dense 2D QR Square Fallback (when finder rings are smeared) ---
    const cell = 6;
    const gw = Math.floor(W / cell);
    const gh = Math.floor(H / cell);
    if (gw >= 8 && gh >= 8) {
      const freq = new Uint8Array(gw * gh);
      for (let gy = 0; gy < gh; gy++) {
        const y0 = gy * cell;
        for (let gx = 0; gx < gw; gx++) {
          const x0 = gx * cell;
          let hTrans = 0, vTrans = 0, darkN = 0;
          for (let dy = 0; dy < cell; dy++) {
            const row = (y0 + dy) * W + x0;
            for (let dx = 0; dx < cell; dx++) {
              const v = dark[row + dx];
              if (v) darkN++;
              if (dx > 0 && v !== dark[row + dx - 1]) hTrans++;
              if (dy > 0 && v !== dark[row - W + dx]) vTrans++;
            }
          }
          // High frequency in BOTH X and Y distinguishes 2D codes from text/lines
          if (hTrans >= 5 && vTrans >= 5 && darkN >= 5 && darkN <= cell * cell - 5) {
            freq[gy * gw + gx] = 1;
          }
        }
      }

      const vis = new Uint8Array(gw * gh);
      for (let gy = 0; gy < gh; gy++) {
        for (let gx = 0; gx < gw; gx++) {
          const idx = gy * gw + gx;
          if (!freq[idx] || vis[idx]) continue;
          const stack = [[gx, gy]];
          vis[idx] = 1;
          let minGx = gx, maxGx = gx, minGy = gy, maxGy = gy, cnt = 0;
          while (stack.length) {
            const [cx, cy] = stack.pop();
            cnt++;
            if (cx < minGx) minGx = cx;
            if (cx > maxGx) maxGx = cx;
            if (cy < minGy) minGy = cy;
            if (cy > maxGy) maxGy = cy;
            for (let ny = Math.max(0, cy - 2); ny <= Math.min(gh - 1, cy + 2); ny++) {
              for (let nx = Math.max(0, cx - 2); nx <= Math.min(gw - 1, cx + 2); nx++) {
                const ni = ny * gw + nx;
                if (freq[ni] && !vis[ni]) {
                  vis[ni] = 1;
                  stack.push([nx, ny]);
                }
              }
            }
          }

          const bw = (maxGx - minGx + 1) * cell;
          const bh = (maxGy - minGy + 1) * cell;
          const areaCells = (maxGx - minGx + 1) * (maxGy - minGy + 1);
          const ratio = bw / Math.max(1, bh);
          if (bw >= 48 && bh >= 48 && bw <= Math.min(W, H) * 0.65 && ratio >= 0.78 && ratio <= 1.28 && cnt / areaCells >= 0.45) {
            const x1 = minGx * cell;
            const y1 = minGy * cell;
            const x2 = Math.min(W - 1, (maxGx + 1) * cell);
            const y2 = Math.min(H - 1, (maxGy + 1) * cell);
            // Verify balanced ink across all 4 quadrants
            const mx = (x1 + x2) >> 1;
            const my = (y1 + y2) >> 1;
            const quadInk = (qx1, qy1, qx2, qy2) => {
              let d = 0, t = 0;
              for (let y = qy1; y < qy2; y += 2) {
                const ro = y * W;
                for (let x = qx1; x < qx2; x += 2) {
                  if (dark[ro + x]) d++;
                  t++;
                }
              }
              return t > 0 ? d / t : 0;
            };
            const q1 = quadInk(x1, y1, mx, my);
            const q2 = quadInk(mx, y1, x2, my);
            const q3 = quadInk(x1, my, mx, y2);
            const q4 = quadInk(mx, my, x2, y2);
            const okQuads = [q1, q2, q3, q4].every((q) => q >= 0.18 && q <= 0.82);
            const box = { x1, y1, x2, y2, w: x2 - x1, h: y2 - y1 };
            if (okQuads && !overlapsExisting(box)) {
              results.push({
                kind: "qrcode",
                format: null,
                codeType: "qrcode",
                rawFormat: "Placeholder",
                text: "https://example.com",
                isPlaceholder: true,
                x1: box.x1,
                y1: box.y1,
                x2: box.x2,
                y2: box.y2,
                w: box.w,
                h: box.h,
                angle: 0,
              });
            }
          }
        }
      }
    }

    // --- B. Undecoded 1D Barcode Detector (parallel uniform vertical bars) ---
    const minBarH = Math.max(22, Math.round(H * 0.045));
    const maxBarH = Math.round(H * 0.55);
    const bars = [];
    for (let x = 3; x < W - 3; x++) {
      let y = 3;
      while (y < H - 3) {
        if (!dark[y * W + x]) { y++; continue; }
        const start = y;
        let last = y;
        let gap = 0;
        while (y < H - 3) {
          if (dark[y * W + x]) { last = y; gap = 0; }
          else { gap++; if (gap > 1) break; }
          y++;
        }
        const h = last - start + 1;
        if (h >= minBarH && h <= maxBarH) {
          bars.push({ x1: x, x2: x, y1: start, y2: last, h });
        }
      }
    }
    // Merge adjacent columns into individual vertical bar strokes
    const mergedBars = [];
    for (const b of bars) {
      let found = false;
      for (let i = mergedBars.length - 1; i >= 0; i--) {
        const m = mergedBars[i];
        if (b.x1 - m.x2 > 1) break;
        if (Math.abs(b.y1 - m.y1) <= Math.max(3, m.h * 0.12) && Math.abs(b.y2 - m.y2) <= Math.max(3, m.h * 0.12)) {
          m.x2 = b.x2;
          m.y1 = Math.min(m.y1, b.y1);
          m.y2 = Math.max(m.y2, b.y2);
          m.h = m.y2 - m.y1 + 1;
          found = true;
          break;
        }
      }
      if (!found) mergedBars.push({ ...b });
    }
    // Keep narrow bars typical of 1D barcodes
    const thinBars = mergedBars.filter((b) => (b.x2 - b.x1 + 1) <= Math.max(16, Math.round(b.h * 0.35)));
    thinBars.sort((a, b) => a.x1 - b.x1);

    const barVis = new Uint8Array(thinBars.length);
    for (let i = 0; i < thinBars.length; i++) {
      if (barVis[i]) continue;
      const group = [thinBars[i]];
      barVis[i] = 1;
      let refY1 = thinBars[i].y1;
      let refY2 = thinBars[i].y2;
      let refH = thinBars[i].h;
      let lastX2 = thinBars[i].x2;

      for (let j = i + 1; j < thinBars.length; j++) {
        if (barVis[j]) continue;
        const cand = thinBars[j];
        if (cand.x1 - lastX2 > Math.max(16, refH * 0.38)) break;
        const yTol = Math.max(5, refH * 0.16);
        if (Math.abs(cand.y1 - refY1) <= yTol && Math.abs(cand.y2 - refY2) <= yTol) {
          barVis[j] = 1;
          group.push(cand);
          lastX2 = Math.max(lastX2, cand.x2);
          refY1 = (refY1 * (group.length - 1) + cand.y1) / group.length;
          refY2 = (refY2 * (group.length - 1) + cand.y2) / group.length;
          refH = refY2 - refY1 + 1;
        }
      }

      if (group.length >= 12) {
        const x1 = Math.min(...group.map((g) => g.x1));
        const x2 = Math.max(...group.map((g) => g.x2));
        const y1 = Math.round(refY1);
        const y2 = Math.round(refY2);
        const bw = x2 - x1 + 1;
        const bh = y2 - y1 + 1;
        if (bw >= 56 && bh >= minBarH && bw / bh >= 1.15) {
          // Verify vertical bar purity: most dark pixels in band belong to full-height vertical columns
          let darkTotal = 0;
          let fullColDark = 0;
          for (let x = x1; x <= x2; x++) {
            let colDark = 0;
            for (let y = y1; y <= y2; y++) {
              if (dark[y * W + x]) colDark++;
            }
            darkTotal += colDark;
            if (colDark >= bh * 0.75) fullColDark += colDark;
          }
          const inkRatio = darkTotal / Math.max(1, bw * bh);
          const purity = darkTotal > 0 ? fullColDark / darkTotal : 0;
          const box = { x1, y1, x2, y2, w: bw, h: bh };
          if (inkRatio >= 0.18 && inkRatio <= 0.82 && purity >= 0.72 && !overlapsExisting(box)) {
            results.push({
              kind: "barcode",
              format: "code128",
              codeType: null,
              rawFormat: "Placeholder",
              text: "123456789012",
              isPlaceholder: true,
              x1: box.x1,
              y1: box.y1,
              x2: box.x2,
              y2: box.y2,
              w: box.w,
              h: box.h,
              angle: 0,
            });
          }
        }
      }
    }

    return results;
  }

  // =========================================================================
  // Stage 2: Bordered Table, Standalone Rect & Line Extraction (Pure CV)
  // =========================================================================
  function computeOtsuThreshold(gray) {
    const hist = new Uint32Array(256);
    for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
    const total = gray.length;
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sumB = 0, wB = 0, maxVar = -1, thresh = 160;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (wB === 0) continue;
      const wF = total - wB;
      if (wF === 0) break;
      sumB += t * hist[t];
      const mB = sumB / wB;
      const mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > maxVar) {
        maxVar = between;
        thresh = t;
      }
    }
    return Math.max(85, Math.min(210, thresh));
  }

  function rgbToHex(r, g, b) {
    const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
    return `#${c(r)}${c(g)}${c(b)}`;
  }

  function snapLabelColor(r, g, b) {
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    if (lum <= 42 && sat <= 28) return "#000000";
    if (lum >= 220 && sat <= 24) return "#ffffff";
    return rgbToHex(r, g, b);
  }

  function estimatePageBackgroundRgb(imageData) {
    const { data, width: W, height: H } = imageData;
    const step = Math.max(1, Math.floor(Math.sqrt((W * H) / 40000)));
    const counts = new Uint32Array(4096);
    const sumR = new Uint32Array(4096);
    const sumG = new Uint32Array(4096);
    const sumB = new Uint32Array(4096);
    for (let y = 0; y < H; y += step) {
      for (let x = 0; x < W; x += step) {
        const p = (y * W + x) * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        const bin = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        counts[bin]++;
        sumR[bin] += r;
        sumG[bin] += g;
        sumB[bin] += b;
      }
    }
    let bestBin = 4095;
    let bestCnt = 0;
    for (let i = 0; i < 4096; i++) {
      if (counts[i] > bestCnt) {
        bestCnt = counts[i];
        bestBin = i;
      }
    }
    if (bestCnt === 0) return [255, 255, 255];
    return [
      Math.round(sumR[bestBin] / bestCnt),
      Math.round(sumG[bestBin] / bestCnt),
      Math.round(sumB[bestBin] / bestCnt),
    ];
  }

  // Detect solid / colored background blocks (e.g. black title banners, colored badges/headers)
  function detectFilledColorBlocks(imageData, barcodes, textBoxes, pageBgRgb) {
    const { data, width: W, height: H } = imageData;
    const [bgR, bgG, bgB] = pageBgRgb || [255, 255, 255];
    const colorDiff = (r1, g1, b1, r2, g2, b2) =>
      Math.max(Math.abs(r1 - r2), Math.abs(g1 - g2), Math.abs(b1 - b2));

    const ds = Math.max(1, Math.round(Math.max(W, H) / 360));
    const gW = Math.ceil(W / ds);
    const gH = Math.ceil(H / ds);
    const totalG = gW * gH;

    const gR = new Uint8Array(totalG);
    const gG = new Uint8Array(totalG);
    const gB = new Uint8Array(totalG);
    const nonBg = new Uint8Array(totalG);

    const BG_DIST_THRESH = 28;
    for (let gy = 0; gy < gH; gy++) {
      const fy = Math.min(H - 1, gy * ds + (ds >> 1));
      const fRow = fy * W;
      const gRow = gy * gW;
      for (let gx = 0; gx < gW; gx++) {
        const fx = Math.min(W - 1, gx * ds + (ds >> 1));
        const p = (fRow + fx) * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        const idx = gRow + gx;
        gR[idx] = r;
        gG[idx] = g;
        gB[idx] = b;
        if (colorDiff(r, g, b, bgR, bgG, bgB) >= BG_DIST_THRESH) {
          nonBg[idx] = 1;
        }
      }
    }

    // Exclude barcode / QR interiors
    for (const bc of barcodes || []) {
      const gx1 = Math.max(0, Math.floor((bc.x1 - 2) / ds));
      const gy1 = Math.max(0, Math.floor((bc.y1 - 2) / ds));
      const gx2 = Math.min(gW - 1, Math.ceil((bc.x2 + 2) / ds));
      const gy2 = Math.min(gH - 1, Math.ceil((bc.y2 + 2) / ds));
      for (let gy = gy1; gy <= gy2; gy++) {
        const off = gy * gW;
        for (let gx = gx1; gx <= gx2; gx++) nonBg[off + gx] = 0;
      }
    }

    // Bridge reversed/colored text inside solid blocks, while erasing normal text on page background
    const innerTextBoxes = [];
    for (const tb of textBoxes || []) {
      const pad = Math.max(2, Math.round(Math.min(tb.w, tb.h) * 0.08));
      const rx1 = Math.max(0, Math.floor(tb.x1) - pad);
      const ry1 = Math.max(0, Math.floor(tb.y1) - pad);
      const rx2 = Math.min(W - 1, Math.ceil(tb.x2) + pad);
      const ry2 = Math.min(H - 1, Math.ceil(tb.y2) + pad);

      let ringTotal = 0;
      let ringNonBg = 0;
      let sR = 0, sG = 0, sB = 0;
      const sampleRingPx = (x, y) => {
        const p = (y * W + x) * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        ringTotal++;
        if (colorDiff(r, g, b, bgR, bgG, bgB) >= BG_DIST_THRESH) {
          ringNonBg++;
          sR += r;
          sG += g;
          sB += b;
        }
      };
      const stepX = Math.max(1, Math.floor((rx2 - rx1) / 40));
      const stepY = Math.max(1, Math.floor((ry2 - ry1) / 24));
      for (let x = rx1; x <= rx2; x += stepX) {
        sampleRingPx(x, ry1);
        sampleRingPx(x, ry2);
      }
      for (let y = ry1 + stepY; y < ry2; y += stepY) {
        sampleRingPx(rx1, y);
        sampleRingPx(rx2, y);
      }

      const nonBgRatio = ringTotal > 0 ? ringNonBg / ringTotal : 0;
      const gx1 = Math.max(0, Math.floor(tb.x1 / ds));
      const gy1 = Math.max(0, Math.floor(tb.y1 / ds));
      const gx2 = Math.min(gW - 1, Math.ceil(tb.x2 / ds));
      const gy2 = Math.min(gH - 1, Math.ceil(tb.y2 / ds));

      if (nonBgRatio >= 0.62 && ringNonBg > 0) {
        const mR = Math.round(sR / ringNonBg);
        const mG = Math.round(sG / ringNonBg);
        const mB = Math.round(sB / ringNonBg);
        innerTextBoxes.push(tb);
        for (let gy = gy1; gy <= gy2; gy++) {
          const off = gy * gW;
          for (let gx = gx1; gx <= gx2; gx++) {
            const idx = off + gx;
            nonBg[idx] = 1;
            gR[idx] = mR;
            gG[idx] = mG;
            gB[idx] = mB;
          }
        }
      } else {
        const igx1 = Math.min(gx2, gx1 + 1);
        const igy1 = Math.min(gy2, gy1 + 1);
        const igx2 = Math.max(gx1, gx2 - 1);
        const igy2 = Math.max(gy1, gy2 - 1);
        for (let gy = igy1; gy <= igy2; gy++) {
          const off = gy * gW;
          for (let gx = igx1; gx <= igx2; gx++) nonBg[off + gx] = 0;
        }
      }
    }

    // Morphological opening (radius ~5px) to detach/eliminate thin borders & strokes while preserving image-edge banners
    const openR = Math.max(1, Math.min(3, Math.round(5 / ds)));
    const eroded = new Uint8Array(totalG);
    for (let gy = 0; gy < gH; gy++) {
      for (let gx = 0; gx < gW; gx++) {
        const idx = gy * gW + gx;
        if (!nonBg[idx]) continue;
        let ok = true;
        for (let dy = -openR; dy <= openR && ok; dy++) {
          const ny = Math.max(0, Math.min(gH - 1, gy + dy));
          const nRow = ny * gW;
          for (let dx = -openR; dx <= openR; dx++) {
            const nx = Math.max(0, Math.min(gW - 1, gx + dx));
            if (!nonBg[nRow + nx]) { ok = false; break; }
          }
        }
        if (ok) eroded[idx] = 1;
      }
    }

    const opened = new Uint8Array(totalG);
    for (let gy = 0; gy < gH; gy++) {
      for (let gx = 0; gx < gW; gx++) {
        const idx = gy * gW + gx;
        if (!nonBg[idx]) continue;
        let hit = false;
        for (let dy = -openR; dy <= openR && !hit; dy++) {
          const ny = Math.max(0, Math.min(gH - 1, gy + dy));
          const nRow = ny * gW;
          for (let dx = -openR; dx <= openR; dx++) {
            const nx = Math.max(0, Math.min(gW - 1, gx + dx));
            if (eroded[nRow + nx]) { hit = true; break; }
          }
        }
        if (hit) opened[idx] = 1;
      }
    }

    // Color-aware connected components
    const vis = new Uint8Array(totalG);
    const q = new Int32Array(totalG);
    const results = [];
    const minBlockW = Math.max(24, Math.round(W * 0.045));
    const minBlockH = Math.max(16, Math.round(H * 0.03));

    const isInsideInnerText = (fx, fy) => {
      for (let i = 0; i < innerTextBoxes.length; i++) {
        const tb = innerTextBoxes[i];
        if (fx >= tb.x1 && fx <= tb.x2 && fy >= tb.y1 && fy <= tb.y2) return true;
      }
      return false;
    };

    for (let gy = 0; gy < gH; gy++) {
      for (let gx = 0; gx < gW; gx++) {
        const startIdx = gy * gW + gx;
        if (!opened[startIdx] || vis[startIdx]) continue;

        const seedR = gR[startIdx], seedG = gG[startIdx], seedB = gB[startIdx];
        let head = 0, tail = 0;
        q[tail++] = startIdx;
        vis[startIdx] = 1;

        let minGx = gx, maxGx = gx, minGy = gy, maxGy = gy;
        let sumR = 0, sumG = 0, sumB = 0, cnt = 0;

        while (head < tail) {
          const cur = q[head++];
          const cx = cur % gW;
          const cy = (cur / gW) | 0;
          sumR += gR[cur];
          sumG += gG[cur];
          sumB += gB[cur];
          cnt++;
          if (cx < minGx) minGx = cx;
          if (cx > maxGx) maxGx = cx;
          if (cy < minGy) minGy = cy;
          if (cy > maxGy) maxGy = cy;

          const tryPush = (nx, ny) => {
            const ni = ny * gW + nx;
            if (!opened[ni] || vis[ni]) return;
            if (colorDiff(gR[ni], gG[ni], gB[ni], seedR, seedG, seedB) <= 44) {
              vis[ni] = 1;
              q[tail++] = ni;
            }
          };
          if (cx + 1 < gW) tryPush(cx + 1, cy);
          if (cx - 1 >= 0) tryPush(cx - 1, cy);
          if (cy + 1 < gH) tryPush(cx, cy + 1);
          if (cy - 1 >= 0) tryPush(cx, cy - 1);
        }

        if (cnt < 10) continue;
        const fillR = Math.round(sumR / cnt);
        const fillG = Math.round(sumG / cnt);
        const fillB = Math.round(sumB / cnt);
        if (colorDiff(fillR, fillG, fillB, bgR, bgG, bgB) < BG_DIST_THRESH) continue;

        // Map back to full-res and refine exact edges
        let x1 = Math.max(0, minGx * ds);
        let y1 = Math.max(0, minGy * ds);
        let x2 = Math.min(W - 1, (maxGx + 1) * ds - 1);
        let y2 = Math.min(H - 1, (maxGy + 1) * ds - 1);

        const rowMatchRatio = (y) => {
          const step = Math.max(1, Math.floor((x2 - x1) / 80));
          let m = 0, t = 0;
          const off = y * W;
          for (let x = x1; x <= x2; x += step) {
            t++;
            if (isInsideInnerText(x, y)) { m++; continue; }
            const p = (off + x) * 4;
            const r = data[p], g = data[p + 1], b = data[p + 2];
            if (colorDiff(r, g, b, bgR, bgG, bgB) >= BG_DIST_THRESH && colorDiff(r, g, b, fillR, fillG, fillB) <= 44) m++;
          }
          return t > 0 ? m / t : 0;
        };
        const colMatchRatio = (x) => {
          const step = Math.max(1, Math.floor((y2 - y1) / 60));
          let m = 0, t = 0;
          for (let y = y1; y <= y2; y += step) {
            t++;
            if (isInsideInnerText(x, y)) { m++; continue; }
            const p = (y * W + x) * 4;
            const r = data[p], g = data[p + 1], b = data[p + 2];
            if (colorDiff(r, g, b, bgR, bgG, bgB) >= BG_DIST_THRESH && colorDiff(r, g, b, fillR, fillG, fillB) <= 44) m++;
          }
          return t > 0 ? m / t : 0;
        };

        // Expand slightly if clipped by ds grid, then tighten to exact edge
        while (y1 > 0 && rowMatchRatio(y1 - 1) >= 0.65) y1--;
        while (y2 < H - 1 && rowMatchRatio(y2 + 1) >= 0.65) y2++;
        while (x1 > 0 && colMatchRatio(x1 - 1) >= 0.65) x1--;
        while (x2 < W - 1 && colMatchRatio(x2 + 1) >= 0.65) x2++;

        while (y1 < y2 && rowMatchRatio(y1) < 0.55) y1++;
        while (y2 > y1 && rowMatchRatio(y2) < 0.55) y2--;
        while (x1 < x2 && colMatchRatio(x1) < 0.55) x1++;
        while (x2 > x1 && colMatchRatio(x2) < 0.55) x2--;

        const bw = x2 - x1 + 1;
        const bh = y2 - y1 + 1;
        if (bw < minBlockW || bh < minBlockH) continue;
        if (bw * bh >= W * H * 0.85) continue;

        // Full-res solidity & color uniformity validation (excluding inner text boxes)
        const sStepX = Math.max(1, Math.floor(bw / 60));
        const sStepY = Math.max(1, Math.floor(bh / 40));
        let matched = 0, sampled = 0;
        let refinedR = 0, refinedG = 0, refinedB = 0;
        for (let y = y1; y <= y2; y += sStepY) {
          const off = y * W;
          for (let x = x1; x <= x2; x += sStepX) {
            if (isInsideInnerText(x, y)) continue;
            sampled++;
            const p = (off + x) * 4;
            const r = data[p], g = data[p + 1], b = data[p + 2];
            if (colorDiff(r, g, b, bgR, bgG, bgB) >= BG_DIST_THRESH && colorDiff(r, g, b, fillR, fillG, fillB) <= 44) {
              matched++;
              refinedR += r;
              refinedG += g;
              refinedB += b;
            }
          }
        }
        const solidity = sampled > 0 ? matched / sampled : 0;
        if (solidity < 0.78 || matched === 0) continue;

        const candBox = { x1, y1, x2, y2, w: bw, h: bh };
        let hitsBarcode = false;
        for (const bc of barcodes || []) {
          if (overlapRatio(candBox, bc) > 0.45 || overlapRatio(bc, candBox) > 0.6) {
            hitsBarcode = true;
            break;
          }
        }
        if (hitsBarcode) continue;

        const finalR = Math.round(refinedR / matched);
        const finalG = Math.round(refinedG / matched);
        const finalB = Math.round(refinedB / matched);
        if (colorDiff(finalR, finalG, finalB, bgR, bgG, bgB) < BG_DIST_THRESH) continue;
        const finalFill = snapLabelColor(finalR, finalG, finalB);
        if (finalFill === snapLabelColor(bgR, bgG, bgB)) continue;

        results.push({
          x: x1,
          y: y1,
          w: bw,
          h: bh,
          fill: finalFill,
          fillRgb: [finalR, finalG, finalB],
          stroke: "transparent",
          strokeWidth: 0,
          isFilled: true,
        });
      }
    }

    // Sort top-to-bottom, largest area first for deterministic layering
    results.sort((a, b) => (Math.abs(a.y - b.y) > 12 ? a.y - b.y : b.w * b.h - a.w * a.h));
    return results;
  }

  function applyTableCellBackgrounds(imageData, tables, textBoxes, pageBgRgb) {
    if (!Array.isArray(tables) || !tables.length) return;
    const { data, width: W, height: H } = imageData;
    const [bgR, bgG, bgB] = pageBgRgb || [255, 255, 255];
    const colorDiff = (r1, g1, b1, r2, g2, b2) =>
      Math.max(Math.abs(r1 - r2), Math.abs(g1 - g2), Math.abs(b1 - b2));

    for (const tbl of tables) {
      for (let r = 0; r < tbl.rows; r++) {
        for (let c = 0; c < tbl.cols; c++) {
          const cell = tbl.cells[r][c];
          if (cell.hidden) continue;
          const x1 = Math.max(0, Math.round(cell.x1) + 4);
          const y1 = Math.max(0, Math.round(cell.y1) + 4);
          const x2 = Math.min(W - 1, Math.round(cell.x2) - 4);
          const y2 = Math.min(H - 1, Math.round(cell.y2) - 4);
          if (x2 - x1 < 8 || y2 - y1 < 8) continue;

          const innerTbs = (textBoxes || []).filter((tb) => {
            const cx = (tb.x1 + tb.x2) / 2;
            const cy = (tb.y1 + tb.y2) / 2;
            return cx >= cell.x1 && cx <= cell.x2 && cy >= cell.y1 && cy <= cell.y2;
          });

          const stepX = Math.max(1, Math.floor((x2 - x1) / 28));
          const stepY = Math.max(1, Math.floor((y2 - y1) / 18));
          let nonBgCnt = 0, total = 0;
          let sR = 0, sG = 0, sB = 0;
          const samples = [];
          for (let y = y1; y <= y2; y += stepY) {
            const off = y * W;
            for (let x = x1; x <= x2; x += stepX) {
              let inText = false;
              for (let k = 0; k < innerTbs.length; k++) {
                const tb = innerTbs[k];
                if (x >= tb.x1 && x <= tb.x2 && y >= tb.y1 && y <= tb.y2) { inText = true; break; }
              }
              if (inText) continue;
              total++;
              const p = (off + x) * 4;
              const cr = data[p], cg = data[p + 1], cb = data[p + 2];
              if (colorDiff(cr, cg, cb, bgR, bgG, bgB) >= 24) {
                nonBgCnt++;
                sR += cr; sG += cg; sB += cb;
                samples.push(cr, cg, cb);
              }
            }
          }
          if (total < 6 || nonBgCnt / total < 0.72) continue;
          const mR = Math.round(sR / nonBgCnt);
          const mG = Math.round(sG / nonBgCnt);
          const mB = Math.round(sB / nonBgCnt);
          let consistent = 0;
          for (let i = 0; i < samples.length; i += 3) {
            if (colorDiff(samples[i], samples[i + 1], samples[i + 2], mR, mG, mB) <= 44) consistent++;
          }
          if (consistent / nonBgCnt >= 0.75) {
            cell.fill = snapLabelColor(mR, mG, mB);
            cell.fillRgb = [mR, mG, mB];
          }
        }
      }
    }
  }

  function analyzeTextStyle(imageData, box, filledBlocks) {
    const { data, width: W, height: H } = imageData;
    const colorDiff = (r1, g1, b1, r2, g2, b2) =>
      Math.max(Math.abs(r1 - r2), Math.abs(g1 - g2), Math.abs(b1 - b2));

    const cx = (box.x1 + box.x2) / 2;
    const cy = (box.y1 + box.y2) / 2;
    let bgR = 255, bgG = 255, bgB = 255;
    let matchedBlock = null;
    for (const fb of filledBlocks || []) {
      if (cx >= fb.x && cx <= fb.x + fb.w && cy >= fb.y && cy <= fb.y + fb.h) {
        matchedBlock = fb;
        break;
      }
    }

    if (matchedBlock && matchedBlock.fillRgb) {
      [bgR, bgG, bgB] = matchedBlock.fillRgb;
    } else {
      // Sample 2px perimeter ring around text box to estimate local background color
      const rx1 = Math.max(0, Math.floor(box.x1) - 2);
      const ry1 = Math.max(0, Math.floor(box.y1) - 2);
      const rx2 = Math.min(W - 1, Math.ceil(box.x2) + 2);
      const ry2 = Math.min(H - 1, Math.ceil(box.y2) + 2);
      const stepX = Math.max(1, Math.floor((rx2 - rx1) / 30));
      const stepY = Math.max(1, Math.floor((ry2 - ry1) / 16));
      let sR = 0, sG = 0, sB = 0, cnt = 0;
      const addPx = (x, y) => {
        const p = (y * W + x) * 4;
        sR += data[p]; sG += data[p + 1]; sB += data[p + 2]; cnt++;
      };
      for (let x = rx1; x <= rx2; x += stepX) { addPx(x, ry1); addPx(x, ry2); }
      for (let y = ry1 + stepY; y < ry2; y += stepY) { addPx(rx1, y); addPx(rx2, y); }
      if (cnt > 0) {
        bgR = Math.round(sR / cnt);
        bgG = Math.round(sG / cnt);
        bgB = Math.round(sB / cnt);
      }
    }

    const bgLum = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;
    const isInverted = bgLum < 120;

    const ix1 = Math.max(0, Math.floor(box.x1) + 1);
    const iy1 = Math.max(0, Math.floor(box.y1) + 1);
    const ix2 = Math.min(W - 1, Math.ceil(box.x2) - 1);
    const iy2 = Math.min(H - 1, Math.ceil(box.y2) - 1);
    const stepX = Math.max(1, Math.floor((ix2 - ix1) / 80));
    const stepY = Math.max(1, Math.floor((iy2 - iy1) / 36));

    let fgCount = 0;
    let totalCount = 0;
    const fgPixels = [];
    for (let y = iy1; y <= iy2; y += stepY) {
      const off = y * W;
      for (let x = ix1; x <= ix2; x += stepX) {
        totalCount++;
        const p = (off + x) * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        const d = colorDiff(r, g, b, bgR, bgG, bgB);
        if (d >= 52) {
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          if (!isInverted || lum > bgLum + 35) {
            fgCount++;
            fgPixels.push({ r, g, b, d });
          }
        }
      }
    }

    let color = isInverted ? "#ffffff" : "#000000";
    if (fgPixels.length > 0) {
      // Use top 45% highest-contrast pixels (core of strokes, ignoring anti-aliased edge halo)
      fgPixels.sort((a, b) => b.d - a.d);
      const take = Math.max(1, Math.ceil(fgPixels.length * 0.45));
      let sr = 0, sg = 0, sb = 0;
      for (let i = 0; i < take; i++) {
        sr += fgPixels[i].r;
        sg += fgPixels[i].g;
        sb += fgPixels[i].b;
      }
      color = snapLabelColor(sr / take, sg / take, sb / take);
    }

    return { color, bold: false, isInverted };
  }

  function detectTablesAndLines(imageData, barcodes, precomputedMask = null, textBoxes = null, filledBlocks = null) {
    const W = imageData.width;
    const H = imageData.height;
    let dark, thresh;
    if (precomputedMask && precomputedMask.dark) {
      dark = new Uint8Array(precomputedMask.dark);
      thresh = precomputedMask.thresh;
    } else {
      const m = buildBinaryMask(imageData);
      dark = m.dark;
      thresh = m.thresh;
    }

    // Mask out barcode/QR interiors so barcode bars are never mistaken for table lines
    for (const bc of barcodes) {
      const mx1 = Math.max(0, Math.floor(bc.x1) - 2);
      const my1 = Math.max(0, Math.floor(bc.y1) - 2);
      const mx2 = Math.min(W - 1, Math.ceil(bc.x2) + 2);
      const my2 = Math.min(H - 1, Math.ceil(bc.y2) + 2);
      for (let y = my1; y <= my2; y++) {
        const rowOff = y * W;
        for (let x = mx1; x <= mx2; x++) dark[rowOff + x] = 0;
      }
    }

    // Build a separate line-scanning mask with text box interiors masked out
    // so tall letter stems (F, 1, P, K, D, T, etc.) are never misclassified as lines!
    const lineDark = new Uint8Array(dark);
    if (Array.isArray(textBoxes) && textBoxes.length) {
      for (const tb of textBoxes) {
        const inset = Math.min(4, Math.max(1, Math.round(Math.min(tb.w, tb.h) * 0.06)));
        const mx1 = Math.max(0, Math.floor(tb.x1) + inset);
        const my1 = Math.max(0, Math.floor(tb.y1) + inset);
        const mx2 = Math.min(W - 1, Math.ceil(tb.x2) - inset);
        const my2 = Math.min(H - 1, Math.ceil(tb.y2) - inset);
        for (let y = my1; y <= my2; y++) {
          const rowOff = y * W;
          for (let x = mx1; x <= mx2; x++) lineDark[rowOff + x] = 0;
        }
      }
    }

    // Mask out interiors of detected solid filled blocks so banners do not emit stray lines inside them
    if (Array.isArray(filledBlocks) && filledBlocks.length) {
      for (const fb of filledBlocks) {
        const mx1 = Math.max(0, Math.floor(fb.x) + 1);
        const my1 = Math.max(0, Math.floor(fb.y) + 1);
        const mx2 = Math.min(W - 1, Math.ceil(fb.x + fb.w) - 2);
        const my2 = Math.min(H - 1, Math.ceil(fb.y + fb.h) - 2);
        for (let y = my1; y <= my2; y++) {
          const rowOff = y * W;
          for (let x = mx1; x <= mx2; x++) lineDark[rowOff + x] = 0;
        }
      }
    }

    // Ignore 2px extreme screenshot/window borders along all 4 image edges
    const borderTrim = 2;
    const edgeMarginX = Math.max(8, Math.round(W * 0.025));
    const edgeMarginY = Math.max(8, Math.round(H * 0.025));

    const minHLen = Math.max(28, Math.round(W * 0.08));
    const minVLen = Math.max(22, Math.round(H * 0.06));
    const maxGap = 2;

    // 1. Raw horizontal runs per row
    const hRaw = [];
    for (let y = borderTrim; y < H - borderTrim; y++) {
      const off = y * W;
      let x = borderTrim;
      while (x < W - borderTrim) {
        if (!lineDark[off + x]) { x++; continue; }
        const start = x;
        let lastDark = x;
        let gap = 0;
        while (x < W - borderTrim) {
          if (lineDark[off + x]) {
            lastDark = x;
            gap = 0;
          } else {
            gap++;
            if (gap > maxGap) break;
          }
          x++;
        }
        const len = lastDark - start + 1;
        if (len >= minHLen) {
          hRaw.push({ y, x1: start, x2: lastDark });
        }
      }
    }

    // Merge thick adjacent horizontal runs into clean segments
    const hSegs = [];
    for (const r of hRaw) {
      let merged = false;
      for (let i = hSegs.length - 1; i >= 0; i--) {
        const s = hSegs[i];
        if (r.y - s.y2 > 3) continue;
        const overlap = Math.min(s.x2, r.x2) - Math.max(s.x1, r.x1);
        const minLen = Math.min(s.x2 - s.x1, r.x2 - r.x1);
        if (overlap >= minLen * 0.7 && Math.abs(s.x1 - r.x1) <= 8 && Math.abs(s.x2 - r.x2) <= 8) {
          s.y2 = r.y;
          s.x1 = Math.min(s.x1, r.x1);
          s.x2 = Math.max(s.x2, r.x2);
          merged = true;
          break;
        }
      }
      if (!merged) {
        hSegs.push({ y1: r.y, y2: r.y, x1: r.x1, x2: r.x2 });
      }
    }
    // Filter out thick solid blocks (like black banners)
    const hLines = hSegs
      .filter((s) => (s.y2 - s.y1 + 1) <= Math.max(10, H * 0.03))
      .map((s) => ({ y: (s.y1 + s.y2) / 2, x1: s.x1, x2: s.x2, thickness: s.y2 - s.y1 + 1 }));

    // 2. Raw vertical runs per column
    const vRaw = [];
    for (let x = borderTrim; x < W - borderTrim; x++) {
      let y = borderTrim;
      while (y < H - borderTrim) {
        if (!lineDark[y * W + x]) { y++; continue; }
        const start = y;
        let lastDark = y;
        let gap = 0;
        while (y < H - borderTrim) {
          if (lineDark[y * W + x]) {
            lastDark = y;
            gap = 0;
          } else {
            gap++;
            if (gap > maxGap) break;
          }
          y++;
        }
        const len = lastDark - start + 1;
        if (len >= minVLen) {
          vRaw.push({ x, y1: start, y2: lastDark });
        }
      }
    }

    const vSegs = [];
    for (const r of vRaw) {
      let merged = false;
      for (let i = vSegs.length - 1; i >= 0; i--) {
        const s = vSegs[i];
        if (r.x - s.x2 > 3) continue;
        const overlap = Math.min(s.y2, r.y2) - Math.max(s.y1, r.y1);
        const minLen = Math.min(s.y2 - s.y1, r.y2 - r.y1);
        if (overlap >= minLen * 0.7 && Math.abs(s.y1 - r.y1) <= 8 && Math.abs(s.y2 - r.y2) <= 8) {
          s.x2 = r.x;
          s.y1 = Math.min(s.y1, r.y1);
          s.y2 = Math.max(s.y2, r.y2);
          merged = true;
          break;
        }
      }
      if (!merged) {
        vSegs.push({ x1: r.x, x2: r.x, y1: r.y1, y2: r.y2 });
      }
    }
    const vLines = vSegs
      .filter((s) => (s.x2 - s.x1 + 1) <= Math.max(10, W * 0.03))
      .map((s) => ({ x: (s.x1 + s.x2) / 2, y1: s.y1, y2: s.y2, thickness: s.x2 - s.x1 + 1 }));

    // 3. Build intersection graph between hLines (0..nH-1) and vLines (nH..nH+nV-1)
    const nH = hLines.length;
    const nV = vLines.length;
    const adj = Array.from({ length: nH + nV }, () => []);
    const tol = 5;
    for (let hi = 0; hi < nH; hi++) {
      const hl = hLines[hi];
      for (let vi = 0; vi < nV; vi++) {
        const vl = vLines[vi];
        if (vl.x >= hl.x1 - tol && vl.x <= hl.x2 + tol && hl.y >= vl.y1 - tol && hl.y <= vl.y2 + tol) {
          adj[hi].push(nH + vi);
          adj[nH + vi].push(hi);
        }
      }
    }

    const visited = new Uint8Array(nH + nV);
    const tables = [];
    const rects = [];
    const lines = [];

    function clusterCoords(vals, eps) {
      if (!vals.length) return [];
      const sorted = vals.slice().sort((a, b) => a - b);
      const clusters = [[sorted[0]]];
      for (let i = 1; i < sorted.length; i++) {
        const last = clusters[clusters.length - 1];
        if (sorted[i] - last[last.length - 1] <= eps) {
          last.push(sorted[i]);
        } else {
          clusters.push([sorted[i]]);
        }
      }
      return clusters.map((c) => c.reduce((a, b) => a + b, 0) / c.length);
    }

    for (let i = 0; i < nH + nV; i++) {
      if (visited[i]) continue;
      const compH = [];
      const compV = [];
      const q = [i];
      visited[i] = 1;
      while (q.length) {
        const cur = q.pop();
        if (cur < nH) compH.push(hLines[cur]);
        else compV.push(vLines[cur - nH]);
        for (const nxt of adj[cur]) {
          if (!visited[nxt]) {
            visited[nxt] = 1;
            q.push(nxt);
          }
        }
      }

      if (compH.length >= 2 && compV.length >= 2) {
        const ys = clusterCoords(compH.map((h) => h.y), 6);
        const xs = clusterCoords(compV.map((v) => v.x), 6);
        const numRows = ys.length - 1;
        const numCols = xs.length - 1;

        if (numRows === 1 && numCols === 1) {
          // Single closed rectangle (skip full-image outer screenshot frames)
          const rw = xs[1] - xs[0];
          const rh = ys[1] - ys[0];
          const isOuterFrame =
            xs[0] <= edgeMarginX &&
            ys[0] <= edgeMarginY &&
            xs[1] >= W - 1 - edgeMarginX &&
            ys[1] >= H - 1 - edgeMarginY;
          if (!isOuterFrame && rw >= 24 && rh >= 18) {
            const avgStroke = (compH[0].thickness + compV[0].thickness) / 2;
            rects.push({ x: xs[0], y: ys[0], w: rw, h: rh, strokeWidth: Math.max(1, Math.min(4, avgStroke)) });
          }
          continue;
        }

        if (numRows >= 1 && numCols >= 1 && numRows * numCols >= 2 && numRows <= 30 && numCols <= 20) {
          // Verify border coverage for each internal horizontal & vertical edge to detect merged cells
          const hasHBorder = (r, c) => {
            if (r === 0 || r === numRows) return true;
            const yTarget = ys[r];
            const xStart = xs[c];
            const xEnd = xs[c + 1];
            const span = Math.max(1, xEnd - xStart);
            let covered = 0;
            for (const hl of compH) {
              if (Math.abs(hl.y - yTarget) <= 6) {
                const ov = Math.min(hl.x2, xEnd) - Math.max(hl.x1, xStart);
                if (ov > 0) covered += ov;
              }
            }
            return covered / span >= 0.55;
          };

          const hasVBorder = (r, c) => {
            if (c === 0 || c === numCols) return true;
            const xTarget = xs[c];
            const yStart = ys[r];
            const yEnd = ys[r + 1];
            const span = Math.max(1, yEnd - yStart);
            let covered = 0;
            for (const vl of compV) {
              if (Math.abs(vl.x - xTarget) <= 6) {
                const ov = Math.min(vl.y2, yEnd) - Math.max(vl.y1, yStart);
                if (ov > 0) covered += ov;
              }
            }
            return covered / span >= 0.55;
          };

          // Build cell grid with merged cell detection
          const cells = Array.from({ length: numRows }, (_, r) =>
            Array.from({ length: numCols }, (_, c) => ({
              r,
              c,
              rowspan: 1,
              colspan: 1,
              hidden: false,
              x1: xs[c],
              y1: ys[r],
              x2: xs[c + 1],
              y2: ys[r + 1],
              textItems: [],
            }))
          );

          const cellVisited = Array.from({ length: numRows }, () => new Uint8Array(numCols));
          for (let r = 0; r < numRows; r++) {
            for (let c = 0; c < numCols; c++) {
              if (cellVisited[r][c]) continue;
              // Flood-fill open edges
              const stack = [[r, c]];
              cellVisited[r][c] = 1;
              let minR = r, maxR = r, minC = c, maxC = c;
              const group = [];
              while (stack.length) {
                const [cr, cc] = stack.pop();
                group.push([cr, cc]);
                if (cr < minR) minR = cr;
                if (cr > maxR) maxR = cr;
                if (cc < minC) minC = cc;
                if (cc > maxC) maxC = cc;
                if (cc + 1 < numCols && !cellVisited[cr][cc + 1] && !hasVBorder(cr, cc + 1)) {
                  cellVisited[cr][cc + 1] = 1;
                  stack.push([cr, cc + 1]);
                }
                if (cc - 1 >= 0 && !cellVisited[cr][cc - 1] && !hasVBorder(cr, cc)) {
                  cellVisited[cr][cc - 1] = 1;
                  stack.push([cr, cc - 1]);
                }
                if (cr + 1 < numRows && !cellVisited[cr + 1][cc] && !hasHBorder(cr + 1, cc)) {
                  cellVisited[cr + 1][cc] = 1;
                  stack.push([cr + 1, cc]);
                }
                if (cr - 1 >= 0 && !cellVisited[cr - 1][cc] && !hasHBorder(cr, cc)) {
                  cellVisited[cr - 1][cc] = 1;
                  stack.push([cr - 1, cc]);
                }
              }
              const rs = maxR - minR + 1;
              const cs = maxC - minC + 1;
              // Only merge if flood-filled region forms a complete rectangle
              if (group.length === rs * cs && (rs > 1 || cs > 1)) {
                const master = cells[minR][minC];
                master.rowspan = rs;
                master.colspan = cs;
                master.x2 = xs[maxC + 1];
                master.y2 = ys[maxR + 1];
                for (let rr = minR; rr <= maxR; rr++) {
                  for (let cc = minC; cc <= maxC; cc++) {
                    if (rr === minR && cc === minC) continue;
                    cells[rr][cc].hidden = true;
                    cells[rr][cc].masterR = minR;
                    cells[rr][cc].masterC = minC;
                  }
                }
              }
            }
          }

          const colWidths = [];
          for (let c = 0; c < numCols; c++) colWidths.push(xs[c + 1] - xs[c]);
          const rowHeights = [];
          for (let r = 0; r < numRows; r++) rowHeights.push(ys[r + 1] - ys[r]);

          // Validate table: must have >= 2 visible cells AND real ink along all 4 outer borders
          let visibleCells = 0;
          for (let r = 0; r < numRows; r++) {
            for (let c = 0; c < numCols; c++) {
              if (!cells[r][c].hidden) visibleCells++;
            }
          }
          const outerSpanCovH = (yTarget) => {
            const span = Math.max(1, xs[numCols] - xs[0]);
            let cov = 0;
            for (const hl of compH) {
              if (Math.abs(hl.y - yTarget) <= 6) {
                const ov = Math.min(hl.x2, xs[numCols]) - Math.max(hl.x1, xs[0]);
                if (ov > 0) cov += ov;
              }
            }
            return cov / span;
          };
          const outerSpanCovV = (xTarget) => {
            const span = Math.max(1, ys[numRows] - ys[0]);
            let cov = 0;
            for (const vl of compV) {
              if (Math.abs(vl.x - xTarget) <= 6) {
                const ov = Math.min(vl.y2, ys[numRows]) - Math.max(vl.y1, ys[0]);
                if (ov > 0) cov += ov;
              }
            }
            return cov / span;
          };
          const outerValid =
            visibleCells >= 2 &&
            outerSpanCovH(ys[0]) >= 0.55 &&
            outerSpanCovH(ys[numRows]) >= 0.55 &&
            outerSpanCovV(xs[0]) >= 0.55 &&
            outerSpanCovV(xs[numCols]) >= 0.55;

          if (!outerValid) continue;

          const avgStroke =
            (compH.reduce((s, h) => s + h.thickness, 0) / compH.length +
              compV.reduce((s, v) => s + v.thickness, 0) / compV.length) / 2;

          tables.push({
            x: xs[0],
            y: ys[0],
            w: xs[numCols] - xs[0],
            h: ys[numRows] - ys[0],
            rows: numRows,
            cols: numCols,
            xs,
            ys,
            colWidths,
            rowHeights,
            strokeWidth: Math.max(1, Math.min(3, avgStroke)),
            cells,
          });
        }
      } else {
        // Standalone lines: suppress stray edge fragments and lines cutting through text boxes
        const lineOverlapsText = (x1, y1, x2, y2) => {
          if (!Array.isArray(textBoxes) || !textBoxes.length) return false;
          const isHoriz = Math.abs(y2 - y1) <= Math.abs(x2 - x1);
          const len = Math.max(1, isHoriz ? Math.abs(x2 - x1) : Math.abs(y2 - y1));
          for (const tb of textBoxes) {
            if (isHoriz) {
              // Ignore horizontal lines cutting across the middle 75% of a text box
              const yMid1 = tb.y1 + tb.h * 0.12;
              const yMid2 = tb.y2 - tb.h * 0.12;
              if (y1 >= yMid1 && y1 <= yMid2) {
                const ov = Math.min(x2, tb.x2) - Math.max(x1, tb.x1);
                if (ov > 0 && ov / len >= 0.3) return true;
              }
            } else {
              if (x1 >= tb.x1 - 2 && x1 <= tb.x2 + 2) {
                const ov = Math.min(y2, tb.y2) - Math.max(y1, tb.y1);
                if (ov > 0 && ov / len >= 0.3) return true;
              }
            }
          }
          return false;
        };

        const lineHugsFilledBlock = (x1, y1, x2, y2) => {
          if (!Array.isArray(filledBlocks) || !filledBlocks.length) return false;
          const isHoriz = Math.abs(y2 - y1) <= Math.abs(x2 - x1);
          const len = Math.max(1, isHoriz ? Math.abs(x2 - x1) : Math.abs(y2 - y1));
          for (const fb of filledBlocks) {
            if (isHoriz) {
              if (y1 >= fb.y - 4 && y1 <= fb.y + fb.h + 4) {
                const ov = Math.min(x2, fb.x + fb.w) - Math.max(x1, fb.x);
                if (ov > 0 && ov / len >= 0.7) return true;
              }
            } else {
              if (x1 >= fb.x - 4 && x1 <= fb.x + fb.w + 4) {
                const ov = Math.min(y2, fb.y + fb.h) - Math.max(y1, fb.y);
                if (ov > 0 && ov / len >= 0.7) return true;
              }
            }
          }
          return false;
        };

        for (const hl of compH) {
          const len = hl.x2 - hl.x1;
          if (len < Math.max(40, W * 0.14)) continue;
          if (hl.y <= edgeMarginY || hl.y >= H - 1 - edgeMarginY) continue;
          if ((hl.y < H * 0.13 || hl.y > H * 0.87) && len < W * 0.45) continue;
          if ((hl.x1 <= borderTrim + 2 || hl.x2 >= W - 1 - borderTrim - 2) && len < W * 0.55) continue;
          if (lineOverlapsText(hl.x1, hl.y, hl.x2, hl.y)) continue;
          if (lineHugsFilledBlock(hl.x1, hl.y, hl.x2, hl.y)) continue;
          lines.push({ x1: hl.x1, y1: hl.y, x2: hl.x2, y2: hl.y, strokeWidth: Math.max(1, Math.min(4, hl.thickness)) });
        }
        for (const vl of compV) {
          const len = vl.y2 - vl.y1;
          if (len < Math.max(36, H * 0.2)) continue;
          if (vl.x <= edgeMarginX || vl.x >= W - 1 - edgeMarginX) continue;
          if ((vl.x < W * 0.11 || vl.x > W * 0.89) && len < H * 0.45) continue;
          if ((vl.y1 <= borderTrim + 2 || vl.y2 >= H - 1 - borderTrim - 2) && len < H * 0.55) continue;
          if (lineOverlapsText(vl.x, vl.y1, vl.x, vl.y2)) continue;
          if (lineHugsFilledBlock(vl.x, vl.y1, vl.x, vl.y2)) continue;
          lines.push({ x1: vl.x, y1: vl.y1, x2: vl.x, y2: vl.y2, strokeWidth: Math.max(1, Math.min(4, vl.thickness)) });
        }
      }
    }

    return { tables, rects, lines, dark, thresh };
  }

  // =========================================================================
  // Stage 3: PP-OCRv6 Text Detection (det.onnx) & Recognition (rec.onnx)
  // =========================================================================
  async function detectTextBoxes(srcCanvas, onProgress) {
    const ort = global.ort;
    const srcW = srcCanvas.width;
    const srcH = srcCanvas.height;

    const maxSide = 960;
    const scale = Math.min(1, maxSide / Math.max(srcW, srcH));
    const scaledW = Math.max(32, Math.round(srcW * scale));
    const scaledH = Math.max(32, Math.round(srcH * scale));
    const detW = Math.ceil(scaledW / 32) * 32;
    const detH = Math.ceil(scaledH / 32) * 32;

    const detCanvas = createCanvas(detW, detH);
    let rgba;
    try {
      const dCtx = detCanvas.getContext("2d");
      dCtx.fillStyle = "#ffffff";
      dCtx.fillRect(0, 0, detW, detH);
      dCtx.drawImage(srcCanvas, 0, 0, srcW, srcH, 0, 0, scaledW, scaledH);
      rgba = dCtx.getImageData(0, 0, detW, detH).data;
    } finally {
      releaseCanvas(detCanvas);
    }

    const mean = [0.485, 0.456, 0.406];
    const std = [0.229, 0.224, 0.225];
    const hw = detW * detH;
    const input = new Float32Array(3 * hw);
    for (let i = 0, p = 0; i < hw; i++, p += 4) {
      input[i] = (rgba[p] / 255 - mean[0]) / std[0];
      input[hw + i] = (rgba[p + 1] / 255 - mean[1]) / std[1];
      input[2 * hw + i] = (rgba[p + 2] / 255 - mean[2]) / std[2];
    }
    rgba = null;

    if (onProgress) onProgress("正在运行 PP-OCRv6 文本区域检测...", 62);
    const inputName = state.detSession.inputNames[0] || "x";
    const outName = state.detSession.outputNames[0] || "fetch_name_0";
    const inputTensor = new ort.Tensor("float32", input, [1, 3, detH, detW]);
    let outMap = null;
    let prob = null;
    try {
      outMap = await state.detSession.run({ [inputName]: inputTensor });
      const outTensor = outMap[outName];
      const outData = typeof outTensor.getData === "function" ? await outTensor.getData() : outTensor.data;
      prob = new Float32Array(outData);
    } finally {
      disposeTensor(inputTensor);
      disposeOutMap(outMap);
      outMap = null;
    }

    const mask = new Uint8Array(hw);
    for (let i = 0; i < hw; i++) if (prob[i] > 0.3) mask[i] = 1;

    const visited = new Uint8Array(hw);
    const qx = new Int32Array(hw);
    const qy = new Int32Array(hw);
    const boxes = [];

    for (let y = 0; y < scaledH; y++) {
      for (let x = 0; x < scaledW; x++) {
        const idx = y * detW + x;
        if (!mask[idx] || visited[idx]) continue;
        let head = 0, tail = 0;
        qx[tail] = x;
        qy[tail] = y;
        tail++;
        visited[idx] = 1;
        let minX = x, maxX = x, minY = y, maxY = y, sumP = 0, count = 0;
        while (head < tail) {
          const cx = qx[head], cy = qy[head];
          head++;
          const ci = cy * detW + cx;
          sumP += prob[ci];
          count++;
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;

          if (cx + 1 < scaledW) { const ni = ci + 1; if (mask[ni] && !visited[ni]) { visited[ni] = 1; qx[tail] = cx + 1; qy[tail] = cy; tail++; } }
          if (cx - 1 >= 0) { const ni = ci - 1; if (mask[ni] && !visited[ni]) { visited[ni] = 1; qx[tail] = cx - 1; qy[tail] = cy; tail++; } }
          if (cy + 1 < scaledH) { const ni = ci + detW; if (mask[ni] && !visited[ni]) { visited[ni] = 1; qx[tail] = cx; qy[tail] = cy + 1; tail++; } }
          if (cy - 1 >= 0) { const ni = ci - detW; if (mask[ni] && !visited[ni]) { visited[ni] = 1; qx[tail] = cx; qy[tail] = cy - 1; tail++; } }
        }

        const avgScore = count > 0 ? sumP / count : 0;
        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        if (count >= 10 && avgScore >= 0.48 && bw >= 4 && bh >= 4) {
          // DBNet unclip expansion back to true tight text bounds
          const padY = Math.max(3, Math.round(bh * 0.42));
          const padX = Math.max(4, Math.round(bh * 0.42));
          const ox1 = Math.max(0, Math.round((minX - padX) / scale));
          const oy1 = Math.max(0, Math.round((minY - padY) / scale));
          const ox2 = Math.min(srcW - 1, Math.round((maxX + padX) / scale));
          const oy2 = Math.min(srcH - 1, Math.round((maxY + padY) / scale));
          boxes.push({
            x1: ox1,
            y1: oy1,
            x2: ox2,
            y2: oy2,
            w: ox2 - ox1 + 1,
            h: oy2 - oy1 + 1,
            detScore: avgScore,
          });
        }
      }
    }

    // Sort top-to-bottom, left-to-right
    boxes.sort((a, b) => (Math.abs(a.y1 - b.y1) <= Math.min(a.h, b.h) * 0.5 ? a.x1 - b.x1 : a.y1 - b.y1));
    return boxes;
  }

  async function recognizeTextBoxes(srcCanvas, imageData, boxes, filledBlocks, onProgress) {
    const ort = global.ort;
    const dict = state.dict;
    const recH = 48;
    const cropCanvas = createCanvas(64, recH);
    const cropCtx = cropCanvas.getContext("2d", { willReadFrequently: true });
    const inputName = state.recSession.inputNames[0] || "x";
    const outName = state.recSession.outputNames[0] || "fetch_name_0";

    const runRecPass = async (rgba, recW, invert) => {
      const rhw = recW * recH;
      const input = new Float32Array(3 * rhw);
      for (let idx = 0, p = 0; idx < rhw; idx++, p += 4) {
        const b = invert ? 255 - rgba[p + 2] : rgba[p + 2];
        const g = invert ? 255 - rgba[p + 1] : rgba[p + 1];
        const r = invert ? 255 - rgba[p] : rgba[p];
        // PP-OCRv6 rec expects BGR normalized to [-1, 1]
        input[idx] = (b / 255 - 0.5) / 0.5;
        input[rhw + idx] = (g / 255 - 0.5) / 0.5;
        input[2 * rhw + idx] = (r / 255 - 0.5) / 0.5;
      }

      const recTensor = new ort.Tensor("float32", input, [1, 3, recH, recW]);
      let outMap = null;
      let text = "";
      let confSum = 0;
      let confN = 0;
      try {
        outMap = await state.recSession.run({ [inputName]: recTensor });
        const outTensor = outMap[outName];
        const data = typeof outTensor.getData === "function" ? await outTensor.getData() : outTensor.data;
        const T = outTensor.dims[1];
        const C = outTensor.dims[2];

        let prev = 0;
        for (let t = 0; t < T; t++) {
          const base = t * C;
          let bestIdx = 0;
          let bestVal = -Infinity;
          for (let c = 0; c < C; c++) {
            const v = data[base + c];
            if (v > bestVal) {
              bestVal = v;
              bestIdx = c;
            }
          }
          if (bestIdx !== 0 && bestIdx !== prev && bestIdx < dict.length) {
            text += dict[bestIdx];
            confSum += bestVal;
            confN++;
          }
          prev = bestIdx;
        }
      } finally {
        disposeTensor(recTensor);
        disposeOutMap(outMap);
        outMap = null;
      }
      text = text.trim();
      const score = confN > 0 ? confSum / confN : 0;
      return { text, score };
    };

    const results = [];
    try {
      for (let i = 0; i < boxes.length; i++) {
        const box = boxes[i];
        if (onProgress) {
          const pct = 66 + Math.round(((i + 1) / Math.max(1, boxes.length)) * 30);
          onProgress(`PP-OCRv6 文字识别 (${i + 1}/${boxes.length})...`, pct);
        }

        const bw = Math.max(1, box.w);
        const bh = Math.max(1, box.h);
        const recW = Math.max(16, Math.min(960, Math.ceil(((bw / bh) * recH) / 4) * 4));

        cropCanvas.width = recW;
        cropCanvas.height = recH;
        cropCtx.fillStyle = "#ffffff";
        cropCtx.fillRect(0, 0, recW, recH);
        cropCtx.imageSmoothingEnabled = true;
        cropCtx.imageSmoothingQuality = "high";
        cropCtx.drawImage(srcCanvas, box.x1, box.y1, bw, bh, 0, 0, recW, recH);

        const rgba = cropCtx.getImageData(0, 0, recW, recH).data;
        const style = analyzeTextStyle(imageData, box, filledBlocks);

        let rec = await runRecPass(rgba, recW, false);
        // For reversed text (light text on dark background), retry inverted if confidence is low
        if (style.isInverted && (!rec.text || rec.score < 0.72)) {
          const invRec = await runRecPass(rgba, recW, true);
          if (invRec.text && invRec.score > rec.score) {
            rec = invRec;
          }
        }

        if (!rec.text || rec.score < 0.45) continue;

        results.push({
          text: rec.text,
          score: rec.score,
          x1: box.x1,
          y1: box.y1,
          x2: box.x2,
          y2: box.y2,
          w: box.w,
          h: box.h,
          bold: style.bold,
          color: style.color,
        });

        // Yield briefly to keep WebView2 UI smooth
        if (i % 4 === 3) await new Promise((r) => setTimeout(r, 0));
      }
    } finally {
      releaseCanvas(cropCanvas);
    }
    return results;
  }

  // =========================================================================
  // Stage 4: Full Pipeline + Deduplication + Table Cell Assignment
  // =========================================================================
  function isOverlapping(a, b, pad = 0) {
    return !(a.x2 < b.x1 - pad || a.x1 > b.x2 + pad || a.y2 < b.y1 - pad || a.y1 > b.y2 + pad);
  }

  function overlapRatio(inner, outer) {
    const ox = Math.max(0, Math.min(inner.x2, outer.x2) - Math.max(inner.x1, outer.x1));
    const oy = Math.max(0, Math.min(inner.y2, outer.y2) - Math.max(inner.y1, outer.y1));
    const area = Math.max(1, inner.w * inner.h);
    return (ox * oy) / area;
  }

  async function recognize(imageEl, options = {}, onProgress = null) {
    clearIdleTimer();
    const tStart = performance.now();
    const enableBarcode = options.barcode !== false;
    const enableTable = options.table !== false;
    const enableText = options.text !== false;

    const srcW = imageEl.naturalWidth || imageEl.width;
    const srcH = imageEl.naturalHeight || imageEl.height;
    if (!srcW || !srcH) throw new Error("图片尺寸无效");

    // Normalize very large camera photos to max 1600px while keeping crisp screenshots untouched
    const normScale = Math.min(1, 1600 / Math.max(srcW, srcH));
    const W = Math.max(32, Math.round(srcW * normScale));
    const H = Math.max(32, Math.round(srcH * normScale));

    const canvas = createCanvas(W, H);
    try {
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, W, H);
      ctx.drawImage(imageEl, 0, 0, W, H);
      const imageData = ctx.getImageData(0, 0, W, H);

      // Build Otsu binary mask once (shared by fallback barcode detector & table/line detector)
      const binMask = buildBinaryMask(imageData);

      // 1. Barcodes / QR codes (ZXing exact decode + visual placeholder fallback)
      let barcodes = [];
      if (enableBarcode) {
        if (onProgress) onProgress("正在识别条码与二维码...", 8);
        barcodes = await detectBarcodes(imageData);
        const fallbacks = detectFallbackBarcodes(binMask.dark, W, H, barcodes);
        if (fallbacks.length) {
          barcodes = barcodes.concat(fallbacks);
        }
      }

      // 2. Run PP-OCRv6 Text Detection FIRST (when enabled) so text strokes are excluded from line/table extraction
      let rawBoxes = [];
      if (enableText) {
        await ensureOcrReady(onProgress, { useGpu: options.useGpu });
        try {
          rawBoxes = await detectTextBoxes(canvas, onProgress);
        } catch (err) {
          if (state.activeProvider === "webgpu") {
            console.warn("[LabelOcrEngine] WebGPU det inference failed, falling back to WASM:", err);
            state.gpuRuntimeFailed = true;
            state.gpuSupport = { supported: false, provider: "wasm", reason: "GPU 推理失败，已自动回退 CPU" };
            await releaseOcrSessionsOnly();
            await ensureOcrReady(onProgress, { useGpu: false });
            rawBoxes = await detectTextBoxes(canvas, onProgress);
          } else {
            throw err;
          }
        }
      }

      // 3. Background color blocks, bordered tables, rects, lines (masking out barcodes & text interiors)
      let tables = [];
      let rects = [];
      let lines = [];
      let filledBlocks = [];
      const pageBgRgb = estimatePageBackgroundRgb(imageData);
      if (enableTable || enableText) {
        if (onProgress) onProgress("正在分析色块、表格结构与线条...", 64);
        filledBlocks = detectFilledColorBlocks(imageData, barcodes, rawBoxes, pageBgRgb);
        const struct = detectTablesAndLines(imageData, barcodes, binMask, rawBoxes, filledBlocks);
        if (enableTable) {
          tables = struct.tables;
          applyTableCellBackgrounds(imageData, tables, rawBoxes, pageBgRgb);
          // Avoid duplicate standalone rect if a filled block is already captured as a shaded table cell
          const standaloneFilled = filledBlocks.filter((fb) => {
            const fbBox = { x1: fb.x, y1: fb.y, x2: fb.x + fb.w, y2: fb.y + fb.h, w: fb.w, h: fb.h };
            for (const tbl of tables) {
              for (let r = 0; r < tbl.rows; r++) {
                for (let c = 0; c < tbl.cols; c++) {
                  const cell = tbl.cells[r][c];
                  if (cell.hidden || !cell.fill) continue;
                  const cellBox = { x1: cell.x1, y1: cell.y1, x2: cell.x2, y2: cell.y2, w: cell.x2 - cell.x1, h: cell.y2 - cell.y1 };
                  if (overlapRatio(fbBox, cellBox) >= 0.72) return false;
                }
              }
            }
            return true;
          });
          rects = standaloneFilled.concat(struct.rects);
          lines = struct.lines;
        }
      }

      // 4. PP-OCRv6 Text Recognition
      let texts = [];
      if (enableText) {
        // Filter boxes fully inside detected barcodes/QR codes before running rec.onnx
        const filteredBoxes = rawBoxes.filter((tb) => {
          for (const bc of barcodes) {
            if (overlapRatio(tb, bc) > 0.45) return false;
          }
          return true;
        });

        let recognized;
        try {
          recognized = await recognizeTextBoxes(canvas, imageData, filteredBoxes, filledBlocks, onProgress);
        } catch (err) {
          if (state.activeProvider === "webgpu") {
            console.warn("[LabelOcrEngine] WebGPU rec inference failed, falling back to WASM:", err);
            state.gpuRuntimeFailed = true;
            state.gpuSupport = { supported: false, provider: "wasm", reason: "GPU 推理失败，已自动回退 CPU" };
            await releaseOcrSessionsOnly();
            await ensureOcrReady(onProgress, { useGpu: false });
            recognized = await recognizeTextBoxes(canvas, imageData, filteredBoxes, filledBlocks, onProgress);
          } else {
            throw err;
          }
        }

        // Filter human-readable text directly underneath 1D barcodes (and adopt it for placeholder 1D barcodes)
        const cleanTexts = recognized.filter((item) => {
          const cleanItemText = item.text.replace(/\s+/g, "");
          for (const bc of barcodes) {
            if (bc.kind !== "barcode") continue;
            const isBelow =
              item.y1 >= bc.y2 - bc.h * 0.2 &&
              item.y1 <= bc.y2 + Math.max(24, bc.h * 0.6) &&
              item.x1 >= bc.x1 - 24 &&
              item.x2 <= bc.x2 + 24;
            if (!isBelow || !cleanItemText) continue;

            if (bc.isPlaceholder && /^[A-Za-z0-9\-_.+*\/]{4,40}$/.test(cleanItemText)) {
              // Upgrade placeholder 1D barcode content using the readable text right below it
              bc.text = cleanItemText;
              bc.hasHumanText = true;
              return false;
            }
            const cleanBcText = bc.text.replace(/\s+/g, "");
            if (cleanBcText.includes(cleanItemText) || cleanItemText.includes(cleanBcText)) {
              bc.hasHumanText = true;
              return false;
            }
          }
          return true;
        });

        // Assign text items into table cells when center lies inside a table
        for (const item of cleanTexts) {
          const cx = (item.x1 + item.x2) / 2;
          const cy = (item.y1 + item.y2) / 2;
          let assigned = false;

          for (const tbl of tables) {
            if (cx >= tbl.x && cx <= tbl.x + tbl.w && cy >= tbl.y && cy <= tbl.y + tbl.h) {
              let rIdx = -1, cIdx = -1;
              for (let r = 0; r < tbl.rows; r++) {
                if (cy >= tbl.ys[r] && cy <= tbl.ys[r + 1]) { rIdx = r; break; }
              }
              for (let c = 0; c < tbl.cols; c++) {
                if (cx >= tbl.xs[c] && cx <= tbl.xs[c + 1]) { cIdx = c; break; }
              }
              if (rIdx >= 0 && cIdx >= 0) {
                let cell = tbl.cells[rIdx][cIdx];
                if (cell.hidden && typeof cell.masterR === "number") {
                  cell = tbl.cells[cell.masterR][cell.masterC];
                }
                cell.textItems.push(item);
                assigned = true;
                break;
              }
            }
          }

          if (!assigned) {
            texts.push(item);
          }
        }

        // Finalize text content, alignment & font size inside each table cell
        for (const tbl of tables) {
          for (let r = 0; r < tbl.rows; r++) {
            for (let c = 0; c < tbl.cols; c++) {
              const cell = tbl.cells[r][c];
              if (cell.hidden || !cell.textItems.length) continue;
              cell.textItems.sort((a, b) => (Math.abs(a.y1 - b.y1) <= Math.min(a.h, b.h) * 0.5 ? a.x1 - b.x1 : a.y1 - b.y1));
              // Group items on same line vs separate lines
              const lineGroups = [];
              for (const it of cell.textItems) {
                const last = lineGroups[lineGroups.length - 1];
                if (last && Math.abs(((it.y1 + it.y2) / 2) - last.cy) <= Math.min(it.h, last.h) * 0.6) {
                  last.items.push(it);
                } else {
                  lineGroups.push({ cy: (it.y1 + it.y2) / 2, h: it.h, items: [it] });
                }
              }
              cell.text = lineGroups.map((lg) => lg.items.map((x) => x.text).join(" ")).join("\n");
              cell.avgTextH = cell.textItems.reduce((s, it) => s + it.h, 0) / cell.textItems.length;
              cell.bold = false;
              cell.textFill = (cell.textItems[0] && cell.textItems[0].color) || "#000000";

              // Estimate horizontal alignment inside cell
              const minX = Math.min(...cell.textItems.map((it) => it.x1));
              const maxX = Math.max(...cell.textItems.map((it) => it.x2));
              const leftPad = Math.max(0, minX - cell.x1);
              const rightPad = Math.max(0, cell.x2 - maxX);
              const cellW = Math.max(1, cell.x2 - cell.x1);
              if (leftPad < cellW * 0.16 && rightPad > leftPad * 1.8) {
                cell.textAlign = "left";
              } else if (rightPad < cellW * 0.16 && leftPad > rightPad * 1.8) {
                cell.textAlign = "right";
              } else {
                cell.textAlign = "center";
              }
              cell.textItems = null;
            }
          }
        }
      }

      if (onProgress) onProgress("识别完成", 100);
      return {
        width: W,
        height: H,
        barcodes,
        tables,
        texts,
        lines,
        rects,
        provider: enableText ? (state.activeProvider || "wasm") : "wasm",
        elapsedMs: Math.round(performance.now() - tStart),
      };
    } finally {
      releaseCanvas(canvas);
      if (typeof ImageBitmap !== "undefined" && imageEl instanceof ImageBitmap) {
        try { imageEl.close(); } catch (_) {}
      }
      scheduleIdleRelease();
    }
  }

  // =========================================================================
  // Stage 5: 4-Corner Perspective Correction & Crop (Exact Homography + Bilinear)
  // =========================================================================
  function solveLinear8(A, b) {
    const n = 8;
    const M = A.map((row, i) => [...row, b[i]]);
    for (let col = 0; col < n; col++) {
      let pivot = col;
      let maxAbs = Math.abs(M[col][col]);
      for (let r = col + 1; r < n; r++) {
        const v = Math.abs(M[r][col]);
        if (v > maxAbs) {
          maxAbs = v;
          pivot = r;
        }
      }
      if (maxAbs < 1e-10) return null;
      if (pivot !== col) {
        const tmp = M[col];
        M[col] = M[pivot];
        M[pivot] = tmp;
      }
      const diag = M[col][col];
      for (let c = col; c <= n; c++) M[col][c] /= diag;
      for (let r = 0; r < n; r++) {
        if (r === col) continue;
        const f = M[r][col];
        if (f === 0) continue;
        for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
      }
    }
    return M.map((row) => row[n]);
  }

  function computeHomography(dstPts, srcPts) {
    const A = [];
    const b = [];
    for (let i = 0; i < 4; i++) {
      const x = dstPts[i].x, y = dstPts[i].y;
      const u = srcPts[i].x, v = srcPts[i].y;
      A.push([x, y, 1, 0, 0, 0, -x * u, -y * u]);
      b.push(u);
      A.push([0, 0, 0, x, y, 1, -x * v, -y * v]);
      b.push(v);
    }
    const h = solveLinear8(A, b);
    if (!h) return null;
    return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  }

  function isConvexQuad(pts) {
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % 4];
      const c = pts[(i + 2) % 4];
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (Math.abs(cross) < 1e-3) return false;
      const s = cross > 0 ? 1 : -1;
      if (sign === 0) sign = s;
      else if (sign !== s) return false;
    }
    return true;
  }

  function canvasToPngBlob(canvas) {
    if (typeof canvas.convertToBlob === "function") {
      return canvas.convertToBlob({ type: "image/png" });
    }
    return new Promise((resolve, reject) => {
      if (typeof canvas.toBlob === "function") {
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error("画布导出图片失败"));
        }, "image/png");
      } else {
        reject(new Error("当前环境不支持画布导出"));
      }
    });
  }

  async function warpPerspectiveToBlob(imageEl, corners) {
    if (!imageEl || !Array.isArray(corners) || corners.length !== 4) {
      throw new Error("无效的四角坐标");
    }
    const srcW = imageEl.naturalWidth || imageEl.width;
    const srcH = imageEl.naturalHeight || imageEl.height;
    if (!srcW || !srcH) throw new Error("图片尺寸无效");

    // Clamp corners inside source image bounds
    const pts = corners.map((p) => ({
      x: Math.max(0, Math.min(srcW, Number(p.x) || 0)),
      y: Math.max(0, Math.min(srcH, Number(p.y) || 0)),
    }));
    if (!isConvexQuad(pts)) {
      throw new Error("四个角点不能交叉或共线，请重新调整角点位置");
    }

    const [tl, tr, br, bl] = pts;
    const topW = Math.hypot(tr.x - tl.x, tr.y - tl.y);
    const botW = Math.hypot(br.x - bl.x, br.y - bl.y);
    const leftH = Math.hypot(bl.x - tl.x, bl.y - tl.y);
    const rightH = Math.hypot(br.x - tr.x, br.y - tr.y);

    let outW = Math.max(32, Math.round(Math.max(topW, botW)));
    let outH = Math.max(32, Math.round(Math.max(leftH, rightH)));
    const maxSide = 1600;
    if (Math.max(outW, outH) > maxSide) {
      const s = maxSide / Math.max(outW, outH);
      outW = Math.max(32, Math.round(outW * s));
      outH = Math.max(32, Math.round(outH * s));
    }

    // Fast path: axis-aligned rectangular crop
    const eps = 0.75;
    const isAxisRect =
      Math.abs(tl.y - tr.y) <= eps &&
      Math.abs(bl.y - br.y) <= eps &&
      Math.abs(tl.x - bl.x) <= eps &&
      Math.abs(tr.x - br.x) <= eps &&
      tr.x > tl.x + 4 &&
      bl.y > tl.y + 4;

    const outCanvas = document.createElement("canvas");
    outCanvas.width = outW;
    outCanvas.height = outH;
    let srcCanvas = null;

    try {
      const outCtx = outCanvas.getContext("2d");
      outCtx.fillStyle = "#ffffff";
      outCtx.fillRect(0, 0, outW, outH);

      if (isAxisRect) {
        outCtx.imageSmoothingEnabled = true;
        outCtx.imageSmoothingQuality = "high";
        outCtx.drawImage(imageEl, tl.x, tl.y, tr.x - tl.x, bl.y - tl.y, 0, 0, outW, outH);
      } else {
        // Bilinear projective warp
        const H = computeHomography(
          [
            { x: 0, y: 0 },
            { x: outW - 1, y: 0 },
            { x: outW - 1, y: outH - 1 },
            { x: 0, y: outH - 1 },
          ],
          pts
        );
        if (!H) throw new Error("透视矩阵求解失败，请调整四个角点");

        srcCanvas = document.createElement("canvas");
        srcCanvas.width = srcW;
        srcCanvas.height = srcH;
        const srcCtx = srcCanvas.getContext("2d", { willReadFrequently: true });
        srcCtx.fillStyle = "#ffffff";
        srcCtx.fillRect(0, 0, srcW, srcH);
        srcCtx.drawImage(imageEl, 0, 0, srcW, srcH);
        const srcData = srcCtx.getImageData(0, 0, srcW, srcH).data;

        const outImg = outCtx.createImageData(outW, outH);
        const dstData = outImg.data;
        const [h0, h1, h2, h3, h4, h5, h6, h7] = H;
        const maxX = srcW - 1;
        const maxY = srcH - 1;

        for (let y = 0; y < outH; y++) {
          const rowU = h1 * y + h2;
          const rowV = h4 * y + h5;
          const rowW = h7 * y + 1;
          let dstOff = y * outW * 4;
          for (let x = 0; x < outW; x++) {
            const denom = h6 * x + rowW;
            const sx = (h0 * x + rowU) / denom;
            const sy = (h3 * x + rowV) / denom;
            if (sx >= 0 && sx <= maxX && sy >= 0 && sy <= maxY) {
              const x0 = sx | 0;
              const y0 = sy | 0;
              const x1 = x0 < maxX ? x0 + 1 : maxX;
              const y1 = y0 < maxY ? y0 + 1 : maxY;
              const fx = sx - x0;
              const fy = sy - y0;
              const w00 = (1 - fx) * (1 - fy);
              const w10 = fx * (1 - fy);
              const w01 = (1 - fx) * fy;
              const w11 = fx * fy;

              const i00 = (y0 * srcW + x0) * 4;
              const i10 = (y0 * srcW + x1) * 4;
              const i01 = (y1 * srcW + x0) * 4;
              const i11 = (y1 * srcW + x1) * 4;

              dstData[dstOff] = Math.round(srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11);
              dstData[dstOff + 1] = Math.round(srcData[i00 + 1] * w00 + srcData[i10 + 1] * w10 + srcData[i01 + 1] * w01 + srcData[i11 + 1] * w11);
              dstData[dstOff + 2] = Math.round(srcData[i00 + 2] * w00 + srcData[i10 + 2] * w10 + srcData[i01 + 2] * w01 + srcData[i11 + 2] * w11);
              dstData[dstOff + 3] = 255;
            } else {
              dstData[dstOff] = 255;
              dstData[dstOff + 1] = 255;
              dstData[dstOff + 2] = 255;
              dstData[dstOff + 3] = 255;
            }
            dstOff += 4;
          }
        }
        outCtx.putImageData(outImg, 0, 0);
      }

      const blob = await canvasToPngBlob(outCanvas);
      return { blob, width: outW, height: outH };
    } finally {
      releaseCanvas(srcCanvas);
      releaseCanvas(outCanvas);
    }
  }

  async function rotateImage90ToBlob(imageEl, clockwise = true) {
    const srcW = imageEl.naturalWidth || imageEl.width;
    const srcH = imageEl.naturalHeight || imageEl.height;
    if (!srcW || !srcH) throw new Error("图片尺寸无效");

    const outW = srcH;
    const outH = srcW;
    const outCanvas = document.createElement("canvas");
    outCanvas.width = outW;
    outCanvas.height = outH;
    try {
      const ctx = outCanvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, outW, outH);
      ctx.translate(outW / 2, outH / 2);
      ctx.rotate(clockwise ? Math.PI / 2 : -Math.PI / 2);
      ctx.drawImage(imageEl, -srcW / 2, -srcH / 2, srcW, srcH);
      const blob = await canvasToPngBlob(outCanvas);
      return { blob, width: outW, height: outH };
    } finally {
      releaseCanvas(outCanvas);
    }
  }

  global.LabelOcrEngine = {
    recognize,
    ensureOcrReady,
    ensureZxingReady,
    detectGpuSupport,
    detectFilledColorBlocks,
    estimatePageBackgroundRgb,
    analyzeTextStyle,
    getActiveProvider: () => state.activeProvider,
    releaseSessions,
    warpPerspectiveToBlob,
    rotateImage90ToBlob,
    isLoaded: () => !!(state.detSession && state.recSession && state.dict),
  };
})(typeof self !== "undefined" ? self : window);
