import { editor } from "./editor-instance.js";

export const tableModule = {
  table: {
    activeTableData: null,
    isEditing: false,
    editingCell: null,
    _inlineListenersBound: false,
    _popoverType: null,
    _autocompleteTriggerPos: -1,
    _tableOutline: null,
    _editorOpenedAt: 0,
    _isComposing: false,
    _dragMovedToOtherCell: false,

    _cloneSegments: function (segments) {
      if (!Array.isArray(segments) || segments.length === 0) {
        return [{ type: "fixed", value: "" }];
      }
      return segments.map((s) => ({
        type: s.type || "fixed",
        value: s.value != null ? String(s.value) : "",
        step: s.step != null ? s.step : 1,
        repeat: s.repeat != null ? s.repeat : 1,
        direction: s.direction || "asc",
        offsetDays: s.offsetDays != null ? s.offsetDays : 0,
        offsetMinutes: s.offsetMinutes != null ? s.offsetMinutes : 0,
      }));
    },

    _makeCell: function (r, c, templateCell = null) {
      const base = templateCell || {};
      return {
        r: r,
        c: c,
        rowspan: 1,
        colspan: 1,
        text: "",
        hidden: false,
        fill: base.fill || "transparent",
        stroke: base.stroke || "#000000",
        strokeWidth: base.strokeWidth != null ? base.strokeWidth : 0.8,
        textFill: base.textFill || "#334155",
        textBg: base.textBg || "transparent",
        textInverted: !!base.textInverted,
        bgPadTop: base.bgPadTop || 0,
        bgPadRight: base.bgPadRight || 0,
        bgPadBottom: base.bgPadBottom || 0,
        bgPadLeft: base.bgPadLeft || 0,
        fontSize: base.fontSize || 14,
        fontFamily: base.fontFamily || "SimHei",
        textAlign: base.textAlign || "center",
        fontWeight: base.fontWeight || "normal",
        fontStyle: base.fontStyle || "normal",
        smartConfig: { segments: [{ type: "fixed", value: "" }] },
      };
    },

    _ensureCellSmartConfig: function (cell) {
      if (!cell.smartConfig || !Array.isArray(cell.smartConfig.segments) || cell.smartConfig.segments.length === 0) {
        cell.smartConfig = { segments: [{ type: "fixed", value: cell.text != null ? String(cell.text) : "" }] };
      }
      return cell.smartConfig;
    },

    _hasDynamicSegments: function (cell) {
      const segs = cell && cell.smartConfig && cell.smartConfig.segments;
      return !!(segs && segs.some((s) => s.type && s.type !== "fixed"));
    },

    _getDynamicBadgeColor: function (cell) {
      const segs = (cell && cell.smartConfig && cell.smartConfig.segments) || [];
      if (segs.some((s) => s.type === "datasource")) return "#10b981";
      if (segs.some((s) => s.type === "variable")) return "#8b5cf6";
      if (segs.some((s) => s.type === "serial")) return "#f59e0b";
      if (segs.some((s) => s.type === "date" || s.type === "time")) return "#3b82f6";
      if (cell && cell.smartConfig && cell.smartConfig.assignToVar && String(cell.smartConfig.assignToVar).trim() !== "") return "#2563eb";
      return null;
    },

    _resolveCellDisplayText: function (cell) {
      this._ensureCellSmartConfig(cell);
      const info = editor.builder && editor.builder.getCurrentRowAndIndex
        ? editor.builder.getCurrentRowAndIndex()
        : { rowData: null, index: 0 };
      const effectiveVars =
        editor.builder && editor.builder.resolveVariablesForContext
          ? editor.builder.resolveVariablesForContext(info.rowData, info.index, editor.state.tempPrintVars).effectiveVars
          : editor.state.tempPrintVars;
      const text = cell.smartConfig.segments
        .map((seg) => editor.builder.resolveValue(seg.type, seg.value, info.rowData, info.index, effectiveVars, seg))
        .join("");
      cell.text = text;
      return text;
    },

    // Bidirectional inline dynamic token syntax: {{数据:列名}}, {{变量:名}}, {{序列:001}}, {{日期:YYYY-MM-DD}}, {{时间:HH:mm:ss}}
    segmentsToTemplate: function (segments) {
      if (!Array.isArray(segments) || segments.length === 0) return "";
      return segments
        .map((seg) => {
          const t = seg.type || "fixed";
          const v = seg.value != null ? String(seg.value) : "";
          if (t === "fixed") return v;
          if (t === "datasource") return `{{数据:${v}}}`;
          if (t === "variable") return `{{变量:${v}}}`;
          if (t === "serial") {
            const extras = [];
            if (seg.step && Number(seg.step) !== 1) extras.push(`步长=${seg.step}`);
            if (seg.repeat && Number(seg.repeat) !== 1) extras.push(`重复=${seg.repeat}`);
            if (seg.direction === "dec") extras.push("递减");
            return extras.length ? `{{序列:${v || "1"}|${extras.join("|")}}}` : `{{序列:${v || "1"}}}`;
          }
          if (t === "date") {
            const off = parseInt(seg.offsetDays, 10) || 0;
            return off !== 0 ? `{{日期:${v || "YYYY-MM-DD"}|偏移=${off}}}` : `{{日期:${v || "YYYY-MM-DD"}}}`;
          }
          if (t === "time") {
            const off = parseInt(seg.offsetMinutes, 10) || 0;
            return off !== 0 ? `{{时间:${v || "HH:mm:ss"}|偏移=${off}}}` : `{{时间:${v || "HH:mm:ss"}}}`;
          }
          return v;
        })
        .join("");
    },

    templateToSegments: function (str, prevSegments = []) {
      const text = str != null ? String(str) : "";
      if (!text) return [{ type: "fixed", value: "" }];

      const tokenRegex = /\{\{\s*([^}:]+?)\s*(?::\s*([^}]*?))?\s*\}\}/g;
      const segments = [];
      let lastIdx = 0;
      let match;

      const findPrev = (type, value) =>
        Array.isArray(prevSegments) ? prevSegments.find((s) => s.type === type && String(s.value || "") === String(value || "")) : null;

      while ((match = tokenRegex.exec(text)) !== null) {
        if (match.index > lastIdx) {
          segments.push({ type: "fixed", value: text.slice(lastIdx, match.index) });
        }
        const rawKind = (match[1] || "").trim().toLowerCase();
        const rawBody = (match[2] || "").trim();
        const parts = rawBody.split("|").map((p) => p.trim());
        const mainVal = parts[0] || "";

        let type = null;
        if (["数据", "数据源", "字段", "datasource", "ds", "data"].includes(rawKind)) type = "datasource";
        else if (["变量", "全局变量", "variable", "var"].includes(rawKind)) type = "variable";
        else if (["序列", "序列号", "流水", "流水号", "serial", "seq"].includes(rawKind)) type = "serial";
        else if (["日期", "date"].includes(rawKind)) type = "date";
        else if (["时间", "time"].includes(rawKind)) type = "time";

        if (!type) {
          segments.push({ type: "fixed", value: match[0] });
        } else {
          const prev = findPrev(type, mainVal) || {};
          const seg = {
            type: type,
            value:
              mainVal ||
              (type === "serial" ? "1" : type === "date" ? "YYYY-MM-DD" : type === "time" ? "HH:mm:ss" : ""),
            step: prev.step != null ? prev.step : 1,
            repeat: prev.repeat != null ? prev.repeat : 1,
            direction: prev.direction || "asc",
            offsetDays: prev.offsetDays != null ? prev.offsetDays : 0,
            offsetMinutes: prev.offsetMinutes != null ? prev.offsetMinutes : 0,
          };
          for (let i = 1; i < parts.length; i++) {
            const p = parts[i];
            if (!p) continue;
            if (p === "递减" || p.toLowerCase() === "dec") seg.direction = "dec";
            else if (p === "递增" || p.toLowerCase() === "asc") seg.direction = "asc";
            else if (p.startsWith("步长=") || p.toLowerCase().startsWith("step=")) seg.step = Math.max(1, parseInt(p.split("=")[1], 10) || 1);
            else if (p.startsWith("重复=") || p.toLowerCase().startsWith("repeat=")) seg.repeat = Math.max(1, parseInt(p.split("=")[1], 10) || 1);
            else if (p.startsWith("偏移=") || p.toLowerCase().startsWith("offset=")) {
              const off = parseInt(p.split("=")[1], 10) || 0;
              if (type === "date") seg.offsetDays = off;
              if (type === "time") seg.offsetMinutes = off;
            }
          }
          segments.push(seg);
        }
        lastIdx = tokenRegex.lastIndex;
      }

      if (lastIdx < text.length) {
        segments.push({ type: "fixed", value: text.slice(lastIdx) });
      }
      return segments.length > 0 ? segments : [{ type: "fixed", value: "" }];
    },

    _resolveMasterCell: function (td, r, c) {
      if (!td || r < 0 || c < 0 || r >= td.rows || c >= td.cols) return null;
      const direct = td.data[r][c];
      if (direct && !direct.hidden) return direct;
      for (let mr = r; mr >= 0; mr--) {
        for (let mc = c; mc >= 0; mc--) {
          const cand = td.data[mr][mc];
          if (cand && !cand.hidden && r < cand.r + cand.rowspan && c < cand.c + cand.colspan) {
            return cand;
          }
        }
      }
      return direct;
    },

    _getOuterDimensions: function (td) {
      const innerW = td.colWidths.reduce((a, b) => a + b, 0);
      const innerH = td.rowHeights.reduce((a, b) => a + b, 0);
      let maxRight = innerW;
      let maxBottom = innerH;
      let currentY = 0;
      for (let r = 0; r < td.rows; r++) {
        let currentX = 0;
        for (let c = 0; c < td.cols; c++) {
          const cell = td.data[r] && td.data[r][c];
          if (cell && !cell.hidden) {
            let w = 0,
              h = 0;
            for (let i = 0; i < cell.colspan; i++) w += td.colWidths[c + i] || 0;
            for (let i = 0; i < cell.rowspan; i++) h += td.rowHeights[r + i] || 0;
            const sw = cell.stroke && cell.stroke !== "transparent" && cell.stroke !== "none" ? Number(cell.strokeWidth) || 0 : 0;
            if (currentX + w + sw > maxRight) maxRight = currentX + w + sw;
            if (currentY + h + sw > maxBottom) maxBottom = currentY + h + sw;
          }
          currentX += td.colWidths[c] || 0;
        }
        currentY += td.rowHeights[r] || 0;
      }
      return {
        width: maxRight,
        height: maxBottom,
        innerWidth: innerW,
        innerHeight: innerH,
        extraWidth: Math.max(0, maxRight - innerW),
        extraHeight: Math.max(0, maxBottom - innerH),
      };
    },

    _getCellBounds: function (td, cell) {
      let x = td.left;
      for (let i = 0; i < cell.c; i++) x += td.colWidths[i];
      let y = td.top;
      for (let i = 0; i < cell.r; i++) y += td.rowHeights[i];
      let w = 0;
      for (let i = 0; i < cell.colspan; i++) w += td.colWidths[cell.c + i] || 0;
      let h = 0;
      for (let i = 0; i < cell.rowspan; i++) h += td.rowHeights[cell.r + i] || 0;
      return { x, y, w, h };
    },

    _buildCellTextObject: function (cell, x, y, w, h, extraOpts = {}) {
      const boxW = Math.max(1, w);
      const boxH = Math.max(1, h);
      return new fabric.Textbox(cell.text || "", {
        width: boxW,
        height: boxH,
        minWidth: 1,
        cellWidth: boxW,
        cellHeight: boxH,
        isTableCellText: true,
        fontSize: cell.fontSize || 14,
        fill: cell.textFill || "#334155",
        backgroundColor: cell.textInverted && cell.textBg && cell.textBg !== "transparent" ? cell.textBg : "",
        textInverted: !!cell.textInverted,
        bgPadTop: cell.bgPadTop || 0,
        bgPadRight: cell.bgPadRight || 0,
        bgPadBottom: cell.bgPadBottom || 0,
        bgPadLeft: cell.bgPadLeft || 0,
        fontFamily: cell.fontFamily || "SimHei",
        fontWeight: cell.fontWeight || "normal",
        fontStyle: cell.fontStyle || "normal",
        underline: !!cell.underline,
        linethrough: !!cell.linethrough,
        textAlign: cell.textAlign || "center",
        lineHeight: cell.lineHeight || 1.2,
        charSpacing: cell.charSpacing || 0,
        splitByGrapheme: true,
        originX: "left",
        originY: "top",
        left: x,
        top: y,
        strokeWidth: 0,
        editable: false,
        ...extraOpts,
      });
    },

    _createGroupFromData: function (td) {
      const objects = [];
      let hasCellOverflow = false;
      let currentY = 0;
      for (let r = 0; r < td.rows; r++) {
        let currentX = 0;
        for (let c = 0; c < td.cols; c++) {
          const cell = td.data[r][c];
          if (!cell.hidden) {
            let w = 0,
              h = 0;
            for (let i = 0; i < cell.colspan; i++) w += td.colWidths[c + i];
            for (let i = 0; i < cell.rowspan; i++) h += td.rowHeights[r + i];
            const effFill =
              cell.fill && cell.fill !== "transparent"
                ? cell.fill
                : !cell.textInverted && cell.textBg && cell.textBg !== "transparent"
                  ? cell.textBg
                  : cell.fill;
            const sw = Number(cell.strokeWidth) || 0;
            const rect = new fabric.Rect({
              left: currentX,
              top: currentY,
              width: w,
              height: h,
              fill: effFill,
              stroke: cell.stroke,
              strokeWidth: cell.strokeWidth,
              originX: "left",
              originY: "top",
            });
            const text = this._buildCellTextObject(cell, currentX + sw / 2, currentY + sw / 2, w, h);
            if (text._isCellTextOverflow) hasCellOverflow = true;
            objects.push(rect, text);
          }
          currentX += td.colWidths[c];
        }
        currentY += td.rowHeights[r];
      }
      return new fabric.Group(objects, {
        left: td.left,
        top: td.top,
        customType: "table",
        tableData: td,
        angle: td.angle || 0,
        subTargetCheck: false,
        lockScalingFlip: true,
        borderColor: hasCellOverflow ? "#ef4444" : "#2563eb",
        hasCellOverflow: hasCellOverflow,
      });
    },

    addTable: function () {
      const rows = 3;
      const cols = 3;
      const lW = Math.max(30, editor.utils.mmToPx(editor.state.widthMm || 90));
      const lH = Math.max(24, editor.utils.mmToPx(editor.state.heightMm || 50));
      const targetW = Math.min(240, lW * 0.84);
      const targetH = Math.min(108, lH * 0.8);
      const colW = Math.max(10, Math.floor(targetW / cols));
      const rowH = Math.max(8, Math.floor(targetH / rows));
      const totalW = colW * cols;
      const totalH = rowH * rows;
      const initFontSize = Math.max(8, Math.min(14, Math.floor(Math.min(colW * 0.45, rowH * 0.55))));

      const tableData = {
        rows,
        cols,
        left: Math.max(0, Math.round((lW - totalW) / 2)),
        top: Math.max(0, Math.round((lH - totalH) / 2)),
        angle: 0,
        colWidths: Array(cols).fill(colW),
        rowHeights: Array(rows).fill(rowH),
        data: [],
        selectedCells: [],
      };

      for (let r = 0; r < tableData.rows; r++) {
        let rowData = [];
        for (let c = 0; c < tableData.cols; c++) {
          rowData.push(this._makeCell(r, c, { fontSize: initFontSize }));
        }
        tableData.data.push(rowData);
      }

      const group = this.renderGroupMode(tableData);
      editor.canvas.setActiveObject(group);
      editor.canvas.requestRenderAll();
      if (editor.history && !editor.history.isProcessing) editor.history.saveState();
      toast.info("双击表格任意单元格即可直接输入内容或插入动态字段", { duration: 3000 });
    },

    renderGroupMode: function (tableData, existingGroup = null) {
      editor.state.suppressSelectionEvent = true;
      let originalIndex = -1;
      let wasActive = false;
      if (existingGroup) {
        wasActive = editor.canvas.getActiveObject() === existingGroup;
        originalIndex = editor.canvas.getObjects().indexOf(existingGroup);
        editor.canvas.remove(existingGroup);
      }
      editor.canvas.getObjects().forEach((o) => {
        if (o.customType === "table" && o.tableData === tableData) {
          if (originalIndex === -1) originalIndex = editor.canvas.getObjects().indexOf(o);
          if (!wasActive) wasActive = editor.canvas.getActiveObject() === o;
          editor.canvas.remove(o);
        }
      });

      const group = this._createGroupFromData(tableData);
      if (originalIndex !== -1) {
        editor.canvas.insertAt(group, originalIndex, false);
      } else {
        editor.canvas.add(group);
      }

      if (wasActive) {
        editor.canvas.setActiveObject(group);
      }

      editor.state.suppressSelectionEvent = false;
      if (wasActive) {
        editor.ui.renderElementProps(group);
      }

      return group;
    },

    _bindInlineEditorEvents: function () {
      if (this._inlineListenersBound) return;
      const ta = document.getElementById("table-inline-editor");
      if (!ta) return;
      this._inlineListenersBound = true;

      // Prevent mouse events inside the focused textarea from bubbling to Fabric canvas or triggering cell drag-selection
      ["mousedown", "mouseup", "click", "dblclick"].forEach((evtName) => {
        ta.addEventListener(evtName, (e) => e.stopPropagation());
      });
      ["mouseenter", "mousemove"].forEach((evtName) => {
        ta.addEventListener(evtName, () => {
          if (!this.resizing) {
            this._hoveringInnerBorder = false;
            this._updateResizeHint(false);
          }
        });
      });

      document.addEventListener("mousedown", (e) => {
        const pop = document.getElementById("table-token-popover");
        if (!pop || pop.classList.contains("hidden")) return;
        const bar = document.getElementById("table-floating-bar");
        const propsGroup = document.getElementById("table-props-group");
        if (pop.contains(e.target)) return;
        if (bar && bar.contains(e.target)) return;
        if (propsGroup && propsGroup.contains(e.target)) return;
        this.closeFieldPopover();
      });

      ta.addEventListener("compositionstart", () => {
        this._isComposing = true;
      });

      ta.addEventListener("compositionend", () => {
        this._isComposing = false;
        if (!this.isEditing || !this.editingCell) return;
        this._applyInlineValueToCell(this.editingCell, ta.value, false);
        this._updateInlinePreview();
        this._autoResizeInlineEditor(ta);
        this._checkAutocompleteTrigger(ta);
      });

      ta.addEventListener("input", () => {
        if (!this.isEditing || !this.editingCell) return;
        this._applyInlineValueToCell(this.editingCell, ta.value, false);
        this._updateInlinePreview();
        this._autoResizeInlineEditor(ta);
        if (!this._isComposing) {
          this._checkAutocompleteTrigger(ta);
        }
      });

      ta.addEventListener("paste", (e) => {
        if (!this.isEditing || !this.editingCell || !this.activeTableData) return;
        const clip = (e.clipboardData || window.clipboardData)?.getData("text/plain");
        if (clip && clip.includes("\t")) {
          e.preventDefault();
          this._pasteGridFromClipboard(clip);
        }
      });

      ta.addEventListener("keydown", (e) => {
        if (!this.isEditing || !this.editingCell) return;
        // Never intercept keys while Chinese/CJK IME is composing
        if (this._isComposing || e.isComposing || e.keyCode === 229) return;

        const pop = document.getElementById("table-token-popover");
        const popVisible = pop && !pop.classList.contains("hidden");
        if (popVisible && (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === "Escape")) {
          if (e.key === "Escape") {
            e.preventDefault();
            this.closeFieldPopover();
            return;
          }
          const items = Array.from(pop.querySelectorAll(".ttp-item[data-token]"));
          if (items.length > 0) {
            let idx = items.findIndex((el) => el.classList.contains("active"));
            if (e.key === "ArrowDown") {
              e.preventDefault();
              items.forEach((el) => el.classList.remove("active"));
              items[(idx + 1) % items.length].classList.add("active");
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              items.forEach((el) => el.classList.remove("active"));
              items[(idx - 1 + items.length) % items.length].classList.add("active");
              return;
            }
            if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
              e.preventDefault();
              const chosen = items[idx >= 0 ? idx : 0];
              if (chosen) chosen.click();
              return;
            }
          }
        }

        if (e.key === "Escape") {
          e.preventDefault();
          this.closeFieldPopover();
          this.closeCellEditor(true);
          return;
        }
        if (e.key === "Tab") {
          e.preventDefault();
          this.closeFieldPopover();
          const cur = this.editingCell;
          this.closeCellEditor(true);
          this._moveSelectionByStep(cur, 0, e.shiftKey ? -1 : 1, true);
          return;
        }
        if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
          e.preventDefault();
          this.closeFieldPopover();
          const cur = this.editingCell;
          this.closeCellEditor(true);
          this._moveSelectionByStep(cur, 1, 0, true);
          return;
        }
      });

      ta.addEventListener("blur", () => {
        const openedAge = Date.now() - (this._editorOpenedAt || 0);
        // WebView2/Chromium can momentarily return focus to canvas/body right after dblclick
        if (openedAge < 220 && this.isEditing && this.editingCell && !ta.classList.contains("hidden")) {
          setTimeout(() => {
            const active = document.activeElement;
            const isOtherControl = active && active !== document.body && active !== ta && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(active.tagName);
            if (!isOtherControl && this.isEditing && this.editingCell && !ta.classList.contains("hidden")) {
              ta.focus({ preventScroll: true });
            }
          }, 16);
          return;
        }
        // Defer slightly so floating toolbar / popover clicks complete before blur closes
        setTimeout(() => {
          const active = document.activeElement;
          const bar = document.getElementById("table-floating-bar");
          const pop = document.getElementById("table-token-popover");
          if (active === ta) return;
          if (bar && bar.contains(active)) return;
          if (pop && pop.contains(active)) return;
          if (this.editingCell) {
            this.closeCellEditor(true);
          }
        }, 80);
      });
    },

    _pasteGridFromClipboard: function (clipText) {
      const td = this.activeTableData;
      const anchor = this.editingCell;
      if (!td || !anchor) return;
      const rawRows = clipText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
      while (rawRows.length > 1 && rawRows[rawRows.length - 1] === "") {
        rawRows.pop();
      }
      const grid = rawRows.map((line) => line.split("\t"));
      let filledRows = 0;
      let filledCols = 0;
      const visited = new Set();

      for (let dr = 0; dr < grid.length; dr++) {
        const r = anchor.r + dr;
        if (r >= td.rows) break;
        filledRows = Math.max(filledRows, dr + 1);
        for (let dc = 0; dc < grid[dr].length; dc++) {
          const c = anchor.c + dc;
          if (c >= td.cols) break;
          filledCols = Math.max(filledCols, dc + 1);
          const cell = this._resolveMasterCell(td, r, c);
          if (!cell) continue;
          const key = `${cell.r}:${cell.c}`;
          if (visited.has(key)) continue;
          visited.add(key);
          this._applyInlineValueToCell(cell, grid[dr][dc], false);
        }
      }

      const ta = document.getElementById("table-inline-editor");
      if (ta && anchor) {
        ta.value = this.segmentsToTemplate(anchor.smartConfig?.segments || []);
        ta.setSelectionRange(ta.value.length, ta.value.length);
        this._updateInlinePreview();
        this._autoResizeInlineEditor(ta);
      }
      if (editor.history && !editor.history.isProcessing) {
        editor.history.saveState();
      }
      toast.success(`已填充 ${filledRows} 行 × ${filledCols} 列剪贴板内容`);
    },

    _autoResizeInlineEditor: function (ta) {
      if (!ta || !this.editingCell || !this.activeTableData || ta.classList.contains("hidden")) return;
      const zoom = editor.canvas.getZoom() || 1;
      const b = this._getCellBounds(this.activeTableData, this.editingCell);
      const cellH = Math.max(4, Math.round(b.h * zoom));
      ta.style.height = `${cellH}px`;
      this._positionInlinePreview();
    },

    _updateInlinePreview: function () {
      const preview = document.getElementById("table-inline-preview");
      const ta = document.getElementById("table-inline-editor");
      if (!preview) return;
      if (!this.isEditing || !this.editingCell || !ta || ta.classList.contains("hidden") || !this._hasDynamicSegments(this.editingCell)) {
        preview.classList.add("hidden");
        return;
      }
      const resolved = this.editingCell.text != null ? String(this.editingCell.text) : "";
      preview.textContent = `⚡ 实时预览：${resolved || "(空)"}`;
      preview.classList.remove("hidden");
      this._positionInlinePreview();
    },

    _positionInlinePreview: function () {
      const preview = document.getElementById("table-inline-preview");
      const ta = document.getElementById("table-inline-editor");
      const ws = editor.dom.workspaceContainer;
      if (!preview || !ta || !ws || preview.classList.contains("hidden") || ta.classList.contains("hidden")) return;
      const wsRect = ws.getBoundingClientRect();
      const left = parseFloat(ta.style.left) || 0;
      const top = parseFloat(ta.style.top) || 0;
      const height = ta.offsetHeight || parseFloat(ta.style.height) || 30;
      const pW = preview.offsetWidth || 160;
      const pH = preview.offsetHeight || 24;

      const clampedLeft = Math.max(34, Math.min(left, wsRect.width - pW - 10));
      let clampedTop = top + height + 4;
      if (clampedTop + pH > wsRect.height - 10) {
        clampedTop = Math.max(32, top - pH - 4);
      }
      preview.style.left = `${clampedLeft}px`;
      preview.style.top = `${clampedTop}px`;
    },

    _applyInlineValueToCell: function (cell, rawTemplate, saveHistory = false) {
      if (!cell) return;
      const prevSegs = cell.smartConfig && cell.smartConfig.segments ? cell.smartConfig.segments : [];
      const prevAssignVar = cell.smartConfig && cell.smartConfig.assignToVar ? String(cell.smartConfig.assignToVar).trim() : "";
      const newSegs = this.templateToSegments(rawTemplate, prevSegs);
      if (prevAssignVar && editor.builder && typeof editor.builder.validateFieldBinding === "function") {
        const check = editor.builder.validateFieldBinding({ customType: "tableEdit", cells: [cell] }, prevAssignVar, newSegs);
        if (!check.valid) {
          toast.warning(check.message || "变量引用形成循环或超出嵌套层级限制");
          return;
        }
      }
      cell.smartConfig = Object.assign({}, cell.smartConfig || {}, { segments: newSegs });
      if (prevAssignVar) cell.smartConfig.assignToVar = prevAssignVar;
      const displayText = this._resolveCellDisplayText(cell);
      if (cell.textObj) {
        cell.textObj.set("text", displayText);
      }
      if (this.editingCell === cell) {
        const taEl = document.getElementById("table-inline-editor");
        if (taEl) taEl.classList.toggle("tie-overflow", !!(cell.textObj && cell.textObj._isCellTextOverflow));
      }
      // Update dynamic corner badge if needed
      this._refreshCellBadge(cell);
      this._updateFloatingBadge();
      // Sync right sidebar segment list & mock object
      if (editor.state._mockActiveTableObj && editor.state._mockActiveTableObj.cells && editor.state._mockActiveTableObj.cells[0] === cell) {
        editor.state._mockActiveTableObj.smartConfig = cell.smartConfig;
        editor.ui.renderSegmentsList(editor.state._mockActiveTableObj);
      }
      if (prevAssignVar && editor.builder && editor.builder.refreshAllText) {
        editor.builder.refreshAllText();
      } else {
        editor.canvas.requestRenderAll();
        if (editor.canvasNav) editor.canvasNav.updateVisibility();
      }
      if (saveHistory && editor.history && !editor.history.isProcessing) {
        editor.history.saveState();
      }
    },

    _refreshCellBadge: function (cell) {
      if (!this.isEditing || !this.activeTableData || !cell) return;
      if (cell.badgeObj) {
        editor.canvas.remove(cell.badgeObj);
        cell.badgeObj = null;
      }
      const color = this._getDynamicBadgeColor(cell);
      if (color && cell.rectObj) {
        const tri = new fabric.Triangle({
          width: 9,
          height: 9,
          fill: color,
          left: cell.rectObj.left + cell.rectObj.width,
          top: cell.rectObj.top,
          angle: 45,
          originX: "center",
          originY: "center",
          selectable: false,
          evented: false,
          isTableCell: true,
        });
        cell.badgeObj = tri;
        editor.canvas.add(tri);
        if (this.selectionRect) editor.canvas.bringToFront(this.selectionRect);
      }
    },

    openCellEditor: function (cell, initialChar = null, selectAll = false) {
      if (!this.isEditing || !this.activeTableData || !cell) return;
      this._hoveringInnerBorder = false;
      this._updateResizeHint(false);
      this._bindInlineEditorEvents();
      this.closeFieldPopover();
      if (this.editingCell && this.editingCell !== cell) {
        this.closeCellEditor(true);
      }
      const td = this.activeTableData;
      if (!td.selectedCells || td.selectedCells.length !== 1 || td.selectedCells[0] !== cell) {
        this.updateSelection(cell, cell);
      }
      this._ensureCellSmartConfig(cell);
      this.editingCell = cell;
      this._editorOpenedAt = Date.now();
      this._isComposing = false;

      // Hide underlying canvas text while typing so there's no double-text ghosting
      if (cell.textObj) {
        cell.textObj.set("opacity", 0);
        editor.canvas.requestRenderAll();
      }

      const ta = document.getElementById("table-inline-editor");
      if (!ta) return;

      const templateStr = this.segmentsToTemplate(cell.smartConfig.segments);
      ta.value = initialChar !== null ? initialChar : templateStr;
      if (initialChar !== null) {
        this._applyInlineValueToCell(cell, ta.value, false);
      }
      ta.classList.remove("hidden");
      this.repositionOverlay();
      this._autoResizeInlineEditor(ta);
      this._updateInlinePreview();

      const applyFocusAndCaret = () => {
        if (!this.isEditing || this.editingCell !== cell || ta.classList.contains("hidden")) return;
        ta.focus({ preventScroll: true });
        const len = ta.value.length;
        if (selectAll && initialChar === null && len > 0) {
          ta.setSelectionRange(0, len);
        } else {
          ta.setSelectionRange(len, len);
        }
      };

      applyFocusAndCaret();
      requestAnimationFrame(applyFocusAndCaret);
      setTimeout(() => {
        if (this.isEditing && this.editingCell === cell && !ta.classList.contains("hidden") && document.activeElement !== ta) {
          const active = document.activeElement;
          const isOtherControl = active && active !== document.body && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(active.tagName);
          if (!isOtherControl) applyFocusAndCaret();
        }
      }, 30);

      if (initialChar !== null) {
        this._checkAutocompleteTrigger(ta);
      }
    },

    closeCellEditor: function (saveHistory = false) {
      const ta = document.getElementById("table-inline-editor");
      const preview = document.getElementById("table-inline-preview");
      const cell = this.editingCell;
      if (cell) {
        if (ta && !ta.classList.contains("hidden")) {
          this._applyInlineValueToCell(cell, ta.value, saveHistory);
        }
        if (cell.textObj) {
          cell.textObj.set("opacity", 1);
        }
        this.editingCell = null;
        editor.canvas.requestRenderAll();
      }
      if (ta) ta.classList.add("hidden");
      if (preview) preview.classList.add("hidden");
      this._isComposing = false;
      this._autocompleteTriggerPos = -1;
    },

    syncEditorFromSidebar: function () {
      if (!this.isEditing || !this.editingCell) return;
      const ta = document.getElementById("table-inline-editor");
      if (!ta || ta.classList.contains("hidden")) return;
      if (document.activeElement === ta) return;
      ta.value = this.segmentsToTemplate(this.editingCell.smartConfig?.segments || []);
      this._updateInlinePreview();
    },

    repositionOverlay: function () {
      if (!this.isEditing || !this.activeTableData) return;
      const td = this.activeTableData;
      const ws = editor.dom.workspaceContainer;
      const upper = editor.canvas && editor.canvas.upperCanvasEl;
      if (!ws || !upper) return;

      const canvasRect = upper.getBoundingClientRect();
      const wsRect = ws.getBoundingClientRect();
      const zoom = editor.canvas.getZoom() || 1;
      const vpt = editor.canvas.viewportTransform || [1, 0, 0, 1, 0, 0];
      const baseLeft = canvasRect.left - wsRect.left + vpt[4];
      const baseTop = canvasRect.top - wsRect.top + vpt[5];

      // Position inline cell textarea strictly matching the cell bounds
      const ta = document.getElementById("table-inline-editor");
      if (ta && this.editingCell && !ta.classList.contains("hidden")) {
        const b = this._getCellBounds(td, this.editingCell);
        const rawW = b.w * zoom;
        const rawH = b.h * zoom;
        const width = Math.max(4, Math.round(rawW));
        const height = Math.max(4, Math.round(rawH));
        let left = baseLeft + b.x * zoom;
        let top = baseTop + b.y * zoom;

        // Keep editor within the workspace viewport
        left = Math.max(8, Math.min(left, wsRect.width - width - 8));
        top = Math.max(8, Math.min(top, wsRect.height - height - 8));

        const fontPx = Math.max(8, Math.round((this.editingCell.fontSize || 14) * zoom));
        ta.style.left = `${Math.round(left)}px`;
        ta.style.top = `${Math.round(top)}px`;
        ta.style.width = `${width}px`;
        ta.style.height = `${height}px`;
        ta.style.fontFamily = this.editingCell.fontFamily || "SimHei";
        ta.style.fontSize = `${fontPx}px`;
        ta.style.fontWeight = this.editingCell.fontWeight || "normal";
        ta.style.fontStyle = this.editingCell.fontStyle || "normal";
        ta.style.textAlign = this.editingCell.textAlign || "center";
        ta.style.lineHeight = String(this.editingCell.lineHeight || 1.2);
        ta.style.letterSpacing = `${((this.editingCell.charSpacing || 0) / 1000) * fontPx}px`;
        ta.style.color = this.editingCell.textFill === "#ffffff" ? "#0f172a" : (this.editingCell.textFill || "#334155");
        ta.classList.toggle("tie-overflow", !!(this.editingCell.textObj && this.editingCell.textObj._isCellTextOverflow));

        const phSize = Math.max(9, Math.min(11, Math.round(Math.min(height * 0.34, width / 11))));
        const phPadTop = Math.max(0, Math.floor((height - phSize * 1.3) / 2));
        ta.style.setProperty("--tie-ph-size", `${phSize}px`);
        ta.style.setProperty("--tie-ph-pad-top", `${phPadTop}px`);
        ta.placeholder = width < 72 ? "输入文字" : (width < 148 ? "输入文字 / {{" : "输入文字，或 {{ 动态字段");
        this._positionInlinePreview();
      }

      // Position floating table toolbar above or below the table
      const bar = document.getElementById("table-floating-bar");
      if (bar) {
        bar.classList.remove("hidden");
        const tw = td.colWidths.reduce((a, b) => a + b, 0) * zoom;
        const th = td.rowHeights.reduce((a, b) => a + b, 0) * zoom;
        const tblLeft = baseLeft + td.left * zoom;
        const tblTop = baseTop + td.top * zoom;
        const barW = bar.offsetWidth || 520;
        const barH = bar.offsetHeight || 36;

        let barLeft = tblLeft + (tw - barW) / 2;
        barLeft = Math.max(34, Math.min(barLeft, wsRect.width - barW - 12));
        let barTop = tblTop - barH - 10;
        if (barTop < 32) {
          barTop = tblTop + th + 10;
        }
        barTop = Math.max(32, Math.min(barTop, wsRect.height - barH - 12));
        bar.style.left = `${barLeft}px`;
        bar.style.top = `${barTop}px`;
      }
    },

    _updateFloatingToolbarState: function () {
      const bar = document.getElementById("table-floating-bar");
      if (!bar || !this.activeTableData) return;
      const cells = (this.activeTableData.selectedCells || []).filter((c) => c && !c.hidden);
      const isSingle = cells.length === 1;
      const isMulti = cells.length > 1;

      const rowSet = new Set();
      const colSet = new Set();
      cells.forEach((c) => {
        const rs = Math.max(1, c.rowspan || 1);
        const cs = Math.max(1, c.colspan || 1);
        for (let r = c.r; r < c.r + rs; r++) rowSet.add(r);
        for (let col = c.c; col < c.c + cs; col++) colSet.add(col);
      });

      bar.querySelectorAll('[data-tfb-group="single"]').forEach((el) => {
        el.classList.toggle("hidden", !isSingle);
      });
      const mergeBtn = document.getElementById("tfb-btn-merge");
      if (mergeBtn) mergeBtn.classList.toggle("hidden", !isMulti);

      const distRowsBtn = document.getElementById("tfb-btn-dist-rows");
      if (distRowsBtn) distRowsBtn.classList.toggle("hidden", !(isMulti && rowSet.size >= 2));

      const distColsBtn = document.getElementById("tfb-btn-dist-cols");
      if (distColsBtn) distColsBtn.classList.toggle("hidden", !(isMulti && colSet.size >= 2));

      if (!isSingle && ["datasource", "variable", "serial", "date", "time", "autocomplete"].includes(this._popoverType)) {
        this.closeFieldPopover();
      }
    },

    _updateFloatingBadge: function () {
      this._updateFloatingToolbarState();
    },

    _getAllDatasourceColumns: function () {
      const cols = [];
      const sheetNames = (editor.excelData && editor.state.excelData.sheetNames) || [];
      const multi = sheetNames.length > 1;
      sheetNames.forEach((sheet) => {
        const headers = (editor.state.excelData.allHeaders && editor.state.excelData.allHeaders[sheet]) || [];
        headers.forEach((h) => {
          const val = multi ? `${sheet}:${h}` : h;
          cols.push({ label: val, field: h, token: `{{数据:${val}}}` });
        });
      });
      return cols;
    },

    _checkAutocompleteTrigger: function (ta) {
      const pos = ta.selectionStart;
      const before = ta.value.slice(0, pos);
      const idx = before.lastIndexOf("{{");
      if (idx === -1 || before.indexOf("}}", idx) !== -1) {
        this._autocompleteTriggerPos = -1;
        if (this._popoverType === "autocomplete") this.closeFieldPopover();
        return;
      }
      const query = before.slice(idx + 2).trim().toLowerCase();
      this._autocompleteTriggerPos = idx;
      this._renderAutocompletePopover(query, ta);
    },

    _renderAutocompletePopover: function (query, anchorEl) {
      const pop = document.getElementById("table-token-popover");
      if (!pop) return;
      const items = [];
      this._getAllDatasourceColumns().forEach((col) => {
        items.push({ tag: "数据", color: "text-emerald-600 bg-emerald-50", label: col.label, token: col.token });
      });
      (editor.variables.getAll() || []).forEach((v) => {
        items.push({ tag: "变量", color: "text-violet-600 bg-violet-50", label: v.name, token: `{{变量:${v.name}}}` });
      });
      items.push({ tag: "序列", color: "text-amber-600 bg-amber-50", label: "序列号 (001 递增)", token: "{{序列:001}}" });
      items.push({ tag: "日期", color: "text-blue-600 bg-blue-50", label: "当前日期 (YYYY-MM-DD)", token: "{{日期:YYYY-MM-DD}}" });
      items.push({ tag: "时间", color: "text-cyan-600 bg-cyan-50", label: "当前时间 (HH:mm:ss)", token: "{{时间:HH:mm:ss}}" });

      const filtered = query
        ? items.filter((it) => it.label.toLowerCase().includes(query) || it.tag.includes(query) || it.token.toLowerCase().includes(query))
        : items;

      if (filtered.length === 0) {
        this.closeFieldPopover();
        return;
      }

      this._popoverType = "autocomplete";
      pop.innerHTML =
        `<div class="text-[11px] text-slate-400 px-2 py-1 border-b border-slate-100 mb-1">选择动态字段 (Enter 插入)</div>` +
        filtered
          .map(
            (it, idx) =>
              `<button type="button" class="ttp-item ${idx === 0 ?"active" : ""}" data-token="${it.token.replace(/"/g, "&quot;")}" onclick="editor.table.insertToken(this.dataset.token, true)">
                <span class="truncate">${it.label}</span>
                <span class="text-[11px] px-1.5 py-0.5 rounded-md shrink-0 ${it.color}">${it.tag}</span>
              </button>`,
          )
          .join("");

      this._positionPopoverAt(anchorEl, true);
    },

    openFieldPopover: function (kind, anchorBtn) {
      const pop = document.getElementById("table-token-popover");
      if (!pop) return;
      if (this._popoverType === kind && !pop.classList.contains("hidden")) {
        this.closeFieldPopover();
        return;
      }
      this._popoverType = kind;
      this._autocompleteTriggerPos = -1;

      let html = "";
      if (kind === "datasource") {
        const cols = this._getAllDatasourceColumns();
        if (cols.length === 0) {
          html = `
            <div class="p-2 text-xs text-slate-500 space-y-2">
              <div>尚未导入 Excel 数据源</div>
              <button type="button" onclick="editor.table.closeFieldPopover(); editor.dom.modals.datasource.open();"
                class="w-full py-1.5 px-2 bg-blue-600 text-white rounded-md text-xs font-medium hover:bg-blue-700 cursor-pointer">
                去导入 Excel 数据源
              </button>
            </div>`;
        } else {
          html += `<div class="text-[11px] text-slate-400 px-2 py-1 border-b border-slate-100 mb-1 flex items-center justify-between">
            <span>点击插入 Excel 字段</span>
            <span class="text-emerald-600">${cols.length} 列</span>
          </div>`;
          cols.forEach((c) => {
            html += `<button type="button" class="ttp-item" data-token="${c.token.replace(/"/g, "&quot;")}" onclick="editor.table.insertToken(this.dataset.token)">
              <span class="truncate font-medium">${c.label}</span>
              <span class="text-[11px] text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded-md shrink-0">字段</span>
            </button>`;
          });
          html += `<div class="border-t border-slate-100 mt-1 pt-1">
            <button type="button" class="ttp-item text-blue-600 font-medium" onclick="editor.table.batchBindDatasourceRow()">
              <span><i class="ri-magic-line mr-1"></i>一键填充表头 + 动态行</span>
            </button>
          </div>`;
        }
      } else if (kind === "variable") {
        const vars = editor.variables.getAll() || [];
        if (vars.length === 0) {
          html = `
            <div class="p-2 text-xs text-slate-500 space-y-2">
              <div>尚未添加全局变量</div>
              <button type="button" onclick="editor.table.closeFieldPopover(); editor.dom.modals.variables.open();"
                class="w-full py-1.5 px-2 bg-violet-600 text-white rounded-md text-xs font-medium hover:bg-violet-700 cursor-pointer">
                去添加全局变量
              </button>
            </div>`;
        } else {
          html += `<div class="text-[11px] text-slate-400 px-2 py-1 border-b border-slate-100 mb-1">点击插入全局变量</div>`;
          vars.forEach((v) => {
            const tok = `{{变量:${v.name}}}`;
            const defVal = editor.variables.getDefaultValue ? editor.variables.getDefaultValue(v) : (v.value || "");
            html += `<button type="button" class="ttp-item" data-token="${tok.replace(/"/g, "&quot;")}" onclick="editor.table.insertToken(this.dataset.token)">
              <span class="truncate font-medium">${v.name}</span>
              <span class="text-[11px] text-slate-400 truncate max-w-[90px]">${defVal}</span>
            </button>`;
          });
        }
      } else if (kind === "serial") {
        const presets = [
          { label: "001 递增 (步长1)", token: "{{序列:001}}" },
          { label: "0001 递增 (4位)", token: "{{序列:0001}}" },
          { label: "1 递增 (无补零)", token: "{{序列:1}}" },
          { label: "001 每2张递增", token: "{{序列:001|重复=2}}" },
          { label: "100 递减", token: "{{序列:100|递减}}" },
        ];
        html += `<div class="text-[11px] text-slate-400 px-2 py-1 border-b border-slate-100 mb-1">选择序列号模板 (可在右侧微调)</div>`;
        presets.forEach((p) => {
          html += `<button type="button" class="ttp-item" data-token="${p.token}" onclick="editor.table.insertToken(this.dataset.token)">
            <span>${p.label}</span>
            <span class="text-[11px] text-amber-600 font-mono">${p.token}</span>
          </button>`;
        });
      } else if (kind === "date") {
        const presets = ["YYYY-MM-DD", "YYYY/MM/DD", "YYYYMMDD", "YYYY年MM月DD日", "YYMMDD", "MM-DD"];
        html += `<div class="text-[11px] text-slate-400 px-2 py-1 border-b border-slate-100 mb-1">选择日期格式</div>`;
        presets.forEach((fmt) => {
          const tok = `{{日期:${fmt}}}`;
          html += `<button type="button" class="ttp-item" data-token="${tok}" onclick="editor.table.insertToken(this.dataset.token)">
            <span class="font-medium">${dayjs().format(fmt)}</span>
            <span class="text-[11px] text-blue-600 font-mono">${fmt}</span>
          </button>`;
        });
      } else if (kind === "time") {
        const presets = ["HH:mm:ss", "HH:mm", "HHmmss"];
        html += `<div class="text-[11px] text-slate-400 px-2 py-1 border-b border-slate-100 mb-1">选择时间格式</div>`;
        presets.forEach((fmt) => {
          const tok = `{{时间:${fmt}}}`;
          html += `<button type="button" class="ttp-item" data-token="${tok}" onclick="editor.table.insertToken(this.dataset.token)">
            <span class="font-medium">${dayjs().format(fmt)}</span>
            <span class="text-[11px] text-cyan-600 font-mono">${fmt}</span>
          </button>`;
        });
      }

      pop.innerHTML = html;
      this._positionPopoverAt(anchorBtn, false);
    },

    _positionPopoverAt: function (anchorEl, belowAnchor) {
      const pop = document.getElementById("table-token-popover");
      const ws = editor.dom.workspaceContainer;
      if (!pop || !ws || !anchorEl) return;
      pop.classList.remove("hidden");
      const aRect = anchorEl.getBoundingClientRect();
      const wsRect = ws.getBoundingClientRect();
      const popW = pop.offsetWidth || 220;
      const popH = pop.offsetHeight || 160;
      let left = aRect.left - wsRect.left;
      let top = aRect.bottom - wsRect.top + 6;
      if (left + popW > wsRect.width - 10) left = wsRect.width - popW - 10;
      if (left < 10) left = 10;
      if (top + popH > wsRect.height - 10 && !belowAnchor) {
        top = aRect.top - wsRect.top - popH - 6;
      }
      pop.style.left = `${left}px`;
      pop.style.top = `${Math.max(10, top)}px`;
    },

    closeFieldPopover: function () {
      const pop = document.getElementById("table-token-popover");
      if (pop) pop.classList.add("hidden");
      this._popoverType = null;
      this._splitAxis = null;
      this._autocompleteTriggerPos = -1;
    },

    openSplitPopover: function (axis, anchorBtn) {
      this._bindInlineEditorEvents();
      if (!this.isEditing || !this.activeTableData || !this.activeTableData.selectedCells.length) {
        toast.warning("请先双击进入表格编辑并选中要拆分的单元格");
        return;
      }
      const pop = document.getElementById("table-token-popover");
      if (!pop) return;
      const popKey = `split_${axis}`;
      if (this._popoverType === popKey && !pop.classList.contains("hidden")) {
        this.closeFieldPopover();
        return;
      }
      this.closeCellEditor(true);
      this._popoverType = popKey;
      this._splitAxis = axis;
      this._autocompleteTriggerPos = -1;

      const isCol = axis === "col";
      const firstCell = this.activeTableData.selectedCells[0];
      const curSpan = isCol ? (firstCell.colspan || 1) : (firstCell.rowspan || 1);
      const defaultCount = Math.max(2, Math.min(20, curSpan > 1 ? curSpan : 2));
      const titleText = isCol ? "横向拆分（拆分为多列）" : "竖向拆分（拆分为多行）";
      const unitText = isCol ? "列" : "行";

      pop.innerHTML = `
        <div class="p-1.5 space-y-2 w-[204px]">
          <div class="text-[11px] font-medium text-slate-600">${titleText}</div>
          <div class="flex items-center gap-1.5">
            <span class="text-xs text-slate-500 shrink-0">数量</span>
            <input id="table-split-count-input" type="number" min="2" max="20" step="1" value="${defaultCount}"
              onkeydown="if(event.key==='Enter'){event.preventDefault();editor.table.confirmSplitPopover();}else if(event.key==='Escape'){event.preventDefault();editor.table.closeFieldPopover();}"
              class="flex-1 min-w-0 border border-slate-200 rounded-md px-2 py-1 text-xs text-center text-slate-700 outline-none focus:border-blue-500 bg-white" />
            <span class="text-xs text-slate-400 shrink-0">${unitText}</span>
          </div>
          <div class="flex items-center justify-between gap-1 pt-0.5">
            <div class="flex items-center gap-1">
              ${[2, 3, 4]
                .map(
                  (n) =>
                    `<button type="button" onclick="document.getElementById('table-split-count-input').value='${n}';editor.table.confirmSplitPopover();"
                      class="px-2 py-0.5 text-[11px] rounded-md border border-slate-200 text-slate-600 hover:bg-blue-50 hover:text-blue-600 hover:border-blue-200 transition-colors cursor-pointer">${n}${unitText}</button>`,
                )
                .join("")}
            </div>
            <button type="button" onclick="editor.table.confirmSplitPopover()"
              class="px-2.5 py-1 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 transition-colors cursor-pointer shrink-0">确定</button>
          </div>
        </div>
      `;

      this._positionPopoverAt(anchorBtn, false);
      requestAnimationFrame(() => {
        const inp = document.getElementById("table-split-count-input");
        if (inp) {
          inp.focus({ preventScroll: true });
          inp.select();
        }
      });
    },

    confirmSplitPopover: function () {
      const axis = this._splitAxis || "col";
      const inp = document.getElementById("table-split-count-input");
      const rawVal = inp ? parseInt(inp.value, 10) : 2;
      if (!Number.isFinite(rawVal) || rawVal < 2) {
        toast.warning("拆分数量至少为 2");
        return;
      }
      if (rawVal > 20) {
        toast.warning("单次拆分数量最多为 20");
        return;
      }
      this.closeFieldPopover();
      this.splitSelectedCells(axis, rawVal);
    },

    _splitSingleCellAxis: function (td, cell, isCol, count) {
      if (!td || !cell || cell.hidden || count < 2) return null;
      const origSpan = isCol ? cell.colspan : cell.rowspan;
      const trackSizes = isCol ? td.colWidths : td.rowHeights;
      const startTrack = isCol ? cell.c : cell.r;
      const endTrack = startTrack + origSpan;

      const buildBounds = (sizes) => {
        const b = [0];
        for (let i = 0; i < sizes.length; i++) b.push(b[i] + sizes[i]);
        return b;
      };
      const bounds = buildBounds(trackSizes);
      const cellStartPos = bounds[startTrack];
      const cellEndPos = bounds[endTrack];
      const cellTotalSize = cellEndPos - cellStartPos;
      if (cellTotalSize / count < 4) {
        return false;
      }

      const ensureBoundaryAt = (pos) => {
        const curSizes = isCol ? td.colWidths : td.rowHeights;
        const curBounds = buildBounds(curSizes);
        for (let b = 1; b < curSizes.length; b++) {
          if (Math.abs(curBounds[b] - pos) <= 0.5) return b;
        }
        let splitIdx = -1;
        for (let k = 0; k < curSizes.length; k++) {
          if (pos > curBounds[k] && pos < curBounds[k + 1]) {
            splitIdx = k;
            break;
          }
        }
        if (splitIdx < 0) return -1;

        const leftPart = pos - curBounds[splitIdx];
        const rightPart = curSizes[splitIdx] - leftPart;
        curSizes.splice(splitIdx, 1, leftPart, rightPart);
        if (isCol) td.cols = curSizes.length;
        else td.rows = curSizes.length;

        const masters = [];
        const oldRows = isCol ? td.rows : td.rows - 1;
        const oldCols = isCol ? td.cols - 1 : td.cols;
        for (let r = 0; r < oldRows; r++) {
          for (let c = 0; c < oldCols; c++) {
            const m = td.data[r] && td.data[r][c];
            if (!m || m.hidden) continue;
            if (isCol) {
              if (m.c <= splitIdx && m.c + m.colspan > splitIdx) {
                m.colspan += 1;
              } else if (m.c > splitIdx) {
                m.c += 1;
              }
            } else {
              if (m.r <= splitIdx && m.r + m.rowspan > splitIdx) {
                m.rowspan += 1;
              } else if (m.r > splitIdx) {
                m.r += 1;
              }
            }
            masters.push(m);
          }
        }

        const nextData = [];
        for (let r = 0; r < td.rows; r++) {
          const row = [];
          for (let c = 0; c < td.cols; c++) {
            row.push(Object.assign(this._makeCell(r, c), { hidden: true }));
          }
          nextData.push(row);
        }
        masters.forEach((m) => {
          nextData[m.r][m.c] = m;
          for (let dr = 0; dr < m.rowspan; dr++) {
            for (let dc = 0; dc < m.colspan; dc++) {
              if (dr === 0 && dc === 0) continue;
              nextData[m.r + dr][m.c + dc] = Object.assign(this._makeCell(m.r + dr, m.c + dc), { hidden: true });
            }
          }
        });
        td.data = nextData;
        return splitIdx + 1;
      };

      let cutBoundaries = [];
      if (origSpan === count) {
        for (let k = 0; k <= count; k++) {
          cutBoundaries.push(startTrack + k);
        }
      } else {
        for (let k = 1; k < count; k++) {
          const targetPos = cellStartPos + (cellTotalSize * k) / count;
          ensureBoundaryAt(targetPos);
        }
        const updatedStart = isCol ? cell.c : cell.r;
        const updatedEnd = updatedStart + (isCol ? cell.colspan : cell.rowspan);
        const updatedBounds = buildBounds(isCol ? td.colWidths : td.rowHeights);
        cutBoundaries = [updatedStart];
        for (let k = 1; k < count; k++) {
          const targetPos = cellStartPos + (cellTotalSize * k) / count;
          const prevB = cutBoundaries[cutBoundaries.length - 1];
          const maxAllowedB = updatedEnd - (count - k);
          let bestB = prevB + 1;
          let bestDiff = Infinity;
          for (let b = prevB + 1; b <= maxAllowedB; b++) {
            const diff = Math.abs(updatedBounds[b] - targetPos);
            if (diff < bestDiff) {
              bestDiff = diff;
              bestB = b;
            }
          }
          cutBoundaries.push(bestB);
        }
        cutBoundaries.push(updatedEnd);
      }

      const createdCells = [];
      const fixedR = cell.r;
      const fixedC = cell.c;
      const fixedRowspan = cell.rowspan;
      const fixedColspan = cell.colspan;

      for (let k = 0; k < count; k++) {
        const segStart = cutBoundaries[k];
        const segEnd = cutBoundaries[k + 1];
        const segSpan = Math.max(1, segEnd - segStart);
        const subR = isCol ? fixedR : segStart;
        const subC = isCol ? segStart : fixedC;
        const subRowspan = isCol ? fixedRowspan : segSpan;
        const subColspan = isCol ? segSpan : fixedColspan;

        let subCell;
        if (k === 0) {
          subCell = cell;
          subCell.r = subR;
          subCell.c = subC;
          subCell.rowspan = subRowspan;
          subCell.colspan = subColspan;
          subCell.hidden = false;
        } else {
          subCell = this._makeCell(subR, subC, cell);
          subCell.lineHeight = cell.lineHeight || 1.2;
          subCell.charSpacing = cell.charSpacing || 0;
          subCell.underline = !!cell.underline;
          subCell.linethrough = !!cell.linethrough;
          subCell.rowspan = subRowspan;
          subCell.colspan = subColspan;
          subCell.hidden = false;
        }

        td.data[subR][subC] = subCell;
        for (let dr = 0; dr < subCell.rowspan; dr++) {
          for (let dc = 0; dc < subCell.colspan; dc++) {
            if (dr === 0 && dc === 0) continue;
            td.data[subR + dr][subC + dc] = Object.assign(this._makeCell(subR + dr, subC + dc, cell), { hidden: true });
          }
        }
        createdCells.push(subCell);
      }

      return createdCells;
    },

    splitSelectedCells: function (axis, count) {
      if (!this.isEditing || !this.activeTableData || !this.activeTableData.selectedCells.length) return;
      this.closeFieldPopover();
      this.closeCellEditor(true);
      const td = this.activeTableData;
      const isCol = axis !== "row";
      const n = Math.max(2, Math.min(20, parseInt(count, 10) || 2));

      const targets = td.selectedCells.filter((c) => c && !c.hidden);
      if (targets.length === 0) return;

      const allCreated = [];
      let tooSmall = false;
      for (let i = 0; i < targets.length; i++) {
        const res = this._splitSingleCellAxis(td, targets[i], isCol, n);
        if (res === false) {
          tooSmall = true;
        } else if (Array.isArray(res)) {
          res.forEach((sc) => allCreated.push(sc));
        }
      }

      if (allCreated.length === 0) {
        if (tooSmall) toast.warning("单元格尺寸过小，无法继续拆分为这么多份");
        return;
      }

      this._compactRedundantTracks(td);
      this._repairSpans(td);
      this.renderEditMode();
      this._applySelectedCells(allCreated);
      if (editor.history && !editor.history.isProcessing) editor.history.saveState();
    },

    insertToken: function (tokenStr, fromAutocomplete = false) {
      if (!this.isEditing || !this.activeTableData || !tokenStr) return;
      const td = this.activeTableData;
      const ta = document.getElementById("table-inline-editor");

      // If inline editor is open on a cell, insert right at the caret
      if (this.editingCell && ta && !ta.classList.contains("hidden")) {
        const start = fromAutocomplete && this._autocompleteTriggerPos >= 0 ? this._autocompleteTriggerPos : ta.selectionStart;
        const end = ta.selectionEnd;
        const before = ta.value.slice(0, start);
        const after = ta.value.slice(end);
        ta.value = before + tokenStr + after;
        const newPos = before.length + tokenStr.length;
        ta.focus({ preventScroll: true });
        ta.setSelectionRange(newPos, newPos);
        this._applyInlineValueToCell(this.editingCell, ta.value, true);
        this._updateInlinePreview();
        this._autoResizeInlineEditor(ta);
        this.closeFieldPopover();
        return;
      }

      // Otherwise, apply directly to selected cell(s) and open editor if single cell
      const targets = td.selectedCells && td.selectedCells.length > 0 ? td.selectedCells : [td.data[0][0]];
      targets.forEach((cell) => {
        const prevTpl = this.segmentsToTemplate(cell.smartConfig?.segments || []);
        const nextTpl = prevTpl ? prevTpl + tokenStr : tokenStr;
        this._applyInlineValueToCell(cell, nextTpl, false);
      });
      this.closeFieldPopover();
      this._updateFloatingBadge();
      if (editor.history && !editor.history.isProcessing) editor.history.saveState();
      if (targets.length === 1) {
        this.openCellEditor(targets[0], null, false);
      }
    },

    batchBindDatasourceRow: function () {
      if (!this.isEditing || !this.activeTableData) return;
      const cols = this._getAllDatasourceColumns();
      if (cols.length === 0) return toast.warning("请先导入 Excel 数据源");
      this.closeCellEditor(false);
      this.closeFieldPopover();

      const td = this.activeTableData;
      const anchor = (td.selectedCells && td.selectedCells[0]) || td.data[0][0];
      const startR = anchor.r;
      const startC = anchor.c;
      const maxFill = Math.min(cols.length, td.cols - startC);

      for (let i = 0; i < maxFill; i++) {
        const headerCell = this._resolveMasterCell(td, startR, startC + i);
        if (headerCell) {
          headerCell.smartConfig = { segments: [{ type: "fixed", value: cols[i].field }] };
          headerCell.fontWeight = "bold";
          this._resolveCellDisplayText(headerCell);
        }
        if (startR + 1 < td.rows) {
          const valueCell = this._resolveMasterCell(td, startR + 1, startC + i);
          if (valueCell && valueCell !== headerCell) {
            valueCell.smartConfig = { segments: [{ type: "datasource", value: cols[i].label }] };
            this._resolveCellDisplayText(valueCell);
          }
        }
      }

      this.renderEditMode();
      this.updateSelection(anchor, anchor);
      if (editor.history && !editor.history.isProcessing) editor.history.saveState();
      toast.success(`已自动绑定 ${maxFill} 列 Excel 表头与动态数据行`);
    },

    enterEditMode: function (groupObj, domEvent = null, autoOpenFirst = false) {
      if (!groupObj || !groupObj.tableData) return;
      if (this.isEditing) {
        this.exitEditMode();
      }
      const wasProcessing = editor.history.isProcessing;
      editor.history.isProcessing = true;
      this.isEditing = true;
      editor.canvas.selection = false;
      this.activeTableData = groupObj.tableData;
      this.activeTableData.left = groupObj.left;
      this.activeTableData.top = groupObj.top;
      this.activeTableData.angle = groupObj.angle || 0;

      // Compute exact clicked cell coordinates before removing the group (supports rotated tables)
      let clickPoint = null;
      if (domEvent) {
        const p = editor.canvas.getPointer(domEvent);
        const ang = ((groupObj.angle || 0) * Math.PI) / 180;
        if (ang) {
          const dx = p.x - groupObj.left;
          const dy = p.y - groupObj.top;
          const cos = Math.cos(-ang);
          const sin = Math.sin(-ang);
          clickPoint = {
            x: groupObj.left + dx * cos - dy * sin,
            y: groupObj.top + dx * sin + dy * cos,
          };
        } else {
          clickPoint = p;
        }
      }

      // Normalize every cell's smartConfig and resolve current preview values
      for (let r = 0; r < this.activeTableData.rows; r++) {
        for (let c = 0; c < this.activeTableData.cols; c++) {
          const cell = this.activeTableData.data[r][c];
          this._ensureCellSmartConfig(cell);
          if (!cell.hidden) this._resolveCellDisplayText(cell);
        }
      }

      editor.canvas.remove(groupObj);

      if (!this.selectionRect) {
        this.selectionRect = new fabric.Rect({
          fill: "transparent",
          stroke: "#2563eb",
          strokeWidth: 1.5,
          visible: false,
          selectable: false,
          evented: false,
        });
        editor.canvas.add(this.selectionRect);
      }

      this.renderEditMode();
      if (!wasProcessing) editor.history.isProcessing = false;

      // Immediately select & open inline editor on the exact double-clicked cell!
      let targetCell = null;
      if (clickPoint) {
        targetCell = this._getCellAt(clickPoint.x, clickPoint.y);
      }
      if (!targetCell) {
        targetCell = this._resolveMasterCell(this.activeTableData, 0, 0);
      }
      if (targetCell) {
        this.updateSelection(targetCell, targetCell);
        if (domEvent || autoOpenFirst) {
          this.openCellEditor(targetCell, null, false);
        }
      }
      this.repositionOverlay();
    },

    renderEditMode: function () {
      const wasProcessing = editor.history.isProcessing;
      editor.history.isProcessing = true;
      const td = this.activeTableData;
      editor.canvas.getObjects().forEach((o) => {
        if (o.isTableCell) editor.canvas.remove(o);
      });

      this.selectionRect.visible = false;
      const totalW = td.colWidths.reduce((a, b) => a + b, 0);
      const totalH = td.rowHeights.reduce((a, b) => a + b, 0);

      let currentY = td.top;
      for (let r = 0; r < td.rows; r++) {
        let currentX = td.left;
        for (let c = 0; c < td.cols; c++) {
          const cell = td.data[r][c];
          if (!cell.hidden) {
            let w = 0,
              h = 0;
            for (let i = 0; i < cell.colspan; i++) w += td.colWidths[c + i];
            for (let i = 0; i < cell.rowspan; i++) h += td.rowHeights[r + i];

            const effFill =
              cell.fill && cell.fill !== "transparent"
                ? cell.fill
                : !cell.textInverted && cell.textBg && cell.textBg !== "transparent"
                  ? cell.textBg
                  : "rgba(255,255,255,0.01)";
            const sw = Math.max(0.8, cell.strokeWidth || 0.8);
            const rect = new fabric.Rect({
              left: currentX,
              top: currentY,
              width: w,
              height: h,
              fill: effFill,
              stroke: cell.stroke && cell.stroke !== "transparent" ? cell.stroke : "#cbd5e1",
              strokeWidth: sw,
              selectable: false,
              evented: false,
              isTableCell: true,
            });
            const text = this._buildCellTextObject(cell, currentX + sw / 2, currentY + sw / 2, w, h, {
              selectable: false,
              evented: false,
              isTableCell: true,
              opacity: this.editingCell === cell ? 0 : 1,
            });

            editor.canvas.add(rect);
            editor.canvas.add(text);
            cell.rectObj = rect;
            cell.textObj = text;
            cell.badgeObj = null;

            const badgeColor = this._getDynamicBadgeColor(cell);
            if (badgeColor) {
              const tri = new fabric.Triangle({
                width: 9,
                height: 9,
                fill: badgeColor,
                left: currentX + w,
                top: currentY,
                angle: 45,
                originX: "center",
                originY: "center",
                selectable: false,
                evented: false,
                isTableCell: true,
              });
              cell.badgeObj = tri;
              editor.canvas.add(tri);
            }
          }
          currentX += td.colWidths[c];
        }
        currentY += td.rowHeights[r];
      }

      this._tableOutline = null;

      if (this.resizing && typeof this.resizing.snappedPos === "number") {
        const isColSnap = this.resizing.type === "col";
        const sp = this.resizing.snappedPos;
        const zoom = Math.max(0.5, editor.canvas.getZoom() || 1);
        const snapLine = new fabric.Line(
          isColSnap
            ? [td.left + sp, td.top - 4, td.left + sp, td.top + totalH + 4]
            : [td.left - 4, td.top + sp, td.left + totalW + 4, td.top + sp],
          {
            stroke: "#2563eb",
            strokeWidth: 1.5 / zoom,
            strokeDashArray: [4, 3],
            selectable: false,
            evented: false,
            isTableCell: true,
          },
        );
        editor.canvas.add(snapLine);
      }

      editor.canvas.bringToFront(this.selectionRect);
      editor.canvas.requestRenderAll();
      if (!wasProcessing) editor.history.isProcessing = false;
      this.repositionOverlay();
    },

    exitEditMode: function () {
      if (!this.isEditing || !this.activeTableData) return;
      this.closeFieldPopover();
      this.closeCellEditor(false);
      this._hoveringInnerBorder = false;
      this._updateResizeHint(false);

      const bar = document.getElementById("table-floating-bar");
      if (bar) bar.classList.add("hidden");

      const wasProcessing = editor.history.isProcessing;
      editor.history.isProcessing = true;
      const td = this.activeTableData;

      if (editor.state.toolMode !== "hand") {
        editor.canvas.selection = true;
      }

      editor.canvas.getObjects().forEach((o) => {
        if (o.isTableCell) editor.canvas.remove(o);
      });
      if (this.selectionRect) this.selectionRect.visible = false;
      editor.canvas.defaultCursor = "default";

      this.isEditing = false;
      this.activeTableData = null;
      this.editingCell = null;
      this._tableOutline = null;
      editor.state._mockActiveTableObj = null;

      // Clean transient Fabric references before grouping
      for (let r = 0; r < td.rows; r++) {
        for (let c = 0; c < td.cols; c++) {
          delete td.data[r][c].rectObj;
          delete td.data[r][c].textObj;
          delete td.data[r][c].badgeObj;
        }
      }

      const group = this.renderGroupMode(td);
      editor.canvas.setActiveObject(group);
      editor.ui.renderElementProps(group);
      editor.canvas.requestRenderAll();

      if (!wasProcessing) {
        editor.history.isProcessing = false;
        editor.history.saveState();
      }
    },

    _getCellAt: function (x, y) {
      const td = this.activeTableData;
      if (!td) return null;
      const tw = td.colWidths.reduce((a, b) => a + b, 0);
      const th = td.rowHeights.reduce((a, b) => a + b, 0);
      if (x < td.left || x > td.left + tw || y < td.top || y > td.top + th) return null;
      let relX = x - td.left,
        relY = y - td.top;
      let c = -1,
        r = -1,
        aw = 0,
        ah = 0;
      for (let i = 0; i < td.cols; i++) {
        if (relX >= aw && relX <= aw + td.colWidths[i]) {
          c = i;
          break;
        }
        aw += td.colWidths[i];
      }
      for (let i = 0; i < td.rows; i++) {
        if (relY >= ah && relY <= ah + td.rowHeights[i]) {
          r = i;
          break;
        }
        ah += td.rowHeights[i];
      }
      if (r === -1 || c === -1) return null;
      return this._resolveMasterCell(td, r, c);
    },

    _getRowAtY: function (td, y) {
      let ah = td.top;
      for (let i = 0; i < td.rows; i++) {
        if (y >= ah && y <= ah + td.rowHeights[i]) return i;
        ah += td.rowHeights[i];
      }
      return y < td.top ? 0 : td.rows - 1;
    },

    _getColAtX: function (td, x) {
      let aw = td.left;
      for (let i = 0; i < td.cols; i++) {
        if (x >= aw && x <= aw + td.colWidths[i]) return i;
        aw += td.colWidths[i];
      }
      return x < td.left ? 0 : td.cols - 1;
    },

    _getResizeAt: function (x, y) {
      const td = this.activeTableData;
      if (!td) return null;
      let cx = td.left,
        cy = td.top;
      const zoom = editor.canvas.getZoom() || 1;
      const t = Math.max(4, 6 / zoom);
      const tw = td.colWidths.reduce((a, b) => a + b, 0);
      const th = td.rowHeights.reduce((a, b) => a + b, 0);
      const rowAtY = this._getRowAtY(td, y);
      const colAtX = this._getColAtX(td, x);

      for (let c = 0; c < td.cols; c++) {
        cx += td.colWidths[c];
        if (Math.abs(x - cx) < t && y >= td.top - t && y <= td.top + th + t) {
          const isOuter = c === td.cols - 1;
          if (!isOuter) {
            const leftCell = this._resolveMasterCell(td, rowAtY, c);
            const rightCell = this._resolveMasterCell(td, rowAtY, c + 1);
            if (leftCell && rightCell && leftCell === rightCell) continue;
          }
          return {
            type: "col",
            i: c,
            start: x,
            size: td.colWidths[c],
            nextSize: isOuter ? 0 : td.colWidths[c + 1],
            isOuter,
            hitRow: rowAtY,
            hitCol: colAtX,
          };
        }
      }
      for (let r = 0; r < td.rows; r++) {
        cy += td.rowHeights[r];
        if (Math.abs(y - cy) < t && x >= td.left - t && x <= td.left + tw + t) {
          const isOuter = r === td.rows - 1;
          if (!isOuter) {
            const topCell = this._resolveMasterCell(td, r, colAtX);
            const botCell = this._resolveMasterCell(td, r + 1, colAtX);
            if (topCell && botCell && topCell === botCell) continue;
          }
          return {
            type: "row",
            i: r,
            start: y,
            size: td.rowHeights[r],
            nextSize: isOuter ? 0 : td.rowHeights[r + 1],
            isOuter,
            hitRow: rowAtY,
            hitCol: colAtX,
          };
        }
      }
      return null;
    },

    _cloneTableGeometry: function (td) {
      return {
        rows: td.rows,
        cols: td.cols,
        colWidths: td.colWidths.slice(),
        rowHeights: td.rowHeights.slice(),
        data: td.data.map((row) =>
          row.map((cell) => {
            const copy = Object.assign({}, cell);
            delete copy.rectObj;
            delete copy.textObj;
            delete copy.badgeObj;
            if (copy.smartConfig) {
              copy.smartConfig = JSON.parse(JSON.stringify(copy.smartConfig));
            }
            return copy;
          }),
        ),
      };
    },

    _bindResizeModifierListeners: function () {
      if (this._resizeModifierBound) return;
      this._resizeModifierBound = true;
      const onShiftToggle = (e) => {
        if (e.key !== "Shift" || !this.isEditing || !this.activeTableData) return;
        if (this.resizing && !this.resizing.isOuter) {
          const useConnected = !!e.shiftKey;
          if (this.resizing.useConnected !== useConnected) {
            this.resizing.useConnected = useConnected;
            this.resizing.targetSet = useConnected ? this.resizing.connectedTargetSet : this.resizing.localTargetSet;
            if (typeof this.resizing.lastRawDelta === "number") {
              const newSelected = this._applyLocalBorderResize(this.activeTableData, this.resizing, this.resizing.lastRawDelta);
              this.renderEditMode();
              if (newSelected && newSelected.length > 0) {
                this._applySelectedCells(newSelected);
              }
            }
            this._updateResizeHint(true, useConnected);
          }
        } else if (this._hoveringInnerBorder && !this.editingCell) {
          this._updateResizeHint(true, !!e.shiftKey);
        }
      };
      const hideOnLeave = () => {
        if (!this.resizing) {
          this._hoveringInnerBorder = false;
          this._updateResizeHint(false);
        }
      };
      window.addEventListener("keydown", onShiftToggle);
      window.addEventListener("keyup", onShiftToggle);
      window.addEventListener("blur", hideOnLeave);
      if (editor.canvas && editor.canvas.upperCanvasEl) {
        editor.canvas.upperCanvasEl.addEventListener("mouseleave", hideOnLeave);
      }
    },

    _updateResizeHint: function (visible, isConnected = false) {
      const hint = document.getElementById("table-resize-hint");
      if (!hint) return;
      if (!visible || !this.isEditing) {
        hint.classList.add("hidden");
        return;
      }
      hint.innerHTML = isConnected
        ? `<i class="ri-links-line mr-1"></i>已开启联动：同步移动整条相连边线（松开 Shift 切回单格）`
        : `<i class="ri-drag-move-2-line mr-1"></i>按住 <kbd class="px-1 py-0.5 mx-0.5 bg-slate-100 border border-slate-200 rounded text-[10px] font-mono text-slate-700">Shift</kbd> 拖动可同步移动相连整条边线`;
      hint.classList.remove("hidden");
      if (isConnected) {
        hint.classList.remove("bg-white/95", "border-slate-200", "text-slate-600");
        hint.classList.add("bg-blue-50/95", "border-blue-300", "text-blue-700");
      } else {
        hint.classList.remove("bg-blue-50/95", "border-blue-300", "text-blue-700");
        hint.classList.add("bg-white/95", "border-slate-200", "text-slate-600");
      }
      const ws = editor.dom && editor.dom.workspaceContainer;
      const bar = document.getElementById("table-floating-bar");
      if (ws && bar && !bar.classList.contains("hidden")) {
        const barTop = parseFloat(bar.style.top) || 36;
        const barH = bar.offsetHeight || 36;
        const wsH = ws.clientHeight || 400;
        let hintTop = barTop - 30;
        if (hintTop < 32) {
          hintTop = Math.min(wsH - 46, barTop + barH + 6);
        }
        hint.style.top = `${Math.round(hintTop)}px`;
      } else {
        hint.style.top = "36px";
      }
    },

    _computeConnectedBorderTargetIndices: function (snap, isCol, borderIdx, hitRow, hitCol) {
      const targetSet = new Set();
      const totalTracks = isCol ? snap.rows : snap.cols;
      const resolveMaster = (r, c) => this._resolveMasterCell(snap, r, c);
      const hasBorderAt = (pos) => {
        if (pos < 0 || pos >= totalTracks) return false;
        const beforeM = isCol ? resolveMaster(pos, borderIdx) : resolveMaster(borderIdx, pos);
        const afterM = isCol ? resolveMaster(pos, borderIdx + 1) : resolveMaster(borderIdx + 1, pos);
        return !!(beforeM && afterM && beforeM !== afterM);
      };

      const startPos = Math.max(0, Math.min(totalTracks - 1, isCol ? hitRow : hitCol));
      if (!hasBorderAt(startPos)) return targetSet;
      targetSet.add(startPos);

      for (let p = startPos - 1; p >= 0 && hasBorderAt(p); p--) {
        targetSet.add(p);
      }
      for (let p = startPos + 1; p < totalTracks && hasBorderAt(p); p++) {
        targetSet.add(p);
      }

      let changed = true;
      while (changed) {
        changed = false;
        const snapshot = Array.from(targetSet);
        for (let idx = 0; idx < snapshot.length; idx++) {
          const pos = snapshot[idx];
          if (isCol) {
            const leftM = resolveMaster(pos, borderIdx);
            const rightM = resolveMaster(pos, borderIdx + 1);
            [leftM, rightM].forEach((m) => {
              if (!m) return;
              for (let r = m.r; r < m.r + m.rowspan; r++) {
                if (hasBorderAt(r) && !targetSet.has(r)) {
                  targetSet.add(r);
                  changed = true;
                }
              }
            });
          } else {
            const topM = resolveMaster(borderIdx, pos);
            const botM = resolveMaster(borderIdx + 1, pos);
            [topM, botM].forEach((m) => {
              if (!m) return;
              for (let c = m.c; c < m.c + m.colspan; c++) {
                if (hasBorderAt(c) && !targetSet.has(c)) {
                  targetSet.add(c);
                  changed = true;
                }
              }
            });
          }
        }
      }

      return targetSet;
    },

    _computeBorderTargetIndices: function (snap, isCol, borderIdx, selectedCoords, hitRow, hitCol) {
      const targetSet = new Set();
      const resolveMaster = (r, c) => this._resolveMasterCell(snap, r, c);

      // 1. Prefer currently selected cells that touch this internal border
      if (selectedCoords && selectedCoords.length > 0) {
        for (let k = 0; k < selectedCoords.length; k++) {
          const sc = selectedCoords[k];
          const m = resolveMaster(sc.r, sc.c);
          if (!m) continue;
          if (isCol) {
            if (m.c + m.colspan === borderIdx + 1 || m.c === borderIdx + 1) {
              for (let r = m.r; r < m.r + m.rowspan; r++) targetSet.add(r);
            }
          } else {
            if (m.r + m.rowspan === borderIdx + 1 || m.r === borderIdx + 1) {
              for (let c = m.c; c < m.c + m.colspan; c++) targetSet.add(c);
            }
          }
        }
      }

      // 2. If no selected cell touches this border, target only the cell under the cursor
      if (targetSet.size === 0) {
        if (isCol) {
          const m = resolveMaster(hitRow, borderIdx) || resolveMaster(hitRow, borderIdx + 1);
          if (m) {
            for (let r = m.r; r < m.r + m.rowspan; r++) targetSet.add(r);
          } else {
            targetSet.add(hitRow);
          }
        } else {
          const m = resolveMaster(borderIdx, hitCol) || resolveMaster(borderIdx + 1, hitCol);
          if (m) {
            for (let c = m.c; c < m.c + m.colspan; c++) targetSet.add(c);
          } else {
            targetSet.add(hitCol);
          }
        }
      }

      // 3. Close over merged cells on either side of the border that overlap targetSet
      let changed = true;
      while (changed) {
        changed = false;
        const snapshot = Array.from(targetSet);
        for (let idx = 0; idx < snapshot.length; idx++) {
          const pos = snapshot[idx];
          if (isCol) {
            const leftM = resolveMaster(pos, borderIdx);
            const rightM = resolveMaster(pos, borderIdx + 1);
            [leftM, rightM].forEach((m) => {
              if (!m) return;
              for (let r = m.r; r < m.r + m.rowspan; r++) {
                if (!targetSet.has(r)) {
                  targetSet.add(r);
                  changed = true;
                }
              }
            });
          } else {
            const topM = resolveMaster(borderIdx, pos);
            const botM = resolveMaster(borderIdx + 1, pos);
            [topM, botM].forEach((m) => {
              if (!m) return;
              for (let c = m.c; c < m.c + m.colspan; c++) {
                if (!targetSet.has(c)) {
                  targetSet.add(c);
                  changed = true;
                }
              }
            });
          }
        }
      }

      return targetSet;
    },

    _compactRedundantTracks: function (td) {
      if (!td || !Array.isArray(td.data)) return false;
      let changed = false;

      const compactAxis = (isCol) => {
        const count = isCol ? td.cols : td.rows;
        if (count <= 1) return;
        const used = new Array(count + 1).fill(false);
        used[0] = true;
        used[count] = true;
        for (let r = 0; r < td.rows; r++) {
          for (let c = 0; c < td.cols; c++) {
            const cell = td.data[r] && td.data[r][c];
            if (!cell || cell.hidden) continue;
            if (isCol) {
              used[cell.c] = true;
              used[cell.c + cell.colspan] = true;
            } else {
              used[cell.r] = true;
              used[cell.r + cell.rowspan] = true;
            }
          }
        }

        let hasRedundant = false;
        for (let b = 1; b < count; b++) {
          if (!used[b]) {
            hasRedundant = true;
            break;
          }
        }
        if (!hasRedundant) return;
        changed = true;

        const oldSizes = isCol ? td.colWidths : td.rowHeights;
        const mapB = new Array(count + 1).fill(0);
        const newSizes = [];
        let acc = 0;
        let newIdx = 0;
        for (let i = 0; i < count; i++) {
          mapB[i] = newIdx;
          acc += oldSizes[i];
          if (used[i + 1]) {
            newSizes.push(acc);
            acc = 0;
            newIdx++;
          }
        }
        mapB[count] = newIdx;

        const masters = [];
        for (let r = 0; r < td.rows; r++) {
          for (let c = 0; c < td.cols; c++) {
            const cell = td.data[r] && td.data[r][c];
            if (!cell || cell.hidden) continue;
            if (isCol) {
              const ns = mapB[cell.c];
              const ne = mapB[cell.c + cell.colspan];
              cell.c = ns;
              cell.colspan = Math.max(1, ne - ns);
            } else {
              const ns = mapB[cell.r];
              const ne = mapB[cell.r + cell.rowspan];
              cell.r = ns;
              cell.rowspan = Math.max(1, ne - ns);
            }
            masters.push(cell);
          }
        }

        if (isCol) {
          td.cols = newSizes.length;
          td.colWidths = newSizes;
        } else {
          td.rows = newSizes.length;
          td.rowHeights = newSizes;
        }

        const newData = [];
        for (let r = 0; r < td.rows; r++) {
          const row = [];
          for (let c = 0; c < td.cols; c++) {
            row.push(Object.assign(this._makeCell(r, c), { hidden: true }));
          }
          newData.push(row);
        }
        masters.forEach((m) => {
          newData[m.r][m.c] = m;
          for (let dr = 0; dr < m.rowspan; dr++) {
            for (let dc = 0; dc < m.colspan; dc++) {
              if (dr === 0 && dc === 0) continue;
              newData[m.r + dr][m.c + dc] = Object.assign(this._makeCell(m.r + dr, m.c + dc), { hidden: true });
            }
          }
        });
        td.data = newData;
      };

      compactAxis(true);
      compactAxis(false);
      return changed;
    },

    _applyLocalBorderResize: function (td, resizing, rawDelta) {
      const snap = resizing.origSnap;
      const isCol = resizing.type === "col";
      const borderIdx = resizing.i;
      const minSize = 4;
      const targetSet = resizing.targetSet;
      const totalTracks = isCol ? snap.rows : snap.cols;
      resizing.snappedPos = null;

      const restoreBase = () => {
        const cloned = this._cloneTableGeometry(snap);
        td.rows = cloned.rows;
        td.cols = cloned.cols;
        td.colWidths = cloned.colWidths;
        td.rowHeights = cloned.rowHeights;
        td.data = cloned.data;
        const sel = [];
        (resizing.selectedCoords || []).forEach((sc) => {
          const m = this._resolveMasterCell(td, sc.r, sc.c);
          if (m && !sel.includes(m)) sel.push(m);
        });
        return sel;
      };

      // Outer border: resize last track directly
      if (resizing.isOuter) {
        const sel = restoreBase();
        const arr = isCol ? td.colWidths : td.rowHeights;
        arr[borderIdx] = Math.max(minSize, resizing.size + rawDelta);
        return sel;
      }

      // Full-span move (all rows/cols selected): adjust adjacent tracks directly without splitting
      if (targetSet.size >= totalTracks) {
        const sel = restoreBase();
        const arr = isCol ? td.colWidths : td.rowHeights;
        const delta = Math.max(minSize - resizing.size, Math.min(resizing.nextSize - minSize, rawDelta));
        arr[borderIdx] = resizing.size + delta;
        arr[borderIdx + 1] = resizing.nextSize - delta;
        return sel;
      }

      // Local move (only selected cells' border moves): compute safe delta bounds from cell sizes
      const trackSizes = isCol ? snap.colWidths : snap.rowHeights;
      const trackBounds = [0];
      for (let i = 0; i < trackSizes.length; i++) {
        trackBounds.push(trackBounds[i] + trackSizes[i]);
      }
      const origPos = trackBounds[borderIdx + 1];

      const resolveSnapMaster = (r, c) => this._resolveMasterCell(snap, r, c);

      let minDelta = -origPos + minSize;
      let maxDelta = trackBounds[trackBounds.length - 1] - origPos - minSize;
      targetSet.forEach((pos) => {
        const beforeM = isCol ? resolveSnapMaster(pos, borderIdx) : resolveSnapMaster(borderIdx, pos);
        const afterM = isCol ? resolveSnapMaster(pos, borderIdx + 1) : resolveSnapMaster(borderIdx + 1, pos);
        if (beforeM) {
          const start = isCol ? beforeM.c : beforeM.r;
          const span = isCol ? beforeM.colspan : beforeM.rowspan;
          const beforeLen = trackBounds[start + span] - trackBounds[start];
          minDelta = Math.max(minDelta, minSize - beforeLen);
        }
        if (afterM) {
          const start = isCol ? afterM.c : afterM.r;
          const span = isCol ? afterM.colspan : afterM.rowspan;
          const afterLen = trackBounds[start + span] - trackBounds[start];
          maxDelta = Math.min(maxDelta, afterLen - minSize);
        }
      });

      const clampedDelta = Math.max(minDelta, Math.min(maxDelta, rawDelta));
      let targetPos = origPos + clampedDelta;

      // Magnetic snap to any other existing inner border in the table
      const zoom = Math.max(0.2, (editor.canvas && editor.canvas.getZoom()) || 1);
      const snapThreshold = 6 / zoom;
      let snappedBoundaryIdx = -1; // 1..trackSizes.length-1
      let bestDist = snapThreshold + 0.001;
      for (let b = 1; b < trackSizes.length; b++) {
        if (b === borderIdx + 1) continue;
        const dToB = trackBounds[b] - origPos;
        if (dToB < minDelta - 0.01 || dToB > maxDelta + 0.01) continue;
        const dist = Math.abs(targetPos - trackBounds[b]);
        if (dist < bestDist) {
          bestDist = dist;
          snappedBoundaryIdx = b;
        }
      }

      if (snappedBoundaryIdx < 0 && Math.abs(targetPos - origPos) < 1) {
        return restoreBase();
      }

      let newRows = snap.rows;
      let newCols = snap.cols;
      let newColWidths = snap.colWidths.slice();
      let newRowHeights = snap.rowHeights.slice();
      let splitIdx = -1;
      let newEdge = -1;

      if (snappedBoundaryIdx >= 1) {
        // Align directly onto an existing track boundary without splitting
        newEdge = snappedBoundaryIdx;
        resizing.snappedPos = trackBounds[snappedBoundaryIdx];
      } else {
        // Locate which track contains targetPos
        for (let i = 0; i < trackSizes.length; i++) {
          if (targetPos >= trackBounds[i] && targetPos <= trackBounds[i + 1]) {
            splitIdx = i;
            break;
          }
        }
        if (splitIdx < 0) return restoreBase();

        const leftOff = targetPos - trackBounds[splitIdx];
        const rightOff = trackBounds[splitIdx + 1] - targetPos;
        if (leftOff < 2 && splitIdx >= 1 && splitIdx !== borderIdx + 1) {
          newEdge = splitIdx;
          splitIdx = -1;
          resizing.snappedPos = trackBounds[newEdge];
        } else if (rightOff < 2 && splitIdx + 1 < trackSizes.length && splitIdx + 1 !== borderIdx + 1) {
          newEdge = splitIdx + 1;
          splitIdx = -1;
          resizing.snappedPos = trackBounds[newEdge];
        } else if (leftOff < 2 || rightOff < 2) {
          return restoreBase();
        } else {
          if (isCol) {
            newCols = snap.cols + 1;
            newColWidths.splice(splitIdx, 1, leftOff, rightOff);
          } else {
            newRows = snap.rows + 1;
            newRowHeights.splice(splitIdx, 1, leftOff, rightOff);
          }
          newEdge = splitIdx + 1;
        }
      }

      const mapB = (b) => (splitIdx >= 0 && b > splitIdx ? b + 1 : b);

      const newData = [];
      for (let r = 0; r < newRows; r++) {
        const row = [];
        for (let c = 0; c < newCols; c++) {
          row.push(Object.assign(this._makeCell(r, c), { hidden: true }));
        }
        newData.push(row);
      }

      const selectedKeySet = new Set((resizing.selectedCoords || []).map((sc) => `${sc.r},${sc.c}`));
      const newSelected = [];

      for (let r = 0; r < snap.rows; r++) {
        for (let c = 0; c < snap.cols; c++) {
          const orig = snap.data[r][c];
          if (!orig || orig.hidden) continue;

          let nr = orig.r;
          let nc = orig.c;
          let nRowspan = orig.rowspan;
          let nColspan = orig.colspan;

          if (isCol) {
            const inTarget = targetSet.has(orig.r);
            const origStart = orig.c;
            const origEnd = orig.c + orig.colspan;
            let ns = mapB(origStart);
            let ne = mapB(origEnd);
            if (inTarget && origEnd === borderIdx + 1) {
              ne = newEdge;
            } else if (inTarget && origStart === borderIdx + 1) {
              ns = newEdge;
            }
            nc = ns;
            nColspan = Math.max(1, ne - ns);
          } else {
            const inTarget = targetSet.has(orig.c);
            const origStart = orig.r;
            const origEnd = orig.r + orig.rowspan;
            let ns = mapB(origStart);
            let ne = mapB(origEnd);
            if (inTarget && origEnd === borderIdx + 1) {
              ne = newEdge;
            } else if (inTarget && origStart === borderIdx + 1) {
              ns = newEdge;
            }
            nr = ns;
            nRowspan = Math.max(1, ne - ns);
          }

          const cellCopy = Object.assign({}, orig, {
            r: nr,
            c: nc,
            rowspan: nRowspan,
            colspan: nColspan,
            hidden: false,
          });
          delete cellCopy.rectObj;
          delete cellCopy.textObj;
          delete cellCopy.badgeObj;
          if (cellCopy.smartConfig) {
            cellCopy.smartConfig = JSON.parse(JSON.stringify(cellCopy.smartConfig));
          }

          newData[nr][nc] = cellCopy;
          for (let dr = 0; dr < nRowspan; dr++) {
            for (let dc = 0; dc < nColspan; dc++) {
              if (dr === 0 && dc === 0) continue;
              newData[nr + dr][nc + dc] = Object.assign(this._makeCell(nr + dr, nc + dc), { hidden: true });
            }
          }

          if (selectedKeySet.has(`${orig.r},${orig.c}`)) {
            newSelected.push(cellCopy);
          }
        }
      }

      td.rows = newRows;
      td.cols = newCols;
      td.colWidths = newColWidths;
      td.rowHeights = newRowHeights;
      td.data = newData;
      return newSelected;
    },

    handlePointer: function (opt, type) {
      if (!this.isEditing || !this.activeTableData) return;
      const td = this.activeTableData;
      const pointer = editor.canvas.getPointer(opt.e);

      if (type === "dblclick") {
        this._hoveringInnerBorder = false;
        this._updateResizeHint(false);
        const cell = this._getCellAt(pointer.x, pointer.y);
        if (cell) {
          this.openCellEditor(cell, null, false);
        }
        return;
      }

      if (type === "down") {
        const ae = document.activeElement;
        if (ae && ae !== document.body && ae.id !== "table-inline-editor" && typeof ae.blur === "function") {
          ae.blur();
        }
        this.closeFieldPopover();
        this.resizing = this._getResizeAt(pointer.x, pointer.y);
        if (this.resizing) {
          this._bindResizeModifierListeners();
          this.closeCellEditor(true);
          this.isDragging = false;
          this._dragMovedToOtherCell = false;
          const origSnap = this._cloneTableGeometry(td);
          const selectedCoords = (td.selectedCells || []).map((c) => ({ r: c.r, c: c.c }));
          const isCol = this.resizing.type === "col";
          const localTargetSet = this._computeBorderTargetIndices(
            origSnap,
            isCol,
            this.resizing.i,
            selectedCoords,
            this.resizing.hitRow,
            this.resizing.hitCol,
          );
          const connectedTargetSet = this.resizing.isOuter
            ? localTargetSet
            : this._computeConnectedBorderTargetIndices(
                origSnap,
                isCol,
                this.resizing.i,
                this.resizing.hitRow,
                this.resizing.hitCol,
              );
          const useConnected = !this.resizing.isOuter && !!(opt.e && opt.e.shiftKey);
          this.resizing.origSnap = origSnap;
          this.resizing.selectedCoords = selectedCoords;
          this.resizing.localTargetSet = localTargetSet;
          this.resizing.connectedTargetSet = connectedTargetSet;
          this.resizing.useConnected = useConnected;
          this.resizing.lastRawDelta = 0;
          this.resizing.targetSet = useConnected ? connectedTargetSet : localTargetSet;
          this._updateResizeHint(!this.resizing.isOuter, useConnected);
          return;
        }

        const cell = this._getCellAt(pointer.x, pointer.y);
        this._hoveringInnerBorder = false;
        this._updateResizeHint(false);
        if (cell) {
          const ev = opt.e || {};
          const isCtrl = !!(ev.ctrlKey || ev.metaKey);
          const isShift = !!ev.shiftKey;

          if (this.editingCell && this.editingCell === cell && !isCtrl && !isShift) {
            this.isDragging = false;
            return;
          }
          if (this.editingCell && (this.editingCell !== cell || isCtrl || isShift)) {
            this.closeCellEditor(true);
          }
          editor.state.suppressSelectionEvent = true;
          editor.canvas.discardActiveObject();
          editor.state.suppressSelectionEvent = false;

          this._lastClickWasModifier = isCtrl || isShift;
          this._dragMovedToOtherCell = false;

          if (isCtrl) {
            this.isDragging = false;
            const current = (td.selectedCells || []).slice();
            const idx = current.indexOf(cell);
            if (idx >= 0) {
              if (current.length > 1) current.splice(idx, 1);
            } else {
              current.push(cell);
            }
            this.selectionAnchor = cell;
            this.selectionFocus = cell;
            this._applySelectedCells(current);
          } else if (isShift) {
            this.isDragging = false;
            const anchor = this.selectionAnchor || (td.selectedCells && td.selectedCells[0]) || cell;
            this.selectionAnchor = anchor;
            this.selectionFocus = cell;
            this.updateSelection(anchor, cell);
          } else {
            this.isDragging = true;
            this.dragStart = cell;
            this.selectionAnchor = cell;
            this.selectionFocus = cell;
            this.updateSelection(cell, cell);
          }
        } else {
          this.exitEditMode();
        }
      } else if (type === "move") {
        if (this.resizing) {
          const isCol = this.resizing.type === "col";
          const rawDelta = (isCol ? pointer.x : pointer.y) - this.resizing.start;
          const useConnected = !this.resizing.isOuter && !!(opt.e && opt.e.shiftKey);
          this.resizing.useConnected = useConnected;
          this.resizing.lastRawDelta = rawDelta;
          this.resizing.targetSet = useConnected ? this.resizing.connectedTargetSet : this.resizing.localTargetSet;
          this._updateResizeHint(!this.resizing.isOuter, useConnected);
          const newSelected = this._applyLocalBorderResize(td, this.resizing, rawDelta);
          this.renderEditMode();
          if (newSelected && newSelected.length > 0) {
            this._applySelectedCells(newSelected);
          }
        } else if (this.isDragging && !this.editingCell) {
          this._hoveringInnerBorder = false;
          this._updateResizeHint(false);
          const cell = this._getCellAt(pointer.x, pointer.y);
          if (cell) {
            if (cell !== this.dragStart) {
              this._dragMovedToOtherCell = true;
            }
            this.selectionFocus = cell;
            this.updateSelection(this.dragStart, cell);
          }
        } else {
          const res = this._getResizeAt(pointer.x, pointer.y);
          editor.canvas.defaultCursor = res ? (res.type === "col" ? "col-resize" : "row-resize") : "cell";
          const isHoverInner = !!(res && !res.isOuter && !this.editingCell);
          this._hoveringInnerBorder = isHoverInner;
          if (isHoverInner) {
            this._bindResizeModifierListeners();
            this._updateResizeHint(true, !!(opt.e && opt.e.shiftKey));
          } else {
            this._updateResizeHint(false);
          }
        }
      } else if (type === "up") {
        const wasResizing = !!this.resizing;
        const wasDragging = !!this.isDragging;
        const clickedCell = this.dragStart;
        const movedToOther = !!this._dragMovedToOtherCell;
        const wasModifier = !!this._lastClickWasModifier;

        this.isDragging = false;
        this.resizing = null;
        this._dragMovedToOtherCell = false;
        this._lastClickWasModifier = false;
        this._hoveringInnerBorder = false;
        this._updateResizeHint(false);

        if (wasResizing) {
          this._compactRedundantTracks(td);
          this.renderEditMode();
          if (td.selectedCells && td.selectedCells.length > 0) {
            this._applySelectedCells(td.selectedCells);
          }
          if (editor.history && !editor.history.isProcessing) {
            editor.history.saveState();
          }
        }

        // Single-clicking any cell (without Ctrl/Shift) immediately opens direct typing;
        // dragging across 2+ cells or Ctrl/Shift multi-select keeps selection without opening textarea.
        if (wasDragging && !wasResizing && !movedToOther && !wasModifier && clickedCell && this.isEditing) {
          this.openCellEditor(clickedCell, null, false);
        }
      }
    },

    _moveSelectionByStep: function (fromCell, dr, dc, autoOpenEditor = false, extendSelection = false) {
      const td = this.activeTableData;
      if (!td || !fromCell) return;
      let r = fromCell.r;
      let c = fromCell.c;

      if (dc > 0) {
        c += fromCell.colspan;
        if (c >= td.cols) {
          if (extendSelection) return;
          c = 0;
          r += 1;
        }
      } else if (dc < 0) {
        c -= 1;
        if (c < 0) {
          if (extendSelection) return;
          c = td.cols - 1;
          r -= 1;
        }
      } else if (dr > 0) {
        r += fromCell.rowspan;
      } else if (dr < 0) {
        r -= 1;
      }

      if (r < 0 || r >= td.rows || c < 0 || c >= td.cols) return;
      const next = this._resolveMasterCell(td, r, c);
      if (next) {
        if (extendSelection) {
          const anchor = this.selectionAnchor || fromCell;
          this.selectionAnchor = anchor;
          this.selectionFocus = next;
          this.updateSelection(anchor, next);
        } else {
          this.selectionAnchor = next;
          this.selectionFocus = next;
          this.updateSelection(next, next);
          if (autoOpenEditor) this.openCellEditor(next, null, false);
        }
      }
    },

    handleKeyDown: function (e) {
      if (!this.isEditing || !this.activeTableData) return false;
      const td = this.activeTableData;
      const activeCell = this.selectionFocus || (td.selectedCells && td.selectedCells[0]) || this._resolveMasterCell(td, 0, 0);

      if (e.key === "Escape") {
        e.preventDefault();
        this.closeFieldPopover();
        this.exitEditMode();
        return true;
      }
      if (!activeCell) return false;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        const all = [];
        for (let r = 0; r < td.rows; r++) {
          for (let c = 0; c < td.cols; c++) {
            const cell = td.data[r][c];
            if (cell && !cell.hidden) all.push(cell);
          }
        }
        if (all.length > 0) {
          this.selectionAnchor = all[0];
          this.selectionFocus = all[all.length - 1];
          this._applySelectedCells(all);
        }
        return true;
      }

      if (e.key === "Enter" || e.key === "F2") {
        e.preventDefault();
        this.openCellEditor(activeCell, null, e.key === "F2");
        return true;
      }
      if (e.key === "Tab") {
        e.preventDefault();
        this._moveSelectionByStep(activeCell, 0, e.shiftKey ? -1 : 1, true, false);
        return true;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        this._moveSelectionByStep(activeCell, -1, 0, false, !!e.shiftKey);
        return true;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        this._moveSelectionByStep(activeCell, 1, 0, false, !!e.shiftKey);
        return true;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        this._moveSelectionByStep(activeCell, 0, -1, false, !!e.shiftKey);
        return true;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        this._moveSelectionByStep(activeCell, 0, 1, false, !!e.shiftKey);
        return true;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        (td.selectedCells || [activeCell]).forEach((cell) => {
          this._applyInlineValueToCell(cell, "", false);
        });
        if (editor.history && !editor.history.isProcessing) editor.history.saveState();
        return true;
      }
      // Chinese / CJK IME direct start on a selected cell
      if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.isComposing || e.key === "Process" || e.keyCode === 229)) {
        this.openCellEditor(activeCell, null, false);
        return true;
      }
      // Direct typing: any single printable key immediately enters inline cell editing (Excel-like)
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key && e.key.length === 1) {
        e.preventDefault();
        this.openCellEditor(activeCell, e.key, false);
        return true;
      }
      return false;
    },

    _clearExtraSelectionHighlights: function () {
      if (!editor.canvas) return;
      editor.canvas.getObjects().slice().forEach((o) => {
        if (o && o.isTableSelectionHighlight) editor.canvas.remove(o);
      });
    },

    _applySelectedCells: function (cells) {
      const td = this.activeTableData;
      if (!td || !cells || cells.length === 0) return;

      const unique = [];
      const seen = new Set();
      for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        if (!c || c.hidden || seen.has(c)) continue;
        seen.add(c);
        unique.push(c);
      }
      if (unique.length === 0) return;
      td.selectedCells = unique;

      this._clearExtraSelectionHighlights();

      let minR = Infinity, maxR = -Infinity, minC = Infinity, maxC = -Infinity;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      let areaUnits = 0;
      for (let i = 0; i < unique.length; i++) {
        const cell = unique[i];
        minR = Math.min(minR, cell.r);
        maxR = Math.max(maxR, cell.r + cell.rowspan - 1);
        minC = Math.min(minC, cell.c);
        maxC = Math.max(maxC, cell.c + cell.colspan - 1);
        areaUnits += cell.rowspan * cell.colspan;
        if (cell.rectObj) {
          minX = Math.min(minX, cell.rectObj.left);
          minY = Math.min(minY, cell.rectObj.top);
          maxX = Math.max(maxX, cell.rectObj.left + cell.rectObj.width);
          maxY = Math.max(maxY, cell.rectObj.top + cell.rectObj.height);
        }
      }
      const isContiguousRect = areaUnits === (maxR - minR + 1) * (maxC - minC + 1);

      const baseCellSw = Math.max(0.8, (unique[0] && unique[0].strokeWidth) || 0.8);
      const selSw = Math.max(1.4, baseCellSw);
      const swOffset = (baseCellSw - selSw) / 2;

      if (isContiguousRect && minX !== Infinity) {
        this.selectionRect.set({
          left: minX + swOffset,
          top: minY + swOffset,
          width: maxX - minX,
          height: maxY - minY,
          strokeWidth: selSw,
          fill: unique.length > 1 ? "rgba(37, 99, 235, 0.08)" : "transparent",
          visible: true,
        });
        editor.canvas.bringToFront(this.selectionRect);
      } else {
        this.selectionRect.visible = false;
        const wasProcessing = editor.history.isProcessing;
        editor.history.isProcessing = true;
        for (let i = 0; i < unique.length; i++) {
          const cell = unique[i];
          if (!cell.rectObj) continue;
          const cSw = Math.max(0.8, cell.strokeWidth || 0.8);
          const cOff = (cSw - selSw) / 2;
          const hl = new fabric.Rect({
            left: cell.rectObj.left + cOff,
            top: cell.rectObj.top + cOff,
            width: cell.rectObj.width,
            height: cell.rectObj.height,
            fill: "rgba(37, 99, 235, 0.08)",
            stroke: "#2563eb",
            strokeWidth: selSw,
            selectable: false,
            evented: false,
            isTableCell: true,
            isTableSelectionHighlight: true,
          });
          editor.canvas.add(hl);
          editor.canvas.bringToFront(hl);
        }
        if (!wasProcessing) editor.history.isProcessing = false;
      }

      editor.canvas.requestRenderAll();
      const firstCell = td.selectedCells[0];
      this._ensureCellSmartConfig(firstCell);
      const outerDims = this._getOuterDimensions(td);
      const mockObj = {
        customType: "tableEdit",
        type: "tableEdit",
        cells: td.selectedCells,
        smartConfig: firstCell.smartConfig,
        get: function (k) {
          return this[k];
        },
        set: function (k, v) {
          this[k] = v;
        },
        setCoords: function () {},
        left: td.left,
        top: td.top,
        width: outerDims.width,
        height: outerDims.height,
        scaleX: 1,
        scaleY: 1,
        angle: 0,
      };
      editor.state._mockActiveTableObj = mockObj;
      editor.ui.togglePropsPanel(true);
      editor.ui.renderElementProps(mockObj);
      this._updateFloatingBadge();
      this.repositionOverlay();
    },

    updateSelection: function (start, end) {
      const td = this.activeTableData;
      if (!td || !start || !end) return;
      const minR = Math.min(start.r, end.r),
        maxR = Math.max(start.r + start.rowspan - 1, end.r + end.rowspan - 1);
      const minC = Math.min(start.c, end.c),
        maxC = Math.max(start.c + start.colspan - 1, end.c + end.colspan - 1);
      const cells = [];

      for (let r = 0; r < td.rows; r++) {
        for (let c = 0; c < td.cols; c++) {
          const cell = td.data[r][c];
          if (cell.hidden) continue;
          if (!(cell.r + cell.rowspan - 1 < minR || cell.r > maxR || cell.c + cell.colspan - 1 < minC || cell.c > maxC)) {
            cells.push(cell);
          }
        }
      }
      this._applySelectedCells(cells);
    },

    applyStyle: function (key, val) {
      if (!this.isEditing || !this.activeTableData) return false;
      const td = this.activeTableData;
      if (td.selectedCells.length === 0) return false;
      td.selectedCells.forEach((c) => {
        c[key] = val;
        if (key === "fill") {
          if (!c.textInverted) c.textBg = "transparent";
          c.textFill = editor.utils.isDarkColor(val) ? "#ffffff" : "#334155";
        }
      });
      const prevSel = td.selectedCells.slice();
      this.renderEditMode();
      this._applySelectedCells(prevSel);
      if (editor.history && !editor.history.isProcessing) editor.history.saveState();
      if (key === "fill") {
        const textColorEl = document.getElementById("prop-text-color");
        if (textColorEl && td.selectedCells.length > 0) {
          textColorEl.value = td.selectedCells[0].textFill === "#334155" ? "#000000" : "#ffffff";
        }
      }
      return true;
    },

    syncCellSizeUI: function (obj) {
      const rowInput = document.getElementById("prop-table-row-height");
      const colInput = document.getElementById("prop-table-col-width");
      const scopeEl = document.getElementById("table-cell-size-scope");
      if (!rowInput && !colInput) return;

      const pxToMm = editor.utils.pxToMm.bind(editor.utils);
      const ae = document.activeElement;
      const formatList = (pxList) => {
        if (!pxList || pxList.length === 0) return { mixed: false, text: "" };
        const firstMm = pxToMm(pxList[0]);
        for (let i = 1; i < pxList.length; i++) {
          if (Math.abs(pxToMm(pxList[i]) - firstMm) > 0.05) {
            return { mixed: true, text: "" };
          }
        }
        return { mixed: false, text: firstMm.toFixed(1) };
      };

      const applyInput = (el, info) => {
        if (!el || ae === el) return;
        el.value = info.text;
        el.placeholder = info.mixed ? "混合" : "";
      };

      if (this.isEditing && this.activeTableData && this.activeTableData.selectedCells && this.activeTableData.selectedCells.length > 0) {
        const td = this.activeTableData;
        const cells = td.selectedCells.filter((c) => c && !c.hidden);
        if (scopeEl) {
          scopeEl.textContent = cells.length === 1 ? `当前单元格 (R${cells[0].r + 1}C${cells[0].c + 1})` : `已选 ${cells.length} 格`;
        }
        const rowPxList = cells.map((c) => {
          let h = 0;
          for (let i = 0; i < (c.rowspan || 1); i++) h += td.rowHeights[c.r + i] || 0;
          return h;
        });
        const colPxList = cells.map((c) => {
          let w = 0;
          for (let i = 0; i < (c.colspan || 1); i++) w += td.colWidths[c.c + i] || 0;
          return w;
        });
        applyInput(rowInput, formatList(rowPxList));
        applyInput(colInput, formatList(colPxList));
        return;
      }

      const td =
        (obj && obj.tableData) ||
        (this.isEditing && this.activeTableData) ||
        null;
      if (!td) return;
      if (scopeEl) scopeEl.textContent = "全部行列";
      applyInput(rowInput, formatList(td.rowHeights));
      applyInput(colInput, formatList(td.colWidths));
    },

    setTrackSize: function (axis, mmVal, saveImmediate = false) {
      const v = parseFloat(mmVal);
      if (!Number.isFinite(v) || v <= 0) return;
      const targetPx = Math.max(2, editor.utils.mmToPx(v));
      const isRow = axis === "row";

      const scheduleHistory = () => {
        if (!editor.history || editor.history.isProcessing) return;
        if (this._trackSizeHistoryTimer) clearTimeout(this._trackSizeHistoryTimer);
        if (saveImmediate) {
          this._trackSizeHistoryTimer = null;
          editor.history.saveState();
        } else {
          this._trackSizeHistoryTimer = setTimeout(() => {
            this._trackSizeHistoryTimer = null;
            if (editor.history && !editor.history.isProcessing) editor.history.saveState();
          }, 300);
        }
      };

      if (this.isEditing && this.activeTableData) {
        const td = this.activeTableData;
        const selected = (td.selectedCells || []).filter((c) => c && !c.hidden);
        const arr = isRow ? td.rowHeights : td.colWidths;
        if (selected.length > 0) {
          const touched = new Set();
          selected.forEach((cell) => {
            const start = isRow ? cell.r : cell.c;
            const span = Math.max(1, (isRow ? cell.rowspan : cell.colspan) || 1);
            if (span === 1) {
              if (!touched.has(start)) {
                arr[start] = targetPx;
                touched.add(start);
              }
            } else {
              let anyTouched = false;
              let curSum = 0;
              for (let i = 0; i < span; i++) {
                if (touched.has(start + i)) anyTouched = true;
                curSum += arr[start + i] || 0;
              }
              if (!anyTouched) {
                if (curSum > 0.001) {
                  const ratio = targetPx / curSum;
                  for (let i = 0; i < span; i++) {
                    arr[start + i] = Math.max(2, arr[start + i] * ratio);
                    touched.add(start + i);
                  }
                } else {
                  const each = Math.max(2, targetPx / span);
                  for (let i = 0; i < span; i++) {
                    arr[start + i] = each;
                    touched.add(start + i);
                  }
                }
              }
            }
          });
        } else {
          for (let i = 0; i < arr.length; i++) arr[i] = targetPx;
        }
        const prevSel = td.selectedCells ? td.selectedCells.slice() : [];
        this.renderEditMode();
        if (prevSel.length > 0) {
          this._applySelectedCells(prevSel);
        } else if (editor.state._mockActiveTableObj) {
          editor.state._mockActiveTableObj.width = td.colWidths.reduce((a, b) => a + b, 0);
          editor.state._mockActiveTableObj.height = td.rowHeights.reduce((a, b) => a + b, 0);
          editor.ui.syncTransformProps(editor.state._mockActiveTableObj);
          this.syncCellSizeUI(editor.state._mockActiveTableObj);
        }
        scheduleHistory();
        return;
      }

      const obj = editor.canvas.getActiveObject();
      if (!obj || obj.customType !== "table" || !obj.tableData) return;
      const td = obj.tableData;
      const arr = isRow ? td.rowHeights : td.colWidths;
      for (let i = 0; i < arr.length; i++) arr[i] = targetPx;
      const newGroup = this.renderGroupMode(td, obj);
      editor.ui.syncTransformProps(newGroup);
      scheduleHistory();
    },

    setDimensions: function (newRows, newCols) {
      const obj = editor.canvas.getActiveObject();
      if (!obj || obj.customType !== "table") return;
      const td = obj.tableData;
      newRows = Math.max(1, parseInt(newRows) || 1);
      newCols = Math.max(1, parseInt(newCols) || 1);
      if (newRows === td.rows && newCols === td.cols) return;
      if (newRows > td.rows) {
        const addCount = newRows - td.rows;
        for (let i = 0; i < addCount; i++) {
          const newRow = [];
          for (let c = 0; c < td.cols; c++) {
            newRow.push(this._makeCell(td.rows + i, c, td.data[0][0]));
          }
          td.data.push(newRow);
          td.rowHeights.push(td.rowHeights[td.rowHeights.length - 1] || 34);
        }
      } else if (newRows < td.rows) {
        td.data.splice(newRows);
        td.rowHeights.splice(newRows);
      }
      td.rows = newRows;
      if (newCols > td.cols) {
        const addCount = newCols - td.cols;
        for (let r = 0; r < td.rows; r++) {
          for (let i = 0; i < addCount; i++) {
            td.data[r].push(this._makeCell(r, td.cols + i, td.data[0][0]));
          }
        }
        const lastW = td.colWidths[td.colWidths.length - 1] || 72;
        for (let i = 0; i < addCount; i++) td.colWidths.push(lastW);
      } else if (newCols < td.cols) {
        for (let r = 0; r < td.rows; r++) {
          td.data[r].splice(newCols);
        }
        td.colWidths.splice(newCols);
      }
      td.cols = newCols;
      this._repairSpans(td);

      this.renderGroupMode(td, obj);
      editor.ui.syncTransformProps(editor.canvas.getActiveObject());
      if (editor.history && !editor.history.isProcessing) editor.history.saveState();
    },

    _repairSpans: function (td) {
      for (let r = 0; r < td.rows; r++) {
        for (let c = 0; c < td.cols; c++) {
          const cell = td.data[r][c];
          cell.r = r;
          cell.c = c;
          if (cell.r + cell.rowspan > td.rows) cell.rowspan = td.rows - cell.r;
          if (cell.c + cell.colspan > td.cols) cell.colspan = td.cols - cell.c;
          if (cell.rowspan < 1) cell.rowspan = 1;
          if (cell.colspan < 1) cell.colspan = 1;
        }
      }
      // Recompute hidden flags accurately from visible master cells
      for (let r = 0; r < td.rows; r++) {
        for (let c = 0; c < td.cols; c++) {
          const cell = td.data[r][c];
          if (cell.hidden) {
            let covered = false;
            for (let mr = 0; mr <= r && !covered; mr++) {
              for (let mc = 0; mc <= c; mc++) {
                const master = td.data[mr][mc];
                if (!master.hidden && (master.rowspan > 1 || master.colspan > 1)) {
                  if (r < master.r + master.rowspan && c < master.c + master.colspan) {
                    covered = true;
                    break;
                  }
                }
              }
            }
            if (!covered) {
              cell.hidden = false;
              cell.rowspan = 1;
              cell.colspan = 1;
            }
          }
        }
      }
    },

    action: function (type) {
      if (!this.isEditing || !this.activeTableData || this.activeTableData.selectedCells.length === 0) return;
      this.closeFieldPopover();
      this.closeCellEditor(false);
      const td = this.activeTableData;
      const target = td.selectedCells[0];

      if (type === "merge" && td.selectedCells.length > 1) {
        let minR = Infinity,
          maxR = -Infinity,
          minC = Infinity,
          maxC = -Infinity;
        td.selectedCells.forEach((c) => {
          minR = Math.min(minR, c.r);
          maxR = Math.max(maxR, c.r + c.rowspan - 1);
          minC = Math.min(minC, c.c);
          maxC = Math.max(maxC, c.c + c.colspan - 1);
        });
        // Expand bounding rectangle if any merged cell partially overlaps the region
        let expanded = true;
        while (expanded) {
          expanded = false;
          for (let r = 0; r < td.rows; r++) {
            for (let c = 0; c < td.cols; c++) {
              const cell = td.data[r][c];
              if (!cell || cell.hidden) continue;
              const rEnd = cell.r + cell.rowspan - 1;
              const cEnd = cell.c + cell.colspan - 1;
              const overlaps = !(rEnd < minR || cell.r > maxR || cEnd < minC || cell.c > maxC);
              if (overlaps && (cell.r < minR || rEnd > maxR || cell.c < minC || cEnd > maxC)) {
                minR = Math.min(minR, cell.r);
                maxR = Math.max(maxR, rEnd);
                minC = Math.min(minC, cell.c);
                maxC = Math.max(maxC, cEnd);
                expanded = true;
              }
            }
          }
        }
        const master = td.data[minR][minC];
        master.r = minR;
        master.c = minC;
        master.rowspan = maxR - minR + 1;
        master.colspan = maxC - minC + 1;
        master.hidden = false;
        for (let r = minR; r <= maxR; r++) {
          for (let c = minC; c <= maxC; c++) {
            if (r === minR && c === minC) continue;
            td.data[r][c].hidden = true;
            td.data[r][c].rowspan = 1;
            td.data[r][c].colspan = 1;
          }
        }
        this._compactRedundantTracks(td);
        this._repairSpans(td);
        this.renderEditMode();
        this._applySelectedCells([master]);
        if (editor.history && !editor.history.isProcessing) editor.history.saveState();
        return;
      } else if (type === "distributeRows" || type === "distributeCols") {
        const isRow = type === "distributeRows";
        const idxSet = new Set();
        td.selectedCells.forEach((c) => {
          if (!c || c.hidden) return;
          const start = isRow ? c.r : c.c;
          const span = Math.max(1, (isRow ? c.rowspan : c.colspan) || 1);
          for (let i = start; i < start + span; i++) idxSet.add(i);
        });
        const indices = Array.from(idxSet).sort((a, b) => a - b);
        if (indices.length < 2) return;
        const arr = isRow ? td.rowHeights : td.colWidths;
        let total = 0;
        indices.forEach((i) => {
          total += arr[i] || 0;
        });
        const avg = Math.max(4, total / indices.length);
        indices.forEach((i) => {
          arr[i] = avg;
        });
        const prevSel = td.selectedCells.slice();
        this.renderEditMode();
        this._applySelectedCells(prevSel);
        if (editor.history && !editor.history.isProcessing) editor.history.saveState();
        toast.success(isRow ? `已平均分布 ${indices.length} 行行高` : `已平均分布 ${indices.length} 列列宽`);
        return;
      } else if (type === "split" && td.selectedCells.length >= 1) {
        const isRowMerged = target.rowspan > 1 && target.colspan === 1;
        const axis = isRowMerged ? "row" : "col";
        const count = isRowMerged ? target.rowspan : Math.max(2, target.colspan || 2);
        this.splitSelectedCells(axis, count);
        return;
      } else if (type === "addRowUp" || type === "addRowDown") {
        let minR = Infinity,
          maxR = -Infinity;
        td.selectedCells.forEach((c) => {
          minR = Math.min(minR, c.r);
          maxR = Math.max(maxR, c.r + c.rowspan - 1);
        });
        const insertIdx = type === "addRowUp" ? minR : maxR + 1;
        const newRow = Array.from({ length: td.cols }, (_, c) => this._makeCell(insertIdx, c, target));
        td.data.splice(insertIdx, 0, newRow);
        td.rowHeights.splice(insertIdx, 0, td.rowHeights[target.r] || 34);
        td.rows++;
        // Extend any vertically merged cell crossing insertIdx
        for (let r = 0; r < insertIdx; r++) {
          for (let c = 0; c < td.cols; c++) {
            const cell = td.data[r][c];
            if (!cell.hidden && r + cell.rowspan > insertIdx) {
              cell.rowspan++;
              for (let k = 0; k < cell.colspan; k++) td.data[insertIdx][c + k].hidden = true;
            }
          }
        }
        this._repairSpans(td);
      } else if (type === "addColLeft" || type === "addColRight") {
        let minC = Infinity,
          maxC = -Infinity;
        td.selectedCells.forEach((c) => {
          minC = Math.min(minC, c.c);
          maxC = Math.max(maxC, c.c + c.colspan - 1);
        });
        const insertIdx = type === "addColLeft" ? minC : maxC + 1;
        td.data.forEach((row, r) => row.splice(insertIdx, 0, this._makeCell(r, insertIdx, target)));
        td.colWidths.splice(insertIdx, 0, td.colWidths[target.c] || 72);
        td.cols++;
        for (let r = 0; r < td.rows; r++) {
          for (let c = 0; c < insertIdx; c++) {
            const cell = td.data[r][c];
            if (!cell.hidden && c + cell.colspan > insertIdx) {
              cell.colspan++;
              for (let k = 0; k < cell.rowspan; k++) td.data[r + k][insertIdx].hidden = true;
            }
          }
        }
        this._repairSpans(td);
      } else if (type === "removeRow") {
        if (td.rows <= 1) return toast.warning("至少保留一行");
        const delR = target.r;
        // Shrink or relocate masters crossing delR without destroying unrelated merges
        for (let r = 0; r < td.rows; r++) {
          for (let c = 0; c < td.cols; c++) {
            const cell = td.data[r][c];
            if (!cell.hidden && cell.rowspan > 1) {
              if (r < delR && r + cell.rowspan > delR) {
                cell.rowspan--;
              } else if (r === delR && delR + 1 < td.rows) {
                const below = td.data[delR + 1][c];
                below.hidden = false;
                below.rowspan = cell.rowspan - 1;
                below.colspan = cell.colspan;
              }
            }
          }
        }
        td.data.splice(delR, 1);
        td.rowHeights.splice(delR, 1);
        td.rows--;
        this._repairSpans(td);
      } else if (type === "removeCol") {
        if (td.cols <= 1) return toast.warning("至少保留一列");
        const delC = target.c;
        for (let r = 0; r < td.rows; r++) {
          for (let c = 0; c < td.cols; c++) {
            const cell = td.data[r][c];
            if (!cell.hidden && cell.colspan > 1) {
              if (c < delC && c + cell.colspan > delC) {
                cell.colspan--;
              } else if (c === delC && delC + 1 < td.cols) {
                const right = td.data[r][delC + 1];
                right.hidden = false;
                right.colspan = cell.colspan - 1;
                right.rowspan = cell.rowspan;
              }
            }
          }
        }
        td.data.forEach((row) => row.splice(delC, 1));
        td.colWidths.splice(delC, 1);
        td.cols--;
        this._repairSpans(td);
      }
      this.renderEditMode();
      const nextR = Math.min(target.r, td.rows - 1);
      const nextC = Math.min(target.c, td.cols - 1);
      const nextTarget = this._resolveMasterCell(td, nextR, nextC) || td.data[0][0];
      this.updateSelection(nextTarget, nextTarget);
      if (editor.history && !editor.history.isProcessing) editor.history.saveState();
    },
  },

};
