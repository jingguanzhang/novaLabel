// 画布与吸附设置（状态栏右下角）
// - 显示：画布背景色（标签区域外）、工作区背景网点、画布网格（网格间距可调）
// - 吸附：总开关、对齐画布边缘/中心、对齐其他元素、吸附到网格、吸附距离、显示参考线
// 设置为全局偏好，保存在 localStorage，不写入工程文件。按住 Alt 拖动可临时关闭吸附。
import { editor } from "./editor-instance.js";

const STORAGE_KEY = "novalabel.snapSettings.v1";
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

const DEFAULTS = Object.freeze({
  workspaceBg: "#edf1f5", // 画布背景色（标签区域外）
  showDots: true, // 工作区背景网点
  showGrid: false, // 画布网格
  gridMm: 5, // 网格间距 (mm)
  enabled: true, // 启用吸附（总开关）
  toCanvas: true, // 对齐画布边缘与中心
  toObjects: true, // 对齐其他元素
  toGrid: false, // 吸附到网格
  threshold: 6, // 吸附距离（屏幕像素）
  showGuides: true, // 显示对齐参考线
});

function normalizeHexColor(value, fallback) {
  const s = String(value || "").trim().toLowerCase();
  return HEX_COLOR_RE.test(s) ? s : fallback;
}

function computeWorkspaceDotColor(hex) {
  const c = normalizeHexColor(hex, DEFAULTS.workspaceBg);
  if (c === DEFAULTS.workspaceBg) return "#cbd5e1";
  const r = parseInt(c.slice(1, 3), 16);
  const g = parseInt(c.slice(3, 5), 16);
  const b = parseInt(c.slice(5, 7), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance < 0.5 ? "rgba(255, 255, 255, 0.22)" : "rgba(15, 23, 42, 0.16)";
}

const GRID_PRESETS = [0.5, 1, 2, 2.5, 5, 10];

function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return Object.assign({}, DEFAULTS);
    const parsed = JSON.parse(raw) || {};
    const out = Object.assign({}, DEFAULTS);
    Object.keys(DEFAULTS).forEach((k) => {
      if (typeof parsed[k] === typeof DEFAULTS[k]) out[k] = parsed[k];
    });
    out.workspaceBg = normalizeHexColor(out.workspaceBg, DEFAULTS.workspaceBg);
    out.gridMm = Math.min(50, Math.max(0.5, Number(out.gridMm) || DEFAULTS.gridMm));
    out.threshold = Math.min(20, Math.max(2, Math.round(Number(out.threshold) || DEFAULTS.threshold)));
    return out;
  } catch (e) {
    return Object.assign({}, DEFAULTS);
  }
}

