// 智能粘贴：根据系统剪贴板内容自动转换为画布对象
//  1. 本软件内复制的元素（剪贴板带 NovaLabel 标记）→ 原样粘贴元素
//  2. 图片 → 图像元素
//  3. Word / Excel / WPS 复制的表格（text/html 中的 <table>）→ 表格对象
//     仅保留：行列结构、合并单元格、列宽/行高、边框（颜色与粗细）、背景色、单元格文字
//  4. 制表符分隔的多列文本（无 HTML 时，如部分表格软件/记事本）→ 表格对象（默认尺寸）
//  5. 普通文字 → 段落文本
// 若系统剪贴板没有可识别的内容，则回退到软件内部剪贴板。
import { editor } from "./editor-instance.js";

const MARK_ATTR = "data-novalabel-clip";
const MAX_ROWS = 100;
const MAX_COLS = 100;

const escapeHtml = (s) =>
  String(s || "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);

function cssColorToHex(color) {
  if (!color) return null;
  const m = String(color).match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)/i);
  if (!m) return null;
  let a = m[4] == null ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  if (!(a > 0.02)) return null;
  const hex = (v) => Math.max(0, Math.min(255, Math.round(parseFloat(v)))).toString(16).padStart(2, "0");
  return `#${hex(m[1])}${hex(m[2])}${hex(m[3])}`;
}

// 解析 Office 声明的长度（pt / px / cm / mm / in / 纯数字=px），返回 96dpi 像素
function parseLen(v) {
  if (v == null) return null;
  const m = String(v).trim().match(/^([\d.]+)\s*(pt|px|cm|mm|in)?$/i);
  if (!m) return null;
  const n = parseFloat(m[1]);
  if (!(n > 0)) return null;
  const unit = (m[2] || "px").toLowerCase();
  const k = { px: 1, pt: 96 / 72, cm: 96 / 2.54, mm: 96 / 25.4, in: 96 }[unit];
  return n * k;
}

function normalizeText(s) {
  return String(s || "")
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n");
}

