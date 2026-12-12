import { editor } from "./editor-instance.js";

export const filesDataModule = {
  nativeFiles: {
    LBLT_OPEN_FILTER: "NovaLabel 工程文件 (*.lblt;*.json)|*.lblt;*.json|所有文件 (*.*)|*.*",
    LBLT_SAVE_FILTER: "NovaLabel 工程文件 (*.lblt)|*.lblt|JSON 工程文件 (*.json)|*.json",
    EXCEL_OPEN_FILTER: "Excel / CSV 数据源 (*.xlsx;*.xlsm;*.xls;*.csv;*.tsv)|*.xlsx;*.xlsm;*.xls;*.csv;*.tsv|所有文件 (*.*)|*.*",
    _initialized: false,
    _incomingQueue: [],
    _draining: false,

    isAvailable: function () {
      return !!(window.HostBridge && typeof window.HostBridge.available === "function" && window.HostBridge.available() && window.HostBridge.files);
    },

    normalizePath: function (p) {
      let s = String(p || "").trim().replace(/^["']|["']$/g, "").replace(/\//g, "\\");
      if (s.toLowerCase().startsWith("\\\\?\\unc\\")) {
        s = "\\\\" + s.slice(8);
      } else if (s.startsWith("\\\\?\\")) {
        s = s.slice(4);
      }
      if (s.startsWith("\\\\")) {
        s = "\\\\" + s.slice(2).replace(/\\{2,}/g, "\\");
      } else {
        s = s.replace(/\\{2,}/g, "\\");
      }
      if (s.length > 3 && s.endsWith("\\")) {
        s = s.replace(/\\+$/, "");
      }
      return s.toLowerCase();
    },

    pathKey: function (p) {
      const norm = this.normalizePath(p);
      // 64-bit-like dual FNV-1a hex key (safe for DOM IDs & Cache API URLs)
      let h1 = 0x811c9dc5;
      let h2 = 0x9e3779b9;
      for (let i = 0; i < norm.length; i++) {
        const c = norm.charCodeAt(i);
        h1 ^= c;
        h1 = Math.imul(h1, 0x01000193);
        h2 ^= c + i;
        h2 = Math.imul(h2, 0x85ebca6b);
      }
      return "fp_" + (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
    },

    getFileName: function (p) {
      const s = String(p || "").trim().replace(/[\\/]+$/, "");
      const idx = Math.max(s.lastIndexOf("\\"), s.lastIndexOf("/"));
      return idx >= 0 ? s.slice(idx + 1) : s;
    },

    getDirName: function (p) {
      const s = String(p || "").trim().replace(/[\\/]+$/, "");
      const idx = Math.max(s.lastIndexOf("\\"), s.lastIndexOf("/"));
      return idx > 0 ? s.slice(0, idx) : "";
    },

    getExt: function (p) {
      const name = this.getFileName(p);
      const idx = name.lastIndexOf(".");
      return idx >= 0 ? name.slice(idx).toLowerCase() : "";
    },

    bytesToBase64: function (uint8Array) {
      const CHUNK = 0x8000;
      const parts = [];
      for (let i = 0; i < uint8Array.length; i += CHUNK) {
        parts.push(String.fromCharCode.apply(null, uint8Array.subarray(i, i + CHUNK)));
      }
      return btoa(parts.join(""));
    },

    base64ToBytes: function (base64) {
      const bin = atob(base64 || "");
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        out[i] = bin.charCodeAt(i);
      }
      return out;
    },

    init: function () {
      if (this._initialized || !this.isAvailable()) return;
      this._initialized = true;

      // 1. Receive paths from desktop icon drag-drop, .lblt double-click, single-instance handoff, and window drop
      window.HostBridge.files.onOpen((paths) => {
        this.enqueueOpenPaths(paths);
      });

      // 2. Enable native path-preserving drag-and-drop onto the application window
      window.HostBridge.files.enableDrop(document, (err) => {
        toast.error(err && err.message ? err.message : "拖放打开文件失败");
      });

      // 3. HTML close confirmation when any label tab has unsaved changes
      window.HostBridge.files
        .setCloseGuard(async () => {
          const dirtyTabs = editor.label.list.filter((t) => t.isDirty);
          for (const tab of dirtyTabs) {
            if (editor.label.activeId !== tab.id) {
              editor.label.switchTab(tab.id);
            }
            const choice = await editor.ui.openCloseConfirmModal(tab.name || "未命名标签");
            if (choice === "cancel") return false;
            if (choice === "save") {
              await editor.actions.saveFile();
              if (tab.isDirty) return false;
            }
          }
          if (editor.drafts && editor.drafts.flushAllDirtyTabs) {
            await editor.drafts.flushAllDirtyTabs();
          }
          return true;
        })
        .catch(() => {});

      // 4. Signal C# FileHostService that the UI is ready to receive queued launch/drop files
      window.HostBridge.files.ready().catch(() => {});
    },

    enqueueOpenPaths: function (paths) {
      if (!Array.isArray(paths) || paths.length === 0) return;
      for (const raw of paths) {
        const p = String(raw || "").trim();
        if (p) this._incomingQueue.push(p);
      }
      this._drainIncomingQueue();
    },

    _drainIncomingQueue: async function () {
      if (this._draining) return;
      this._draining = true;
      try {
        while (this._incomingQueue.length > 0) {
          const filePath = this._incomingQueue.shift();
          try {
            await this._dispatchIncomingPath(filePath);
          } catch (err) {
            console.error("Failed to open incoming path:", filePath, err);
          }
        }
      } finally {
        this._draining = false;
      }
    },

    _dispatchIncomingPath: async function (filePath) {
      const ext = this.getExt(filePath);
      const fileName = this.getFileName(filePath);

      if (ext === ".lblt" || ext === ".json") {
        await editor.actions.openFileByPath(filePath);
        return;
      }

      if (ext === ".xlsx" || ext === ".xlsm" || ext === ".xls" || ext === ".csv" || ext === ".tsv") {
        if (!editor.label.activeId || editor.label.activeId === "home") {
          toast.warning(`请先新建或打开一个标签工程，再拖入 Excel 数据源：${fileName}`);
          return;
        }
        const ok = await editor.excelData.loadFromPath(filePath, false);
        if (ok) {
          toast.success(`已导入本地数据源：${fileName}`);
        }
        return;
      }

      if ([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"].includes(ext)) {
        const res = await window.HostBridge.files.read({ path: filePath, encoding: "binary" });
        if (!res || (!res.data && !res.content)) return;
        const mimeMap = {
          ".png": "image/png",
          ".jpg": "image/jpeg",
          ".jpeg": "image/jpeg",
          ".webp": "image/webp",
          ".gif": "image/gif",
          ".bmp": "image/bmp",
        };
        const mime = mimeMap[ext] || "image/png";
        const bytes = res.data instanceof Uint8Array ? res.data : this.base64ToBytes(res.content);
        const ocrModal = document.getElementById("img-ocr-modal");
        const isOcrOpen = ocrModal && !ocrModal.classList.contains("hidden");
        if (isOcrOpen || !editor.label.activeId || editor.label.activeId === "home" || !editor.canvas) {
          if (!isOcrOpen) editor.imgOcr.openModal();
          editor.imgOcr.loadImageFile(new File([bytes], fileName, { type: mime }));
          return;
        }
        const blob = new Blob([bytes], { type: mime });
        await editor.tools.insertImageBlob(blob);
        return;
      }

      toast.warning(`不支持直接打开此文件格式：${fileName}`);
    },
  },

  fonts: {
    defaultFonts: [
      { name: "Times New Roman", value: "Times New Roman" },
      { name: "微软雅黑", value: "Microsoft YaHei" },
      { name: "黑体", value: "SimHei" },
      { name: "宋体", value: "SimSun" },
      { name: "楷体", value: "KaiTi" },
      { name: "仿宋", value: "FangSong" },
    ],
    localFonts: [],
    _escapeCssStr: function (s) {
      return String(s || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    },
    _escapeHtml: function (s) {
      return String(s || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    },
    injectFontFaces: function (fonts) {
      let style = document.getElementById("local-fonts-style");
      if (!style) {
        style = document.createElement("style");
        style.id = "local-fonts-style";
        document.head.appendChild(style);
      }
      let css = "";
      fonts.forEach((f) => {
        const val = this._escapeCssStr(f.value);
        if (!val) return;
        const candidates = [f.postscriptName, f.fullNameEn, f.fullName, f.name, f.value];
        const seen = new Set();
        const srcs = [];
        candidates.forEach((c) => {
          const t = String(c || "").trim();
          if (!t) return;
          const k = t.toLowerCase();
          if (seen.has(k)) return;
          seen.add(k);
          srcs.push(`local("${this._escapeCssStr(t)}")`);
        });
        if (srcs.length > 0) {
          css += `@font-face { font-family: "${val}"; src: ${srcs.join(", ")}; }\n`;
        }
      });
      style.textContent = css;
    },

    init: async function () {
      this.renderDropdown();
      await this.loadSystemFonts();
    },

    loadSystemFonts: async function () {
      if (!window.HostBridge || !window.HostBridge.fonts || typeof window.HostBridge.fonts.list !== "function") {
        return;
      }
      try {
        const res = await window.HostBridge.fonts.list({ refresh: false });
        const rawFonts = (res && Array.isArray(res.fonts)) ? res.fonts : [];
        this.localFonts = rawFonts.map((f) => ({
          name: f.name || f.fullName || f.family || f.value,
          value: f.value || f.postscriptName || f.fullNameEn || f.name,
          family: f.family || "",
          familyEn: f.familyEn || "",
          fullName: f.fullName || "",
          fullNameEn: f.fullNameEn || "",
          postscriptName: f.postscriptName || "",
          style: f.style || "",
          isTtc: !!f.isTtc,
          faceIndex: f.faceIndex || 0,
        }));
        this.injectFontFaces(this.localFonts);
        this.renderDropdown();
      } catch (err) { }
    },

    renderDropdown: function () {
      let html = "";
      html += `<optgroup label="常用字体">`;
      this.defaultFonts.forEach((f) => {
        html += `<option value="${this._escapeHtml(f.value)}">${this._escapeHtml(f.name)}</option>`;
      });
      html += `</optgroup>`;

      const defaultKeys = new Set();
      this.defaultFonts.forEach((f) => {
        defaultKeys.add(f.value.toLowerCase());
        defaultKeys.add(f.name.toLowerCase());
      });

      if (this.localFonts.length > 0) {
        html += `<optgroup label="系统本地字体 (${this.localFonts.length})">`;
        this.localFonts.forEach((f) => {
          const vLow = String(f.value || "").toLowerCase();
          const nLow = String(f.name || "").toLowerCase();
          // Only skip exact Regular duplicates of defaultFonts; keep Bold/Light/TTC variants visible
          if (defaultKeys.has(vLow) || defaultKeys.has(nLow)) return;
          html += `<option value="${this._escapeHtml(f.value)}">${this._escapeHtml(f.name)}</option>`;
        });
        html += `</optgroup>`;
      }

      ["prop-font-family", "bc-font-family"].forEach((id) => {
        const select = document.getElementById(id);
        if (!select) return;
        const currentVal = select.value;
        select.innerHTML = html;
        if (currentVal && Array.from(select.options).some((o) => o.value === currentVal)) {
          select.value = currentVal;
        } else {
          select.selectedIndex = 0;
        }
        this._ensureSearchablePicker(id);
        this._syncPickerDisplay(id);
      });
    },

    _pickers: {},
    _getAllFontItems: function () {
      const items = [];
      const defaultKeys = new Set();
      this.defaultFonts.forEach((f) => {
        defaultKeys.add(f.value.toLowerCase());
        defaultKeys.add(f.name.toLowerCase());
        items.push({
          group: "常用字体",
          name: f.name,
          value: f.value,
          search: `${f.name} ${f.value}`.toLowerCase(),
        });
      });
      this.localFonts.forEach((f) => {
        const vLow = String(f.value || "").toLowerCase();
        const nLow = String(f.name || "").toLowerCase();
        if (defaultKeys.has(vLow) || defaultKeys.has(nLow)) return;
        items.push({
          group: `系统本地字体 (${this.localFonts.length})`,
          name: f.name,
          value: f.value,
          search: `${f.name} ${f.value} ${f.family || ""} ${f.familyEn || ""} ${f.fullNameEn || ""} ${f.postscriptName || ""}`.toLowerCase(),
        });
      });
      return items;
    },

    _ensureSearchablePicker: function (selectId) {
      if (this._pickers[selectId]) return this._pickers[selectId];
      const select = document.getElementById(selectId);
      if (!select || !select.parentNode) return null;

      // Intercept select.value setter so all existing code setting select.value updates the visible picker automatically
      const protoDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
      if (protoDesc && protoDesc.get && protoDesc.set && !select._searchablePatched) {
        select._searchablePatched = true;
        const self = this;
        Object.defineProperty(select, "value", {
          configurable: true,
          get: function () {
            return protoDesc.get.call(this);
          },
          set: function (v) {
            protoDesc.set.call(this, v);
            self._syncPickerDisplay(selectId);
          },
        });
      }

      select.classList.add("hidden");

      const wrap = document.createElement("div");
      wrap.className = "relative flex-1 min-w-0";
      wrap.setAttribute("data-font-picker", selectId);

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "w-full flex items-center justify-between gap-1 border border-slate-200 rounded-md px-2 py-1.5 text-xs bg-slate-50 hover:bg-white focus:border-blue-500 focus:bg-white outline-none transition-all text-slate-700 cursor-pointer text-left";
      btn.innerHTML = `<span class="truncate flex-1" data-picker-label></span><i class="ri-arrow-down-s-line text-slate-400 shrink-0 text-sm leading-none"></i>`;

      const panel = document.createElement("div");
      panel.className = "hidden fixed z-[9999] bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden flex flex-col";
      panel.style.width = "248px";
      panel.style.maxHeight = "320px";
      panel.innerHTML = `
        <div class="p-1.5 border-b border-slate-100 bg-slate-50/80 flex items-center gap-1.5">
          <i class="ri-search-line text-slate-400 text-xs pl-1"></i>
          <input type="text" data-picker-search placeholder="搜索字体（中文/英文）..."
            class="w-full bg-white border border-slate-200 rounded-md px-2 py-1 text-xs text-slate-700 outline-none focus:border-blue-500" />
          <button type="button" data-picker-clear class="hidden text-slate-400 hover:text-slate-600 px-1 text-xs" title="清除搜索">
            <i class="ri-close-line"></i>
          </button>
        </div>
        <div data-picker-list class="overflow-y-auto flex-1 py-1 text-xs"></div>
      `;

      wrap.appendChild(btn);
      select.parentNode.insertBefore(wrap, select);
      document.body.appendChild(panel);

      const labelEl = btn.querySelector("[data-picker-label]");
      const searchInput = panel.querySelector("[data-picker-search]");
      const clearBtn = panel.querySelector("[data-picker-clear]");
      const listEl = panel.querySelector("[data-picker-list]");

      const state = {
        selectId,
        select,
        wrap,
        btn,
        labelEl,
        panel,
        searchInput,
        clearBtn,
        listEl,
        isOpen: false,
        activeIndex: -1,
        filtered: [],
      };

      const renderList = (query = "") => {
        const q = String(query || "").trim().toLowerCase();
        clearBtn.classList.toggle("hidden", !q);
        const all = this._getAllFontItems();
        const matched = q ? all.filter((it) => it.search.includes(q)) : all;
        state.filtered = matched;
        state.activeIndex = -1;

        if (matched.length === 0) {
          listEl.innerHTML = `<div class="px-3 py-5 text-center text-slate-400 text-xs">未找到匹配的字体</div>`;
          return;
        }

        const curVal = select.value;
        const frag = document.createDocumentFragment();
        let lastGroup = "";
        // Render up to 300 visible items smoothly; search narrows instantly to exact matches
        const limit = q ? matched.length : Math.min(matched.length, 400);
        for (let i = 0; i < limit; i++) {
          const it = matched[i];
          if (it.group !== lastGroup) {
            lastGroup = it.group;
            const hdr = document.createElement("div");
            hdr.className = "px-2.5 py-1 text-[11px] font-semibold text-slate-400 uppercase tracking-wider bg-slate-50/70 sticky top-0";
            hdr.textContent = it.group;
            frag.appendChild(hdr);
          }
          const row = document.createElement("div");
          const isSelected = it.value === curVal;
          row.className = `px-2.5 py-1.5 cursor-pointer flex items-center justify-between gap-2 transition-colors ${
            isSelected ? "bg-blue-50 text-blue-700 font-medium" : "text-slate-700 hover:bg-slate-100"
          }`;
          row.dataset.idx = String(i);
          row.title = it.name;
          const nameSpan = document.createElement("span");
          nameSpan.className = "truncate flex-1";
          nameSpan.textContent = it.name;
          row.appendChild(nameSpan);
          if (isSelected) {
            const chk = document.createElement("i");
            chk.className = "ri-check-line text-blue-600 shrink-0";
            row.appendChild(chk);
          }
          row.addEventListener("mousedown", (ev) => {
            ev.preventDefault();
            selectItem(it);
          });
          frag.appendChild(row);
        }
        if (!q && matched.length > limit) {
          const more = document.createElement("div");
          more.className = "px-2.5 py-2 text-center text-[11px] text-slate-400 border-t border-slate-100";
          more.textContent = `还有 ${matched.length - limit} 款字体，请输入关键词搜索`;
          frag.appendChild(more);
        }
        listEl.innerHTML = "";
        listEl.appendChild(frag);
      };

      const selectItem = (it) => {
        if (!it) return;
        select.value = it.value;
        closePanel();
        select.dispatchEvent(new Event("input", { bubbles: true }));
        select.dispatchEvent(new Event("change", { bubbles: true }));
      };

      const positionPanel = () => {
        const rect = btn.getBoundingClientRect();
        const pw = Math.max(248, rect.width);
        const ph = 320;
        let left = rect.left;
        if (left + pw > window.innerWidth - 8) left = Math.max(8, window.innerWidth - pw - 8);
        let top = rect.bottom + 4;
        if (top + ph > window.innerHeight - 8 && rect.top > ph + 8) {
          top = rect.top - ph - 4;
        }
        panel.style.width = `${pw}px`;
        panel.style.left = `${Math.round(left)}px`;
        panel.style.top = `${Math.round(top)}px`;
      };

      const openPanel = () => {
        Object.values(this._pickers).forEach((p) => {
          if (p !== state && p.isOpen) p.closePanel();
        });
        state.isOpen = true;
        searchInput.value = "";
        renderList("");
        panel.classList.remove("hidden");
        positionPanel();
        requestAnimationFrame(() => {
          searchInput.focus();
          const selRow = listEl.querySelector(".bg-blue-50");
          if (selRow) selRow.scrollIntoView({ block: "nearest" });
        });
      };

      const closePanel = () => {
        state.isOpen = false;
        panel.classList.add("hidden");
      };

      state.openPanel = openPanel;
      state.closePanel = closePanel;

      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (state.isOpen) closePanel();
        else openPanel();
      });

      searchInput.addEventListener("input", () => renderList(searchInput.value));
      clearBtn.addEventListener("click", () => {
        searchInput.value = "";
        renderList("");
        searchInput.focus();
      });

      searchInput.addEventListener("keydown", (ev) => {
        if (ev.key === "Escape") {
          ev.preventDefault();
          closePanel();
          btn.focus();
          return;
        }
        const rows = listEl.querySelectorAll("[data-idx]");
        if (!rows.length) return;
        if (ev.key === "ArrowDown") {
          ev.preventDefault();
          state.activeIndex = Math.min(rows.length - 1, state.activeIndex + 1);
        } else if (ev.key === "ArrowUp") {
          ev.preventDefault();
          state.activeIndex = Math.max(0, state.activeIndex - 1);
        } else if (ev.key === "Enter") {
          ev.preventDefault();
          const targetIdx = state.activeIndex >= 0 ? state.activeIndex : 0;
          const it = state.filtered[targetIdx];
          if (it) selectItem(it);
          return;
        } else {
          return;
        }
        rows.forEach((r, idx) => {
          r.classList.toggle("bg-slate-100", idx === state.activeIndex);
          if (idx === state.activeIndex) r.scrollIntoView({ block: "nearest" });
        });
      });

      document.addEventListener("mousedown", (ev) => {
        if (!state.isOpen) return;
        if (wrap.contains(ev.target) || panel.contains(ev.target)) return;
        closePanel();
      });
      window.addEventListener("resize", () => {
        if (state.isOpen) positionPanel();
      });

      this._pickers[selectId] = state;
      return state;
    },

    _syncPickerDisplay: function (selectId) {
      const st = this._pickers[selectId];
      if (!st) return;
      const opt = st.select.selectedOptions && st.select.selectedOptions[0];
      const text = opt ? opt.textContent : (st.select.value || "选择字体");
      st.labelEl.textContent = text;
      st.btn.title = text;
    },
  },

  drafts: {
    DB_NAME: "novalabel_drafts_db",
    STORE_NAME: "drafts",
    DB_VERSION: 1,
    PREVIEW_CACHE_NAME: "draft_previews",
    EMERGENCY_KEY: "novalabel_draft_emergency_v1",
    MAX_DRAFTS: 2,
    STALE_TTL_MS: 30 * 24 * 60 * 60 * 1000,
    _list: [],
    _saveTimers: {},
    _initialized: false,
    _lifecycleBound: false,

    _openDb: function () {
      return new Promise((resolve, reject) => {
        if (!window.indexedDB) {
          reject(new Error("IndexedDB unavailable"));
          return;
        }
        const req = window.indexedDB.open(this.DB_NAME, this.DB_VERSION);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(this.STORE_NAME)) {
            db.createObjectStore(this.STORE_NAME, { keyPath: "id" });
          }
        };
        req.onsuccess = (e) => resolve(e.target.result);
        req.onerror = (e) => reject(e.target.error || new Error("IndexedDB open failed"));
      });
    },

    _idbGetAll: async function () {
      const db = await this._openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(this.STORE_NAME, "readonly");
        const store = tx.objectStore(this.STORE_NAME);
        const req = store.getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => reject(req.error || new Error("IndexedDB getAll failed"));
      });
    },

    _idbGet: async function (id) {
      const db = await this._openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(this.STORE_NAME, "readonly");
        const store = tx.objectStore(this.STORE_NAME);
        const req = store.get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error || new Error("IndexedDB get failed"));
      });
    },

    _idbPut: async function (record) {
      const db = await this._openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(this.STORE_NAME, "readwrite");
        const store = tx.objectStore(this.STORE_NAME);
        store.put(record);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error || new Error("IndexedDB put failed"));
      });
    },

    _idbDelete: async function (id) {
      const db = await this._openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(this.STORE_NAME, "readwrite");
        const store = tx.objectStore(this.STORE_NAME);
        store.delete(id);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error || new Error("IndexedDB delete failed"));
      });
    },

    _captureActivePreviewDataUrl: function () {
      if (editor.table && editor.table.isEditing) return "";
      if (editor.canvas && editor.canvas._currentTransform) return "";
      return editor.recentFiles._captureCanvasThumbnail({ discardSelection: false });
    },

    savePreview: async function (draftId, dataUrl) {
      if (!draftId || !dataUrl || !window.caches) return;
      try {
        const blob = editor.recentFiles._dataUrlToBlob(dataUrl);
        if (!blob) return;
        if (!this._list.some((d) => d.id === draftId)) return;
        const cache = await caches.open(this.PREVIEW_CACHE_NAME);
        if (!this._list.some((d) => d.id === draftId)) return;
        await cache.put(new Request(`/draft-preview/${draftId}`), new Response(blob));
      } catch (_) {}
    },

    getPreviewUrl: async function (draftId) {
      if (!draftId || !window.caches) return null;
      try {
        const cache = await caches.open(this.PREVIEW_CACHE_NAME);
        const res = await cache.match(`/draft-preview/${draftId}`);
        if (res) {
          const blob = await res.blob();
          return URL.createObjectURL(blob);
        }
      } catch (_) {}
      return null;
    },

    _deletePreview: async function (draftId) {
      if (!draftId || !window.caches) return;
      try {
        if (this._list.length === 0) {
          await caches.delete(this.PREVIEW_CACHE_NAME);
          return;
        }
        const cache = await caches.open(this.PREVIEW_CACHE_NAME);
        await cache.delete(new Request(`/draft-preview/${draftId}`));
      } catch (_) {}
    },

    pruneOrphanPreviews: async function () {
      return editor.recentFiles._pruneCacheOrphans(
        this.PREVIEW_CACHE_NAME,
        "/draft-preview/",
        new Set(this._list.map((d) => d.id)),
      );
    },

    _buildDraftPayload: function (tab) {
      if (!tab) return null;
      const isActive = editor.label && editor.label.activeId === tab.id;
      const payload = editor.actions._serializeTabPayload(tab);

      if (isActive && editor.canvas) {
        let liveFabricJSON = null;
        if (editor.table && editor.table.isEditing && editor.table.activeTableData) {
          const currentObjs = editor.canvas.getObjects();
          const cleanObjs = currentObjs.filter((o) => !o.isTableCell && o !== editor.table.selectionRect);
          liveFabricJSON = editor.canvas.toObject(editor.label.FABRIC_PROPS);
          liveFabricJSON.objects = cleanObjs.map((o) => o.toObject(editor.label.FABRIC_PROPS));
          const tempGroup = editor.table._createGroupFromData(editor.table.activeTableData);
          liveFabricJSON.objects.push(tempGroup.toObject(editor.label.FABRIC_PROPS));
        } else {
          liveFabricJSON = editor.canvas.toJSON(editor.label.FABRIC_PROPS);
        }
        payload.fabricJSON = liveFabricJSON;
        payload.widthMm = editor.state.widthMm;
        payload.heightMm = editor.state.heightMm;
        payload.labelShape = editor.state.labelShape || "rect";
        payload.paper = structuredClone(editor.state.paper);
        payload.variables = structuredClone(editor.state.variables);
        payload.viewZoom = editor.state.viewZoom;
        payload.viewPanX = editor.state.viewPanX;
        payload.viewPanY = editor.state.viewPanY;
        payload.printOffsetX = editor.state.printOffsetX;
        payload.printOffsetY = editor.state.printOffsetY;
        payload.printCopies = Math.max(1, editor.state.printCopies || 1);
        payload.printShowBorder = !!editor.state.printShowBorder;
        payload.printMode = editor.state.printMode;
        payload.printRange = editor.state.printRange;
        payload.printColumns = editor.state.printColumns;
        payload.printColumnGap = editor.state.printColumnGap;
        payload.printRotation = editor.state.printRotation;
        payload.printExcludedPages = Array.from(editor.state.printExcludedPages || []);
        payload.printerSettings = editor.state.printerSettings ? structuredClone(editor.state.printerSettings) : null;
        payload.canvasPreviewIndex = editor.state.canvasPreviewIndex || 0;
        if (editor.state.excelData) {
          payload.excelData = {
            excelPath: editor.state.excelData.excelPath || null,
            currentSheet: editor.state.excelData.currentSheet || "",
            sheetNames: editor.state.excelData.sheetNames || [],
            firstRowAsHeader: editor.state.excelData.firstRowAsHeader !== false,
          };
        }
      }

      if (editor.imageProps && editor.imageProps.sanitizeForSave) {
        editor.imageProps.sanitizeForSave(payload);
      }
      return payload;
    },

    _makeRecord: function (tab) {
      if (!tab) return null;
      if (!tab.draftId) {
        tab.draftId = "draft_" + Date.now() + "_" + Math.floor(Math.random() * 10000);
      }
      const payload = this._buildDraftPayload(tab);
      if (!payload) return null;
      return {
        id: tab.draftId,
        name: tab.name || "未命名标签",
        widthMm: payload.widthMm || tab.widthMm || 99,
        heightMm: payload.heightMm || tab.heightMm || 67.5,
        sourceFilePath: tab.filePath || tab.draftSourcePath || null,
        updatedAt: Date.now(),
        payload: payload,
      };
    },

    _upsertMemoryEntry: async function (record) {
      const idx = this._list.findIndex((d) => d.id === record.id);
      if (idx >= 0) {
        this._list[idx] = record;
      } else {
        this._list.unshift(record);
      }
      this._list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      if (this._list.length > this.MAX_DRAFTS) {
        const evicted = this._list.splice(this.MAX_DRAFTS);
        for (const old of evicted) {
          try {
            await this._idbDelete(old.id);
            await this._deletePreview(old.id);
          } catch (_) {}
        }
      }
    },

    _bindLifecycleListeners: function () {
      if (this._lifecycleBound) return;
      this._lifecycleBound = true;
      window.addEventListener("beforeunload", () => {
        this.flushEmergencySync();
      });
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") {
          this.flushAllDirtyTabs();
        }
      });
    },

    init: async function () {
      this._bindLifecycleListeners();
      try {
        const rawEmergency = localStorage.getItem(this.EMERGENCY_KEY);
        if (rawEmergency) {
          localStorage.removeItem(this.EMERGENCY_KEY);
          try {
            const items = JSON.parse(rawEmergency);
            if (Array.isArray(items)) {
              for (const rec of items) {
                if (rec && rec.id && rec.payload) {
                  try {
                    await this._idbPut(rec);
                  } catch (_) {}
                }
              }
            }
          } catch (_) {}
        }
        const all = await this._idbGetAll();
        all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        if (all.length > this.MAX_DRAFTS) {
          const evicted = all.splice(this.MAX_DRAFTS);
          for (const old of evicted) {
            try {
              await this._idbDelete(old.id);
            } catch (_) {}
          }
        }
        this._list = all;
        this._initialized = true;
        await this.pruneExpired();
        await this.pruneOrphanPreviews();
      } catch (_) {
        this._list = [];
        this._initialized = true;
      }
      if (editor.recentFiles && editor.recentFiles.render) {
        editor.recentFiles.render();
      }
    },

    getVisibleForHome: function () {
      const openDraftIds = new Set(
        ((editor.label && editor.label.list) || [])
          .map((t) => t && t.draftId)
          .filter(Boolean),
      );
      return this._list.filter((d) => d && !openDraftIds.has(d.id));
    },

    scheduleSave: function (tab) {
      if (!tab || !tab.isDirty) return;
      if (!tab.draftId) {
        tab.draftId = "draft_" + Date.now() + "_" + Math.floor(Math.random() * 10000);
      }
      const key = tab.id;
      if (this._saveTimers[key]) {
        clearTimeout(this._saveTimers[key]);
      }
      this._saveTimers[key] = setTimeout(() => {
        delete this._saveTimers[key];
        const liveTab = editor.label && editor.label.list ? editor.label.list.find((t) => t.id === key) : null;
        if (!liveTab || !liveTab.isDirty) return;
        // Defer autosave while the user is actively dragging/scaling/rotating an object on canvas
        // so we neither persist a mid-transform state nor flush object caches via preview export.
        if (editor.canvas && editor.canvas._currentTransform) {
          this.scheduleSave(liveTab);
          return;
        }
        this.saveTabNow(liveTab, true);
      }, 800);
    },

    saveTabNow: async function (tab, withPreview = true) {
      if (!tab || !tab.isDirty) return false;
      if (this._saveTimers[tab.id]) {
        clearTimeout(this._saveTimers[tab.id]);
        delete this._saveTimers[tab.id];
      }
      const record = this._makeRecord(tab);
      if (!record) return false;

      const isActive = editor.label && editor.label.activeId === tab.id;
      const thumbDataUrl = withPreview && isActive ? this._captureActivePreviewDataUrl() : "";

      try {
        await this._idbPut(record);
        await this._upsertMemoryEntry(record);
        if (thumbDataUrl) {
          await this.savePreview(record.id, thumbDataUrl);
        }
        return true;
      } catch (_) {
        return false;
      }
    },

    flushAllDirtyTabs: async function () {
      const list = (editor.label && Array.isArray(editor.label.list) ? editor.label.list : []).filter((t) => t && t.isDirty);
      if (list.length === 0) return;
      await Promise.all(list.map((tab) => this.saveTabNow(tab, tab.id === editor.label.activeId)));
    },

    flushEmergencySync: function () {
      try {
        const activeId = editor.label ? editor.label.activeId : null;
        const list = (editor.label && Array.isArray(editor.label.list) ? editor.label.list : [])
          .filter((t) => t && t.isDirty)
          .sort((a, b) => (b.id === activeId ? 1 : 0) - (a.id === activeId ? 1 : 0))
          .slice(0, this.MAX_DRAFTS);
        if (list.length === 0) {
          localStorage.removeItem(this.EMERGENCY_KEY);
          return;
        }
        const emergency = [];
        for (const tab of list) {
          const rec = this._makeRecord(tab);
          if (!rec) continue;
          try {
            const json = JSON.stringify(rec);
            if (json.length <= 1500000) {
              emergency.push(rec);
            }
          } catch (_) {}
          this.saveTabNow(tab, tab.id === activeId);
        }
        if (emergency.length > 0) {
          localStorage.setItem(this.EMERGENCY_KEY, JSON.stringify(emergency));
        }
      } catch (_) {}
    },

    open: async function (draftId) {
      if (!draftId) return false;
      const existingTab = editor.label && editor.label.list ? editor.label.list.find((t) => t.draftId === draftId) : null;
      if (existingTab) {
        editor.label.switchTab(existingTab.id);
        return true;
      }
      if (editor.label.list.length >= editor.label.maxLimit) {
        toast.warning(`最多只能同时打开 ${editor.label.maxLimit} 个标签`);
        return false;
      }

      let record = null;
      try {
        record = await this._idbGet(draftId);
      } catch (_) {}
      if (!record) {
        record = this._list.find((d) => d.id === draftId) || null;
      }
      if (!record || !record.payload || !record.payload.widthMm) {
        toast.error("草稿数据已损坏或不存在");
        await this.remove(draftId, { silent: true });
        return false;
      }

      const parsedData = JSON.parse(JSON.stringify(record.payload));
      parsedData.id = "tab_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
      parsedData.isDirty = true;
      parsedData.draftId = record.id;
      parsedData.draftSourcePath = record.sourceFilePath || null;
      parsedData.filePath = null;
      parsedData.fileRevision = "";
      parsedData.fileId = null;
      delete parsedData.fileHandleId;
      editor.actions._normalizeTabData(parsedData);
      parsedData.name = record.name || parsedData.name || "未命名标签";

      editor.label.list.push(parsedData);
      editor.label.renderTabsUI();
      editor.label.switchTab(parsedData.id);

      if (parsedData.excelData && parsedData.excelData.excelPath && editor.nativeFiles.isAvailable()) {
        await editor.excelData.loadFromPath(parsedData.excelData.excelPath, true);
      }
      if (editor.recentFiles && editor.recentFiles.render) {
        editor.recentFiles.render();
      }
      return true;
    },

    pruneExpired: async function (maxAgeMs = this.STALE_TTL_MS) {
      const ttl = Number(maxAgeMs);
      if (!Number.isFinite(ttl) || ttl <= 0) return 0;
      const now = Date.now();
      const openDraftIds = new Set(
        ((editor.label && editor.label.list) || [])
          .map((t) => t && t.draftId)
          .filter(Boolean),
      );
      const expired = [];
      const kept = [];
      for (const d of this._list) {
        if (!d) continue;
        const isExpired =
          !openDraftIds.has(d.id) &&
          typeof d.updatedAt === "number" &&
          Number.isFinite(d.updatedAt) &&
          now - d.updatedAt > ttl;
        if (isExpired) expired.push(d);
        else kept.push(d);
      }
      if (expired.length === 0) return 0;
      this._list = kept;
      for (const d of expired) {
        try {
          await this._idbDelete(d.id);
        } catch (_) {}
        await this._deletePreview(d.id);
      }
      await this.pruneOrphanPreviews();
      if (editor.recentFiles && editor.recentFiles.render) {
        editor.recentFiles.render();
      }
      return expired.length;
    },

    remove: async function (draftId, options = {}) {
      if (!draftId) return;
      if (editor.label && Array.isArray(editor.label.list)) {
        editor.label.list.forEach((t) => {
          if (t && t.draftId === draftId && this._saveTimers[t.id]) {
            clearTimeout(this._saveTimers[t.id]);
            delete this._saveTimers[t.id];
          }
        });
      }
      this._list = this._list.filter((d) => d.id !== draftId);
      try {
        await this._idbDelete(draftId);
      } catch (_) {}
      await this._deletePreview(draftId);
      if (editor.recentFiles && editor.recentFiles.render) {
        editor.recentFiles.render();
      }
      if (!options || !options.silent) {
        toast.success("已删除草稿");
      }
    },
  },

  recentFiles: {
    STORAGE_KEY: "recent_files",
    VIEW_MODE_KEY: "recent_files_view_mode",
    CACHE_NAME: "previews",
    STALE_TTL_MS: 30 * 24 * 60 * 60 * 1000,
    searchQuery: "",
    getViewMode: function () {
      try {
        return localStorage.getItem(this.VIEW_MODE_KEY) === "list" ? "list" : "card";
      } catch (e) {
        return "card";
      }
    },
    setViewMode: function (mode) {
      const next = mode === "list" ? "list" : "card";
      try {
        localStorage.setItem(this.VIEW_MODE_KEY, next);
      } catch (e) {}
      this.syncViewToggle(next);
      this.render();
    },
    syncViewToggle: function (mode) {
      const cur = mode || this.getViewMode();
      const wrap = document.getElementById("recent-view-toggle");
      if (!wrap) return;
      wrap.querySelectorAll("button[data-view]").forEach((btn) => {
        const active = btn.dataset.view === cur;
        btn.className = active
          ? "p-1 text-blue-600 transition-colors cursor-pointer leading-none bg-transparent border-0"
          : "p-1 text-slate-400 hover:text-slate-600 transition-colors cursor-pointer leading-none bg-transparent border-0";
      });
    },
    handleSearch: function (query) {
      this.searchQuery = query.trim().toLowerCase();
      const clearBtn = document.getElementById("recent-search-clear");
      if (clearBtn) {
        if (this.searchQuery.length > 0) {
          clearBtn.classList.remove("hidden");
        } else {
          clearBtn.classList.add("hidden");
        }
      }
      this.render();
    },
    clearSearch: function () {
      const input = document.getElementById("recent-search-input");
      if (input) {
        input.value = "";
        input.blur();
      }
      this.handleSearch("");
    },

    _escapeHtml: function (str) {
      return String(str || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    },

    get: function () {
      try {
        const raw = JSON.parse(localStorage.getItem(this.STORAGE_KEY) || "[]");
        if (!Array.isArray(raw)) return [];
        const seen = new Set();
        const deduped = [];
        let changed = false;
        for (const item of raw) {
          if (!item || typeof item.path !== "string" || !item.path.trim()) {
            changed = true;
            continue;
          }
          const cleanPath = item.path.trim();
          const norm = editor.nativeFiles.normalizePath(cleanPath);
          if (!norm || seen.has(norm)) {
            changed = true;
            continue;
          }
          seen.add(norm);
          const id = editor.nativeFiles.pathKey(cleanPath);
          const name = item.name || editor.nativeFiles.getFileName(cleanPath);
          if (item.id !== id || item.path !== cleanPath || item.name !== name) {
            changed = true;
          }
          deduped.push({
            id: id,
            path: cleanPath,
            name: name,
            time: typeof item.time === "number" ? item.time : Date.now(),
          });
        }
        if (changed) {
          try {
            localStorage.setItem(this.STORAGE_KEY, JSON.stringify(deduped));
          } catch (_) {}
          this.pruneOrphanPreviews();
        }
        return deduped;
      } catch (e) {
        return [];
      }
    },
    _deletePreviewKeys: async function (ids) {
      if (!window.caches || !Array.isArray(ids) || ids.length === 0) return;
      try {
        const cache = await caches.open(this.CACHE_NAME);
        for (const id of ids) {
          if (!id) continue;
          await cache.delete(new Request(`/preview/${id}`));
        }
      } catch (_) {}
    },
    _pruneCacheOrphans: async function (cacheName, urlPrefix, validIds) {
      if (!window.caches) return 0;
      try {
        if (!validIds || validIds.size === 0) {
          const had = await caches.has(cacheName);
          if (had) await caches.delete(cacheName);
          return had ? 1 : 0;
        }
        const cache = await caches.open(cacheName);
        const keys = await cache.keys();
        let removed = 0;
        for (const req of keys) {
          let id = null;
          try {
            const pathname = new URL(req.url).pathname;
            if (pathname.startsWith(urlPrefix)) {
              const rawId = pathname.slice(urlPrefix.length);
              id = rawId ? decodeURIComponent(rawId) : null;
            }
          } catch (_) {}
          if (!id || !validIds.has(id)) {
            await cache.delete(req);
            removed++;
          }
        }
        return removed;
      } catch (_) {
        return 0;
      }
    },
    pruneOrphanPreviews: async function () {
      return this._pruneCacheOrphans(
        this.CACHE_NAME,
        "/preview/",
        new Set(this.get().map((item) => item.id)),
      );
    },
    pruneExpired: async function (maxAgeMs = this.STALE_TTL_MS) {
      const ttl = Number(maxAgeMs);
      if (!Number.isFinite(ttl) || ttl <= 0) return 0;
      const now = Date.now();
      const openNormPaths = new Set(
        ((editor.label && editor.label.list) || [])
          .map((t) => (t && t.filePath ? editor.nativeFiles.normalizePath(t.filePath) : ""))
          .filter(Boolean),
      );
      const list = this.get();
      if (list.length === 0) return 0;
      const kept = [];
      const expiredIds = [];
      for (const item of list) {
        const norm = item && item.path ? editor.nativeFiles.normalizePath(item.path) : "";
        const isExpired =
          !openNormPaths.has(norm) &&
          typeof item.time === "number" &&
          Number.isFinite(item.time) &&
          now - item.time > ttl;
        if (isExpired) {
          expiredIds.push(item.id);
        } else {
          kept.push(item);
        }
      }
      if (expiredIds.length === 0) return 0;
      try {
        localStorage.setItem(this.STORAGE_KEY, JSON.stringify(kept));
      } catch (_) {}
      await this._deletePreviewKeys(expiredIds);
      if (kept.length === 0 && window.caches) {
        try {
          await caches.delete(this.CACHE_NAME);
        } catch (_) {}
      } else {
        await this.pruneOrphanPreviews();
      }
      this.render();
      return expiredIds.length;
    },
    _lastVerifyAt: 0,
    _verifyingFiles: false,
    verifyLocalFiles: async function (force = false) {
      if (this._verifyingFiles) return 0;
      const now = Date.now();
      if (!force && now - this._lastVerifyAt < 15000) return 0;
      const canExists = !!(window.HostBridge && window.HostBridge.files && typeof window.HostBridge.files.exists === "function");
      const canStat = !!(window.HostBridge && window.HostBridge.table && typeof window.HostBridge.table.stat === "function");
      if (!editor.nativeFiles.isAvailable() || (!canExists && !canStat)) return 0;

      const list = this.get();
      if (list.length === 0) {
        await this.pruneOrphanPreviews();
        return 0;
      }

      this._verifyingFiles = true;
      this._lastVerifyAt = now;
      try {
        // Only check local drive paths (e.g. C:\...) to avoid wiping temporarily offline UNC network shares
        const localItems = list.filter((item) => item.path && /^[a-zA-Z]:[\\/]/.test(item.path));
        if (localItems.length === 0) return 0;
        const missingIds = [];
        if (canExists) {
          const res = await window.HostBridge.files.exists(localItems.map((i) => i.path));
          const missingSet = new Set((res && Array.isArray(res.missing) ? res.missing : []).map((p) => editor.nativeFiles.normalizePath(p)));
          localItems.forEach((item) => {
            if (missingSet.has(editor.nativeFiles.normalizePath(item.path))) {
              missingIds.push(item.id);
            }
          });
        } else {
          const checks = await Promise.all(
            localItems.map(async (item) => {
              try {
                const st = await window.HostBridge.table.stat(item.path);
                return st && st.exists === false ? item.id : null;
              } catch (_) {
                return null;
              }
            }),
          );
          checks.forEach((id) => {
            if (id) missingIds.push(id);
          });
        }

        if (missingIds.length > 0) {
          const missingSet = new Set(missingIds);
          const nextList = this.get().filter((item) => !missingSet.has(item.id));
          localStorage.setItem(this.STORAGE_KEY, JSON.stringify(nextList));
          await this._deletePreviewKeys(missingIds);
          if (nextList.length === 0) {
            await this.pruneOrphanPreviews();
          }
          this.render();
          return missingIds.length;
        }
        return 0;
      } catch (_) {
        return 0;
      } finally {
        this._verifyingFiles = false;
      }
    },
    add: function (filePath, fileName = null, options = {}) {
      try {
        if (!filePath || typeof filePath !== "string") return null;
        const cleanPath = filePath.trim();
        if (!cleanPath) return null;
        const norm = editor.nativeFiles.normalizePath(cleanPath);
        const id = editor.nativeFiles.pathKey(cleanPath);
        const name = fileName || editor.nativeFiles.getFileName(cleanPath);
        let list = this.get().filter((item) => editor.nativeFiles.normalizePath(item.path) !== norm && item.id !== id);
        list.unshift({ id: id, path: cleanPath, name: name, time: Date.now() });
        let evictedIds = [];
        if (list.length > 20) {
          evictedIds = list.slice(20).map((item) => item.id);
          list = list.slice(0, 20);
        }
        localStorage.setItem(this.STORAGE_KEY, JSON.stringify(list));
        if (evictedIds.length > 0) {
          this._deletePreviewKeys(evictedIds);
        }
        if (!options || !options.skipRender) {
          this.render();
        }
        return id;
      } catch (e) {
        return null;
      }
    },
    remove: async function (id) {
      let list = this.get().filter((item) => item.id !== id);
      localStorage.setItem(this.STORAGE_KEY, JSON.stringify(list));
      this.render();
      if (window.caches) {
        try {
          if (list.length === 0) {
            await caches.delete(this.CACHE_NAME);
          } else {
            const cache = await caches.open(this.CACHE_NAME);
            await cache.delete(new Request(`/preview/${id}`));
          }
        } catch (e) { }
      }
    },
    clearAll: async function () {
      localStorage.removeItem(this.STORAGE_KEY);
      this.render();
      if (window.caches) {
        try {
          await caches.delete(this.CACHE_NAME);
        } catch (_) {}
      }
    },
    _dataUrlToBlob: function (dataUrl) {
      if (!dataUrl || typeof dataUrl !== "string") return null;
      const commaIdx = dataUrl.indexOf(",");
      if (commaIdx < 0) return null;
      const header = dataUrl.slice(0, commaIdx);
      const mimeMatch = header.match(/data:([^;]+)/i);
      const mime = mimeMatch ? mimeMatch[1] : "image/png";
      const bytes = editor.nativeFiles.base64ToBytes(dataUrl.slice(commaIdx + 1));
      return new Blob([bytes], { type: mime });
    },
    _captureCanvasThumbnail: function ({ discardSelection = false, fallbackJpeg = false } = {}) {
      if (!editor.canvas) return "";
      const prevActive = discardSelection ? editor.canvas.getActiveObject() : null;
      const prevBg = discardSelection ? editor.canvas.backgroundColor : null;
      try {
        if (discardSelection) {
          if (prevActive) editor.canvas.discardActiveObject();
          const bgStr = typeof prevBg === "string" ? prevBg.trim().toLowerCase() : "";
          if (!prevBg || bgStr === "transparent" || bgStr === "none") {
            editor.canvas.backgroundColor = "#ffffff";
          }
          editor.canvas.requestRenderAll();
        }
        const labelSize = editor.getLabelCanvasSize
          ? editor.getLabelCanvasSize()
          : { width: editor.canvas.getWidth(), height: editor.canvas.getHeight() };
        const cw = Math.max(1, labelSize.width);
        const ch = Math.max(1, labelSize.height);
        const scale = Math.min(2, 320 / Math.max(cw, ch));
        try {
          const previewCanvas = editor.canvas.toCanvasElement(scale);
          return previewCanvas.toDataURL("image/png");
        } catch (_) {
          if (fallbackJpeg) {
            return editor.canvas.toDataURL({ format: "jpeg", quality: 0.72, multiplier: 0.75 });
          }
          return "";
        }
      } catch (_) {
        return "";
      } finally {
        if (discardSelection) {
          editor.canvas.backgroundColor = prevBg;
          if (prevActive) editor.canvas.setActiveObject(prevActive);
          editor.canvas.requestRenderAll();
        }
      }
    },
    savePreview: async function (id, precomputedDataUrl = null) {
      if (!id || !window.caches) return;
      try {
        let dataUrl = precomputedDataUrl;
        if (!dataUrl) {
          dataUrl = this._captureCanvasThumbnail({ discardSelection: true, fallbackJpeg: true });
          if (!dataUrl) return;
        }
        const blob = this._dataUrlToBlob(dataUrl);
        if (!blob) return;
        // Guard against race conditions where clearAll() or remove(id) ran before async savePreview completed
        if (!this.get().some((item) => item.id === id)) return;
        const cache = await caches.open(this.CACHE_NAME);
        await cache.put(new Request(`/preview/${id}`), new Response(blob));
      } catch (e) { }
    },
    getPreviewUrl: async function (id) {
      if (!window.caches) return null;
      try {
        const cache = await caches.open(this.CACHE_NAME);
        const res = await cache.match(`/preview/${id}`);
        if (res) {
          const blob = await res.blob();
          return URL.createObjectURL(blob);
        }
      } catch (e) { }
      return null;
    },
    open: async function (id) {
      const item = this.get().find((i) => i.id === id);
      if (!item || !item.path) {
        toast.error("该历史记录缺少本地路径，已自动清理");
        this.remove(id);
        return false;
      }
      if (!editor.nativeFiles.isAvailable()) {
        toast.warning("直接打开最近文件需要在桌面客户端中运行");
        return false;
      }
      const ok = await editor.actions.openFileByPath(item.path, { removeMissingRecentId: id });
      return !!ok;
    },
    print: async function (id) {
      const success = await this.open(id);
      if (success) {
        setTimeout(() => {
          editor.print.openModal();
        }, 220);
      }
    },
    rename: async function (id, newInputName) {
      const list = this.get();
      const idx = list.findIndex((i) => i.id === id);
      if (idx < 0) return false;
      const item = list[idx];
      if (!item || !item.path) {
        toast.error("该历史记录缺少本地路径");
        return false;
      }
      if (!editor.nativeFiles.isAvailable() || !window.HostBridge?.files?.rename) {
        toast.warning("重命名本地文件需要在桌面客户端中运行");
        return false;
      }
      const trimmed = String(newInputName || "").trim();
      if (!trimmed) {
        toast.warning("文件名不能为空");
        return false;
      }
      if (/[\\/:*?"<>|]/.test(trimmed)) {
        toast.warning('文件名不能包含 \\ / : * ? " < > |');
        return false;
      }
      const oldName = item.name || editor.nativeFiles.getFileName(item.path);
      const oldDot = oldName.lastIndexOf(".");
      const oldExt = oldDot > 0 ? oldName.slice(oldDot) : "";
      const hasExt = oldExt && trimmed.toLowerCase().endsWith(oldExt.toLowerCase());
      const finalFileName = hasExt ? trimmed : trimmed + oldExt;
      if (finalFileName === oldName) return false;

      try {
        const res = await window.HostBridge.files.rename({
          path: item.path,
          newName: finalFileName,
        });
        if (!res || !res.path) return false;

        const oldPath = item.path;
        const oldNorm = editor.nativeFiles.normalizePath(oldPath);
        const newPath = res.path;
        const newName = res.name || editor.nativeFiles.getFileName(newPath);
        const newId = editor.nativeFiles.pathKey(newPath);

        // Migrate preview thumbnail cache to the new path key (and clear any stale target cache if source was missing)
        if (window.caches && newId !== id) {
          try {
            const cache = await caches.open(this.CACHE_NAME);
            const cachedResp = await cache.match(`/preview/${id}`);
            if (cachedResp) {
              await cache.put(new Request(`/preview/${newId}`), cachedResp.clone());
              await cache.delete(new Request(`/preview/${id}`));
            } else {
              await cache.delete(new Request(`/preview/${newId}`));
            }
          } catch (_) {}
        }

        // Update recent list in-place preserving order & timestamp
        const updatedList = this.get().filter(
          (entry, i) => i === idx || (editor.nativeFiles.normalizePath(entry.path) !== editor.nativeFiles.normalizePath(newPath) && entry.id !== newId)
        );
        const pos = updatedList.findIndex((entry) => entry.id === id);
        if (pos >= 0) {
          updatedList[pos] = { id: newId, path: newPath, name: newName, time: item.time };
        }
        localStorage.setItem(this.STORAGE_KEY, JSON.stringify(updatedList));
        this.pruneOrphanPreviews();

        // Sync any already-open tab pointing to this file
        if (editor.label && Array.isArray(editor.label.list)) {
          let tabUpdated = false;
          editor.label.list.forEach((tab) => {
            if (tab.filePath && editor.nativeFiles.normalizePath(tab.filePath) === oldNorm) {
              tab.filePath = newPath;
              tab.fileId = newId;
              tab.name = newName.replace(/\.lblt$/i, "");
              tabUpdated = true;
            }
          });
          if (tabUpdated && editor.label.renderTabsUI) {
            editor.label.renderTabsUI();
          }
        }

        this.render();
        toast.success("重命名成功");
        return true;
      } catch (e) {
        toast.error("重命名失败：" + (e?.message || e));
        return false;
      }
    },
    _startInlineRename: function (item, nameEl) {
      if (!nameEl || nameEl.dataset.renaming === "1") return;
      nameEl.dataset.renaming = "1";
      const origName = item.name || editor.nativeFiles.getFileName(item.path);
      const dotIdx = origName.lastIndexOf(".");
      const baseName = dotIdx > 0 ? origName.slice(0, dotIdx) : origName;

      const input = document.createElement("input");
      input.type = "text";
      input.value = baseName;
      input.className =
        "w-full text-sm font-semibold text-slate-800 bg-white border border-blue-400 rounded px-1.5 py-0.5 outline-none ring-2 ring-blue-100";

      const parent = nameEl.parentNode;
      if (!parent) return;
      nameEl.classList.add("hidden");
      parent.insertBefore(input, nameEl);

      let finished = false;
      const cleanup = () => {
        delete nameEl.dataset.renaming;
        if (input.parentNode) input.parentNode.removeChild(input);
        nameEl.classList.remove("hidden");
      };
      const commit = async () => {
        if (finished) return;
        finished = true;
        const val = input.value.trim();
        cleanup();
        if (!val || val === baseName) return;
        await this.rename(item.id, val);
      };
      const cancel = () => {
        if (finished) return;
        finished = true;
        cleanup();
      };

      ["click", "dblclick", "mousedown"].forEach((evt) => {
        input.addEventListener(evt, (e) => e.stopPropagation());
      });
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          commit();
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          cancel();
        }
      });
      input.addEventListener("blur", () => {
        commit();
      });

      input.focus();
      input.select();
    },
    _previewBlobUrls: [],
    _renderSeq: 0,
    _revokePreviewBlobUrls: function () {
      if (this._previewBlobUrls && this._previewBlobUrls.length) {
        for (const u of this._previewBlobUrls) {
          try { URL.revokeObjectURL(u); } catch (_) {}
        }
        this._previewBlobUrls.length = 0;
      }
    },
    render: function () {
      const listContainer = document.getElementById("recent-files-list");
      const clearBtn = document.getElementById("clear-recent-btn");
      if (!listContainer) return;
      const renderSeq = ++this._renderSeq;
      this._revokePreviewBlobUrls();
      const viewMode = this.getViewMode();
      this.syncViewToggle(viewMode);

      const allDrafts = editor.drafts && editor.drafts.getVisibleForHome ? editor.drafts.getVisibleForHome() : [];
      const allList = this.get();
      if (clearBtn) clearBtn.classList.toggle("hidden", allList.length === 0);

      if (allDrafts.length === 0 && allList.length === 0) {
        listContainer.className = "h-full flex flex-col items-center justify-center text-slate-400 gap-3 opacity-60 pointer-events-none";
        listContainer.innerHTML = `<img src="./static/none.svg" class="w-[200px]" /><p class="text-sm">暂无最近打开的文件（支持双击或拖入 .lblt 工程文件）</p>`;
        return;
      }

      let draftList = allDrafts;
      let list = allList;
      if (this.searchQuery) {
        draftList = draftList.filter(
          (d) =>
            (d.name && d.name.toLowerCase().includes(this.searchQuery)) ||
            (d.sourceFilePath && d.sourceFilePath.toLowerCase().includes(this.searchQuery)) ||
            "继续上次编辑".includes(this.searchQuery) ||
            "草稿".includes(this.searchQuery),
        );
        list = list.filter(
          (item) =>
            item.name.toLowerCase().includes(this.searchQuery) ||
            (item.path && item.path.toLowerCase().includes(this.searchQuery)),
        );
      }

      listContainer.className =
        viewMode === "list"
          ? "flex-1 overflow-y-auto grid grid-cols-1 xl:grid-cols-2 gap-3 pr-2 content-start pb-6"
          : "flex-1 overflow-y-auto grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-5 pr-2 content-start pb-6";
      listContainer.innerHTML = "";

      if (draftList.length === 0 && list.length === 0) {
        listContainer.className = "h-full flex flex-col items-center justify-center text-slate-400 gap-3 opacity-60 pointer-events-none";
        listContainer.innerHTML = `<p class="text-sm">没有找到匹配的文件</p>`;
        return;
      }

      draftList.forEach((draft) => {
        const div = document.createElement("div");
        div.dataset.draftCardId = draft.id;
        div.title = draft.sourceFilePath ? `继续上次编辑（源自 ${draft.sourceFilePath}）` : `${draft.name || "未命名标签"} · 继续上次编辑`;
        div.onclick = () => editor.drafts && editor.drafts.open(draft.id);

        const timeStr = dayjs(draft.updatedAt || Date.now()).format("MM-DD HH:mm");
        const previewId = `draft-preview-img-${draft.id}`;
        const safeName = this._escapeHtml(draft.name || "未命名标签");
        const sizeStr = `${Number(draft.widthMm || 99).toFixed(1)} × ${Number(draft.heightMm || 67.5).toFixed(1)} mm`;

        if (viewMode === "list") {
          div.className =
            "group relative bg-white border border-dashed border-slate-200 rounded-xl px-3.5 py-2.5 hover:border-blue-400 hover:shadow-md cursor-pointer transition-all flex items-center gap-3 min-w-0";
          div.innerHTML = `
               <div class="w-14 h-11 rounded-lg bg-slate-50 border border-slate-100 flex items-center justify-center relative overflow-hidden shrink-0">
                   <img id="${previewId}" src="" class="w-full h-full object-contain hidden" />
                   <i id="draft-icon-${draft.id}" class="ri-draft-line text-slate-300 text-xl absolute"></i>
               </div>
               <div class="flex-1 min-w-0 flex flex-col gap-1">
                   <div class="flex items-center gap-1.5 min-w-0">
                       <span class="px-1.5 py-0.5 text-[10px] font-medium rounded bg-slate-100 text-slate-600 shrink-0 leading-none">继续上次编辑</span>
                       <span class="text-sm font-semibold text-slate-700 truncate group-hover:text-blue-600 transition-colors">${safeName}</span>
                   </div>
                   <span class="text-[11px] text-slate-400 truncate">${sizeStr}</span>
               </div>
               <div class="flex flex-col items-end justify-between self-stretch shrink-0 gap-1">
                   <div class="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                       <button data-draft-action="open" class="w-6 h-6 rounded-md bg-white border border-slate-200 text-slate-400 hover:text-blue-500 hover:border-blue-200 flex items-center justify-center shadow-sm transition-colors cursor-pointer" title="恢复编辑">
                           <i class="ri-edit-line text-xs"></i>
                       </button>
                       <button data-draft-action="delete" class="w-6 h-6 rounded-md bg-white border border-slate-200 text-slate-400 hover:text-red-500 hover:border-red-200 flex items-center justify-center shadow-sm transition-colors cursor-pointer" title="删除草稿">
                           <i class="ri-delete-bin-line text-xs"></i>
                       </button>
                   </div>
                   <span class="text-[11px] text-slate-400 leading-none">${timeStr}</span>
               </div>
             `;
        } else {
          div.className = "group relative bg-white border border-dashed border-slate-200 rounded-xl overflow-hidden hover:border-blue-400 hover:shadow-lg cursor-pointer transition-all flex flex-col aspect-square";
          div.innerHTML = `
               <span class="absolute top-2.5 left-2.5 z-20 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100/95 text-slate-600 border border-slate-200 shadow-sm">
                   <i class="ri-draft-line text-xs"></i>继续上次编辑
               </span>
               <div class="flex-1 w-full bg-white flex items-center justify-center relative overflow-hidden">
                   <img id="${previewId}" src="" class="w-full h-full object-contain hidden" />
                   <i id="draft-icon-${draft.id}" class="ri-draft-line text-slate-300 text-4xl absolute"></i>
               </div>
               <div class="h-[86px] border-t border-slate-100 bg-white px-4 py-2.5 flex items-center justify-between shrink-0 relative z-10">
                   <div class="flex flex-col overflow-hidden w-full pr-2 gap-0.5">
                       <span class="text-sm font-semibold text-slate-700 truncate group-hover:text-blue-600 transition-colors">${safeName}</span>
                       <span class="text-[11px] text-slate-400 truncate">${sizeStr}</span>
                       <span class="text-[11px] text-slate-400">${timeStr}</span>
                   </div>
               </div>
               <div class="absolute bottom-2 right-2 flex items-center gap-1.5 opacity-0 group-hover:opacity-100 transition-all z-20">
                   <button data-draft-action="open" class="w-7 h-7 rounded-md bg-white border border-slate-200 text-slate-400 hover:text-blue-500 hover:border-blue-200 flex items-center justify-center shadow-sm transition-colors cursor-pointer" title="恢复编辑">
                       <i class="ri-edit-line text-xs"></i>
                   </button>
                   <button data-draft-action="delete" class="w-7 h-7 rounded-md bg-white border border-slate-200 text-slate-400 hover:text-red-500 hover:border-red-200 flex items-center justify-center shadow-sm transition-colors cursor-pointer" title="删除草稿">
                       <i class="ri-delete-bin-line text-xs"></i>
                   </button>
               </div>
             `;
        }

        div.querySelector('[data-draft-action="open"]').addEventListener("click", (e) => {
          e.stopPropagation();
          if (editor.drafts) editor.drafts.open(draft.id);
        });
        div.querySelector('[data-draft-action="delete"]').addEventListener("click", (e) => {
          e.stopPropagation();
          if (editor.drafts) editor.drafts.remove(draft.id);
        });
        listContainer.appendChild(div);

        if (editor.drafts && editor.drafts.getPreviewUrl) {
          editor.drafts.getPreviewUrl(draft.id).then((url) => {
            if (url) {
              const imgEl = document.getElementById(previewId);
              const iconEl = document.getElementById(`draft-icon-${draft.id}`);
              if (renderSeq === this._renderSeq && imgEl && iconEl && imgEl.isConnected) {
                this._previewBlobUrls.push(url);
                imgEl.src = url;
                imgEl.classList.remove("hidden");
                iconEl.classList.add("hidden");
              } else {
                try { URL.revokeObjectURL(url); } catch (_) {}
              }
            }
          });
        }
      });

      list.forEach((item) => {
        const div = document.createElement("div");
        div.title = item.path || item.name;
        div.onclick = () => this.open(item.id);

        const timeStr = dayjs(item.time).format("MM-DD HH:mm");
        const previewId = `preview-img-${item.id}`;
        const safeName = this._escapeHtml(item.name);
        const safeDir = this._escapeHtml(editor.nativeFiles.getDirName(item.path));
        const safePath = this._escapeHtml(item.path);

        if (viewMode === "list") {
          div.className =
            "group relative bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 hover:border-blue-400 hover:shadow-md cursor-pointer transition-all flex items-center gap-3 min-w-0";
          div.innerHTML = `
               <div class="w-14 h-11 rounded-lg bg-slate-50 border border-slate-100 flex items-center justify-center relative overflow-hidden shrink-0">
                   <img id="${previewId}" src="" class="w-full h-full object-contain hidden" />
                   <i id="icon-${item.id}" class="ri-image-2-line text-slate-300 text-xl absolute"></i>
               </div>
               <div class="flex-1 min-w-0 flex flex-col gap-1">
                   <span data-recent-name="1" class="text-sm font-semibold text-slate-700 truncate group-hover:text-blue-600 hover:underline transition-colors cursor-text self-start max-w-full" title="${safeName}（双击重命名）">${safeName}</span>
                   <span class="text-[11px] text-slate-400 truncate" title="${safePath}">${safeDir || safePath}</span>
               </div>
               <div class="flex flex-col items-end justify-between self-stretch shrink-0 gap-1">
                   <div class="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                       <button data-recent-action="open" class="w-6 h-6 rounded-md bg-white border border-slate-200 text-slate-400 hover:text-blue-500 hover:border-blue-200 flex items-center justify-center shadow-sm transition-colors cursor-pointer" title="编辑">
                           <i class="ri-edit-line text-xs"></i>
                       </button>
                       <button data-recent-action="print" class="w-6 h-6 rounded-md bg-white border border-slate-200 text-slate-400 hover:text-emerald-500 hover:border-emerald-200 flex items-center justify-center shadow-sm transition-colors cursor-pointer" title="打印">
                           <i class="ri-printer-line text-xs"></i>
                       </button>
                       <button data-recent-action="remove" class="w-6 h-6 rounded-md bg-white border border-slate-200 text-slate-400 hover:text-red-500 hover:border-red-200 flex items-center justify-center shadow-sm transition-colors cursor-pointer" title="从列表移除">
                           <i class="ri-delete-bin-line text-xs"></i>
                       </button>
                   </div>
                   <span class="text-[11px] text-slate-400 leading-none">${timeStr}</span>
               </div>
             `;
        } else {
          div.className = "group relative bg-white border border-slate-200 rounded-xl overflow-hidden hover:border-blue-400 hover:shadow-lg cursor-pointer transition-all flex flex-col aspect-square";
          div.innerHTML = `
               <div class="flex-1 w-full bg-white flex items-center justify-center relative overflow-hidden">
                   <img id="${previewId}" src="" class="w-full h-full object-contain hidden" />
                   <i id="icon-${item.id}" class="ri-image-2-line text-slate-300 text-4xl absolute"></i>
               </div>
               <div class="h-[86px] border-t border-slate-100 bg-white px-4 py-2.5 flex items-center justify-between shrink-0 relative z-10">
                   <div class="flex flex-col overflow-hidden w-full pr-2 gap-0.5">
                       <span data-recent-name="1" class="text-sm font-semibold text-slate-700 truncate group-hover:text-blue-600 hover:underline transition-colors cursor-text self-start max-w-full" title="${safeName}（双击重命名）">${safeName}</span>
                       <span class="text-[11px] text-slate-400 truncate" title="${safePath}">${safeDir || safePath}</span>
                       <span class="text-[11px] text-slate-400">${timeStr}</span>
                   </div>
               </div>
               <div class="absolute bottom-2 right-2 flex items-center gap-1.5 opacity-0 group-hover:opacity-100 transition-all z-20">
                   <button data-recent-action="open" class="w-7 h-7 rounded-md bg-white border border-slate-200 text-slate-400 hover:text-blue-500 hover:border-blue-200 flex items-center justify-center shadow-sm transition-colors cursor-pointer" title="编辑">
                       <i class="ri-edit-line text-xs"></i>
                   </button>
                   <button data-recent-action="print" class="w-7 h-7 rounded-md bg-white border border-slate-200 text-slate-400 hover:text-emerald-500 hover:border-emerald-200 flex items-center justify-center shadow-sm transition-colors cursor-pointer" title="打印">
                       <i class="ri-printer-line text-xs"></i>
                   </button>
                   <button data-recent-action="remove" class="w-7 h-7 rounded-md bg-white border border-slate-200 text-slate-400 hover:text-red-500 hover:border-red-200 flex items-center justify-center shadow-sm transition-colors cursor-pointer" title="从列表移除">
                       <i class="ri-delete-bin-line text-xs"></i>
                   </button>
               </div>
             `;
        }
        const nameEl = div.querySelector('[data-recent-name="1"]');
        if (nameEl) {
          let nameClickTimer = null;
          nameEl.addEventListener("click", (e) => {
            e.stopPropagation();
            if (nameClickTimer) clearTimeout(nameClickTimer);
            nameClickTimer = setTimeout(() => {
              nameClickTimer = null;
              if (nameEl.dataset.renaming !== "1") this.open(item.id);
            }, 220);
          });
          nameEl.addEventListener("dblclick", (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (nameClickTimer) {
              clearTimeout(nameClickTimer);
              nameClickTimer = null;
            }
            this._startInlineRename(item, nameEl);
          });
        }
        div.querySelector('[data-recent-action="open"]').addEventListener("click", (e) => {
          e.stopPropagation();
          this.open(item.id);
        });
        div.querySelector('[data-recent-action="print"]').addEventListener("click", (e) => {
          e.stopPropagation();
          this.print(item.id);
        });
        div.querySelector('[data-recent-action="remove"]').addEventListener("click", (e) => {
          e.stopPropagation();
          this.remove(item.id);
        });
        listContainer.appendChild(div);

        this.getPreviewUrl(item.id).then((url) => {
          if (url) {
            const imgEl = document.getElementById(previewId);
            const iconEl = document.getElementById(`icon-${item.id}`);
            if (renderSeq === this._renderSeq && imgEl && iconEl && imgEl.isConnected) {
              this._previewBlobUrls.push(url);
              imgEl.src = url;
              imgEl.classList.remove("hidden");
              iconEl.classList.add("hidden");
            } else {
              try { URL.revokeObjectURL(url); } catch (_) {}
            }
          }
        });
      });
    },
  },

  actions: {
    _TRANSIENT_TAB_KEYS: new Set([
      "id",
      "isDirty",
      "workbook",
      "sheetCache",
      "dataRows",
      "headers",
      "allHeaders",
      "history",
      "fileHandleId",
      "filePath",
      "fileRevision",
      "fileId",
      "draftId",
      "draftSourcePath",
    ]),

    _serializeTabPayload: function (tab) {
      if (!tab) return null;
      const transientKeys = this._TRANSIENT_TAB_KEYS;
      return JSON.parse(
        JSON.stringify(tab, function (key, value) {
          if (this === tab && transientKeys.has(key)) return undefined;
          if (this === tab && key === "excelData" && value) {
            return {
              excelPath: value.excelPath || null,
              currentSheet: value.currentSheet || "",
              sheetNames: value.sheetNames || [],
              firstRowAsHeader: value.firstRowAsHeader !== false,
            };
          }
          return value;
        }),
      );
    },

    _normalizeTabData: function (parsedData) {
      if (!Array.isArray(parsedData.variables)) parsedData.variables = [];
      if (!parsedData.paper || typeof parsedData.paper !== "object") {
        parsedData.paper = {
          matchLabel: true,
          preset: "match",
          width: parsedData.widthMm || 99,
          height: parsedData.heightMm || 67.5,
          landscape: false,
          marginTop: 0,
          marginBottom: 0,
          marginLeft: 0,
          marginRight: 0,
          gapX: 0,
          gapY: 0,
        };
      }
      if (typeof parsedData.printCopies !== "number" || !isFinite(parsedData.printCopies) || parsedData.printCopies < 1) {
        parsedData.printCopies = 1;
      }
      parsedData.printShowBorder = !!parsedData.printShowBorder;
      parsedData.labelShape = ["rect", "rounded", "circle"].includes(parsedData.labelShape) ? parsedData.labelShape : "rect";
      if (typeof parsedData.printColumns !== "number" || parsedData.printColumns < 1) parsedData.printColumns = 1;
      if (typeof parsedData.printColumnGap !== "number" || parsedData.printColumnGap < 0) parsedData.printColumnGap = 2;
      if (typeof parsedData.printRotation !== "number") parsedData.printRotation = 0;
      if (typeof parsedData.printOffsetX !== "number") parsedData.printOffsetX = 0;
      if (typeof parsedData.printOffsetY !== "number") parsedData.printOffsetY = 0;
      if (!parsedData.printMode) parsedData.printMode = "all";
      if (typeof parsedData.printRange !== "string") parsedData.printRange = "";
      if (!parsedData.dataRows) parsedData.dataRows = [];
      if (!parsedData.headers) parsedData.headers = [];
      if (!parsedData.history) parsedData.history = { undo: [], redo: [] };
      if (!Array.isArray(parsedData.printExcludedPages)) parsedData.printExcludedPages = [];
      if (!parsedData.excelData) {
        parsedData.excelData = {
          workbook: null,
          sheetNames: [],
          currentSheet: "",
          sheetCache: {},
          allHeaders: {},
          excelPath: null,
          firstRowAsHeader: true,
        };
      } else {
        parsedData.excelData.workbook = null;
        parsedData.excelData.sheetCache = {};
        if (!parsedData.excelData.allHeaders) parsedData.excelData.allHeaders = {};
        if (typeof parsedData.excelData.excelPath === "undefined") parsedData.excelData.excelPath = null;
      }
      return parsedData;
    },

    _parseAndLoadBuffer: async function (uint8View, fileName, fileMeta = null) {
      const filePath = fileMeta && fileMeta.path ? fileMeta.path : null;
      const fileRevision = fileMeta && fileMeta.revision ? fileMeta.revision : "";
      const fileId = filePath ? editor.nativeFiles.pathKey(filePath) : null;
      const baseName = fileName ? fileName.replace(/\.(lblt|json)$/i, "") : "未命名标签";

      const normPath = filePath ? editor.nativeFiles.normalizePath(filePath) : "";
      const existingTab = editor.label.list.find(
        (t) =>
          (normPath && t.filePath && editor.nativeFiles.normalizePath(t.filePath) === normPath) ||
          (!normPath && t.name === baseName),
      );
      if (existingTab) {
        if (fileRevision) existingTab.fileRevision = fileRevision;
        if (filePath) {
          editor.recentFiles.add(filePath, fileName || editor.nativeFiles.getFileName(filePath));
        }
        editor.label.switchTab(existingTab.id);
        return true;
      }

      if (editor.label.list.length >= editor.label.maxLimit) {
        toast.warning(`最多只能同时打开 ${editor.label.maxLimit} 个标签`);
        return false;
      }

      try {
        let text = "";
        if (uint8View.length >= 2 && uint8View[0] === 0x1f && uint8View[1] === 0x8b) {
          const ds = new DecompressionStream("gzip");
          const decompressedStream = new Response(uint8View).body.pipeThrough(ds);
          text = await new Response(decompressedStream).text();
        } else {
          text = new TextDecoder("utf-8").decode(uint8View);
        }
        const parsedData = JSON.parse(text);
        if (!parsedData.fabricJSON || !parsedData.widthMm) {
          throw new Error("文件格式不合法");
        }

        parsedData.id = "tab_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
        parsedData.isDirty = false;
        parsedData.filePath = filePath;
        parsedData.fileRevision = fileRevision;
        parsedData.fileId = fileId;
        delete parsedData.fileHandleId;
        this._normalizeTabData(parsedData);

        parsedData.name = baseName;

        editor.label.list.push(parsedData);
        editor.label.renderTabsUI();
        editor.label.switchTab(parsedData.id);

        if (filePath) {
          const recentId = editor.recentFiles.add(filePath, fileName || editor.nativeFiles.getFileName(filePath));
          if (recentId) {
            setTimeout(() => {
              if (editor.label.activeId === parsedData.id) {
                editor.recentFiles.savePreview(recentId).then(() => editor.recentFiles.render());
              }
            }, 380);
          }
        }

        if (parsedData.excelData && parsedData.excelData.excelPath && editor.nativeFiles.isAvailable()) {
          await editor.excelData.loadFromPath(parsedData.excelData.excelPath, true);
        }
        return true;
      } catch (err) {
        toast.error("打开失败：文件损坏或不是有效的 NovaLabel 工程文件");
        return false;
      }
    },

    _parseAndLoadFile: async function (file, fileMeta = null) {
      try {
        const buffer = await file.arrayBuffer();
        return await this._parseAndLoadBuffer(new Uint8Array(buffer), file && file.name ? file.name : "未命名标签.lblt", fileMeta);
      } catch (err) {
        toast.error("读取文件内容失败");
        return false;
      }
    },

    _loadFromNativeReply: async function (res) {
      if (!res || res.cancelled || (!res.data && !res.content)) return false;
      const bytes = res.data instanceof Uint8Array ? res.data : editor.nativeFiles.base64ToBytes(res.content);
      const fileName = res.name || editor.nativeFiles.getFileName(res.path);
      return await this._parseAndLoadBuffer(bytes, fileName, {
        path: res.path,
        revision: res.revision || "",
      });
    },

    openFileByPath: async function (filePath, options = {}) {
      if (!filePath) return false;
      const normPath = editor.nativeFiles.normalizePath(filePath);
      const existingTab = editor.label.list.find(
        (t) => t.filePath && editor.nativeFiles.normalizePath(t.filePath) === normPath,
      );
      if (existingTab) {
        editor.recentFiles.add(filePath, editor.nativeFiles.getFileName(filePath));
        editor.label.switchTab(existingTab.id);
        return true;
      }

      if (!editor.nativeFiles.isAvailable()) {
        toast.warning("按路径读取文件需要在桌面客户端中运行");
        return false;
      }

      try {
        const res = await window.HostBridge.files.read({ path: filePath, encoding: "binary" });
        return await this._loadFromNativeReply(res);
      } catch (err) {
        const code = err && err.code ? err.code : "";
        const isMissing = code === "FILE_NOT_FOUND" || code === "DIRECTORY_NOT_FOUND" || code === "DRIVE_NOT_FOUND";
        if (isMissing) {
          toast.error(`文件不存在或已被移动：${editor.nativeFiles.getFileName(filePath)}`);
          if (options.removeMissingRecentId) {
            editor.recentFiles.remove(options.removeMissingRecentId);
          }
        } else {
          toast.error(`打开文件失败：${(err && err.message) || "无法读取本地文件"}`);
        }
        return false;
      }
    },

    saveFile: async function (forceSaveAs = false) {
      if (editor.table && editor.table.isEditing) editor.table.exitEditMode();
      if (!editor.label.activeId || editor.label.activeId === "home") return toast.warning("请先打开或新建一个标签");
      editor.label.syncActiveTab();
      const currentTab = editor.label.list.find((t) => t.id === editor.label.activeId);
      if (!currentTab) return;
      const defaultFileName = `${currentTab.name || "未命名标签"}.lblt`;

      const exportData = this._serializeTabPayload(currentTab);
      if (editor.imageProps && editor.imageProps.sanitizeForSave) {
        editor.imageProps.sanitizeForSave(exportData);
      }
      // Generate lightweight PNG thumbnail (max 320px) for Windows Explorer / Desktop preview
      const thumbDataUrl = editor.recentFiles._captureCanvasThumbnail({ discardSelection: true });

      const finalExport = thumbDataUrl ? Object.assign({ thumbnail: thumbDataUrl }, exportData) : exportData;
      const jsonStr = JSON.stringify(finalExport);

      try {
        const uint8Array = new TextEncoder().encode(jsonStr);
        const cs = new CompressionStream("gzip");
        const writer = cs.writable.getWriter();
        writer.write(uint8Array);
        writer.close();
        const compressedBuffer = await new Response(cs.readable).arrayBuffer();
        const compressedBytes = new Uint8Array(compressedBuffer);

        if (editor.nativeFiles.isAvailable()) {
          const useSaveAs = !!forceSaveAs || !currentTab.filePath;
          const doSave = async (asNew) => {
            return await window.HostBridge.files.save({
              path: asNew ? (currentTab.filePath || currentTab.draftSourcePath || "") : currentTab.filePath,
              saveAs: asNew,
              suggestedName: defaultFileName,
              filter: editor.nativeFiles.LBLT_SAVE_FILTER,
              data: compressedBytes,
              encoding: "binary",
              revision: asNew ? "" : (currentTab.fileRevision || ""),
            });
          };

          let res = null;
          try {
            res = await doSave(useSaveAs);
          } catch (saveErr) {
            const msg = (saveErr && saveErr.message) || "";
            if (!useSaveAs && (msg.includes("外部修改") || msg.includes("另存为") || msg.includes("打开接口"))) {
              const wantSaveAs = await window.HostBridge.dialogs.confirm(
                `原文件已被外部修改、移动或删除。\n是否通过“另存为”保存到新的位置？`,
                "保存冲突",
              );
              if (!wantSaveAs) return;
              res = await doSave(true);
            } else {
              throw saveErr;
            }
          }

          if (!res || res.cancelled) return;

          const savedPath = res.path || currentTab.filePath || "";
          currentTab.filePath = savedPath;
          currentTab.fileRevision = res.revision || "";
          currentTab.fileId = savedPath ? editor.nativeFiles.pathKey(savedPath) : null;
          const savedName = res.name || (savedPath ? editor.nativeFiles.getFileName(savedPath) : defaultFileName);
          currentTab.name = savedName.replace(/\.(lblt|json)$/i, "");
          currentTab.isDirty = false;
          if (currentTab.draftId) {
            const oldDraftId = currentTab.draftId;
            delete currentTab.draftId;
            delete currentTab.draftSourcePath;
            if (editor.drafts && editor.drafts.remove) {
              editor.drafts.remove(oldDraftId, { silent: true });
            }
          }

          if (savedPath) {
            const recentId = editor.recentFiles.add(savedPath, savedName, { skipRender: true });
            if (recentId) {
              try {
                await editor.recentFiles.savePreview(recentId, thumbDataUrl);
              } catch (_) {}
            }
          }
          editor.label.renderTabsUI();
          editor.recentFiles.render();
          toast.success(`保存成功，已保存至：${savedName}`);
        } else {
          const compressedBlob = new Blob([compressedBytes], { type: "application/octet-stream" });
          const url = URL.createObjectURL(compressedBlob);
          const a = document.createElement("a");
          a.href = url;
          a.download = defaultFileName;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          currentTab.isDirty = false;
          if (currentTab.draftId) {
            const oldDraftId = currentTab.draftId;
            delete currentTab.draftId;
            delete currentTab.draftSourcePath;
            if (editor.drafts && editor.drafts.remove) {
              editor.drafts.remove(oldDraftId, { silent: true });
            }
          }
          editor.label.renderTabsUI();
          toast.success("标签文件导出成功");
        }
      } catch (err) {
        if (!err || err.name !== "AbortError") {
          toast.error("保存失败：" + ((err && err.message) || "无法写入文件"));
        }
      }
    },

    openFile: async function () {
      if (editor.label.list.length >= editor.label.maxLimit) {
        return toast.warning(`最多只能同时打开 ${editor.label.maxLimit} 个标签`);
      }
      if (editor.nativeFiles.isAvailable()) {
        try {
          const res = await window.HostBridge.files.open({
            filter: editor.nativeFiles.LBLT_OPEN_FILTER,
            encoding: "binary",
          });
          if (!res || res.cancelled) return;
          await this._loadFromNativeReply(res);
        } catch (err) {
          toast.error("打开文件失败：" + ((err && err.message) || "读取本地文件异常"));
        }
      } else {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".lblt,.json";
        input.onchange = (e) => {
          const file = e.target.files[0];
          if (file) {
            this._parseAndLoadFile(file, null);
          }
        };
        input.click();
      }
    },

    zoomToFit: function () {
      const container = editor.dom.workspaceContainer;
      if (!container) return;
      const cw = container.clientWidth - 80;
      const ch = container.clientHeight - 80;
      const baseW = editor.utils.mmToPx(editor.state.widthMm);
      const baseH = editor.utils.mmToPx(editor.state.heightMm);
      let zoom = Math.min(cw / baseW, ch / baseH);
      zoom = Math.min(Math.max(zoom, 0.1), 5);
      editor.state.viewPanX = 0;
      editor.state.viewPanY = 10;
      editor.state.viewZoom = zoom;
      editor.updateViewTransform();
    },

    deleteActive: function () {
      const a = editor.canvas.getActiveObjects();
      if (a.length) {
        const hadAssignedVar =
          editor.builder && typeof editor.builder._hasAssignedVariable === "function"
            ? a.some((o) => editor.builder._hasAssignedVariable(o))
            : false;
        editor.canvas.discardActiveObject();
        a.forEach((o) => editor.canvas.remove(o));
        if (hadAssignedVar && editor.builder) {
          editor.builder.refreshAllText();
        } else if (editor.canvasNav) {
          editor.canvasNav.updateVisibility();
        }
      }
    },
    groupObjects: function () {
      const o = editor.canvas.getActiveObject();
      if (o && o.type === "activeSelection") {
        o.toGroup();
        editor.canvas.requestRenderAll();
      }
    },
    ungroupObjects: function () {
      const o = editor.canvas.getActiveObject();
      if (o && o.type === "group") {
        o.toActiveSelection();
        editor.canvas.requestRenderAll();
      }
    },
    bringForward: () => {
      const o = editor.canvas.getActiveObject();
      if (o) o.bringForward();
      editor.canvas.requestRenderAll();
    },
    sendBackward: () => {
      const o = editor.canvas.getActiveObject();
      if (o) o.sendBackwards();
      editor.canvas.requestRenderAll();
    },
    bringToFront: () => {
      const o = editor.canvas.getActiveObject();
      if (o) {
        o.bringToFront();
        editor.canvas.requestRenderAll();
        if (editor.history && !editor.history.isProcessing) editor.history.saveState();
      }
    },
    sendToBack: () => {
      const o = editor.canvas.getActiveObject();
      if (o) {
        o.sendToBack();
        editor.canvas.requestRenderAll();
        if (editor.history && !editor.history.isProcessing) editor.history.saveState();
      }
    },
    _stripAssignedVarOnClone: function (obj) {
      if (!obj) return;
      if (obj.smartConfig && obj.smartConfig.assignToVar) {
        obj.smartConfig = Object.assign({}, obj.smartConfig, { assignToVar: "" });
      }
      if (obj.customType === "table" && obj.tableData && Array.isArray(obj.tableData.data)) {
        obj.tableData.data.forEach((row) => {
          if (!Array.isArray(row)) return;
          row.forEach((cell) => {
            if (cell && cell.smartConfig && cell.smartConfig.assignToVar) {
              cell.smartConfig.assignToVar = "";
            }
          });
        });
      } else if (obj.type === "activeSelection" && typeof obj.forEachObject === "function") {
        obj.forEachObject((child) => this._stripAssignedVarOnClone(child));
      }
    },
    _deepCloneTableData: function (obj) {
      if (!obj) return;
      if (obj.smartConfig) {
        obj.smartConfig = JSON.parse(JSON.stringify(obj.smartConfig));
      }
      if (obj.shapeConfig) {
        obj.shapeConfig = JSON.parse(JSON.stringify(obj.shapeConfig));
        if (editor.shapes) editor.shapes._applyLineControls(obj, editor.shapes.isPureLine(obj));
      }
      if (obj.customType === "table" && obj.tableData) {
        obj.tableData = JSON.parse(JSON.stringify(obj.tableData));
      } else if (obj.type === "activeSelection" && typeof obj.forEachObject === "function") {
        obj.forEachObject((child) => {
          if (child.smartConfig) {
            child.smartConfig = JSON.parse(JSON.stringify(child.smartConfig));
          }
          if (child.shapeConfig) {
            child.shapeConfig = JSON.parse(JSON.stringify(child.shapeConfig));
            if (editor.shapes) editor.shapes._applyLineControls(child, editor.shapes.isPureLine(child));
          }
          if (child.customType === "table" && child.tableData) {
            child.tableData = JSON.parse(JSON.stringify(child.tableData));
          }
        });
      }
    },
    copyActive: function () {
      const active = editor.canvas.getActiveObject();
      if (!active) return;
      active.clone((cloned) => {
        this._deepCloneTableData(cloned);
        editor.state._clipboard = {
          obj: cloned,
          sourceTabId: editor.label.activeId,
          sourceWidthMm: editor.state.widthMm,
          sourceHeightMm: editor.state.heightMm,
          pasteCount: 0,
          crossTabCounts: {},
        };
      }, editor.label.FABRIC_PROPS);
      // 同步给系统剪贴板打上本软件标记，粘贴时才能区分「本软件元素」与「外部复制的文字/表格」
      if (editor.smartPaste) editor.smartPaste.markSystemClipboard();
    },
    rotate: function (angle) {
      const obj = editor.canvas.getActiveObject();
      if (!obj) return;
      const center = obj.getCenterPoint();
      const originalOriginX = obj.originX;
      const originalOriginY = obj.originY;
      obj.set({
        originX: "center",
        originY: "center",
      });
      let newAngle = (obj.angle || 0) + angle;
      newAngle = ((newAngle % 360) + 360) % 360;
      obj.set("angle", newAngle);
      obj.set({
        originX: originalOriginX,
        originY: originalOriginY,
      });
      obj.setPositionByOrigin(center, "center", "center");
      obj.setCoords();
      editor.canvas.requestRenderAll();
      editor.ui.syncTransformProps(obj);
    },
    pasteActive: function () {
      const cb = editor.state._clipboard;
      if (!cb || !cb.obj) return;
      const targetTabId = editor.label.activeId;
      const isCrossTab = cb.sourceTabId !== targetTabId;
      const canvasW = editor.utils.mmToPx(editor.state.widthMm);
      const canvasH = editor.utils.mmToPx(editor.state.heightMm);

      let step = 0;
      if (isCrossTab) {
        cb.crossTabCounts = cb.crossTabCounts || {};
        const n = cb.crossTabCounts[targetTabId] || 0;
        step = n * 12;
        cb.crossTabCounts[targetTabId] = n + 1;
      } else {
        cb.pasteCount = (cb.pasteCount || 0) + 1;
        step = cb.pasteCount * 20;
      }

      cb.obj.clone((cloned) => {
        this._deepCloneTableData(cloned);
        this._stripAssignedVarOnClone(cloned);
        editor.canvas.discardActiveObject();

        cloned.set({
          left: (cloned.left || 0) + step,
          top: (cloned.top || 0) + step,
          evented: true,
        });
        cloned.setCoords();

        // Ensure pasted element stays visible inside the target label canvas (especially across different label sizes)
        let bb = cloned.getBoundingRect(true, true);
        const margin = Math.min(8, canvasW * 0.04, canvasH * 0.04);
        let autoScaled = false;
        let autoRepositioned = false;

        if (bb.width > canvasW || bb.height > canvasH) {
          const fitRatio = Math.min((canvasW * 0.92) / Math.max(1, bb.width), (canvasH * 0.92) / Math.max(1, bb.height));
          if (fitRatio > 0 && fitRatio < 1) {
            cloned.set({
              scaleX: (cloned.scaleX || 1) * fitRatio,
              scaleY: (cloned.scaleY || 1) * fitRatio,
            });
            cloned.setCoords();
            bb = cloned.getBoundingRect(true, true);
            autoScaled = true;
          }
        }

        const completelyOut =
          bb.left + bb.width <= 4 || bb.top + bb.height <= 4 || bb.left >= canvasW - 4 || bb.top >= canvasH - 4;
        const partiallyOut =
          bb.left < 0 || bb.top < 0 || bb.left + bb.width > canvasW || bb.top + bb.height > canvasH;

        if (autoScaled || completelyOut) {
          const targetCx = canvasW / 2 + (isCrossTab ? Math.min(step, 24) : 0);
          const targetCy = canvasH / 2 + (isCrossTab ? Math.min(step, 24) : 0);
          const curCx = bb.left + bb.width / 2;
          const curCy = bb.top + bb.height / 2;
          cloned.set({
            left: (cloned.left || 0) + (targetCx - curCx),
            top: (cloned.top || 0) + (targetCy - curCy),
          });
          cloned.setCoords();
          bb = cloned.getBoundingRect(true, true);
          autoRepositioned = true;
        }

        if (partiallyOut || autoRepositioned) {
          let dx = 0;
          let dy = 0;
          if (bb.left < margin) dx = margin - bb.left;
          else if (bb.left + bb.width > canvasW - margin) dx = canvasW - margin - (bb.left + bb.width);
          if (bb.top < margin) dy = margin - bb.top;
          else if (bb.top + bb.height > canvasH - margin) dy = canvasH - margin - (bb.top + bb.height);
          if (dx !== 0 || dy !== 0) {
            cloned.set({
              left: (cloned.left || 0) + dx,
              top: (cloned.top || 0) + dy,
            });
            cloned.setCoords();
            autoRepositioned = true;
          }
        }

        if (cloned.type === "activeSelection") {
          cloned.canvas = editor.canvas;
          cloned.forEachObject((obj) => editor.canvas.add(obj));
          cloned.setCoords();
          editor.canvas.setActiveObject(cloned);
          // Sync tableData coordinates for any tables inside the pasted selection
          const matrix = cloned.calcTransformMatrix();
          cloned.forEachObject((obj) => {
            if (obj.customType === "table" && obj.tableData) {
              const pt = fabric.util.transformPoint(new fabric.Point(obj.left, obj.top), matrix);
              obj.tableData.left = pt.x;
              obj.tableData.top = pt.y;
            }
          });
        } else {
          if (cloned.customType === "table" && cloned.tableData) {
            const td = cloned.tableData;
            td.left = cloned.left;
            td.top = cloned.top;
            if (cloned.scaleX !== 1 || cloned.scaleY !== 1) {
              td.colWidths = td.colWidths.map((w) => Math.max(2, w * cloned.scaleX));
              td.rowHeights = td.rowHeights.map((h) => Math.max(2, h * cloned.scaleY));
              cloned = editor.table.renderGroupMode(td);
            } else {
              editor.canvas.add(cloned);
            }
          } else {
            editor.canvas.add(cloned);
          }
          editor.canvas.setActiveObject(cloned);
        }

        editor.canvas.requestRenderAll();
        if (editor.canvasNav) editor.canvasNav.updateVisibility();
        if (editor.history && !editor.history.isProcessing) editor.history.saveState();

        if (isCrossTab && (autoScaled || autoRepositioned)) {
          toast.info(autoScaled ? "元素超出当前标签尺寸，已自动缩放并居中粘贴" : "已自动调整位置至当前标签画布内", { duration: 2200 });
        }
      }, editor.label.FABRIC_PROPS);
    },
    _flipActive: function (prop) {
      const s = editor.canvas.getActiveObject();
      if (!s) return;
      const c = s.getCenterPoint();
      s.set(prop, !s[prop]);
      s.set("angle", -s.angle);
      s.setPositionByOrigin(c, "center", "center");
      s.setCoords();
      editor.canvas.requestRenderAll();
      if (editor.history && !editor.history.isProcessing) editor.history.saveState();
    },
    flipH: function () {
      this._flipActive("flipX");
    },
    flipV: function () {
      this._flipActive("flipY");
    },
  },

  variables: {
    // 变量结构：{ id, name, value(默认值；下拉选择时多个选项用逗号隔开，首项为默认), type: "input" | "select" }
    TYPES: { input: "输入框", select: "下拉选择" },
    _lastVarNames: new WeakMap(),

    normalize: function (v) {
      if (!v) return v;
      if (v.type !== "select") v.type = "input";
      if (v.value === undefined || v.value === null) v.value = "";
      else v.value = String(v.value);
      // 兼容旧工程中单独保存的 options 数组，合并回逗号分隔的 value（保留原默认值在首位）
      if (Array.isArray(v.options)) {
        if (v.type === "select" && v.options.length) {
          const opts = v.options.map((o) => String(o ?? "").trim()).filter((o, i, arr) => o !== "" && arr.indexOf(o) === i);
          if (opts.length) {
            const cur = v.value.trim();
            const idx = cur ? opts.indexOf(cur) : -1;
            if (idx > 0) {
              opts.splice(idx, 1);
              opts.unshift(cur);
            }
            v.value = opts.join(", ");
          }
        }
        delete v.options;
      }
      return v;
    },

    parseOptions: function (text) {
      return String(text || "")
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter((s, i, arr) => s !== "" && arr.indexOf(s) === i);
    },

    getOptions: function (v) {
      if (!v) return [];
      this.normalize(v);
      return this.parseOptions(v.value);
    },

    getDefaultValue: function (v) {
      if (!v) return "";
      this.normalize(v);
      if (v.type === "select") return this.parseOptions(v.value)[0] || "";
      return v.value;
    },

    _forEachSmartConfig: function (cb) {
      const nodes = editor.builder && editor.builder.collectFieldNodes ? editor.builder.collectFieldNodes() : [];
      nodes.forEach((n) => {
        if (n && n.smartConfig) cb(n.smartConfig, n.ownerKey);
      });
    },

    _refreshActiveSidebarBindings: function () {
      const active = editor.canvas && editor.canvas.getActiveObject ? editor.canvas.getActiveObject() : null;
      if (active && active.smartConfig && Array.isArray(active.smartConfig.segments) && editor.ui && editor.ui.renderSegmentsList) {
        editor.ui.renderSegmentsList(active);
      }
    },

    add: function () {
      const existing = new Set((editor.state.variables || []).map((v) => String(v.name || "").trim()));
      let idx = editor.state.variables.length + 1;
      while (existing.has("变量" + idx)) idx++;
      editor.state.variables.push({
        id: "var_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
        name: "变量" + idx,
        value: "默认值",
        type: "input",
      });
      editor.ui.renderVariables();
      this._refreshActiveSidebarBindings();
    },
    remove: function (id) {
      const removed = editor.state.variables.find((v) => v.id === id);
      const removedName = removed ? String(removed.name || "").trim() : "";
      editor.state.variables = editor.state.variables.filter((v) => v.id !== id);
      if (removedName) {
        this._forEachSmartConfig((sc) => {
          if (sc.assignToVar && String(sc.assignToVar).trim() === removedName) {
            sc.assignToVar = "";
          }
        });
      }
      editor.ui.renderVariables();
      this._refreshActiveSidebarBindings();
      editor.builder.refreshAllText();
    },
    update: function (id, key, val) {
      const v = editor.state.variables.find((v) => v.id === id);
      if (!v) return;
      this.normalize(v);
      if (key === "type") {
        v.type = val === "select" ? "select" : "input";
      } else if (key === "name") {
        const oldName = String(v.name || this._lastVarNames.get(v) || "").trim();
        const nextVal = String(val ?? "");
        const nextTrim = nextVal.trim();
        v.name = nextVal;
        if (nextTrim) {
          const duplicate = editor.state.variables.some((other) => other.id !== id && String(other.name || "").trim() === nextTrim);
          if (!duplicate && oldName && oldName !== nextTrim) {
            this._forEachSmartConfig((sc) => {
              if (sc.assignToVar && String(sc.assignToVar).trim() === oldName) {
                sc.assignToVar = nextTrim;
              }
              if (Array.isArray(sc.segments)) {
                sc.segments.forEach((seg) => {
                  if (seg && seg.type === "variable" && String(seg.value || "").trim() === oldName) {
                    seg.value = nextTrim;
                  }
                });
              }
            });
          }
          this._lastVarNames.set(v, nextTrim);
        } else if (oldName) {
          this._lastVarNames.set(v, oldName);
        }
        this._refreshActiveSidebarBindings();
      } else {
        v[key] = val;
      }
      editor.builder.refreshAllText();
    },
    getAll: () => editor.state.variables,
    getValue: (name) => {
      const v = editor.state.variables.find((v) => v.name === name);
      return v ? editor.variables.getDefaultValue(v) : name;
    },
  },

  excelData: {
    _dropInited: false,

    isFirstRowHeader: function () {
      const ed = editor.state.excelData;
      return ed?.firstRowAsHeader !== false;
    },

    // ws: 宿主 HostBridge.table 返回的工作表 { rows: string[][] }（单元格已是显示文本）
    // headersOnly=true 时只计算表头（切换/列出工作表时无需把整张表转成对象）
    parseSheetData: function (ws, headersOnly = false) {
      const json = (ws && Array.isArray(ws.rows)) ? ws.rows : [];
      if (!json.length) return { headers: [], rows: [] };

      let maxCols = 0;
      for (let r = 0; r < json.length; r++) {
        const row = json[r];
        if (row && row.length > maxCols) maxCols = row.length;
      }
      if (maxCols === 0) return { headers: [], rows: [] };

      const isRowEmpty = (row) => {
        if (!row) return true;
        for (let i = 0; i < row.length; i++) {
          const c = row[i];
          if (c !== undefined && c !== null && String(c).trim() !== "") return false;
        }
        return true;
      };

      const firstHeader = this.isFirstRowHeader();
      let headers;
      if (firstHeader) {
        const seen = {};
        const head = json[0] || [];
        headers = new Array(maxCols);
        for (let i = 0; i < maxCols; i++) {
          const base = String(head[i] ?? "").trim() || `列${i + 1}`;
          if (!seen[base]) {
            seen[base] = 1;
            headers[i] = base;
          } else {
            seen[base] += 1;
            headers[i] = `${base}(${seen[base]})`;
          }
        }
      } else {
        headers = Array.from({ length: maxCols }, (_, index) => `列${index + 1}`);
      }
      if (headersOnly) return { headers, rows: [] };

      const rows = [];
      const n = headers.length;
      for (let r = firstHeader ? 1 : 0; r < json.length; r++) {
        const row = json[r];
        if (isRowEmpty(row)) continue;
        const obj = {};
        for (let i = 0; i < n; i++) {
          const c = row[i];
          obj[headers[i]] = c === undefined || c === null ? "" : typeof c === "string" ? c : String(c);
        }
        rows.push(obj);
      }
      return { headers, rows };
    },

    rebuildWorkbookHeaders: function () {
      const ed = editor.state.excelData;
      if (!ed?.workbook) return;

      ed.allHeaders = {};
      ed.sheetNames = [];
      ed.sheetCache = {};

      ed.workbook.SheetNames.forEach((name) => {
        const ws = ed.workbook.Sheets[name];
        if (!ws || !ws.rows || !ws.rows.length) return;
        const { headers } = this.parseSheetData(ws, true);
        if (!headers.length) return;
        ed.sheetNames.push(name);
        ed.allHeaders[name] = headers;
      });
    },

    _remapDatasourceSegments: function (prevAllHeaders, prevSheet) {
      const ed = editor.state.excelData;
      if (!ed || !prevAllHeaders) return false;
      const newMulti = ed.sheetNames.length > 1;
      const remapValue = (val) => {
        if (!val || typeof val !== "string") return val;
        let sheetName = prevSheet;
        let fieldName = val;
        if (val.includes(":")) {
          const idx = val.indexOf(":");
          const candSheet = val.substring(0, idx);
          if (prevAllHeaders[candSheet]) {
            sheetName = candSheet;
            fieldName = val.substring(idx + 1);
          }
        }
        const oldHeaders = prevAllHeaders[sheetName];
        const newHeaders = ed.allHeaders[sheetName];
        if (!Array.isArray(oldHeaders) || !Array.isArray(newHeaders)) return val;
        const colIdx = oldHeaders.indexOf(fieldName);
        if (colIdx < 0 || colIdx >= newHeaders.length) return val;
        const nextField = newHeaders[colIdx];
        return newMulti ? `${sheetName}:${nextField}` : nextField;
      };

      let changed = false;
      const remapSegs = (segments) => {
        if (!Array.isArray(segments)) return false;
        let hit = false;
        segments.forEach((seg) => {
          if (seg && seg.type === "datasource" && seg.value) {
            const next = remapValue(seg.value);
            if (next !== seg.value) {
              seg.value = next;
              hit = true;
              changed = true;
            }
          }
        });
        return hit;
      };

      if (editor.canvas && editor.canvas.getObjects) {
        editor.canvas.getObjects().forEach((o) => {
          if (o.smartConfig && remapSegs(o.smartConfig.segments)) {
            if (o.type === "image") o._lastResolvedKey = "";
          }
          if (o.customType === "table" && o.tableData && Array.isArray(o.tableData.data)) {
            o.tableData.data.forEach((row) => row.forEach((c) => c && c.smartConfig && remapSegs(c.smartConfig.segments)));
          }
        });
      }
      if (editor.table && editor.table.isEditing && editor.table.activeTableData && Array.isArray(editor.table.activeTableData.data)) {
        editor.table.activeTableData.data.forEach((row) =>
          row.forEach((c) => c && c.smartConfig && remapSegs(c.smartConfig.segments)),
        );
      }
      return changed;
    },

    onHeaderModeChange: function (checked) {
      const ed = editor.state.excelData;
      if (!ed) return;
      ed.firstRowAsHeader = checked !== false;

      if (!ed.workbook) return;

      const prevAllHeaders = {};
      if (ed.allHeaders) {
        Object.keys(ed.allHeaders).forEach((k) => {
          prevAllHeaders[k] = Array.isArray(ed.allHeaders[k]) ? ed.allHeaders[k].slice() : [];
        });
      }
      const prevSheet = ed.currentSheet;

      this.rebuildWorkbookHeaders();
      if (!ed.sheetNames.length) {
        editor.state.headers = [];
        editor.state.dataRows = [];
        this.renderFieldChips([]);
        editor.builder.refreshAllText();
        return;
      }

      if (!ed.sheetNames.includes(ed.currentSheet)) {
        ed.currentSheet = ed.sheetNames[0];
      }

      const remapped = this._remapDatasourceSegments(prevAllHeaders, prevSheet);
      this.renderSheetTabs();
      this.loadSheet(ed.currentSheet);
      if (editor.table && editor.table.isEditing && editor.table.activeTableData && Array.isArray(editor.table.activeTableData.data)) {
        editor.table.activeTableData.data.forEach((row) =>
          row.forEach((c) => c && editor.table._resolveCellDisplayText && editor.table._resolveCellDisplayText(c)),
        );
        if (editor.table.renderEditMode) editor.table.renderEditMode();
      }
      if (remapped && editor.history && !editor.history.isProcessing) {
        editor.history.saveState();
      }
    },

    _hasTableHost: function () {
      return !!(window.HostBridge && window.HostBridge.table && typeof window.HostBridge.table.read === "function" &&
        (typeof window.HostBridge.available !== "function" || window.HostBridge.available()));
    },

    _requireTableHost: function () {
      if (this._hasTableHost()) return true;
      toast.error("读取表格需要桌面版宿主（HostBridge.table）");
      return false;
    },

    pickFileAndLoad: async function () {
      if (!this._requireTableHost()) return;
      try {
        const res = await window.HostBridge.table.pick({
          title: "选择数据源表格",
          filter: editor.nativeFiles ? editor.nativeFiles.EXCEL_OPEN_FILTER : undefined,
        });
        if (!res || res.cancelled) return;
        this.applyTableResult(res, res.path || null);
      } catch (e) {
        toast.error("读取数据文件失败：" + ((e && e.message) || "无法读取文件"));
      }
    },

    loadFromPath: async function (filePath, silent = false) {
      if (!filePath || !this._hasTableHost()) return false;
      try {
        const res = await window.HostBridge.table.read({ path: filePath });
        this.applyTableResult(res, res.path || filePath);
        return true;
      } catch (err) {
        const name = editor.nativeFiles ? editor.nativeFiles.getFileName(filePath) : filePath;
        if (!silent) {
          toast.error(`读取数据文件失败（${name}）：${(err && err.message) || "文件不存在或已被移动"}`, { duration: 4500 });
        } else {
          toast.warning(`关联的数据源「${name}」未能自动加载，请在数据源面板重新选择`, { duration: 4500 });
        }
        return false;
      }
    },

    _ensureAutoRefreshBound: function () {
      if (this._autoRefreshBound) return;
      this._autoRefreshBound = true;
      const onResume = () => {
        if (document.visibilityState === "hidden") return;
        this.checkAndRefreshIfChanged({ fromFocus: true });
      };
      window.addEventListener("focus", onResume);
      document.addEventListener("visibilitychange", onResume);
    },

    refreshFromPath: async function () {
      const ed = editor.state.excelData;
      if (!ed || !ed.excelPath) {
        toast.warning("当前数据源未关联本地文件路径，请点击「替换数据」重新选择");
        return false;
      }
      const ok = await this.loadFromPath(ed.excelPath, false);
      if (ok) {
        const name = editor.nativeFiles ? editor.nativeFiles.getFileName(ed.excelPath) : ed.excelPath;
        toast.success(`数据源「${name}」已刷新`, { duration: 1800 });
      }
      return ok;
    },

    checkAndRefreshIfChanged: async function (opts = {}) {
      if (this._checkingRefresh) return false;
      if (!editor.label || !editor.label.activeId || editor.label.activeId === "home") return false;
      const ed = editor.state.excelData;
      if (!ed || !ed.excelPath || !ed.workbook) return false;
      if (!window.HostBridge || !window.HostBridge.table || typeof window.HostBridge.table.stat !== "function") return false;
      if (typeof window.HostBridge.available === "function" && !window.HostBridge.available()) return false;

      const now = Date.now();
      if (opts.fromFocus && this._lastStatCheckAt && now - this._lastStatCheckAt < 800) return false;
      this._lastStatCheckAt = now;
      this._checkingRefresh = true;

      try {
        const st = await window.HostBridge.table.stat(ed.excelPath);
        if (!st || !st.exists) return false;
        const mtimeChanged = !!(st.modifiedUtc && ed.fileMtime && st.modifiedUtc !== ed.fileMtime);
        const sizeChanged = typeof st.bytes === "number" && typeof ed.fileSize === "number" && st.bytes !== ed.fileSize;
        if (!mtimeChanged && !sizeChanged) return false;

        const targetPath = ed.excelPath;
        const ok = await this.loadFromPath(targetPath, true);
        if (!ok) return false;

        if (editor.table && editor.table.isEditing && editor.table.activeTableData && Array.isArray(editor.table.activeTableData.data)) {
          editor.table.activeTableData.data.forEach((row) =>
            row.forEach((c) => c && editor.table._resolveCellDisplayText && editor.table._resolveCellDisplayText(c)),
          );
          if (editor.table.renderEditMode) editor.table.renderEditMode();
        }
        if (!opts.skipPrintSync && editor.print && typeof editor.print._isModalOpen === "function" && editor.print._isModalOpen() && !editor.print._isPrinting) {
          editor.print.rows = editor.print.getRows();
          if (editor.printData && typeof editor.printData.onModalOpen === "function") {
            editor.printData.onModalOpen();
          }
          if (typeof editor.print.updateTotalCount === "function") editor.print.updateTotalCount(true);
          if (typeof editor.print.refreshCurrentView === "function") editor.print.refreshCurrentView();
        }
        const fileName = editor.nativeFiles ? editor.nativeFiles.getFileName(targetPath) : targetPath;
        toast.info(`检测到数据源「${fileName}」已更新，已自动刷新`, { duration: 2500 });
        return true;
      } catch (e) {
        return false;
      } finally {
        this._checkingRefresh = false;
      }
    },

    // 把宿主返回的 { sheets:[{name, rows}] } 转成轻量 workbook 结构（保持 SheetNames / Sheets 形状）
    applyTableResult: function (res, excelPath = null) {
      const sheets = (res && Array.isArray(res.sheets)) ? res.sheets : [];
      const wb = { SheetNames: [], Sheets: {}, format: (res && res.format) || "" };
      sheets.forEach((sh) => {
        const name = String(sh && sh.name != null ? sh.name : "Sheet" + (wb.SheetNames.length + 1));
        if (wb.Sheets[name]) return;
        wb.SheetNames.push(name);
        wb.Sheets[name] = { rows: Array.isArray(sh.rows) ? sh.rows : [] };
      });

      const ed = editor.state.excelData;
      const prevSheet = ed.currentSheet;

      ed.workbook = wb;
      ed.excelPath = excelPath;
      ed.fileMtime = (res && res.modifiedUtc) || null;
      ed.fileSize = res && typeof res.bytes === "number" ? res.bytes : null;
      if (excelPath) this._ensureAutoRefreshBound();
      if (typeof ed.firstRowAsHeader === "undefined") ed.firstRowAsHeader = true;
      const firstRowHeaderCheckbox = document.getElementById("first-row-header-checkbox");
      if (firstRowHeaderCheckbox) firstRowHeaderCheckbox.checked = ed.firstRowAsHeader !== false;
      this.rebuildWorkbookHeaders();

      if (!ed.sheetNames.length) throw new Error("没有找到有效的数据表");
      ed.currentSheet = prevSheet && ed.sheetNames.includes(prevSheet) ? prevSheet : ed.sheetNames[0];
      this.renderSheetTabs();
      this.loadSheet(ed.currentSheet);
      const panel = document.getElementById("data-panel-wrap");
      if (panel) {
        panel.classList.remove("hidden");
        panel.classList.add("flex");
      }
      if (editor.dom.excelDropZone) editor.dom.excelDropZone.classList.add("hidden");
      document.getElementById("datasource-tip")?.classList.add("hidden");
      document.getElementById("data-actions")?.classList.remove("hidden");
    },

    getSheetRow: function (sheetName, rowIndex) {
      const ed = editor.state.excelData;
      if (!ed || !ed.workbook) return null;
      if (!ed.sheetCache[sheetName]) {
        const ws = ed.workbook.Sheets[sheetName];
        if (ws) {
          ed.sheetCache[sheetName] = this.parseSheetData(ws).rows;
        } else {
          ed.sheetCache[sheetName] = [];
        }
      }
      return ed.sheetCache[sheetName][rowIndex];
    },

    renderSheetTabs: function () {
      const ed = editor.state.excelData;
      const select = document.getElementById("sheet-select");
      if (!select) return;

      select.innerHTML = "";
      if (!ed || !ed.sheetNames) return;

      ed.sheetNames.forEach((name) => {
        const option = document.createElement("option");
        option.value = name;
        option.textContent = name;
        if (name === ed.currentSheet) option.selected = true;
        select.appendChild(option);
      });
    },

    onSheetSelectChange: function (sheetName) {
      const ed = editor.state.excelData;
      ed.currentSheet = sheetName;
      this.loadSheet(sheetName);
    },

    loadSheet: function (sheetName) {
      const ed = editor.state.excelData;
      if (!ed || !ed.workbook) return;

      const ws = ed.workbook.Sheets[sheetName];
      if (!ws) return;

      const { headers, rows } = this.parseSheetData(ws);
      if (!headers.length && !rows.length) {
        editor.state.headers = [];
        editor.state.dataRows = [];
        return;
      }

      editor.state.headers = headers;
      editor.state.dataRows = rows;
      ed.allHeaders[sheetName] = headers;
      ed.sheetCache[sheetName] = rows;

      const countEl = document.getElementById("data-row-count");
      if (countEl) countEl.innerText = `${rows.length} 条记录`;

      this.renderFieldChips(headers);
      const loopFactor = (editor.print && editor.print.getLoopFactor) ? Math.max(1, editor.print.getLoopFactor()) : 1;
      const maxPreviewIdx = Math.max(0, rows.length * loopFactor - 1);
      if ((editor.state.canvasPreviewIndex || 0) > maxPreviewIdx) {
        editor.state.canvasPreviewIndex = maxPreviewIdx;
      }
      editor.builder.refreshAllText();
      if (editor.canvasNav) editor.canvasNav.updateVisibility();
      const activeObj = editor.canvas && editor.canvas.getActiveObject ? editor.canvas.getActiveObject() : null;
      if (activeObj && activeObj.smartConfig && editor.ui && editor.ui.renderBuilderSegments) {
        editor.ui.renderBuilderSegments(activeObj);
      }
      if (activeObj && activeObj.type === "image" && editor.imageProps) {
        editor.imageProps.syncUI(activeObj);
      }
    },

    clearData: function () {
      const ed = editor.state.excelData;
      if (ed) {
        ed.workbook = null;
        ed.sheetNames = [];
        ed.currentSheet = "";
        ed.sheetCache = {};
        ed.allHeaders = {};
        ed.excelPath = null;
        ed.fileMtime = null;
        ed.fileSize = null;
        }
      editor.state.headers = [];
      editor.state.dataRows = [];
      const panel = document.getElementById("data-panel-wrap");
      if (panel) {
        panel.classList.add("hidden");
        panel.classList.remove("flex");
      }

      editor.dom.excelDropZone?.classList.remove("hidden");
      document.getElementById("datasource-tip")?.classList.remove("hidden");
      document.getElementById("data-actions")?.classList.add("hidden");

      const countEl = document.getElementById("data-row-count");
      if (countEl) countEl.innerText = "0 条记录";
      editor.state.canvasPreviewIndex = 0;
      editor.builder.refreshAllText();
      if (editor.canvasNav) editor.canvasNav.updateVisibility();
      const activeObj = editor.canvas && editor.canvas.getActiveObject ? editor.canvas.getActiveObject() : null;
      if (activeObj && activeObj.smartConfig && editor.ui && editor.ui.renderBuilderSegments) {
        editor.ui.renderBuilderSegments(activeObj);
      }
      if (activeObj && activeObj.type === "image" && editor.imageProps) {
        editor.imageProps.syncUI(activeObj);
      }
    },
    renderFieldChips: function (headers) {
      const ed = editor.state.excelData;
      const chips = document.getElementById("field-chips");
      if (!chips) return;
      chips.innerHTML = "";
      if (!headers || headers.length === 0) return;
      const multi = ed && ed.sheetNames && ed.sheetNames.length > 1;
      const currentSheet = ed ? ed.currentSheet : "";

      if (typeof editor.state.nextInsertLeft === "undefined") {
        editor.state.nextInsertLeft = 30;
        editor.state.nextInsertTop = 30;
      }

      headers.forEach((h) => {
        const val = multi ? `${currentSheet}:${h}` : h;
        const item = document.createElement("div");
        item.className = "field-drag-item";
        item.innerHTML = `<i class="ri-database-line"></i><span>${h}</span>`;

        item.onclick = () => {
          const labelWidthPx = editor.utils.mmToPx(editor.state.widthMm);
          const labelHeightPx = editor.utils.mmToPx(editor.state.heightMm);
          let left = editor.state.nextInsertLeft;
          let top = editor.state.nextInsertTop;
          const autoPrefix = document.getElementById("auto-prefix-checkbox")?.checked;

          let initialText = `[${h}]`;
          let segments = [];

          if (autoPrefix) {
            initialText = `${h}:[${h}]`;
            segments = [
              { type: "fixed", value: `${h}:` },
              { type: "datasource", value: val },
            ];
          } else {
            segments = [{ type: "datasource", value: val }];
          }

          const obj = new fabric.Text(initialText, { left: left, top: top, fontSize: 20, fontFamily: "SimHei" });
          obj.smartConfig = { segments: segments };
          editor.canvas.add(obj);
          editor.canvas.setActiveObject(obj);
          editor.builder.refreshObjectAndRender(obj);

          toast.success(`已插入字段：${h}`, { duration: 1000 });
          editor.state.nextInsertTop += 30;

          if (editor.state.nextInsertTop > labelHeightPx - 50) {
            editor.state.nextInsertLeft += 52;
            editor.state.nextInsertTop = 50;
          }
          if (editor.state.nextInsertLeft > labelWidthPx - 80) {
            editor.state.nextInsertLeft = 50;
            editor.state.nextInsertTop = 50;
          }
        };

        chips.appendChild(item);
      });
    },
  },

};
