/* Dedicated Web Worker for LabelOcrEngine (ONNX Runtime GPU/CPU + ZXing).
 * Isolates heavy model weights (~132MB) and WebAssembly.Memory outside the main UI thread
 * so worker.terminate() returns 100% of WASM heap + WebGPU VRAM to the OS after OCR finishes.
 */
(function () {
  "use strict";

  try {
    self.__OCR_WEIGHT_BASE = new URL("../weight", self.location.href).href.replace(/\/$/, "");
  } catch (_) {
    self.__OCR_WEIGHT_BASE = "../weight";
  }

  importScripts("./label-ocr.js");

  self.onmessage = async function (ev) {
    const msg = ev && ev.data;
    if (!msg || typeof msg !== "object") return;
    const { id, type } = msg;

    try {
      if (type === "recognize") {
        const bitmap = msg.imageBitmap;
        const opts = msg.options || {};
        const result = await self.LabelOcrEngine.recognize(bitmap, opts, function (text, pct) {
          self.postMessage({ type: "progress", id, msg: text, pct });
        });
        let gpuSupport = null;
        try {
          gpuSupport = await self.LabelOcrEngine.detectGpuSupport();
        } catch (_) {}
        self.postMessage({ type: "result", id, result, gpuSupport });
        return;
      }

      if (type === "detectGpu") {
        const gpuSupport = await self.LabelOcrEngine.detectGpuSupport();
        self.postMessage({ type: "result", id, result: gpuSupport });
        return;
      }

      if (type === "release") {
        if (self.LabelOcrEngine && typeof self.LabelOcrEngine.releaseSessions === "function") {
          await self.LabelOcrEngine.releaseSessions();
        }
        self.postMessage({ type: "result", id, result: true });
        return;
      }

      throw new Error("未知的 OCR Worker 指令: " + String(type));
    } catch (err) {
      if (msg && msg.imageBitmap && typeof msg.imageBitmap.close === "function") {
        try { msg.imageBitmap.close(); } catch (_) {}
      }
      self.postMessage({
        type: "error",
        id,
        error: (err && err.message) ? err.message : String(err || "OCR Worker 异常"),
      });
    }
  };
})();
