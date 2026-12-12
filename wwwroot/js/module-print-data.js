import { editor } from "./editor-instance.js";

// =====================================================================
// 打印预览 · 数据记录列表
//   画布上存在数据源字段时，在预览区下方列出当前数据表：
//   - 勾选/取消勾选（取消的记录不打印、不导出）
//   - 每条记录单独设置份数
//   - 按字段（可多选）+ 关键字搜索，表头复选框作用于当前搜索结果
// 选择状态按数据数组（editor.state.dataRows）保存在内存中：切换标签页互不影响，
// 重新加载数据源后自动重置。
// =====================================================================
export const printDataModule = {
  printData: {
    _store: new WeakMap(),
    _filtered: [],
    _rendered: 0,
    _PAGE: 200,
    _searchFields: null, // null = 全部字段
    _keyword: "",
    _searchTimer: null,
    _isComposing: false,
    _menuOpen: false,
    _docHandlerBound: false,
    _panelHeight: 260,

    _rowsSource: function () {
      return Array.isArray(editor.state.dataRows) ? editor.state.dataRows : [];
    },

    _state: function () {
      const rows = this._rowsSource();
      let st = this._store.get(rows);
      if (!st) {
        st = { unchecked: new Set(), copies: new Map() };
        this._store.set(rows, st);
      }
      return st;
    },

    isChecked: function (i) {
      return !this._state().unchecked.has(i);
    },

    getCopies: function (i) {
      return this._state().copies.get(i) || 1;
    },

    // 供 editor.print.getRows() 使用：按勾选与份数展开记录
    expandRows: function (rows) {
      const st = this._store.get(rows);
      if (!st || (st.unchecked.size === 0 && st.copies.size === 0)) return rows;
      const out = [];
      for (let i = 0; i < rows.length; i++) {
        if (st.unchecked.has(i)) continue;
        const n = st.copies.get(i) || 1;
        for (let k = 0; k < n; k++) out.push(rows[i]);
      }
      return out;
    },

    // ---------------- 面板生命周期 ----------------
    shouldShow: function () {
      return !!(editor.print && editor.print.hasDatasourceFields && editor.print.hasDatasourceFields() && this._rowsSource().length > 0);
    },

    onModalOpen: function () {
      const panel = document.getElementById("print-data-panel");
      if (!panel) return;
      const show = this.shouldShow();
      panel.classList.toggle("hidden", !show);
      panel.classList.toggle("flex", show);
      if (!show) return;
      panel.style.height = this._panelHeight + "px";
      this._bindGlobalHandlers();
      this._renderFieldMenu();
      if (this._searchTimer) {
        clearTimeout(this._searchTimer);
        this._searchTimer = null;
      }
      this._isComposing = false;
      this._keyword = "";
      const input = document.getElementById("print-data-search");
      if (input) input.value = "";
      this.applyFilter();
    },

    _headers: function () {
      return Array.isArray(editor.state.headers) ? editor.state.headers : [];
    },

    _bindGlobalHandlers: function () {
      if (this._docHandlerBound) return;
      this._docHandlerBound = true;
      const searchInput = document.getElementById("print-data-search");
      if (searchInput) {
        searchInput.addEventListener("compositionstart", () => {
          this._isComposing = true;
        });
        searchInput.addEventListener("compositionend", () => {
          this._isComposing = false;
          this.onSearchInput(searchInput.value);
        });
      }
      document.addEventListener("mousedown", (e) => {
        if (!this._menuOpen) return;
        const wrap = document.getElementById("print-data-field-wrap");
        if (wrap && !wrap.contains(e.target)) this.toggleFieldMenu(null, false);
      });
      const scroller = document.getElementById("print-data-scroll");
      if (scroller) {
        scroller.addEventListener("scroll", () => {
          if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 80) this._renderMore();
        });
      }
      const resizer = document.getElementById("print-data-resizer");
      const panel = document.getElementById("print-data-panel");
      if (resizer && panel) {
        resizer.addEventListener("mousedown", (e) => {
          e.preventDefault();
          const startY = e.clientY;
          const startH = panel.getBoundingClientRect().height;
          const parentH = panel.parentElement ? panel.parentElement.getBoundingClientRect().height : 800;
          const move = (ev) => {
            const h = Math.max(120, Math.min(parentH - 200, startH + (startY - ev.clientY)));
            panel.style.height = h + "px";
            this._panelHeight = h;
          };
          const up = () => {
            document.removeEventListener("mousemove", move);
            document.removeEventListener("mouseup", up);
            document.body.style.cursor = "";
          };
          document.body.style.cursor = "ns-resize";
          document.addEventListener("mousemove", move);
          document.addEventListener("mouseup", up);
        });
      }
    },

    // ---------------- 字段多选（搜索范围） ----------------
    _renderFieldMenu: function () {
      const menu = document.getElementById("print-data-field-menu");
      if (!menu) return;
      const headers = this._headers();
      if (this._searchFields) {
        this._searchFields = this._searchFields.filter((h) => headers.includes(h));
        if (!this._searchFields.length) this._searchFields = null;
      }
      const esc = editor.utils && editor.utils.escapeHtml ? editor.utils.escapeHtml : (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
      const all = !this._searchFields;
      let html =
        `<label class="pd-menu-item font-semibold"><input type="checkbox" data-field="__all__" ${all ? "checked" : ""}/> 全部字段</label>` +
        '<div class="pd-menu-sep"></div>';
      headers.forEach((h) => {
        const on = all || this._searchFields.includes(h);
        html += `<label class="pd-menu-item" title="${esc(h)}"><input type="checkbox" data-field="${esc(h)}" ${on ? "checked" : ""}/> <span class="truncate">${esc(h)}</span></label>`;
      });
      menu.innerHTML = html;
      menu.querySelectorAll("input[type=checkbox]").forEach((cb) => {
        cb.addEventListener("change", () => this._onFieldToggle(cb));
      });
      this._updateFieldButton();
    },

    _onFieldToggle: function (cb) {
      const headers = this._headers();
      const f = cb.getAttribute("data-field");
      if (f === "__all__") {
        this._searchFields = cb.checked ? null : [];
      } else {
        let cur = this._searchFields ? this._searchFields.slice() : headers.slice();
        if (cb.checked) {
          if (!cur.includes(f)) cur.push(f);
        } else cur = cur.filter((x) => x !== f);
        this._searchFields = cur.length === headers.length ? null : cur;
      }
      this._renderFieldMenu();
      if (this._keyword) this.applyFilter();
    },

    _updateFieldButton: function () {
      const btn = document.getElementById("print-data-field-label");
      if (!btn) return;
      const headers = this._headers();
      let text;
      if (!this._searchFields) text = headers.length ? headers.join(";") : "全部字段";
      else if (!this._searchFields.length) text = "未选择字段";
      else text = this._searchFields.join(";");
      btn.textContent = text;
      btn.parentElement && (btn.parentElement.title = "搜索范围：" + (this._searchFields ? text : "全部字段"));
    },

    toggleFieldMenu: function (e, force) {
      if (e) e.stopPropagation();
      const menu = document.getElementById("print-data-field-menu");
      if (!menu) return;
      this._menuOpen = typeof force === "boolean" ? force : !this._menuOpen;
      menu.classList.toggle("hidden", !this._menuOpen);
    },

    // ---------------- 搜索 / 过滤 ----------------
    search: function () {
      if (this._searchTimer) {
        clearTimeout(this._searchTimer);
        this._searchTimer = null;
      }
      const input = document.getElementById("print-data-search");
      this._keyword = input ? input.value.trim() : "";
      this.applyFilter();
    },

    onSearchInput: function (val) {
      if (this._isComposing) return;
      if (this._searchTimer) {
        clearTimeout(this._searchTimer);
        this._searchTimer = null;
      }
      const nextKw = String(val || "").trim();
      if (!nextKw) {
        if (this._keyword) {
          this._keyword = "";
          this.applyFilter();
        }
        return;
      }
      if (nextKw === this._keyword) return;
      this._searchTimer = setTimeout(() => {
        this._searchTimer = null;
        const input = document.getElementById("print-data-search");
        const curKw = input ? input.value.trim() : nextKw;
        if (curKw === this._keyword) return;
        this._keyword = curKw;
        this.applyFilter();
      }, 220);
    },

    applyFilter: function () {
      const rows = this._rowsSource();
      const headers = this._headers();
      const kw = this._keyword.toLowerCase();
      const fields = this._searchFields || headers;
      const res = [];
      for (let i = 0; i < rows.length; i++) {
        if (kw) {
          const r = rows[i] || {};
          let hit = false;
          for (let k = 0; k < fields.length; k++) {
            const v = r[fields[k]];
            if (v != null && String(v).toLowerCase().indexOf(kw) >= 0) {
              hit = true;
              break;
            }
          }
          if (!hit) continue;
        }
        res.push(i);
      }
      this._filtered = res;
      this._renderTable();
    },

    // ---------------- 表格渲染（分批追加，万行数据也流畅） ----------------
    _esc: function (s) {
      return String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    },

    _renderTable: function () {
      const table = document.getElementById("print-data-table");
      if (!table) return;
      const headers = this._headers();
      let head = '<thead><tr><th class="pd-col-check"><input type="checkbox" id="print-data-check-all" title="全选/取消当前列表"/></th><th class="pd-col-copies">份数</th>';
      headers.forEach((h) => (head += `<th title="${this._esc(h)}">${this._esc(h)}</th>`));
      head += "</tr></thead>";
      table.innerHTML = head + '<tbody id="print-data-tbody"></tbody>';
      const all = document.getElementById("print-data-check-all");
      if (all) all.addEventListener("change", () => this.setAllVisible(all.checked));
      const tbody = document.getElementById("print-data-tbody");
      tbody.addEventListener("change", (e) => this._onBodyChange(e));
      tbody.addEventListener("click", (e) => this._onBodyClick(e));
      this._rendered = 0;
      const scroller = document.getElementById("print-data-scroll");
      if (scroller) scroller.scrollTop = 0;
      const empty = document.getElementById("print-data-empty");
      if (empty) empty.classList.toggle("hidden", this._filtered.length > 0);
      this._renderMore();
      this._updateSummary();
    },

    _rowHtml: function (i) {
      const r = this._rowsSource()[i] || {};
      const checked = this.isChecked(i);
      let html = `<tr data-i="${i}" class="${checked ?"" : "pd-off"}"><td class="pd-col-check"><input type="checkbox" data-act="check" ${checked ? "checked" : ""}/></td>`;
      html += `<td class="pd-col-copies"><div class="pd-copies"><input type="number" min="1" max="9999" step="1" data-act="copies" value="${this.getCopies(i)}"/>` +
        '<div class="pd-spin"><button type="button" data-act="inc" tabindex="-1"><i class="ri-arrow-up-s-line"></i></button><button type="button" data-act="dec" tabindex="-1"><i class="ri-arrow-down-s-line"></i></button></div></div></td>';
      this._headers().forEach((h) => {
        const v = r[h] == null ? "" : String(r[h]);
        html += `<td title="${this._esc(v)}">${this._esc(v)}</td>`;
      });
      return html + "</tr>";
    },

    _renderMore: function () {
      const tbody = document.getElementById("print-data-tbody");
      if (!tbody || this._rendered >= this._filtered.length) return;
      const end = Math.min(this._filtered.length, this._rendered + this._PAGE);
      let html = "";
      for (let k = this._rendered; k < end; k++) html += this._rowHtml(this._filtered[k]);
      tbody.insertAdjacentHTML("beforeend", html);
      this._rendered = end;
    },

    _rowIndexOf: function (el) {
      const tr = el && el.closest ? el.closest("tr[data-i]") : null;
      return tr ? parseInt(tr.getAttribute("data-i"), 10) : -1;
    },

    _onBodyChange: function (e) {
      const t = e.target;
      const i = this._rowIndexOf(t);
      if (i < 0) return;
      const act = t.getAttribute("data-act");
      if (act === "check") {
        this._setChecked(i, t.checked);
        t.closest("tr").classList.toggle("pd-off", !t.checked);
        this._changed();
      } else if (act === "copies") {
        this._setCopies(i, t.value);
        t.value = this.getCopies(i);
        this._changed();
      }
    },

    _onBodyClick: function (e) {
      const btn = e.target.closest ? e.target.closest("button[data-act]") : null;
      if (!btn) return;
      const i = this._rowIndexOf(btn);
      if (i < 0) return;
      const act = btn.getAttribute("data-act");
      const next = this.getCopies(i) + (act === "inc" ? 1 : -1);
      this._setCopies(i, next);
      const input = btn.closest("tr").querySelector('input[data-act="copies"]');
      if (input) input.value = this.getCopies(i);
      this._changed();
    },

    _setChecked: function (i, on) {
      const st = this._state();
      if (on) st.unchecked.delete(i);
      else st.unchecked.add(i);
    },

    _setCopies: function (i, val) {
      const n = Math.max(1, Math.min(9999, parseInt(val, 10) || 1));
      const st = this._state();
      if (n === 1) st.copies.delete(i);
      else st.copies.set(i, n);
    },

    setAllVisible: function (on) {
      this._filtered.forEach((i) => this._setChecked(i, on));
      document.querySelectorAll('#print-data-tbody tr[data-i]').forEach((tr) => {
        tr.classList.toggle("pd-off", !on);
        const cb = tr.querySelector('input[data-act="check"]');
        if (cb) cb.checked = on;
      });
      this._changed();
    },

    invertVisible: function () {
      this._filtered.forEach((i) => this._setChecked(i, !this.isChecked(i)));
      document.querySelectorAll('#print-data-tbody tr[data-i]').forEach((tr) => {
        const i = parseInt(tr.getAttribute("data-i"), 10);
        const on = this.isChecked(i);
        tr.classList.toggle("pd-off", !on);
        const cb = tr.querySelector('input[data-act="check"]');
        if (cb) cb.checked = on;
      });
      this._changed();
    },

    applyCopiesToVisible: function () {
      const input = document.getElementById("print-data-batch-copies");
      const n = Math.max(1, Math.min(9999, parseInt(input && input.value, 10) || 1));
      if (input) input.value = n;
      this._filtered.forEach((i) => this._setCopies(i, n));
      document.querySelectorAll('#print-data-tbody input[data-act="copies"]').forEach((el) => (el.value = n));
      this._changed();
      toast.success(`已将 ${this._filtered.length} 条记录的份数设为 ${n}`, { duration: 1500 });
    },

    _updateSummary: function () {
      const rows = this._rowsSource();
      const st = this._state();
      let selected = 0;
      let labels = 0;
      for (let i = 0; i < rows.length; i++) {
        if (st.unchecked.has(i)) continue;
        selected++;
        labels += st.copies.get(i) || 1;
      }
      const factor = editor.print && editor.print.getLoopFactor ? Math.max(1, editor.print.getLoopFactor()) : 1;
      const el = document.getElementById("print-data-summary");
      if (el) {
        const filterTxt = this._keyword ? `匹配 ${this._filtered.length} 条 · ` : "";
        el.textContent = `${filterTxt}已选 ${selected}/${rows.length} 条 · 共 ${labels * factor} 张`;
      }
      const all = document.getElementById("print-data-check-all");
      if (all) {
        let on = 0;
        this._filtered.forEach((i) => {
          if (!st.unchecked.has(i)) on++;
        });
        all.checked = this._filtered.length > 0 && on === this._filtered.length;
        all.indeterminate = on > 0 && on < this._filtered.length;
      }
    },

    _changed: function () {
      this._updateSummary();
      if (editor.print && editor.print.onDataSelectionChanged) editor.print.onDataSelectionChanged();
    },
  },

  // =====================================================================
  // 打印预览 · 全局变量面板（位于预览区右侧，有变量时才显示）
  // 输入框类型直接填写；下拉类型从预设值中选择。修改只写入本次打印的 tempPrintVars。
  // =====================================================================
  printVars: {
    onModalOpen: function () {
      const vars = (editor.state.variables || []).filter((v) => v && String(v.name || "").trim() !== "");
      const boundMap = editor.builder && editor.builder.getBoundVariableMap ? editor.builder.getBoundVariableMap() : {};
      editor.state.tempPrintVars = {};
      vars.forEach((v) => {
        if (editor.variables && editor.variables.normalize) editor.variables.normalize(v);
        const name = String(v.name || "").trim();
        // Derived variables are computed dynamically from their producer fields per label/row;
        // never override them in tempPrintVars with static default values.
        if (!Object.prototype.hasOwnProperty.call(boundMap, name)) {
          editor.state.tempPrintVars[name] =
            editor.variables && editor.variables.getDefaultValue ? editor.variables.getDefaultValue(v) : v.value;
        }
      });
      const panel = document.getElementById("print-vars-panel");
      if (!panel) return;
      const show = vars.length > 0;
      panel.classList.toggle("hidden", !show);
      panel.classList.toggle("flex", show);
      if (show) this.render(vars);
    },

    _esc: function (s) {
      return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    },

    _computeDerivedPreview: function () {
      if (!editor.builder || !editor.builder.resolveVariablesForContext) return { derivedVars: {}, depths: {} };
      const rows = editor.print && editor.print.getRows ? editor.print.getRows() : [null];
      const loopFactor = editor.print && editor.print.getLoopFactor ? Math.max(1, editor.print.getLoopFactor()) : 1;
      const totalPages = editor.print && editor.print._getRollTotalPages ? editor.print._getRollTotalPages() : 0;
      const pageIdx = Math.max(0, Math.min(editor.state.previewIndex || 0, Math.max(0, totalPages - 1)));
      const pageItems = editor.print && editor.print._getRollPageAt ? editor.print._getRollPageAt(pageIdx) : [];
      const actualIdx = pageItems.length ? pageItems[0] : 0;
      const rowData = rows[Math.floor(actualIdx / loopFactor)] || rows[0] || null;
      const res = editor.builder.resolveVariablesForContext(rowData, actualIdx, editor.state.tempPrintVars);
      return {
        derivedVars: res.derivedVars || {},
        depths: (res.analysis && res.analysis.depths) || {},
      };
    },

    refreshDerivedPreview: function () {
      const list = document.getElementById("print-vars-list");
      if (!list) return;
      const { derivedVars } = this._computeDerivedPreview();
      list.querySelectorAll("[data-pv-derived]").forEach((el) => {
        const name = el.getAttribute("data-pv-derived");
        if (name && Object.prototype.hasOwnProperty.call(derivedVars, name)) {
          el.value = derivedVars[name];
        }
      });
    },

    render: function (vars) {
      const list = document.getElementById("print-vars-list");
      if (!list) return;
      const esc = this._esc;
      const boundMap = editor.builder && editor.builder.getBoundVariableMap ? editor.builder.getBoundVariableMap() : {};
      const { derivedVars, depths } = this._computeDerivedPreview();
      list.innerHTML = "";
      vars.forEach((v) => {
        const name = String(v.name || "").trim();
        const isDerived = Object.prototype.hasOwnProperty.call(boundMap, name);
        const item = document.createElement("div");
        item.className = "space-y-1";
        if (isDerived) {
          const depth = depths[name];
          const badgeText = typeof depth === "number" && isFinite(depth) && depth > 0 ? `字段赋值·${depth}级` : "字段赋值";
          const val = Object.prototype.hasOwnProperty.call(derivedVars, name) ? derivedVars[name] : "";
          item.innerHTML =
            `<label class="flex items-center justify-between text-[11px] font-semibold text-slate-500"><span class="truncate" title="${esc(name)}">${esc(name)}</span>` +
            `<span class="text-[11px] font-medium text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded-md">${esc(badgeText)}</span>` +
            "</label>" +
            `<input type="text" data-pv-derived="${esc(name)}" class="pv-control bg-slate-100 text-slate-500 cursor-not-allowed" value="${esc(val)}" readonly title="由画布字段实时计算赋值">`;
          list.appendChild(item);
          return;
        }
        const cur = editor.state.tempPrintVars[name];
        let control;
        if (v.type === "select") {
          const opts = editor.variables && editor.variables.getOptions ? editor.variables.getOptions(v) : [];
          if (cur !== undefined && cur !== "" && !opts.includes(cur)) opts.unshift(cur);
          control =
            '<select class="pv-control cursor-pointer">' +
            (opts.length ? opts.map((o) => `<option value="${esc(o)}" ${o === cur ? "selected" : ""}>${esc(o)}</option>`).join("") : '<option value="">（未设置选项）</option>') +
            "</select>";
        } else {
          control = `<input type="text" class="pv-control" value="${esc(cur)}" placeholder="请输入${esc(name)}">`;
        }
        item.innerHTML =
          `<label class="flex items-center justify-between text-[11px] font-semibold text-slate-500"><span class="truncate" title="${esc(name)}">${esc(name)}</span>` +
          (v.type === "select" ? '<span class="text-[11px] font-normal text-slate-400">下拉</span>' : "") +
          "</label>" +
          control;
        const el = item.querySelector(".pv-control");
        el.addEventListener(v.type === "select" ? "change" : "input", () => this.set(name, el.value));
        list.appendChild(item);
      });
    },

    set: function (name, value) {
      editor.state.tempPrintVars[name] = value;
      this.refreshDerivedPreview();
      if (editor.print) editor.print.refreshCurrentView();
    },

    resetAll: function () {
      this.onModalOpen();
      if (editor.print) editor.print.refreshCurrentView();
    },
  },
};