export const snapModule = {
  snapSettings: loadSettings(),

  snapUi: {
    _open: false,

    init: function () {
      this.root = document.getElementById("snap-status-wrap");
      this.panel = document.getElementById("snap-panel");
      if (!this.root || !this.panel) return;
      this.panel.addEventListener("change", (e) => this._onChange(e));
      this.panel.addEventListener("input", (e) => {
        if (e.target && (e.target.id === "snap-opt-threshold" || e.target.id === "snap-opt-bg")) {
          this._onChange(e);
        }
      });
      this.panel.addEventListener("click", (e) => {
        const swatch = e.target && e.target.closest ? e.target.closest("[data-ws-bg]") : null;
        if (!swatch) return;
        const hex = normalizeHexColor(swatch.dataset.wsBg, DEFAULTS.workspaceBg);
        this.set("workspaceBg", hex);
      });
      document.addEventListener("mousedown", (e) => {
        if (this._open && this.root && !this.root.contains(e.target)) this.close();
      });
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && this._open) this.close();
      });
      this.apply();
    },

    _save: function () {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(editor.snapSettings));
      } catch (e) {}
    },

    set: function (key, value) {
      if (!(key in DEFAULTS)) return;
      editor.snapSettings[key] = value;
      this._save();
      this.apply();
    },

    toggle: function (key) {
      this.set(key, !editor.snapSettings[key]);
    },

    togglePanel: function (ev) {
      if (ev) ev.stopPropagation();
      this._open ? this.close() : this.openPanel();
    },

    openPanel: function () {
      if (!this.panel) return;
      this._open = true;
      this.panel.classList.remove("hidden");
      const arrow = document.getElementById("snap-panel-arrow");
      if (arrow) arrow.classList.add("rotate-180");
    },

    close: function () {
      if (!this.panel) return;
      this._open = false;
      this.panel.classList.add("hidden");
      const arrow = document.getElementById("snap-panel-arrow");
      if (arrow) arrow.classList.remove("rotate-180");
    },

    resetDefaults: function () {
      editor.snapSettings = Object.assign({}, DEFAULTS);
      this._save();
      this.apply();
    },

    _onChange: function (e) {
      const el = e.target;
      if (!el || !el.dataset || !el.dataset.snapKey) return;
      const key = el.dataset.snapKey;
      let val;
      if (el.type === "checkbox") val = !!el.checked;
      else if (key === "workspaceBg") val = normalizeHexColor(el.value, DEFAULTS.workspaceBg);
      else if (key === "gridMm") val = Math.min(50, Math.max(0.5, parseFloat(el.value) || DEFAULTS.gridMm));
      else if (key === "threshold") val = Math.min(20, Math.max(2, parseInt(el.value, 10) || DEFAULTS.threshold));
      else return;
      editor.snapSettings[key] = val;
      this._save();
      this.apply();
    },

    // 把设置同步到界面与画布
    apply: function () {
      const s = editor.snapSettings;
      if (editor.snap) {
        editor.snap._cfgVersion = (editor.snap._cfgVersion || 0) + 1;
        editor.snap._cache = null;
      }

      const ws = document.getElementById("workspace-container");
      const bgHex = normalizeHexColor(s.workspaceBg, DEFAULTS.workspaceBg);
      if (ws) {
        ws.classList.toggle("ws-no-dots", !s.showDots);
        ws.style.backgroundColor = bgHex;
        ws.style.setProperty("--ws-dot-color", computeWorkspaceDotColor(bgHex));
      }

      const setBtn = (id, on) => {
        const b = document.getElementById(id);
        if (!b) return;
        b.classList.toggle("is-on", !!on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      };
      setBtn("snap-btn-dots", s.showDots);
      setBtn("snap-btn-grid", s.showGrid);
      setBtn("snap-btn-snap", s.enabled);

      if (this.panel) {
        this.panel.querySelectorAll("[data-snap-key]").forEach((el) => {
          const key = el.dataset.snapKey;
          if (el.type === "checkbox") el.checked = !!s[key];
          else if (document.activeElement !== el) el.value = s[key];
        });
        const thrOut = document.getElementById("snap-opt-threshold-val");
        if (thrOut) thrOut.textContent = `${s.threshold} px`;
        let matchedPreset = false;
        this.panel.querySelectorAll("[data-ws-bg]").forEach((btn) => {
          const active = normalizeHexColor(btn.dataset.wsBg, "") === bgHex;
          btn.classList.toggle("is-active", active);
          if (active) matchedPreset = true;
        });
        const bgPicker = this.panel.querySelector(".snap-bg-picker");
        if (bgPicker) {
          bgPicker.classList.toggle("is-active", !matchedPreset);
          bgPicker.style.background = matchedPreset ? "" : bgHex;
          bgPicker.style.color = matchedPreset
            ? ""
            : computeWorkspaceDotColor(bgHex).startsWith("rgba(255")
              ? "#ffffff"
              : "#334155";
        }
        // 总开关关闭时，子项置灰
        this.panel.querySelectorAll("[data-snap-sub]").forEach((row) => {
          row.classList.toggle("is-disabled", !s.enabled);
          row.querySelectorAll("input").forEach((inp) => (inp.disabled = !s.enabled));
        });
        const gridRow = document.getElementById("snap-grid-size-row");
        if (gridRow) gridRow.classList.toggle("is-dim", !(s.showGrid || (s.enabled && s.toGrid)));
      }
      const summary = document.getElementById("snap-btn-snap-text");
      if (summary) summary.textContent = s.enabled ? "吸附" : "吸附已关";

      if (editor.canvas) editor.canvas.requestRenderAll();
    },

    // 画布网格：在标签区域内绘制细网格，每 5 格一条主线；屏幕间距过密时自动只画主线
    renderGrid: function (ctx, baseW, baseH, zoom) {
      const s = editor.snapSettings;
      if (!s || !s.showGrid) return;
      const step = editor.utils.mmToPx(Math.max(0.1, s.gridMm));
      if (!(step > 0)) return;
      const screenStep = step * zoom;
      const majorEvery = 5;
      const drawMinor = screenStep >= 6;
      if (!drawMinor && screenStep * majorEvery < 6) return;
      const lw = 1 / zoom;
      const cols = Math.floor(baseW / step + 1e-6);
      const rows = Math.floor(baseH / step + 1e-6);

      const strokeSet = (major) => {
        ctx.beginPath();
        for (let i = 1; i <= cols; i++) {
          const isMajor = i % majorEvery === 0;
          if (isMajor !== major) continue;
          const x = i * step;
          if (x >= baseW - 1e-6) break;
          ctx.moveTo(x, 0);
          ctx.lineTo(x, baseH);
        }
        for (let j = 1; j <= rows; j++) {
          const isMajor = j % majorEvery === 0;
          if (isMajor !== major) continue;
          const y = j * step;
          if (y >= baseH - 1e-6) break;
          ctx.moveTo(0, y);
          ctx.lineTo(baseW, y);
        }
        ctx.stroke();
      };

      ctx.save();
      ctx.lineWidth = lw;
      if (drawMinor) {
        ctx.strokeStyle = "rgba(100, 116, 139, 0.14)";
        strokeSet(false);
      }
      ctx.strokeStyle = "rgba(100, 116, 139, 0.30)";
      strokeSet(true);
      ctx.restore();
    },

    gridPresets: GRID_PRESETS,
  },
};