export const smartPasteModule = {
  smartPaste: {
    _lastStamp: null,

    init: function () {
      // 复制 / 剪切：给系统剪贴板写入标记，粘贴时据此判断“剪贴板里是不是本软件刚复制的元素”
      const onCopy = (e) => {
        if (this._isEditableTarget()) return;
        if (!editor.canvas || !editor.canvas.getActiveObject()) return;
        if (editor.table && editor.table.isEditing) return;
        const dt = e.clipboardData;
        if (!dt) return;
        e.preventDefault();
        this._lastStamp = String(Date.now()) + Math.random().toString(36).slice(2, 6);
        const plain = this._plainTextOfActive();
        dt.setData("text/plain", plain);
        dt.setData("text/html", `<span ${MARK_ATTR}="${this._lastStamp}">${escapeHtml(plain).replace(/\n/g, "<br>")}</span>`);
      };
      document.addEventListener("copy", onCopy);
      document.addEventListener("cut", onCopy);

      // 粘贴（Ctrl+V / 右键 / 系统菜单）
      document.addEventListener("paste", (e) => {
        if (this._isEditableTarget() || !this._hasOpenLabel()) return;
        const dt = e.clipboardData || window.clipboardData;
        e.preventDefault();
        this.handleDataTransfer(dt);
      });
    },

    _isEditableTarget: function () {
      const a = document.activeElement;
      return !!(a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT" || a.isContentEditable));
    },

    _hasOpenLabel: function () {
      if (!editor.canvas || !editor.label || !editor.label.activeId || editor.label.activeId === "home") return false;
      // 有弹窗打开时不往画布粘贴（例如图片识别弹窗有自己的粘贴处理）
      const modals = ["new-file-modal", "img-ocr-modal", "print-modal", "icons-modal", "variables-modal", "datasource-modal", "help-modal", "close-confirm-modal", "update-modal"];
      for (let i = 0; i < modals.length; i++) {
        const m = document.getElementById(modals[i]);
        if (m && !m.classList.contains("hidden")) return false;
      }
      return true;
    },

    // 工具栏「复制」按钮也要给系统剪贴板打标记（触发一次 copy 事件）
    markSystemClipboard: function () {
      if (this._marking) return;
      this._marking = true;
      try {
        document.execCommand("copy");
      } catch (e) {
      } finally {
        this._marking = false;
      }
    },

    _plainTextOfActive: function () {
      const obj = editor.canvas && editor.canvas.getActiveObject();
      if (!obj) return "";
      const list = obj.type === "activeSelection" ? obj.getObjects() : [obj];
      return list
        .map((o) => (typeof o.text === "string" ? o.text : ""))
        .filter(Boolean)
        .join("\n");
    },

    // 工具栏「粘贴」按钮：没有 paste 事件，改用异步剪贴板 API 读取
    pasteFromSystem: async function () {
      if (!this._hasOpenLabel()) return;
      if (!navigator.clipboard || typeof navigator.clipboard.read !== "function") {
        editor.actions.pasteActive();
        return;
      }
      try {
        const items = await navigator.clipboard.read();
        const payload = { html: "", text: "", image: null };
        for (const item of items) {
          for (const type of item.types) {
            if (type === "text/html" && !payload.html) payload.html = await (await item.getType(type)).text();
            else if (type === "text/plain" && !payload.text) payload.text = await (await item.getType(type)).text();
            else if (type.startsWith("image/") && !payload.image) payload.image = await item.getType(type);
          }
        }
        await this._handlePayload(payload);
      } catch (err) {
        // 没有读取权限等情况：回退到内部剪贴板
        editor.actions.pasteActive();
      }
    },

    handleDataTransfer: async function (dt) {
      if (!this._hasOpenLabel()) return;
      const payload = { html: "", text: "", image: null };
      if (dt) {
        try {
          payload.html = dt.getData("text/html") || "";
          payload.text = dt.getData("text/plain") || "";
        } catch (e) {}
        const items = dt.items || [];
        for (let i = 0; i < items.length; i++) {
          if (items[i].kind === "file" && items[i].type.indexOf("image/") === 0) {
            payload.image = items[i].getAsFile();
            break;
          }
        }
      }
      await this._handlePayload(payload);
    },

    _handlePayload: async function (p) {
      const html = p.html || "";
      const text = p.text || "";

      // 1. 本软件复制的元素
      if (html.indexOf(MARK_ATTR) !== -1 || (!html && !text && !p.image)) {
        editor.actions.pasteActive();
        return;
      }

      // 2. 表格（Office / WPS 的 HTML 中优先识别表格，避免把 Excel 单元格截图当图片）
      if (html && /<table[\s>]/i.test(html)) {
        try {
          const model = await this._parseHtmlTable(html);
          if (model && model.rows === 1 && model.cols === 1) {
            // 只复制了一个单元格：当作文字处理
            const one = (model.cells[0][0].text || "").trim() || normalizeText(text).trim();
            if (one) {
              this._insertParagraph(one);
              return;
            }
          } else if (model) {
            this._insertTable(model, "html");
            return;
          }
        } catch (err) {
          console.warn("[smart-paste] 表格解析失败，按文本粘贴", err);
        }
      }

      // 3. 图片
      if (p.image) {
        try {
          await editor.tools.insertImageBlob(p.image);
        } catch (e) {}
        return;
      }

      // 4. 制表符分隔的多列文本 → 表格
      const tsv = this._parseTsv(text);
      if (tsv) {
        this._insertTable(tsv, "tsv");
        return;
      }

      // 5. 普通文字 → 段落文本
      const plain = normalizeText(text).trim();
      if (plain) {
        this._insertParagraph(plain);
        return;
      }
      editor.actions.pasteActive();
    },

    // ---------- 段落文本 ----------
    _insertParagraph: function (content) {
      const lW = editor.utils.mmToPx(editor.state.widthMm);
      const lH = editor.utils.mmToPx(editor.state.heightMm);
      const fontSize = 14;
      const lines = content.split("\n");
      const longest = lines.reduce((m, l) => Math.max(m, l.length), 0);
      // 宽度：按最长行估算，最多占标签宽度的 90%
      const width = Math.max(60, Math.min(lW * 0.9, longest * fontSize * 1.02 + 4));
      const tb = new fabric.Textbox(content, {
        width,
        fontSize,
        fontFamily: "SimHei",
        lineHeight: 1.2,
        splitByGrapheme: true,
      });
      editor.tools.createSmartObject(tb, { segments: [{ type: "fixed", value: content }] });
      const bb = tb.getBoundingRect(true, true);
      tb.set({
        left: Math.max(0, (lW - bb.width) / 2),
        top: Math.max(0, Math.min(lH - bb.height, (lH - bb.height) / 2)),
      });
      tb.setCoords();
      editor.canvas.setActiveObject(tb);
      editor.canvas.requestRenderAll();
      if (editor.ui && editor.ui.renderElementProps) editor.ui.renderElementProps(tb);
      if (editor.history && !editor.history.isProcessing) editor.history.saveState();
      toast.success(lines.length > 1 ? `已粘贴为段落文本（${lines.length} 行）` : "已粘贴为段落文本", { duration: 1500 });
    },

    // ---------- 纯文本表格（Tab 分隔） ----------
    _parseTsv: function (text) {
      if (!text || text.indexOf("\t") === -1) return null;
      let lines = String(text).replace(/\r\n?/g, "\n").split("\n");
      while (lines.length && lines[lines.length - 1] === "") lines.pop();
      if (!lines.length) return null;
      const counts = lines.map((l) => l.split("\t").length);
      const cols = Math.max.apply(null, counts);
      if (cols < 2) return null;
      // 每行列数一致（或只差末尾空列）才认为是表格，避免把带缩进的普通文本误判
      if (counts.some((c) => c !== cols && c !== 1)) return null;
      const rows = Math.min(MAX_ROWS, lines.length);
      const cc = Math.min(MAX_COLS, cols);
      const cells = [];
      for (let r = 0; r < rows; r++) {
        const parts = lines[r].split("\t");
        const row = [];
        for (let c = 0; c < cc; c++) {
          let v = parts[c] != null ? parts[c] : "";
          if (/^".*"$/s.test(v)) v = v.slice(1, -1).replace(/""/g, '"');
          row.push({ text: v.trim(), rowspan: 1, colspan: 1, hidden: false, fill: "transparent", stroke: "#000000", strokeWidth: 0.8 });
        }
        cells.push(row);
      }
      const colW = 72;
      const rowH = 24;
      return {
        rows,
        cols: cc,
        colWidths: Array(cc).fill(colW),
        rowHeights: Array(rows).fill(rowH),
        cells,
        truncated: lines.length > MAX_ROWS || cols > MAX_COLS,
      };
    },

    // ---------- HTML 表格（Word / Excel / WPS） ----------
    // 在隔离的隐藏 iframe 中渲染剪贴板 HTML（含 <style> 类样式），读取计算后的尺寸、边框和背景色，
    // 不会让 Office 的样式表污染主界面。
    _parseHtmlTable: async function (html) {
      const iframe = document.createElement("iframe");
      iframe.setAttribute("sandbox", "allow-same-origin");
      iframe.setAttribute("aria-hidden", "true");
      iframe.style.cssText = "position:fixed;left:-30000px;top:0;width:6000px;height:4000px;border:0;opacity:0;pointer-events:none;";
      document.body.appendChild(iframe);
      try {
        // 去掉 Chromium 剪贴板片段注释之外的内容不影响解析；强制 96dpi 无缩放渲染
        const doc = iframe.contentDocument;
        doc.open();
        doc.write(html);
        doc.close();
        await new Promise((r) => setTimeout(r, 0));
        const win = iframe.contentWindow;
        const tables = Array.from(doc.querySelectorAll("table")).filter((t) => !t.parentElement || !t.parentElement.closest("table"));
        if (!tables.length) return null;
        // 多个表格时取单元格最多的那个
        const table = tables.sort((a, b) => b.querySelectorAll("td,th").length - a.querySelectorAll("td,th").length)[0];
        return this._tableModelFromDom(table, win);
      } finally {
        iframe.remove();
      }
    },

    _tableModelFromDom: function (table, win) {
      const trs = Array.from(table.rows).filter((tr) => tr.closest("table") === table);
      if (!trs.length) return null;

      // 1) 建立逻辑网格（处理 rowspan / colspan）
      const grid = [];
      const placed = [];
      let colCount = 0;
      for (let r = 0; r < trs.length; r++) {
        grid[r] = grid[r] || [];
        let c = 0;
        const cells = Array.from(trs[r].cells);
        for (let k = 0; k < cells.length; k++) {
          const td = cells[k];
          while (grid[r][c]) c++;
          const rs = Math.max(1, Math.min(trs.length - r, parseInt(td.getAttribute("rowspan"), 10) || 1));
          const cs = Math.max(1, parseInt(td.getAttribute("colspan"), 10) || 1);
          for (let dr = 0; dr < rs; dr++) {
            grid[r + dr] = grid[r + dr] || [];
            for (let dc = 0; dc < cs; dc++) grid[r + dr][c + dc] = dr === 0 && dc === 0 ? td : { ref: td };
          }
          placed.push({ td, r, c, rs, cs });
          c += cs;
          colCount = Math.max(colCount, c);
        }
      }
      const rowCount = trs.length;
      if (!colCount || !rowCount) return null;
      const truncated = rowCount > MAX_ROWS || colCount > MAX_COLS;
      const rows = Math.min(MAX_ROWS, rowCount);
      const cols = Math.min(MAX_COLS, colCount);

      // 2) 列边界 / 行边界：取各单元格渲染后的实际位置
      const xs = new Array(colCount + 1).fill(null);
      const ys = new Array(rowCount + 1).fill(null);
      const setMin = (arr, i, v) => (arr[i] = arr[i] == null ? v : Math.min(arr[i], v));
      const setMax = (arr, i, v) => (arr[i] = arr[i] == null ? v : Math.max(arr[i], v));
      placed.forEach((p) => {
        const rc = p.td.getBoundingClientRect();
        setMin(xs, p.c, rc.left);
        setMax(xs, p.c + p.cs, rc.right);
        setMin(ys, p.r, rc.top);
        setMax(ys, p.r + p.rs, rc.bottom);
      });
      const fillGaps = (arr) => {
        for (let i = 0; i < arr.length; i++) {
          if (arr[i] != null) continue;
          let a = i - 1;
          while (a >= 0 && arr[a] == null) a--;
          let b = i + 1;
          while (b < arr.length && arr[b] == null) b++;
          if (a >= 0 && b < arr.length) arr[i] = arr[a] + ((arr[b] - arr[a]) * (i - a)) / (b - a);
          else if (a >= 0) arr[i] = arr[a] + 40 * (i - a);
          else if (b < arr.length) arr[i] = arr[b] - 40 * (b - i);
          else arr[i] = i * 40;
        }
        for (let i = 1; i < arr.length; i++) if (arr[i] < arr[i - 1] + 4) arr[i] = arr[i - 1] + 4;
      };
      fillGaps(xs);
      fillGaps(ys);

      // 优先使用 Office 声明的列宽 / 行高（<col width>、td width/height、style 中的 pt 值），
      // 渲染测量值会把内边距、字体行高算进去，只作为没有声明时的兜底。
      const declW = new Array(colCount).fill(null);
      const declH = new Array(rowCount).fill(null);
      let ci = 0;
      Array.from(table.querySelectorAll("col")).forEach((col) => {
        if (col.closest("table") !== table) return;
        const span = Math.max(1, parseInt(col.getAttribute("span"), 10) || 1);
        const w = parseLen(col.style.width) || parseLen(col.getAttribute("width"));
        for (let k = 0; k < span; k++, ci++) if (ci < colCount && w) declW[ci] = w;
      });
      placed.forEach((p) => {
        if (p.cs === 1 && declW[p.c] == null) {
          const w = parseLen(p.td.style.width) || parseLen(p.td.getAttribute("width"));
          if (w) declW[p.c] = w;
        }
        if (p.rs === 1 && declH[p.r] == null) {
          const h = parseLen(p.td.style.height) || parseLen(p.td.getAttribute("height"));
          if (h) declH[p.r] = h;
        }
      });
      trs.forEach((tr, r) => {
        const h = parseLen(tr.style.height) || parseLen(tr.getAttribute("height"));
        if (h) declH[r] = Math.max(declH[r] || 0, h);
      });

      // CSS px 与画布 px 同为 96dpi
      const colWidths = [];
      for (let c = 0; c < cols; c++) {
        const w = declW[c] != null ? declW[c] : xs[c + 1] - xs[c];
        colWidths.push(Math.max(10, Math.round(w * 10) / 10));
      }
      const rowHeights = [];
      for (let r = 0; r < rows; r++) {
        const h = declH[r] != null ? declH[r] : ys[r + 1] - ys[r];
        rowHeights.push(Math.max(8, Math.round(h * 10) / 10));
      }

      // 3) 单元格：文字 + 背景色 + 边框
      const cs = (el) => win.getComputedStyle(el);
      const bgOf = (td) => {
        let el = td;
        while (el && el !== table.parentElement) {
          const hex = cssColorToHex(cs(el).backgroundColor);
          if (hex) return hex;
          if (el === table) break;
          el = el.parentElement;
        }
        return null;
      };
      const borderOf = (td) => {
        const st = cs(td);
        let best = null;
        ["Top", "Right", "Bottom", "Left"].forEach((side) => {
          const style = st[`border${side}Style`];
          const w = parseFloat(st[`border${side}Width`]) || 0;
          if (!style || style === "none" || style === "hidden" || w <= 0) return;
          const color = cssColorToHex(st[`border${side}Color`]) || "#000000";
          if (!best || w > best.w) best = { w, color };
        });
        return best;
      };

      const cells = [];
      for (let r = 0; r < rows; r++) {
        const row = [];
        for (let c = 0; c < cols; c++) row.push({ text: "", rowspan: 1, colspan: 1, hidden: true, fill: "transparent", stroke: "#000000", strokeWidth: 0 });
        cells.push(row);
      }
      placed.forEach((p) => {
        if (p.r >= rows || p.c >= cols) return;
        const cell = cells[p.r][p.c];
        cell.hidden = false;
        cell.rowspan = Math.min(p.rs, rows - p.r);
        cell.colspan = Math.min(p.cs, cols - p.c);
        cell.text = normalizeText(p.td.innerText || p.td.textContent || "").trim();
        const bg = bgOf(p.td);
        cell.fill = bg && bg !== "#ffffff" ? bg : "transparent";
        const bd = borderOf(p.td);
        if (bd) {
          cell.stroke = bd.color;
          // Office 的 0.5pt 细线在浏览器里会被取整为 1px，统一映射为本软件默认细线 0.8
          cell.strokeWidth = bd.w <= 1.01 ? 0.8 : Math.min(4, Math.round(bd.w * 10) / 10);
        } else {
          cell.stroke = "#000000";
          cell.strokeWidth = 0;
        }
      });
      // 网格中未被任何单元格覆盖的位置（不规则表格）：补为普通空单元格
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const g = grid[r] && grid[r][c];
          if (!g) cells[r][c].hidden = false;
        }
      }
      return { rows, cols, colWidths, rowHeights, cells, truncated };
    },

    // ---------- 生成表格对象 ----------
    _insertTable: function (model, source) {
      const tbl = editor.table;
      if (!tbl || typeof tbl._makeCell !== "function") return;
      const lW = editor.utils.mmToPx(editor.state.widthMm);
      const lH = editor.utils.mmToPx(editor.state.heightMm);
      let colWidths = model.colWidths.slice();
      let rowHeights = model.rowHeights.slice();
      let totalW = colWidths.reduce((a, b) => a + b, 0);
      let totalH = rowHeights.reduce((a, b) => a + b, 0);

      // 超出标签时等比缩小到标签内（保持原有比例）
      let scaled = false;
      const fit = Math.min(1, (lW * 0.96) / Math.max(1, totalW), (lH * 0.96) / Math.max(1, totalH));
      if (fit < 0.999) {
        colWidths = colWidths.map((w) => Math.max(6, Math.round(w * fit * 10) / 10));
        rowHeights = rowHeights.map((h) => Math.max(5, Math.round(h * fit * 10) / 10));
        totalW = colWidths.reduce((a, b) => a + b, 0);
        totalH = rowHeights.reduce((a, b) => a + b, 0);
        scaled = true;
      }
      const minRowH = Math.min.apply(null, rowHeights);
      const fontSize = Math.max(6, Math.min(14, Math.floor(minRowH * 0.6)));

      const td = {
        rows: model.rows,
        cols: model.cols,
        left: Math.max(0, Math.round((lW - totalW) / 2)),
        top: Math.max(0, Math.round((lH - totalH) / 2)),
        angle: 0,
        colWidths,
        rowHeights,
        data: [],
        selectedCells: [],
      };
      for (let r = 0; r < model.rows; r++) {
        const row = [];
        for (let c = 0; c < model.cols; c++) {
          const src = model.cells[r][c];
          const cell = tbl._makeCell(r, c, { fontSize });
          cell.rowspan = src.rowspan || 1;
          cell.colspan = src.colspan || 1;
          cell.hidden = !!src.hidden;
          cell.text = src.hidden ? "" : src.text || "";
          cell.smartConfig = { segments: [{ type: "fixed", value: cell.text }] };
          cell.fill = src.fill || "transparent";
          cell.stroke = src.stroke || "#000000";
          cell.strokeWidth = src.strokeWidth != null ? src.strokeWidth : 0.8;
          row.push(cell);
        }
        td.data.push(row);
      }

      editor.canvas.discardActiveObject();
      const group = tbl.renderGroupMode(td);
      editor.canvas.setActiveObject(group);
      editor.canvas.requestRenderAll();
      if (editor.ui && editor.ui.renderElementProps) editor.ui.renderElementProps(group);
      if (editor.history && !editor.history.isProcessing) editor.history.saveState();

      const label = source === "html" ? "表格" : "表格（按制表符分列）";
      let msg = `已粘贴为${label}：${model.rows} 行 × ${model.cols} 列`;
      if (scaled) msg += "，已按比例缩小以适应标签";
      if (model.truncated) msg += `，超出部分已截断（最多 ${MAX_ROWS} 行 × ${MAX_COLS} 列）`;
      toast.success(msg, { duration: 2200 });
    },
  },
};
