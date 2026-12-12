import { editor } from "./editor-instance.js";
import {
  MAX_VAR_NESTING_DEPTH,
  normalizeVarName,
  buildProducerMap,
  analyzeVarGraph,
  validateFieldBinding,
  evaluateVariables,
} from "./module-var-engine.js";

export const uiToolsModule = {
  tools: {
    setMode: function (mode) {
      editor.state.toolMode = mode;
      const container = editor.dom.workspaceContainer;
      if (mode === "hand") {
        container.style.cursor = "grab";
        editor.canvas.selection = false;
        editor.canvas.forEachObject((o) => (o.selectable = false));
      } else {
        container.style.cursor = "default";
        editor.canvas.selection = true;
        editor.canvas.forEachObject((o) => (o.selectable = true));
      }
    },
    createSmartObject: function (fabricObj, config) {
      fabricObj.set({
        left: 50,
        top: 50,
        smartConfig: config,
        editable: false,
      });
      editor.canvas.add(fabricObj);
      editor.canvas.setActiveObject(fabricObj);
      editor.builder.refreshObjectAndRender(fabricObj);
    },
    addText: function () {
      this.createSmartObject(
        new fabric.Text("文本内容", {
          fontSize: 24,
          fontFamily: "SimHei",
        }),
        {
          segments: [
            {
              type: "fixed",
              value: "文本内容",
            },
          ],
        },
      );
    },
    addParagraph: function () {
      const lW = editor.utils.mmToPx(editor.state.widthMm);
      const defaultWidth = Math.max(100, lW * 0.8);
      const defaultText = "这是段落文本。\n支持多行显示与自动换行，拖拽左右两侧的控制点可调整段落宽度，文字会自动适应边界。";
      this.createSmartObject(
        new fabric.Textbox(defaultText, {
          width: defaultWidth,
          fontSize: 14,
          fontFamily: "SimHei",
          lineHeight: 1.2,
          splitByGrapheme: true,
        }),
        {
          segments: [
            {
              type: "fixed",
              value: defaultText,
            },
          ],
        },
      );
    },
    convertTextType: function (targetType) {
      if (!editor.canvas) return;
      if (editor.inlineText && editor.inlineText.isEditing) {
        editor.inlineText.close(true);
      }
      const obj = editor.canvas.getActiveObject();
      if (!obj || obj.customType === "table" || obj.customType === "tableEdit") return;
      const isTextLike = obj.type === "text" || obj.type === "i-text" || obj.type === "textbox";
      if (!isTextLike) return;

      const toParagraph = targetType === "textbox";
      const isCurrentlyParagraph = obj.type === "textbox";
      if (toParagraph === isCurrentlyParagraph) return;

      const rawText = typeof obj.text === "string" ? obj.text : "";
      let nextText = rawText;
      if (!toParagraph) {
        // 段落转单行：保留当前自动换行的视觉断行，在每行尾部追加换行符，避免合并成超长一行
        if ((!Array.isArray(obj.textLines) || obj.textLines.length === 0) && typeof obj.initDimensions === "function") {
          obj.initDimensions();
        }
        if (Array.isArray(obj.textLines) && obj.textLines.length > 0) {
          nextText = obj.textLines.join("\n");
        }
      }

      const effScaleX = Math.abs(obj.scaleX || 1);
      const effScaleY = Math.abs(obj.scaleY || 1);
      const nextFontSize = Math.max(4, Math.round((obj.fontSize || 14) * effScaleY * 10) / 10);
      const anchorX = obj.textAlign === "right" ? "right" : obj.textAlign === "center" ? "center" : "left";
      const anchorPt = obj.getPointByOrigin(anchorX, "top");

      let nextSmartConfig = null;
      if (obj.smartConfig) {
        nextSmartConfig = JSON.parse(JSON.stringify(obj.smartConfig));
        if (!toParagraph && Array.isArray(nextSmartConfig.segments)) {
          const allFixed = nextSmartConfig.segments.every((seg) => seg && seg.type === "fixed");
          if (allFixed) {
            nextSmartConfig.segments = [{ type: "fixed", value: nextText }];
          }
        }
      }

      const commonProps = {
        fontFamily: obj.fontFamily || "SimHei",
        fontSize: nextFontSize,
        fontWeight: obj.fontWeight || "normal",
        fontStyle: obj.fontStyle || "normal",
        underline: !!obj.underline,
        linethrough: !!obj.linethrough,
        textAlign: obj.textAlign || "left",
        lineHeight: obj.lineHeight || 1.2,
        charSpacing: obj.charSpacing || 0,
        fill: obj.fill,
        backgroundColor: obj.backgroundColor || "",
        textInverted: !!obj.textInverted,
        bgPadTop: obj.bgPadTop || 0,
        bgPadRight: obj.bgPadRight || 0,
        bgPadBottom: obj.bgPadBottom || 0,
        bgPadLeft: obj.bgPadLeft || 0,
        stroke: obj.stroke || null,
        strokeWidth: obj.strokeWidth || 0,
        strokeDashArray: Array.isArray(obj.strokeDashArray) ? obj.strokeDashArray.slice() : null,
        strokeUniform: obj.strokeUniform !== false,
        angle: obj.angle || 0,
        flipX: !!obj.flipX,
        flipY: !!obj.flipY,
        opacity: typeof obj.opacity === "number" ? obj.opacity : 1,
        shadow: obj.shadow ? (typeof obj.shadow.toObject === "function" ? new fabric.Shadow(obj.shadow.toObject()) : obj.shadow) : null,
        lockMovementX: !!obj.lockMovementX,
        lockMovementY: !!obj.lockMovementY,
        lockRotation: !!obj.lockRotation,
        selectable: obj.selectable !== false,
        evented: obj.evented !== false,
        scaleX: 1,
        scaleY: 1,
        editable: false,
      };
      if (nextSmartConfig) commonProps.smartConfig = nextSmartConfig;

      let nextObj;
      if (toParagraph) {
        const labelW = editor.utils.mmToPx(editor.state.widthMm || 90);
        const visualW = Math.max(20, (obj.width || 60) * effScaleX);
        const leftPx = Math.max(0, obj.getPointByOrigin("left", "top").x || 0);
        const maxFitW = Math.max(80, labelW - leftPx - 4);
        let boxWidth;
        if (visualW > labelW * 0.95) {
          // If the single-line text overflows the label, wrap it cleanly inside the label boundary
          const prevW = typeof obj._lastParagraphWidth === "number" && obj._lastParagraphWidth >= 40 ? obj._lastParagraphWidth : 0;
          boxWidth = prevW > 0 && prevW <= maxFitW ? prevW : Math.min(visualW + 2, maxFitW);
        } else {
          // Keep current single-line text from wrapping prematurely on conversion
          boxWidth = Math.max(40, Math.ceil(visualW) + 2);
        }
        nextObj = new fabric.Textbox(nextText, Object.assign({}, commonProps, {
          width: boxWidth,
          splitByGrapheme: true,
        }));
      } else {
        nextObj = new fabric.Text(nextText, commonProps);
        // Remember previous paragraph width in case user immediately converts back to paragraph
        nextObj._lastParagraphWidth = Math.max(40, Math.round((obj.width || 100) * effScaleX));
      }

      const canvasObjs = editor.canvas.getObjects();
      const zIdx = canvasObjs.indexOf(obj);
      const prevHistProcessing = editor.history ? editor.history.isProcessing : false;
      if (editor.history) editor.history.isProcessing = true;
      try {
        editor.canvas.remove(obj);
        if (zIdx >= 0 && typeof editor.canvas.insertAt === "function") {
          editor.canvas.insertAt(nextObj, zIdx, false);
        } else {
          editor.canvas.add(nextObj);
        }
        nextObj.setPositionByOrigin(anchorPt, anchorX, "top");
        nextObj.setCoords();
        editor.canvas.setActiveObject(nextObj);
      } finally {
        if (editor.history) editor.history.isProcessing = prevHistProcessing;
      }

      if (nextObj.smartConfig && Array.isArray(nextObj.smartConfig.segments)) {
        Promise.resolve(editor.builder.refreshObjectAndRender(nextObj)).then(() => {
          nextObj.setPositionByOrigin(anchorPt, anchorX, "top");
          nextObj.setCoords();
          editor.canvas.requestRenderAll();
          if (editor.canvas.getActiveObject() === nextObj) {
            editor.ui.renderElementProps(nextObj);
          }
        });
        nextObj.setPositionByOrigin(anchorPt, anchorX, "top");
        nextObj.setCoords();
      }
      editor.canvas.requestRenderAll();
      editor.ui.togglePropsPanel(true);
      editor.ui.renderElementProps(nextObj);
      if (editor.history && !editor.history.isProcessing) editor.history.saveState();
      if (typeof toast !== "undefined" && toast.success) {
        toast.success(toParagraph ? "已转为段落文本" : "已转为单行文本");
      }
    },
    addBarcode: function () {
      const cfg = {
        format: "code128",
        lineColor: "#000000",
        bgColor: "transparent",
        barHeight: 30,
        showText: true,
        fontFamily: "SimHei",
        fontSize: 20,
        textPosition: "bottom",
        textAlign: "center",
        textGap: 2,
      };
      editor.utils.renderBarcodeVectorAsync("12345678", cfg, 1).then((group) => {
        if (!group) return;
        const lW = editor.utils.mmToPx(editor.state.widthMm);
        const lH = editor.utils.mmToPx(editor.state.heightMm);
        const scale = Math.min((lW * 0.8) / group.width, (lH * 0.4) / group.height);

        group.set({
          left: (lW - group.width * scale) / 2,
          top: (lH - group.height * scale) / 2,
          scaleX: scale,
          scaleY: scale,
          customType: "barcode",
          barcodeConfig: cfg,
          smartConfig: { segments: [{ type: "fixed", value: "12345678" }] },
          lastScaleX: scale,
          lastScaleY: scale,
        });

        editor.canvas.add(group);
        editor.canvas.setActiveObject(group);
        editor.builder.refreshObjectAndRender(group);
        editor.ui.renderElementProps(group);
      });
    },
    addQRCode: function () {
      const cfg = { codeType: "qrcode", ecLevel: "M", darkColor: "#000000" };
      editor.utils.renderCodeVectorAsync("123456", cfg).then((group) => {
        if (!group) return;
        const lW = editor.utils.mmToPx(editor.state.widthMm);
        const lH = editor.utils.mmToPx(editor.state.heightMm);
        const side = Math.max(80, Math.min(lW, lH) * 0.35);
        const scale = side / group.width;
        group.set({
          left: (lW - group.width * scale) / 2,
          top: (lH - group.height * scale) / 2,
          scaleX: scale,
          scaleY: scale,
          customType: "qrcode",
          qrcodeConfig: cfg,
          lockUniScaling: true,
          smartConfig: { segments: [{ type: "fixed", value: "123456" }] },
        });
        group.setControlsVisibility({ mt: false, mb: false, ml: false, mr: false });
        editor.canvas.add(group);
        editor.canvas.setActiveObject(group);
        editor.canvas.requestRenderAll();
        editor.ui.renderElementProps(group);
      });
    },
    addRect: function () {
      return editor.shapes && editor.shapes.addPreset("rect");
    },
    addCircle: function () {
      return editor.shapes && editor.shapes.addPreset("circle");
    },
    addLine: function () {
      return editor.shapes && editor.shapes.addPreset("line");
    },
    insertImageBlob: async function (blob) {
      if (!blob || !editor.canvas) return;
      const dataUrl = await editor.utils.compressImageAsync(blob);
      return new Promise((resolve) => {
        fabric.Image.fromURL(
          dataUrl,
          (img) => {
            const lW = editor.utils.mmToPx(editor.state.widthMm);
            const lH = editor.utils.mmToPx(editor.state.heightMm);
            const scale = Math.min((lW * 0.8) / img.width, (lH * 0.8) / img.height, 1);
            img.set({
              scaleX: scale,
              scaleY: scale,
              left: (lW - img.width * scale) / 2,
              top: (lH - img.height * scale) / 2,
              imageConfig: {
                mode: "embedded",
                sourceType: "static",
                staticPath: "",
                baseDir: "",
                boxWidth: Math.round(img.width * scale * 10) / 10,
                boxHeight: Math.round(img.height * scale * 10) / 10,
              },
            });
            editor.canvas.add(img);
            editor.canvas.setActiveObject(img);
            editor.canvas.requestRenderAll();
            if (editor.history && !editor.history.isProcessing) editor.history.saveState();
            resolve(img);
          },
          { crossOrigin: "anonymous" },
        );
      });
    },
    addImage: async function (input) {
      if (input.files && input.files[0]) {
        await this.insertImageBlob(input.files[0]);
        input.value = "";
      }
    },
    replaceImage: async function (input) {
      if (input.files && input.files[0]) {
        const obj = editor.canvas.getActiveObject();
        if (!obj || obj.type !== "image") return;

        const dataUrl = await editor.utils.compressImageAsync(input.files[0]);
        const cfg = editor.imageProps ? editor.imageProps.ensureConfig(obj) : null;
        if (cfg) {
          cfg.mode = "embedded";
          cfg.boxWidth = Math.max(8, obj.getScaledWidth());
          cfg.boxHeight = Math.max(8, obj.getScaledHeight());
        }
        const oldW = cfg ? cfg.boxWidth : obj.width * obj.scaleX;
        const oldH = cfg ? cfg.boxHeight : obj.height * obj.scaleY;

        obj.setSrc(
          dataUrl,
          function (img) {
            if (editor.imageProps && cfg) {
              editor.imageProps.applyImageElementWithFit(img, img._element, false);
              editor.imageProps.syncUI(img);
            } else {
              img.set({
                scaleX: oldW / img.width,
                scaleY: oldH / img.height,
              });
            }
            editor.canvas.requestRenderAll();
            if (editor.history && !editor.history.isProcessing) editor.history.saveState();
          },
          { crossOrigin: "anonymous" },
        );
        input.value = "";
      }
    },
  },

  icons: {
    data: [],
    activeCategory: null,
    isSearching: false,
    jsonPath: "./static/icons.json",
    iconBaseDir: "./icons/",

    openModal: async function () {
      document.getElementById("icons-modal").classList.remove("hidden");

      if (this.data.length === 0) {
        try {
          const res = await fetch(this.jsonPath);
          this.data = await res.json();
          if (this.data.length > 0) {
            this.activeCategory = this.data[0].name;
          }
        } catch (e) {
          toast.error("加载图标库失败");
          return;
        }
      }

      document.getElementById("icon-search-input").value = "";
      this.isSearching = false;
      this.renderTabs();
      this.renderIcons();
    },

    closeModal: function () {
      document.getElementById("icons-modal").classList.add("hidden");
    },

    scrollTabs: function (direction) {
      const container = document.getElementById("icon-tabs-container");
      if (container) {
        container.scrollLeft += direction * 200;
      }
    },

    renderTabs: function () {
      const wrapper = document.getElementById("icon-tabs-wrapper");
      const container = document.getElementById("icon-tabs-container");
      if (this.isSearching) {
        wrapper.style.display = "none";
        return;
      }
      wrapper.style.display = "flex";
      container.innerHTML = "";
      this.data.forEach((cat) => {
        const isActive = cat.name === this.activeCategory;
        const btn = document.createElement("button");
        btn.className = `py-3 text-sm font-semibold border-b-2 whitespace-nowrap transition-colors ${isActive ? "border-blue-500 text-blue-600" : "border-transparent text-slate-500 hover:text-slate-800"}`;
        btn.innerText = cat.name;
        btn.onclick = () => {
          this.activeCategory = cat.name;
          this.renderTabs();
          this.renderIcons();
        };
        container.appendChild(btn);
      });
    },

    renderIcons: function (searchResults = null) {
      const grid = document.getElementById("icons-grid");
      grid.innerHTML = "";

      let iconsToRender = [];
      if (this.isSearching && searchResults) {
        iconsToRender = searchResults;
      } else {
        const cat = this.data.find((c) => c.name === this.activeCategory);
        if (cat) iconsToRender = cat.icons;
      }

      if (iconsToRender.length === 0) {
        grid.innerHTML = `<div class="col-span-full text-center text-slate-400 py-10 text-sm">暂无对应的图标</div>`;
        return;
      }

      iconsToRender.forEach((iconPath) => {
        const fileName = iconPath
          .split("/")
          .pop()
          .replace(/\.[^/.]+$/, "");

        const div = document.createElement("div");
        div.className = "aspect-square bg-white border border-slate-200 rounded-lg flex items-center justify-center cursor-pointer hover:border-blue-500 hover:shadow shadow-sm transition-all p-2.5 group";

        div.title = fileName;
        div.onclick = () => this.addIconToCanvas(iconPath);

        const img = document.createElement("img");
        img.src = `${this.iconBaseDir}${iconPath}`;
        img.className = "w-full h-full object-contain pointer-events-none group-hover:scale-110 transition-transform duration-200";

        div.appendChild(img);
        grid.appendChild(div);
      });
    },

    handleSearch: function (query) {
      query = query.trim().toLowerCase();

      if (!query) {
        this.isSearching = false;
        this.renderTabs();
        this.renderIcons();
        return;
      }

      this.isSearching = true;
      this.renderTabs();

      const results = [];
      this.data.forEach((cat) => {
        cat.icons.forEach((iconPath) => {
          const matchString = `${cat.name} ${iconPath}`.toLowerCase();
          if (matchString.includes(query)) {
            results.push(iconPath);
          }
        });
      });

      this.renderIcons(results);
    },

    _normalizeSvgForFabric: function (svgText) {
      if (typeof svgText !== "string" || !svgText.trim()) return svgText;
      try {
        const parser = new DOMParser();
        const doc = parser.parseFromString(svgText, "image/svg+xml");
        const svgEl = doc && doc.documentElement;
        if (!svgEl || svgEl.nodeName.toLowerCase() !== "svg") return svgText;
        const vbRaw = svgEl.getAttribute("viewBox");
        if (vbRaw) {
          const parts = vbRaw.trim().split(/[\s,]+/).map(Number);
          if (parts.length === 4 && parts.every((n) => Number.isFinite(n)) && parts[2] > 0 && parts[3] > 0) {
            // Align root width/height with viewBox dimensions (unitless) so Fabric.js parses
            // all child paths at 1:1 native coordinates without mm/pt scaling bugs or stroke inflation.
            svgEl.setAttribute("width", String(parts[2]));
            svgEl.setAttribute("height", String(parts[3]));
          }
        }
        return new XMLSerializer().serializeToString(svgEl);
      } catch (_) {
        return svgText;
      }
    },

    addIconToCanvas: async function (iconPath) {
      const fullUrl = `${this.iconBaseDir}${iconPath}`;

      const disableStrokeUniform = (obj) => {
        if (!obj) return;
        if (obj._objects && obj._objects.length > 0) {
          obj._objects.forEach(disableStrokeUniform);
        } else if (typeof obj.set === "function") {
          obj.set("strokeUniform", false);
        }
      };

      const finishAdd = (objects) => {
        const validObjects = Array.isArray(objects) ? objects.filter(Boolean) : [];
        if (validObjects.length === 0) {
          toast.error("图标加载失败");
          return;
        }

        // Disable strokeUniform BEFORE grouping so Fabric computes accurate stroke-scaled bounds
        validObjects.forEach(disableStrokeUniform);

        // Compute tight bounding box directly from child objects instead of trusting SVG root
        // width/height/centerPoint, avoiding offset and cache clipping on mm-unit or stroked SVGs.
        const svgGroup = new fabric.Group(validObjects, {
          originX: "left",
          originY: "top",
        });
        disableStrokeUniform(svgGroup);

        const lW = editor.utils.mmToPx(editor.state.widthMm);
        const lH = editor.utils.mmToPx(editor.state.heightMm);

        let targetSize = Math.min(lW, lH) * 0.3;
        targetSize = Math.max(20, targetSize);

        const baseW = Math.max(1, svgGroup.width || 1);
        const baseH = Math.max(1, svgGroup.height || 1);
        const scale = targetSize / Math.max(baseW, baseH);

        svgGroup.set({
          left: (lW - baseW * scale) / 2,
          top: (lH - baseH * scale) / 2,
          scaleX: scale,
          scaleY: scale,
          customType: "svgIcon",
          dirty: true,
        });
        svgGroup.setCoords();

        editor.canvas.add(svgGroup);
        editor.canvas.setActiveObject(svgGroup);
        editor.canvas.requestRenderAll();

        toast.success("图标已添加");
        this.closeModal();
      };

      const reviver = (_el, fabricObj) => {
        disableStrokeUniform(fabricObj);
      };

      try {
        const resp = await fetch(fullUrl);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const rawSvg = await resp.text();
        const normalizedSvg = this._normalizeSvgForFabric(rawSvg);
        fabric.loadSVGFromString(normalizedSvg, (objects) => finishAdd(objects), reviver);
      } catch (_) {
        fabric.loadSVGFromURL(fullUrl, (objects) => finishAdd(objects), reviver);
      }
    },
  },

  builder: {
    MAX_VAR_NESTING_DEPTH: MAX_VAR_NESTING_DEPTH,

    getCurrentRowAndIndex: function () {
      const index = editor.state.canvasPreviewIndex || 0;
      const rows = editor.print && editor.print.getRows ? editor.print.getRows() : editor.state.dataRows.length ? editor.state.dataRows : [null];
      const loopFactor = editor.print && editor.print.getLoopFactor ? editor.print.getLoopFactor() : 1;
      return { rowData: rows[Math.floor(index / loopFactor)], index: index };
    },

    getOwnerKey: function (obj) {
      if (!obj) return null;
      if (obj.customType === "tableEdit") {
        return obj.cells && obj.cells.length === 1 ? obj.cells[0] : null;
      }
      return obj;
    },

    getDefinedVarNames: function () {
      const set = new Set();
      const vars = (editor.state && editor.state.variables) || [];
      for (let i = 0; i < vars.length; i++) {
        const name = normalizeVarName(vars[i] && vars[i].name);
        if (name) set.add(name);
      }
      return set;
    },

    collectFieldNodes: function () {
      const nodes = [];
      const seenCells = new Set();
      const objects = editor.canvas ? editor.canvas.getObjects() : [];
      for (let i = 0; i < objects.length; i++) {
        const o = objects[i];
        if (!o || o.isTableCell) continue;
        if (o.customType === "table" && o.tableData && Array.isArray(o.tableData.data)) {
          const data = o.tableData.data;
          for (let r = 0; r < data.length; r++) {
            const row = data[r];
            if (!Array.isArray(row)) continue;
            for (let c = 0; c < row.length; c++) {
              const cell = row[c];
              if (!cell || cell.hidden || !cell.smartConfig || !Array.isArray(cell.smartConfig.segments)) continue;
              if (seenCells.has(cell)) continue;
              seenCells.add(cell);
              nodes.push({ ownerKey: cell, smartConfig: cell.smartConfig, kind: "tableCell" });
            }
          }
          continue;
        }
        if (o.smartConfig && Array.isArray(o.smartConfig.segments)) {
          if (o.type === "image" && !(editor.imageProps && editor.imageProps.isDynamicLinked(o))) continue;
          nodes.push({ ownerKey: o, smartConfig: o.smartConfig, kind: o.customType || o.type });
        }
      }
      if (editor.table && editor.table.isEditing && editor.table.activeTableData && Array.isArray(editor.table.activeTableData.data)) {
        const data = editor.table.activeTableData.data;
        for (let r = 0; r < data.length; r++) {
          const row = data[r];
          if (!Array.isArray(row)) continue;
          for (let c = 0; c < row.length; c++) {
            const cell = row[c];
            if (!cell || cell.hidden || !cell.smartConfig || !Array.isArray(cell.smartConfig.segments)) continue;
            if (seenCells.has(cell)) continue;
            seenCells.add(cell);
            nodes.push({ ownerKey: cell, smartConfig: cell.smartConfig, kind: "tableCell" });
          }
        }
      }
      return nodes;
    },

    getBoundVariableMap: function () {
      return buildProducerMap(this.collectFieldNodes(), this.getDefinedVarNames()).producers;
    },

    getVariableGraphAnalysis: function () {
      const { producers, duplicates } = buildProducerMap(this.collectFieldNodes(), this.getDefinedVarNames());
      const analysis = analyzeVarGraph(producers, MAX_VAR_NESTING_DEPTH);
      return { producers, duplicates, analysis };
    },

    validateFieldBinding: function (obj, candidateAssignVar, candidateSegments) {
      const assignVar = normalizeVarName(candidateAssignVar);
      const ownerKey = this.getOwnerKey(obj);
      if (!ownerKey) {
        if (assignVar) {
          return {
            valid: false,
            code: "multi_cell",
            message: "多选单元格时不支持绑定变量，请选中单个单元格",
            depth: 0,
          };
        }
        return { valid: true, code: "ok", message: "", depth: 0 };
      }
      return validateFieldBinding(
        this.collectFieldNodes(),
        ownerKey,
        assignVar,
        candidateSegments != null ? candidateSegments : obj.smartConfig && obj.smartConfig.segments,
        this.getDefinedVarNames(),
        MAX_VAR_NESTING_DEPTH
      );
    },

    buildBaseVarValues: function (baseTempVars = null) {
      const baseValues = Object.create(null);
      const vars = (editor.state && editor.state.variables) || [];
      for (let i = 0; i < vars.length; i++) {
        const v = vars[i];
        const name = normalizeVarName(v && v.name);
        if (!name) continue;
        baseValues[name] = editor.variables && editor.variables.getDefaultValue ? editor.variables.getDefaultValue(v) : String(v.value ?? "");
      }
      if (baseTempVars && typeof baseTempVars === "object") {
        const keys = Object.keys(baseTempVars);
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          if (baseTempVars[k] !== undefined) {
            baseValues[k] = String(baseTempVars[k]);
          }
        }
      }
      return baseValues;
    },

    resolveVariablesForContext: function (rowData = null, globalCounter = 0, baseTempVars = null) {
      const { producers } = buildProducerMap(this.collectFieldNodes(), this.getDefinedVarNames());
      const baseValues = this.buildBaseVarValues(baseTempVars);
      const result = evaluateVariables(
        producers,
        baseValues,
        (seg) => this.resolveValue(seg.type, seg.value, rowData, globalCounter, null, seg),
        MAX_VAR_NESTING_DEPTH
      );
      return {
        effectiveVars: result.effectiveVars,
        derivedVars: result.derivedVars,
        analysis: result.analysis,
        producers,
      };
    },

    _hasAssignedVariable: function (obj) {
      if (!obj) return false;
      if (obj.customType === "tableEdit" && Array.isArray(obj.cells)) {
        return obj.cells.some((c) => c && c.smartConfig && normalizeVarName(c.smartConfig.assignToVar) !== "");
      }
      if (obj.customType === "table" && obj.tableData && Array.isArray(obj.tableData.data)) {
        return obj.tableData.data.some((row) =>
          Array.isArray(row) && row.some((c) => c && !c.hidden && c.smartConfig && normalizeVarName(c.smartConfig.assignToVar) !== "")
        );
      }
      return !!(obj.smartConfig && normalizeVarName(obj.smartConfig.assignToVar) !== "");
    },

    refreshObjectAndRender: function (obj) {
      if (!obj) return Promise.resolve();
      if (this._hasAssignedVariable(obj)) {
        return this.refreshAllText();
      }
      const currentInfo = this.getCurrentRowAndIndex();
      const { effectiveVars } = this.resolveVariablesForContext(currentInfo.rowData, currentInfo.index, editor.state.tempPrintVars);
      return this.refreshObjectText(obj, currentInfo.rowData, currentInfo.index, effectiveVars).then(() => {
        editor.canvas.requestRenderAll();
        if (editor.canvasNav) editor.canvasNav.updateVisibility();
      });
    },
    types: [
      {
        val: "fixed",
        label: "固定文本",
      },
      {
        val: "datasource",
        label: "数据源字段",
      },
      {
        val: "variable",
        label: "全局变量",
      },
      {
        val: "date",
        label: "当前日期",
      },
      {
        val: "time",
        label: "当前时间",
      },
      {
        val: "serial",
        label: "序列号",
      },
    ],
    resolveValue: function (type, value, rowData = null, globalCounter = 0, tempVars = null, serialConfig = null) {
      if (type === "fixed") return value;
      if (type === "datasource") {
        const loopFactor = (editor.print && editor.print.getLoopFactor) ? Math.max(1, editor.print.getLoopFactor()) : 1;
        const rowIndex = Math.floor(globalCounter / loopFactor);
        if (value && value.includes(":")) {
          const idx = value.indexOf(":");
          const sheetName = value.substring(0, idx);
          const fieldName = value.substring(idx + 1);
          const wb = editor.state.excelData && editor.state.excelData.workbook;

          if (wb && wb.Sheets && wb.Sheets[sheetName]) {
            const specificRow = editor.excelData.getSheetRow(sheetName, rowIndex);
            return specificRow ? (specificRow[fieldName] !== undefined ? specificRow[fieldName] : "") : `[${value}]`;
          }
          if (rowData && rowData[value] !== undefined) return rowData[value];
          if (rowData && rowData[fieldName] !== undefined) return rowData[fieldName];
        }
        return rowData ? (rowData[value] !== undefined ? rowData[value] : "") : `[${value}]`;
      }
      if (type === "variable") {
        if (tempVars && Object.prototype.hasOwnProperty.call(tempVars, value) && tempVars[value] !== undefined) {
          return tempVars[value];
        }
        return editor.variables.getValue(value);
      }
      if (type === "date") {
        return dayjs()
          .add(parseInt(serialConfig?.offsetDays) || 0, "day")
          .format(value || "YYYY-MM-DD");
      }
      if (type === "time") {
        return dayjs()
          .add(parseInt(serialConfig?.offsetMinutes) || 0, "minute")
          .format(value || "HH:mm:ss");
      }
      if (type === "serial") {
        const start = parseInt(value) || 1,
          step = parseInt(serialConfig?.step) || 1,
          repeat = parseInt(serialConfig?.repeat) || 1,
          dir = serialConfig?.direction === "dec" ? -1 : 1;
        return String(start + Math.floor(globalCounter / repeat) * step * dir).padStart(value.length, "0");
      }
      return "";
    },
    refreshObjectText: function (obj, rowData = null, globalCounter = 0, tempVars = null, options = null) {
      const effectiveVars = options && options.resolvedVars ? options.resolvedVars : tempVars;
      if (obj.customType === "tableEdit") {
        if (obj.cells && obj.cells.length > 0 && obj.smartConfig && obj.smartConfig.segments) {
          const fullText = obj.smartConfig.segments.map((seg) => this.resolveValue(seg.type, seg.value, rowData, globalCounter, effectiveVars, seg)).join("");
          obj.cells.forEach((c, idx) => {
            if (idx > 0) {
              const prevAssign = c.smartConfig && c.smartConfig.assignToVar ? c.smartConfig.assignToVar : "";
              c.smartConfig = { segments: editor.table._cloneSegments(obj.smartConfig.segments) };
              if (prevAssign) c.smartConfig.assignToVar = prevAssign;
            } else {
              c.smartConfig = obj.smartConfig;
            }
            c.text = fullText;
            if (c.textObj) {
              c.textObj.set("text", fullText);
            }
            editor.table._refreshCellBadge(c);
          });
          editor.table._updateFloatingBadge();
          editor.table.syncEditorFromSidebar();
          editor.canvas.requestRenderAll();
        }
        return Promise.resolve();
      }
      if (obj.customType === "table") {
        const td = obj.tableData;
        if (td) {
          td.data.forEach((row) => {
            row.forEach((c) => {
              if (c.smartConfig && c.smartConfig.segments) {
                c.text = c.smartConfig.segments.map((seg) => this.resolveValue(seg.type, seg.value, rowData, globalCounter, effectiveVars, seg)).join("");
              }
            });
          });
          editor.table.renderGroupMode(td, obj);
        }
        return Promise.resolve();
      }

      if (obj.type === "image" && editor.imageProps && editor.imageProps.isLinked(obj)) {
        return editor.imageProps.refreshImageObject(obj, rowData, globalCounter, effectiveVars, options);
      }

      if (!obj.smartConfig || !obj.smartConfig.segments) return Promise.resolve();
      const fullText = obj.smartConfig.segments.map((seg) => this.resolveValue(seg.type, seg.value, rowData, globalCounter, effectiveVars, seg)).join("");
      if (obj.type === "textbox" || obj.type === "text") {
        obj.set("text", fullText);
        return Promise.resolve();
      }

      if (obj.customType === "barcode") {
        const cfg = obj.barcodeConfig || { format: "code128" };
        const currentScaleX = obj.scaleX || 1;
        const formatSwitched = !!obj._formatSwitched;

        return editor.utils.renderBarcodeVectorAsync(fullText, cfg, currentScaleX).then((newGroup) => {
          if (!newGroup) return;

          let scaleX = currentScaleX;
          let scaleY = currentScaleX;
          let newLeft = obj.left;

          const lW = editor.utils.mmToPx(editor.state.widthMm);
          const maxAllowedW = lW * 0.96;

          if (formatSwitched || newGroup.width * scaleX > maxAllowedW) {
            delete obj._formatSwitched;

            if (newGroup.width * scaleX > maxAllowedW) {
              const safeScale = maxAllowedW / newGroup.width;
              const clampRatio = safeScale / Math.max(currentScaleX, 0.01);
              scaleX = safeScale;
              scaleY = safeScale;
              // Keep cfg visual dimensions aligned with clamped scale so the next edit doesn't jump
              if (cfg.barHeight) {
                cfg.barHeight = Math.max(10, Math.round(cfg.barHeight * clampRatio));
              }
              if (!editor.utils.isNotchedBarcode(cfg.format)) {
                if (cfg.fontSize) cfg.fontSize = Math.max(6, Math.round(cfg.fontSize * clampRatio));
                if (cfg.textGap !== undefined) cfg.textGap = Math.max(0, Math.round(cfg.textGap * clampRatio));
              }
            }

            const actualWidth = newGroup.width * scaleX;
            if (newLeft + actualWidth > lW) {
              newLeft = lW - actualWidth - lW * 0.02;
            }
            if (newLeft < 0) newLeft = lW * 0.02;
          }

          newGroup.set({
            left: newLeft,
            top: obj.top,
            angle: obj.angle,
            scaleX,
            scaleY,
            flipX: obj.flipX,
            flipY: obj.flipY,
            smartConfig: obj.smartConfig,
            barcodeConfig: cfg,
            customType: "barcode",
            selectable: obj.selectable,
            lastScaleX: scaleX,
            lastScaleY: scaleY,
          });

          editor.state.suppressSelectionEvent = true;
          const wasActive = editor.canvas.getActiveObject() === obj;
          const idx = editor.canvas.getObjects().indexOf(obj);
          if (idx >= 0) {
            editor.canvas.remove(obj);
            editor.canvas.insertAt(newGroup, idx);
            if (wasActive) {
              editor.canvas.setActiveObject(newGroup);
              if (editor.barcodeProps) editor.barcodeProps.syncUI(newGroup);
            }
          }
          editor.state.suppressSelectionEvent = false;
        });
      }

      if (obj.customType === "qrcode") {
        const cfg = obj.qrcodeConfig || { codeType: "qrcode", ecLevel: "M" };
        return editor.utils.renderCodeVectorAsync(fullText, cfg).then((newGroup) => {
          if (!newGroup) return;
          let scaleX = obj.scaleX;
          let scaleY = obj.scaleY;
          if (obj._formatSwitched) {
            delete obj._formatSwitched;
            const oldVisW = obj.width * obj.scaleX;
            let s = oldVisW / newGroup.width;
            const lW = editor.utils.mmToPx(editor.state.widthMm);
            const lH = editor.utils.mmToPx(editor.state.heightMm);
            if (newGroup.width * s > lW * 0.95) s = (lW * 0.95) / newGroup.width;
            if (newGroup.height * s > lH * 0.95) s = (lH * 0.95) / newGroup.height;
            scaleX = scaleY = s;
          }
          newGroup.set({
            left: obj.left,
            top: obj.top,
            angle: obj.angle,
            scaleX,
            scaleY,
            flipX: obj.flipX,
            flipY: obj.flipY,
            smartConfig: obj.smartConfig,
            qrcodeConfig: cfg,
            customType: "qrcode",
            selectable: obj.selectable,
            lockUniScaling: true,
          });
          newGroup.setControlsVisibility({ mt: false, mb: false, ml: false, mr: false });
          editor.state.suppressSelectionEvent = true;
          const wasActive = editor.canvas.getActiveObject() === obj;
          const idx = editor.canvas.getObjects().indexOf(obj);
          if (idx >= 0) {
            editor.canvas.remove(obj);
            editor.canvas.insertAt(newGroup, idx);
            if (wasActive) editor.canvas.setActiveObject(newGroup);
          }
          editor.state.suppressSelectionEvent = false;
        });
      }
      return Promise.resolve();
    },

    refreshAllForContext: async function (rowData = null, globalCounter = 0, baseTempVars = null, options = null) {
      const resolved = this.resolveVariablesForContext(rowData, globalCounter, baseTempVars);
      const effectiveVars = resolved.effectiveVars;
      const effOptions = options ? Object.assign({}, options, { resolvedVars: effectiveVars }) : { resolvedVars: effectiveVars };
      const objs = editor.canvas ? editor.canvas.getObjects().slice() : [];
      for (let i = 0; i < objs.length; i++) {
        await this.refreshObjectText(objs[i], rowData, globalCounter, effectiveVars, effOptions);
      }
      if (!(options && options.isPrint) && editor.table && editor.table.isEditing && editor.table.activeTableData) {
        const td = editor.table.activeTableData;
        for (let r = 0; r < td.rows; r++) {
          for (let c = 0; c < td.cols; c++) {
            const cell = td.data[r][c];
            if (!cell || cell.hidden) continue;
            if (cell.smartConfig && Array.isArray(cell.smartConfig.segments)) {
              const fullText = cell.smartConfig.segments
                .map((seg) => this.resolveValue(seg.type, seg.value, rowData, globalCounter, effectiveVars, seg))
                .join("");
              cell.text = fullText;
              if (cell.textObj) cell.textObj.set("text", fullText);
              editor.table._refreshCellBadge(cell);
            }
          }
        }
        editor.table._updateFloatingBadge();
        editor.table.syncEditorFromSidebar();
      }
      return resolved;
    },

    refreshAllText: function () {
      const { rowData, index } = this.getCurrentRowAndIndex();
      return this.refreshAllForContext(rowData, index, editor.state.tempPrintVars).then((resolved) => {
        editor.canvas.requestRenderAll();
        if (editor.canvasNav) editor.canvasNav.updateVisibility();
        if (editor.ui && typeof editor.ui.refreshVariablesLivePreview === "function") {
          editor.ui.refreshVariablesLivePreview(resolved);
        }
        return resolved;
      });
    },
  },

  ui: {
    $: (id) => document.getElementById(id),
    show: function (id, isVisible) {
      const el = this.$(id);
      if (el) el.classList.toggle("hidden", !isVisible);
    },
    val: function (id, defaultVal = 0) {
      const el = this.$(id);
      if (!el) return defaultVal;
      const num = parseFloat(el.value);
      return isNaN(num) ? defaultVal : num;
    },

    openCloseConfirmModal: function (tabName) {
      return new Promise((resolve) => {
        const modal = document.getElementById("close-confirm-modal");
        document.getElementById("close-confirm-name").innerText = `[${tabName}]`;
        modal.classList.remove("hidden");

        const replaceBtn = (id) => {
          const btn = document.getElementById(id);
          const newBtn = btn.cloneNode(true);
          btn.parentNode.replaceChild(newBtn, btn);
          return newBtn;
        };

        const finish = (choice) => {
          modal.classList.add("hidden");
          resolve(choice);
        };

        replaceBtn("btn-close-cancel").onclick = () => finish("cancel");
        replaceBtn("btn-close-discard").onclick = () => finish("discard");
        replaceBtn("btn-close-save").onclick = () => finish("save");
      });
    },
    showCloseConfirm: async function (tabId, tabName) {
      const choice = await this.openCloseConfirmModal(tabName);
      if (choice === "discard") {
        const tab = editor.label.list.find((t) => t.id === tabId);
        if (tab && tab.draftId && editor.drafts && editor.drafts.remove) {
          editor.drafts.remove(tab.draftId, { silent: true });
        }
        editor.label._forceCloseTab(tabId);
      } else if (choice === "save") {
        await editor.actions.saveFile();
        const tab = editor.label.list.find((t) => t.id === tabId);
        if (tab && !tab.isDirty) {
          editor.label._forceCloseTab(tabId);
        }
      }
    },
    showUpdateModal: function (info) {
      if (!info) return;
      const modal = document.getElementById("update-modal");
      const changelogList = document.getElementById("changelog-container");
      const versionTag = document.getElementById("new-version-tag");
      const downloadBtn = document.getElementById("download-btn");
      if (!modal || !changelogList || !versionTag || !downloadBtn) return;

      const ver = String(info.version || info.latestVersion || "").trim();
      versionTag.innerText = ver ? (ver.startsWith("v") || ver.startsWith("V") ? ver : `v${ver}`) : "新版本";

      const url = String(info.downloadUrl || info.url || "").trim();
      downloadBtn.href = url || "#";
      downloadBtn.onclick = async (e) => {
        e.preventDefault();
        if (!url) {
          toast.warning("暂无可用的下载链接");
          return;
        }
        try {
          if (window.HostBridge && window.HostBridge.updates && typeof window.HostBridge.updates.openDownload === "function") {
            await window.HostBridge.updates.openDownload(url);
          } else if (window.HostBridge && window.HostBridge.app && typeof window.HostBridge.app.openExternal === "function") {
            await window.HostBridge.app.openExternal(url);
          } else {
            window.open(url, "_blank", "noopener,noreferrer");
          }
          modal.classList.add("hidden");
        } catch (err) {
          toast.error("打开下载链接失败：" + ((err && err.message) || "无法调用系统浏览器"));
        }
      };

      let items = [];
      if (Array.isArray(info.changelog)) {
        items = info.changelog.map((x) => String(x || "").trim()).filter(Boolean);
      } else if (typeof info.releaseNotes === "string" && info.releaseNotes.trim()) {
        items = info.releaseNotes.split(/\r?\n/).map((x) => x.replace(/^[-*•\s]+/, "").trim()).filter(Boolean);
      } else if (typeof info.changelog === "string" && info.changelog.trim()) {
        items = info.changelog.split(/\r?\n/).map((x) => x.replace(/^[-*•\s]+/, "").trim()).filter(Boolean);
      }
      if (!items.length) items = ["优化性能并修复已知问题"];

      const esc = (s) =>
        String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
      changelogList.innerHTML = items
        .map(
          (item) => `
            <li class="flex items-start gap-3 text-sm text-slate-600 dark:text-slate-400">
                <i class="ri-checkbox-circle-fill text-emerald-500 text-lg leading-none shrink-0"></i>
                <span>${esc(item)}</span>
            </li>
        `,
        )
        .join("");
      modal.classList.remove("hidden");
    },
    syncTransformProps: function (obj) {
      if (!obj) return;
      const d = editor.dom;
      const pxToMm = editor.utils.pxToMm.bind(editor.utils);
      const ae = document.activeElement;
      const setVal = (el, val) => {
        if (el && ae !== el) el.value = pxToMm(val).toFixed(1);
      };
      const visW = typeof obj.getScaledWidth === "function" ? obj.getScaledWidth() : (obj.width || 0) * Math.abs(obj.scaleX || 1);
      const visH = typeof obj.getScaledHeight === "function" ? obj.getScaledHeight() : (obj.height || 0) * Math.abs(obj.scaleY || 1);
      setVal(d.propLeft, obj.left);
      setVal(d.propTop, obj.top);
      setVal(d.topWidth, visW);
      if (d.topHeight && ae !== d.topHeight) {
        const isPureLine = obj.type === "line" || (editor.shapes && editor.shapes.isPureLine(obj));
        d.topHeight.value = isPureLine ? "" : pxToMm(visH).toFixed(1);
      }
      if (d.propAngle && ae !== d.propAngle) d.propAngle.value = (obj.angle || 0).toFixed(0);
    },

    togglePropsPanel: function (hasSelection) {
      const d = editor.dom;
      d.labelPropsContainer.classList.toggle("hidden", hasSelection);
      d.elementPropsContainer.classList.toggle("hidden", !hasSelection);

      if (!hasSelection) {
        editor.background.syncUI();
      }

      const elProps = d.toolbarElProps;
      if (elProps) {
        if (hasSelection) {
          elProps.classList.remove("opacity-40", "pointer-events-none");
        } else {
          elProps.classList.add("opacity-40", "pointer-events-none");
          [d.propLeft, d.propTop, d.propAngle].forEach((el) => {
            if (el) el.value = "";
          });
          if (d.topWidth && document.activeElement !== d.topWidth) d.topWidth.value = editor.state.widthMm;
          if (d.topHeight) {
            if (document.activeElement !== d.topHeight) d.topHeight.value = editor.state.heightMm;
            d.topHeight.disabled = false;
            d.topHeight.classList.remove("bg-slate-100", "text-slate-400");
          }
        }
      }
    },

    renderElementProps: function (obj) {
      const safeHex = (colorStr, defaultColor) => {
        if (!colorStr || colorStr === "transparent") return defaultColor;
        try {
          return "#" + new fabric.Color(colorStr).toHex();
        } catch (e) {
          return defaultColor;
        }
      };

      const ae = document.activeElement;
      ["left", "top"].forEach((k) => {
        let val = obj.get(k);
        const el = document.getElementById(`prop-${k}`);
        if (el && ae !== el) el.value = editor.utils.pxToMm(val).toFixed(1);
      });

      const d = editor.dom;
      const visW = typeof obj.getScaledWidth === "function" ? obj.getScaledWidth() : (obj.width || 0) * Math.abs(obj.scaleX || 1);
      const visH = typeof obj.getScaledHeight === "function" ? obj.getScaledHeight() : (obj.height || 0) * Math.abs(obj.scaleY || 1);
      if (d.topWidth && ae !== d.topWidth) d.topWidth.value = editor.utils.pxToMm(visW).toFixed(1);

      const isLine = obj.type === "line" || (editor.shapes && editor.shapes.isPureLine(obj));
      if (d.topHeight) {
        d.topHeight.disabled = isLine;
        if (isLine) {
          d.topHeight.value = "";
          d.topHeight.classList.add("bg-slate-100", "text-slate-400");
        } else {
          if (ae !== d.topHeight) d.topHeight.value = editor.utils.pxToMm(visH).toFixed(1);
          d.topHeight.classList.remove("bg-slate-100", "text-slate-400");
        }
      }

      if (d.propAngle && ae !== d.propAngle) d.propAngle.value = (obj.angle || 0).toFixed(0);

      const isOpenShape = obj.type === "line" || (editor.shapes && editor.shapes.isOpenShape(obj));
      const fillTypeEl = d.propFillType;
      const fillWrap = d.propFillColorWrapper;

      if (fillTypeEl && fillTypeEl.parentElement) {
        fillTypeEl.parentElement.style.display = isOpenShape ? "none" : "flex";
      }
      if (fillWrap) {
        fillWrap.style.display = isOpenShape ? "none" : "flex";
      }
      const syncFillUI = (type) => {
        const isNone = type === "none";
        if (d.propFillType) d.propFillType.value = isNone ? "none" : "solid";
        if (d.propFill) d.propFill.disabled = false;
        const slash = document.getElementById("prop-fill-none-slash");
        if (slash) slash.classList.toggle("hidden", !isNone);
        const lbl = document.getElementById("prop-fill-label");
        if (lbl) {
          lbl.textContent = isNone ? "无" : "实心";
          lbl.classList.toggle("text-slate-400", isNone);
          lbl.classList.toggle("text-slate-600", !isNone);
        }
        const clearBtn = document.getElementById("prop-fill-clear");
        if (clearBtn) {
          clearBtn.classList.toggle("hidden", isNone);
          clearBtn.classList.toggle("flex", !isNone);
        }
      };

      const fillType = obj.fill === "transparent" || obj.fill === null ? "none" : "solid";
      syncFillUI(fillType);
      const colorInput = d.propFill;
      if (colorInput && fillType === "solid") {
        colorInput.value = safeHex(obj.customType === "table" ? obj.tableData.data[0][0].fill : obj.fill, "#000000");
      }
      if (d.propStroke) d.propStroke.value = safeHex(obj.customType === "table" ? obj.tableData.data[0][0].stroke : obj.stroke, "#000000");
      if (d.propStrokeWidth) d.propStrokeWidth.value = obj.customType === "table" ? obj.tableData.data[0][0].strokeWidth : obj.strokeWidth || 0;

      const isTableLike = obj.customType === "table" || obj.customType === "tableEdit";
      const swapBtn = document.getElementById("btn-swap-fill-stroke");
      if (swapBtn) swapBtn.style.display = isOpenShape || isTableLike ? "none" : "flex";
      const invertRow = document.getElementById("invert-mask-row");
      if (invertRow) invertRow.style.display = isTableLike ? "none" : "flex";
      const invertCbEl = document.getElementById("prop-invert-mask");
      if (invertCbEl) invertCbEl.checked = !!obj.invertMask;

      const dashWrapper = document.getElementById("dash-array-wrapper");
      if (dashWrapper) dashWrapper.style.display = obj.customType === "table" || obj.customType === "tableEdit" ? "none" : "grid";

      const dashLenEl = document.getElementById("prop-dash-len");
      const dashGapEl = document.getElementById("prop-dash-gap");
      const radiusWrapper = document.getElementById("radius-wrapper");

      radiusWrapper?.classList.toggle("hidden", obj.type !== "rect" && obj.type !== "line");

      if (dashLenEl && dashGapEl) {
        const isSolid = !obj.strokeDashArray || obj.strokeDashArray.length === 0;
        dashLenEl.value = isSolid ? 0 : obj.strokeDashArray[0];
        dashGapEl.value = isSolid ? 0 : obj.strokeDashArray[1];
      }

      const panelNodes = [d.fontSettings, d.contentBuilder, d.barcodeGroup, d.qrcodeGroup, d.imageGroup, d.appearanceGroup, d.shapeGroup, d.svgIconGroup, d.tableGroup, d.tableGeneralGroup, d.tableCellSizeGroup];
      panelNodes.forEach((el) => el && el.classList.add("hidden"));

      const syncTableCellFontUI = (cell, { defaultTextColor = "#000000", syncTextBg = false, defaultAlignCenter = false } = {}) => {
        if (!cell) return;
        const $ = editor.ui.$;
        const ae = document.activeElement;
        const setVal = (id, val, skipIfFocused = false) => {
          const el = $(id);
          if (el && (!skipIfFocused || ae !== el)) el.value = val;
        };
        const t = (id, cond) => {
          const el = $(id);
          if (el) el.classList.toggle("active", !!cond);
        };
        setVal("prop-font-family", cell.fontFamily || "SimHei");
        setVal("prop-font-size", cell.fontSize || 14, true);
        setVal("prop-line-height", cell.lineHeight || 1.2, true);
        setVal("prop-char-spacing", (cell.charSpacing || 0) / 100, true);
        setVal("prop-text-color", safeHex(cell.textFill, defaultTextColor));
        if (syncTextBg) setVal("prop-text-bg", safeHex(cell.textBg, "#ffffff"));
        t("btn-bold", cell.fontWeight === "bold");
        t("btn-italic", cell.fontStyle === "italic");
        t("btn-underline", !!cell.underline);
        t("btn-linethrough", !!cell.linethrough);
        t("btn-align-left", cell.textAlign === "left");
        t("btn-align-center", defaultAlignCenter ? !cell.textAlign || cell.textAlign === "center" : cell.textAlign === "center");
        t("btn-align-right", cell.textAlign === "right");
        ["btn-align-justify", "btn-align-distribute"].forEach((id) => {
          const b = document.getElementById(id);
          if (b) b.classList.add("hidden");
        });
        const invertCb = $("prop-text-invert");
        const isCellInv = !!(cell.textInverted || (cell.textFill === "#ffffff" && cell.textBg === "#000000"));
        if (invertCb) invertCb.checked = isCellInv;
        const padWrap = $("text-invert-pad-wrap");
        if (padWrap) {
          padWrap.classList.toggle("hidden", !isCellInv);
          padWrap.classList.toggle("flex", isCellInv);
        }
        setVal("prop-bg-pad-top", cell.bgPadTop || 0, true);
        setVal("prop-bg-pad-bottom", cell.bgPadBottom || 0, true);
        setVal("prop-bg-pad-left", cell.bgPadLeft || 0, true);
        setVal("prop-bg-pad-right", cell.bgPadRight || 0, true);
      };

      const key = obj.customType || obj.type;
      const PANEL_MAP = {
        shape: {
          panels: [d.appearanceGroup, d.shapeGroup],
          init: () => editor.shapes && editor.shapes.syncPropPanel(obj),
        },
        svgIcon: {
          panels: [d.svgIconGroup],
          init: () => {
            if (d.propSvgColor) d.propSvgColor.value = obj.svgFillColor || "#000000";
          },
        },
        image: {
          panels: [d.imageGroup],
          init: () => editor.imageProps && editor.imageProps.syncUI(obj),
        },
        barcode: {
          panels: [d.barcodeGroup],
          init: () => editor.barcodeProps.syncUI(obj),
          withContent: true,
        },
        qrcode: {
          panels: [d.qrcodeGroup],
          init: () => editor.qrcodeProps.syncUI(obj),
          withContent: true,
        },
        text: {
          panels: [d.fontSettings],
          withText: true,
          withContent: true,
        },
        "i-text": {
          panels: [d.fontSettings],
          withText: true,
          withContent: true,
        },
        textbox: {
          panels: [d.fontSettings],
          withText: true,
          withContent: true,
        },
        table: {
          panels: [d.fontSettings, d.appearanceGroup, d.tableGeneralGroup, d.tableCellSizeGroup],
          init: () => {
            const fillWrap = d.propFillColorWrapper;
            const strokeWrap = d.propStroke ? d.propStroke.closest(".flex.flex-col") : null;
            if (fillWrap) fillWrap.style.display = "flex";
            if (strokeWrap) strokeWrap.style.display = "flex";
            if (obj.tableData) {
              const rowInput = document.getElementById("prop-table-rows");
              const colInput = document.getElementById("prop-table-cols");
              if (rowInput && document.activeElement !== rowInput) rowInput.value = obj.tableData.rows;
              if (colInput && document.activeElement !== colInput) colInput.value = obj.tableData.cols;
              if (editor.table && editor.table.syncCellSizeUI) editor.table.syncCellSizeUI(obj);

              const cell = obj.tableData.data && obj.tableData.data[0] && obj.tableData.data[0][0];
              if (cell) {
                const effFill =
                  cell.fill && cell.fill !== "transparent"
                    ? cell.fill
                    : !cell.textInverted && cell.textBg && cell.textBg !== "transparent"
                      ? cell.textBg
                      : "transparent";
                const fillType = effFill === "transparent" || !effFill ? "none" : "solid";
                syncFillUI(fillType);
                if (d.propFill) d.propFill.value = safeHex(effFill, "#ffffff");
                syncTableCellFontUI(cell, { defaultTextColor: "#334155", syncTextBg: false, defaultAlignCenter: true });
              }
            }
          },
        },
        tableEdit: {
          panels: [d.fontSettings, d.contentBuilder, d.tableCellSizeGroup, document.getElementById("table-props-group"), d.appearanceGroup],
          withContent: true,
          init: () => {
            const fillWrap = d.propFillColorWrapper;
            const strokeWrap = d.propStroke ? d.propStroke.closest(".flex.flex-col") : null;
            const dashWrap = document.getElementById("dash-array-wrapper");
            if (fillWrap) fillWrap.style.display = "flex";
            if (strokeWrap) strokeWrap.style.display = "none";
            if (dashWrap) dashWrap.style.display = "none";
            if (editor.table && editor.table.syncCellSizeUI) editor.table.syncCellSizeUI(obj);

            if (obj.cells && obj.cells.length > 0) {
              const cell = obj.cells[0];
              const effFill =
                cell.fill && cell.fill !== "transparent"
                  ? cell.fill
                  : !cell.textInverted && cell.textBg && cell.textBg !== "transparent"
                    ? cell.textBg
                    : "transparent";
              const fillType = effFill === "transparent" || !effFill ? "none" : "solid";
              syncFillUI(fillType);
              if (d.propFill) d.propFill.value = safeHex(effFill, "#ffffff");
              syncTableCellFontUI(cell, { defaultTextColor: "#000000", syncTextBg: false, defaultAlignCenter: false });
            }
          },
        },
      };

      const isShape = !["text", "i-text", "textbox", "barcode", "qrcode", "svgIcon", "image"].includes(key);
      if (isShape) d.appearanceGroup && d.appearanceGroup.classList.remove("hidden");

      const config = PANEL_MAP[key];
      if (!config) return;

      config.panels.forEach((el) => el && el.classList.remove("hidden"));
      config.init?.();
      const textTypeRow = editor.ui.$("text-type-switch-row");
      if (textTypeRow) {
        const canSwitchTextType = key === "text" || key === "i-text" || key === "textbox";
        textTypeRow.classList.toggle("hidden", !canSwitchTextType);
        if (canSwitchTextType) {
          const isPara = obj.type === "textbox";
          editor.ui.$("btn-text-type-single")?.classList.toggle("active", !isPara);
          editor.ui.$("btn-text-type-paragraph")?.classList.toggle("active", isPara);
        }
      }
      if (config.withText) {
        const $ = editor.ui.$;
        const ae = document.activeElement;
        $("prop-font-family").value = obj.fontFamily;
        if (ae !== $("prop-font-size")) $("prop-font-size").value = obj.fontSize;
        if (ae !== $("prop-line-height")) $("prop-line-height").value = obj.lineHeight || 1;
        if (ae !== $("prop-char-spacing")) $("prop-char-spacing").value = (obj.charSpacing || 0) / 100;
        $("prop-text-color").value = safeHex(obj.fill, "#000000");
        $("prop-text-bg").value = safeHex(obj.backgroundColor, "#ffffff");
        const styleMap = {
          "btn-bold": obj.fontWeight === "bold",
          "btn-italic": obj.fontStyle === "italic",
          "btn-underline": !!obj.underline,
          "btn-linethrough": !!obj.linethrough,
          "btn-align-left": obj.textAlign === "left",
          "btn-align-center": obj.textAlign === "center",
          "btn-align-right": obj.textAlign === "right",
          "btn-align-justify": obj.textAlign === "justify-left",
          "btn-align-distribute": obj.textAlign === "justify",
        };
        // 两端对齐 / 分散对齐只对段落文本有意义
        const isPara = obj.type === "textbox" && obj.customType !== "table" && obj.customType !== "tableEdit";
        ["btn-align-justify", "btn-align-distribute"].forEach((id) => {
          const b = $(id);
          if (b) b.classList.toggle("hidden", !isPara);
        });
        Object.entries(styleMap).forEach(([id, active]) => {
          const btn = $(id);
          if (btn) btn.classList.toggle("active", active);
        });
        const hasBg = !!(obj.backgroundColor && obj.backgroundColor !== "transparent");
        const isInv = !!(hasBg && (obj.textInverted || (obj.fill === "#ffffff" && obj.backgroundColor === "#000000")));
        const invertCb = $("prop-text-invert");
        if (invertCb) invertCb.checked = isInv;
        const padWrap = $("text-invert-pad-wrap");
        if (padWrap) {
          padWrap.classList.toggle("hidden", !hasBg);
          padWrap.classList.toggle("flex", hasBg);
        }
        const setPadInput = (id, v) => {
          const el = $(id);
          if (el) el.value = v || 0;
        };
        setPadInput("prop-bg-pad-top", obj.bgPadTop);
        setPadInput("prop-bg-pad-bottom", obj.bgPadBottom);
        setPadInput("prop-bg-pad-left", obj.bgPadLeft);
        setPadInput("prop-bg-pad-right", obj.bgPadRight);
      }
      const textBgWrap = editor.ui.$("prop-text-bg")?.closest(".flex.flex-col");
      if (textBgWrap) textBgWrap.style.display = key === "table" || key === "tableEdit" ? "none" : "flex";
      if (config.withContent && obj.smartConfig?.segments && d.contentBuilder) {
        d.contentBuilder.classList.remove("hidden");
        this.renderSegmentsList(obj);
      }
    },
    renderSegmentsList: function (obj) {
      const container = document.getElementById("segments-container");
      if (!container) return;
      container.innerHTML = "";
      const inputCls = "w-full border border-slate-200 rounded-md px-2 py-1.5 text-xs outline-none focus:border-blue-500 bg-white text-slate-700 transition-colors";
      const labelCls = "text-[11px] text-slate-500 mb-1 leading-none";
      obj.smartConfig.segments.forEach((seg, index) => {
        const div = document.createElement("div");
        div.className = "segment-item bg-slate-50/90 border border-slate-200 rounded-lg p-2 flex flex-col gap-2 relative group hover:border-blue-300 hover:bg-white transition-colors";
        div.addEventListener("dragstart", (e) => {
          editor.state.draggedSegmentIndex = index;
          div.classList.add("dragging");
        });
        div.addEventListener("dragend", () => {
          div.classList.remove("dragging");
          div.draggable = false;
        });
        div.addEventListener("dragover", (e) => e.preventDefault());
        div.addEventListener("drop", () => editor.ui.moveSegment(editor.state.draggedSegmentIndex, index));
        let typeOptions = "";
        editor.builder.types.forEach((t) => {
          typeOptions += `<option value="${t.val}" ${seg.type === t.val ? "selected" : ""}>${t.label}</option>`;
        });
        let controlsHtml = "";
        if (seg.type === "variable") {
          const vars = editor.variables.getAll().filter((v) => v && normalizeVarName(v.name) !== "");
          if (!vars.length) {
            controlsHtml = `<div class="text-xs text-red-500 bg-red-50 px-2 py-1.5 rounded-md border border-red-100">请先在变量面板添加变量</div>`;
          } else {
            const esc = this._escVar;
            const curAssign = normalizeVarName(obj.smartConfig && obj.smartConfig.assignToVar);
            const curVal = normalizeVarName(seg.value);
            const opts = vars
              .map((v) => {
                const vName = normalizeVarName(v.name);
                const selected = curVal === vName;
                let disabled = false;
                let suffix = "";
                if (curAssign && !selected) {
                  const candSegs = obj.smartConfig.segments.map((s, idx2) => (idx2 === index ? Object.assign({}, s, { value: vName }) : s));
                  const check = editor.builder.validateFieldBinding(obj, curAssign, candSegs);
                  if (!check.valid) {
                    disabled = true;
                    suffix = check.code === "max_depth" ? `（超过${MAX_VAR_NESTING_DEPTH}级嵌套）` : "（循环引用）";
                  }
                }
                return `<option value="${esc(vName)}" ${selected ? "selected" : ""} ${disabled ? "disabled" : ""}>${esc(vName + suffix)}</option>`;
              })
              .join("");
            const hasCurMatch = curVal && vars.some((v) => normalizeVarName(v.name) === curVal);
            const placeholderOpt = hasCurMatch ? "" : `<option value="" selected>-- 请选择变量 --</option>`;
            controlsHtml = `<select onchange="editor.ui.updateSegment(${index},'value',this.value)" class="${inputCls}">${placeholderOpt}${opts}</select>`;
          }
        } else if (seg.type === "datasource") {
          const sheetNames = (editor.excelData && editor.state.excelData.sheetNames) || [];
          let opts = "";
          if (sheetNames.length === 0) {
            opts = "<option>请先加载数据源</option>";
          } else {
            const multi = sheetNames.length > 1;
            sheetNames.forEach((sheet) => {
              const headers = editor.state.excelData.allHeaders[sheet] || [];
              headers.forEach((h) => {
                const val = multi ? `${sheet}:${h}` : h;
                const display = multi ? `${sheet}:${h}` : h;
                opts += `<option value="${val}" ${seg.value === val ? "selected" : ""}>${display}</option>`;
              });
            });
          }
          controlsHtml = `<select oninput="editor.ui.updateSegment(${index},'value',this.value)" class="${inputCls}">${opts}</select>`;
        } else if (seg.type === "serial") {
          controlsHtml = `
                               <div class="grid grid-cols-2 gap-2">
                                   <div class="flex flex-col"><label class="${labelCls}">起始</label><input type="text" value="${seg.value || "1"}" oninput="editor.ui.updateSegment(${index},'value',this.value)" class="${inputCls}"></div>
                                   <div class="flex flex-col"><label class="${labelCls}">步长</label><input type="number" value="${seg.step || 1}" min="1" oninput="editor.ui.updateSegment(${index},'step',parseInt(this.value))" class="${inputCls}"></div>
                                   <div class="flex flex-col"><label class="${labelCls}">重复</label><input type="number" value="${seg.repeat || 1}" min="1" oninput="editor.ui.updateSegment(${index},'repeat',parseInt(this.value))" class="${inputCls}"></div>
                                   <div class="flex flex-col"><label class="${labelCls}">方向</label><select oninput="editor.ui.updateSegment(${index},'direction',this.value)" class="${inputCls}">
                                       <option value="asc" ${seg.direction !== "dec" ? "selected" : ""}>递增</option>
                                       <option value="dec" ${seg.direction === "dec" ? "selected" : ""}>递减</option>
                                   </select></div>
                               </div>`;
        } else if (seg.type === "date") {
          controlsHtml = `
                               <div class="grid grid-cols-2 gap-2">
                                 <div class="flex flex-col"><label class="${labelCls}">日期格式</label><input type="text" value="${seg.value || "YYYY-MM-DD"}" oninput="editor.ui.updateSegment(${index},'value',this.value)" class="${inputCls}" placeholder="YYYY-MM-DD"></div>
                                 <div class="flex flex-col"><label class="${labelCls}">偏移天数</label><input type="number" value="${seg.offsetDays || 0}" oninput="editor.ui.updateSegment(${index},'offsetDays',parseInt(this.value) || 0)" class="${inputCls}" placeholder="±天数"></div>
                               </div>`;
        } else if (seg.type === "time") {
          controlsHtml = `
                               <div class="grid grid-cols-2 gap-2">
                                 <div class="flex flex-col"><label class="${labelCls}">时间格式</label><input type="text" value="${seg.value || "HH:mm:ss"}" oninput="editor.ui.updateSegment(${index},'value',this.value)" class="${inputCls}" placeholder="HH:mm:ss"></div>
                                 <div class="flex flex-col"><label class="${labelCls}">偏移分钟</label><input type="number" value="${seg.offsetMinutes || 0}" oninput="editor.ui.updateSegment(${index},'offsetMinutes',parseInt(this.value) || 0)" class="${inputCls}" placeholder="±分钟"></div>
                               </div>`;
        } else {
          controlsHtml = `<textarea oninput="editor.ui.updateSegment(${index},'value',this.value)" class="${inputCls} resize-y min-h-[72px]" placeholder="输入多行文本...">${seg.value || ""}</textarea>`;
        }

        div.innerHTML = `
                           <div class="flex items-center gap-1.5">
                               <i class="drag-handle ri-draggable text-slate-400 cursor-grab text-base hover:text-slate-600 transition-colors"></i>
                               <select oninput="editor.ui.updateSegmentType(${index}, this.value)" class="flex-1 border border-slate-200 rounded-md px-2 py-1 text-xs text-slate-700 bg-white outline-none focus:border-blue-500">${typeOptions}</select>
                               <button onclick="editor.ui.removeSegment(${index})" class="w-6 h-6 flex items-center justify-center rounded-md text-slate-400 hover:text-red-500 hover:bg-red-50 transition-colors cursor-pointer"><i class="ri-close-line"></i></button>
                           </div>
                           ${controlsHtml}
                       `;
        const handle = div.querySelector(".drag-handle");
        if (handle) {
          handle.addEventListener("mousedown", () => {
            div.draggable = true;
          });
          handle.addEventListener("mouseup", () => {
            div.draggable = false;
          });
          handle.addEventListener("mouseleave", () => {
            div.draggable = false;
          });
        }
        container.appendChild(div);
      });
      this.renderAssignVarSelect(obj);
    },

    _pickFirstValidVariableForObj: function (obj, candidateSegmentsFactory) {
      const vars = editor.variables.getAll().filter((v) => v && normalizeVarName(v.name) !== "");
      if (!vars.length) return "";
      const curAssign = normalizeVarName(obj && obj.smartConfig && obj.smartConfig.assignToVar);
      if (!curAssign) return normalizeVarName(vars[0].name);
      for (let i = 0; i < vars.length; i++) {
        const vName = normalizeVarName(vars[i].name);
        const candSegs = candidateSegmentsFactory(vName);
        const check = editor.builder.validateFieldBinding(obj, curAssign, candSegs);
        if (check.valid) return vName;
      }
      return "";
    },

    renderAssignVarSelect: function (obj) {
      const section = document.getElementById("assign-var-section");
      const sel = document.getElementById("prop-assign-var");
      const hint = document.getElementById("assign-var-hint");
      if (!section || !sel) return;

      const isMultiCell = !!(obj && obj.customType === "tableEdit" && (!obj.cells || obj.cells.length !== 1));
      const vars = editor.variables.getAll().filter((v) => v && normalizeVarName(v.name) !== "");
      const curAssign = isMultiCell ? "" : normalizeVarName(obj && obj.smartConfig && obj.smartConfig.assignToVar);

      sel.innerHTML = "";
      const noneOpt = document.createElement("option");
      noneOpt.value = "";
      noneOpt.textContent = "不绑定";
      sel.appendChild(noneOpt);

      if (isMultiCell) {
        section.classList.remove("hidden");
        sel.disabled = true;
        sel.value = "";
        if (hint) hint.textContent = "多选单元格时不支持绑定变量，请选中单个单元格。";
        return;
      }

      sel.disabled = false;
      const definedSet = editor.builder.getDefinedVarNames();
      const effectiveAssign = curAssign && definedSet.has(curAssign) ? curAssign : "";
      if (curAssign && !effectiveAssign && obj && obj.smartConfig) {
        obj.smartConfig.assignToVar = "";
      }

      section.classList.remove("hidden");
      vars.forEach((v) => {
        const vName = normalizeVarName(v.name);
        const opt = document.createElement("option");
        opt.value = vName;
        if (vName === effectiveAssign) {
          opt.textContent = vName;
          opt.selected = true;
        } else {
          const check = editor.builder.validateFieldBinding(obj, vName, obj.smartConfig && obj.smartConfig.segments);
          if (!check.valid) {
            opt.disabled = true;
            if (check.code === "already_bound") opt.textContent = `${vName}（已被其他字段绑定）`;
            else if (check.code === "max_depth") opt.textContent = `${vName}（超过最大${MAX_VAR_NESTING_DEPTH}级嵌套）`;
            else opt.textContent = `${vName}（会形成循环引用）`;
          } else {
            opt.textContent = vName;
          }
        }
        sel.appendChild(opt);
      });

      sel.value = effectiveAssign;

      if (hint) {
        if (!vars.length) {
          hint.textContent = "暂无全局变量，请先在顶部「变量」中创建后再绑定。";
        } else if (effectiveAssign) {
          hint.textContent = `当前字段的最终结果将实时赋值给变量「${effectiveAssign}」，支持最多 ${MAX_VAR_NESTING_DEPTH} 级嵌套引用。`;
        } else {
          hint.textContent = "将当前字段的合并值赋值给全局变量，方便其他字段直接调用。";
        }
      }
    },

    updateAssignVar: function (varName) {
      const obj = editor.canvas.getActiveObject();
      if (!obj || !obj.smartConfig) return;
      const nextVar = normalizeVarName(varName);
      const prevVar = normalizeVarName(obj.smartConfig.assignToVar);
      if (nextVar === prevVar) return;

      const check = editor.builder.validateFieldBinding(obj, nextVar, obj.smartConfig.segments);
      if (!check.valid) {
        toast.warning(check.message || "无法绑定该变量");
        this.renderAssignVarSelect(obj);
        return;
      }

      obj.smartConfig.assignToVar = nextVar;
      if (obj.customType === "tableEdit" && obj.cells && obj.cells.length === 1 && obj.cells[0]) {
        obj.cells[0].smartConfig = obj.smartConfig;
        editor.table._refreshCellBadge(obj.cells[0]);
      }

      this.renderSegmentsList(obj);
      editor.builder.refreshAllText().then(() => {
        if (editor.history && !editor.history.isProcessing) {
          editor.history.saveState();
        }
      });
    },

    addSegment: function (type) {
      const obj = editor.canvas.getActiveObject();
      if (!obj) return;
      if (!obj.smartConfig) {
        obj.smartConfig = { segments: [] };
      }

      const defaultHeader = editor.state.headers[0] || "";
      let defaultDatasource = defaultHeader;

      if (editor.excelData && editor.state.excelData.sheetNames && editor.state.excelData.sheetNames.length > 1) {
        if (defaultHeader && editor.state.excelData.currentSheet) {
          defaultDatasource = `${editor.state.excelData.currentSheet}:${defaultHeader}`;
        }
      }

      let defaultVariable = "";
      if (type === "variable") {
        defaultVariable = this._pickFirstValidVariableForObj(obj, (vName) =>
          obj.smartConfig.segments.concat([{ type: "variable", value: vName }])
        );
        if (!defaultVariable && editor.variables.getAll().length > 0 && normalizeVarName(obj.smartConfig.assignToVar)) {
          toast.warning(`没有可安全引用的变量（不可循环引用，且嵌套不能超过 ${MAX_VAR_NESTING_DEPTH} 级）`);
        }
      }

      const defaults = {
        fixed: "",
        datasource: defaultDatasource,
        variable: defaultVariable,
        serial: "1",
        date: "YYYY-MM-DD",
        time: "HH:mm:ss",
      };

      obj.smartConfig.segments.push({
        type,
        value: defaults[type] || "",
        step: 1,
        repeat: 1,
        direction: "asc",
        offsetDays: 0,
        offsetMinutes: 0,
      });

      this.renderSegmentsList(obj);
      editor.builder.refreshObjectAndRender(obj);
    },
    updateSegment: function (index, key, val) {
      const obj = editor.canvas.getActiveObject();
      if (!obj?.smartConfig?.segments[index]) return;
      const seg = obj.smartConfig.segments[index];
      const prevVal = seg[key];

      if (seg.type === "variable" && key === "value" && normalizeVarName(obj.smartConfig.assignToVar)) {
        const candSegs = obj.smartConfig.segments.map((s, i) => (i === index ? Object.assign({}, s, { value: val }) : s));
        const check = editor.builder.validateFieldBinding(obj, obj.smartConfig.assignToVar, candSegs);
        if (!check.valid) {
          toast.warning(check.message || "变量引用无效");
          this.renderSegmentsList(obj);
          return;
        }
      }

      seg[key] = val;
      if (seg.type === "variable" && key === "value" && prevVal !== val) {
        this.renderAssignVarSelect(obj);
      }
      editor.builder.refreshObjectAndRender(obj).then(() => {
        if (editor.history && !editor.history.isProcessing) {
          editor.history.saveState();
        }
      });
    },

    updateSegmentType: function (index, newType) {
      const obj = editor.canvas.getActiveObject();
      if (!obj?.smartConfig?.segments[index]) return;
      const seg = obj.smartConfig.segments[index];
      seg.type = newType;
      if (newType === "datasource") {
        const multi = editor.excelData && editor.state.excelData.sheetNames && editor.state.excelData.sheetNames.length > 1;
        const h = editor.state.headers[0] || "";
        seg.value = multi ? `${editor.state.excelData.currentSheet}:${h}` : h;
      } else if (newType === "variable") {
        seg.value = this._pickFirstValidVariableForObj(obj, (vName) =>
          obj.smartConfig.segments.map((s, i) => (i === index ? Object.assign({}, s, { type: "variable", value: vName }) : s))
        );
        if (!seg.value && editor.variables.getAll().length > 0 && normalizeVarName(obj.smartConfig.assignToVar)) {
          toast.warning(`没有可安全引用的变量（不可循环引用，且嵌套不能超过 ${MAX_VAR_NESTING_DEPTH} 级）`);
        }
      } else if (newType === "serial") seg.value = "1";
      else if (newType === "date") {
        seg.value = "YYYY-MM-DD";
        seg.offsetDays = 0;
      } else if (newType === "time") {
        seg.value = "HH:mm:ss";
        seg.offsetMinutes = 0;
      } else seg.value = "";
      this.renderSegmentsList(obj);
      editor.builder.refreshObjectAndRender(obj);
    },
    removeSegment: function (index) {
      const obj = editor.canvas.getActiveObject();
      if (!obj?.smartConfig) return;
      const hadAssignedVar = normalizeVarName(obj.smartConfig.assignToVar) !== "";
      obj.smartConfig.segments.splice(index, 1);
      if (obj.smartConfig.segments.length === 0) {
        if (obj.customType === "tableEdit") {
          obj.smartConfig.segments.push({ type: "fixed", value: "" });
          this.renderSegmentsList(obj);
          editor.builder.refreshObjectAndRender(obj);
          return;
        }
        editor.canvas.remove(obj);
        editor.canvas.discardActiveObject();
        editor.ui.togglePropsPanel(false);
        if (hadAssignedVar) {
          editor.builder.refreshAllText();
        } else {
          editor.canvas.requestRenderAll();
          if (editor.canvasNav) editor.canvasNav.updateVisibility();
        }
        return;
      }
      this.renderSegmentsList(obj);
      editor.builder.refreshObjectAndRender(obj);
    },
    moveSegment: function (from, to) {
      const obj = editor.canvas.getActiveObject();
      if (!obj?.smartConfig?.segments || from === to) return;
      const segs = obj.smartConfig.segments;
      segs.splice(to, 0, segs.splice(from, 1)[0]);
      this.renderSegmentsList(obj);
      editor.builder.refreshObjectAndRender(obj);
    },
    _escVar: function (s) {
      return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    },

    refreshVariablesLivePreview: function (resolved = null) {
      const modal = document.getElementById("variables-modal");
      const list = document.getElementById("variables-list");
      if (!modal || modal.classList.contains("hidden") || !list) return;
      const curResolved =
        resolved ||
        (() => {
          const info = editor.builder.getCurrentRowAndIndex();
          return editor.builder.resolveVariablesForContext(info.rowData, info.index, editor.state.tempPrintVars);
        })();
      const derived = (curResolved && curResolved.derivedVars) || {};
      const depths = (curResolved && curResolved.analysis && curResolved.analysis.depths) || {};
      list.querySelectorAll("[data-var-derived-preview]").forEach((el) => {
        const varId = el.getAttribute("data-var-derived-preview");
        const v = (editor.state.variables || []).find((item) => item.id === varId);
        const vName = v ? normalizeVarName(v.name) : "";
        if (vName && Object.prototype.hasOwnProperty.call(derived, vName)) {
          const depth = depths[vName];
          const depthStr = typeof depth === "number" && isFinite(depth) ? `第 ${depth} 级` : "";
          el.textContent = `由字段赋值${depthStr ? " · " + depthStr : ""} · 当前值：${derived[vName]}`;
          el.classList.remove("hidden");
        } else {
          el.classList.add("hidden");
        }
      });
    },

    // 全局变量弹窗：变量名 / 填写方式（输入框、下拉选择）/ 默认值（下拉选择支持逗号分隔多个选项，首项为默认）
    renderVariables: function () {
      const list = document.getElementById("variables-list");
      if (!list) return;
      const esc = this._escVar;
      const valPlaceholder = (type) => (type === "select" ? "多个选项用逗号隔开，首项为默认" : "默认值");
      list.innerHTML = "";
      if (!editor.state.variables.length) {
        list.innerHTML = '<div class="text-xs text-slate-400 text-center py-10">还没有变量，点击下方「新增变量」创建</div>';
        return;
      }
      const info = editor.builder.getCurrentRowAndIndex();
      const resolved = editor.builder.resolveVariablesForContext(info.rowData, info.index, editor.state.tempPrintVars);
      const derived = resolved.derivedVars || {};
      const depths = (resolved.analysis && resolved.analysis.depths) || {};

      list.insertAdjacentHTML(
        "beforeend",
        '<div class="grid grid-cols-[1fr_110px_1.5fr_28px] gap-2 px-2 text-[11px] text-slate-400"><span>变量名</span><span>填写方式</span><span>默认值</span><span></span></div>'
      );
      editor.state.variables.forEach((v) => {
        editor.variables.normalize(v);
        const vName = normalizeVarName(v.name);
        const isDerived = !!(vName && Object.prototype.hasOwnProperty.call(derived, vName));
        const depth = isDerived ? depths[vName] : 0;
        const depthStr = typeof depth === "number" && isFinite(depth) && depth > 0 ? ` · 第 ${depth} 级` : "";
        const row = document.createElement("div");
        row.className = "bg-white p-2 rounded-md border border-slate-200 shadow-sm";
        row.dataset.varId = v.id;
        row.innerHTML =
          '<div class="grid grid-cols-[1fr_110px_1.5fr_28px] gap-2 items-center">' +
          `<input type="text" data-k="name" value="${esc(v.name)}" class="min-w-0 text-xs border rounded-md px-2 py-1.5 font-semibold text-slate-600 bg-slate-50" placeholder="变量名">` +
          `<select data-k="type" class="text-xs border rounded-md px-1.5 py-1.5 text-slate-600 bg-white cursor-pointer">` +
          Object.keys(editor.variables.TYPES)
            .map((t) => `<option value="${t}" ${v.type === t ? "selected" : ""}>${editor.variables.TYPES[t]}</option>`)
            .join("") +
          "</select>" +
          `<input type="text" data-k="value" value="${esc(v.value)}" class="min-w-0 text-xs border rounded-md px-2 py-1.5 text-slate-600" placeholder="${valPlaceholder(v.type)}">` +
          '<button type="button" data-k="remove" class="text-slate-400 hover:text-red-500 px-1" title="删除变量"><i class="ri-close-line"></i></button>' +
          "</div>" +
          `<div data-var-derived-preview="${esc(v.id)}" class="${isDerived ?"" : "hidden "}mt-1.5 px-2 py-1 rounded bg-blue-50/70 border border-blue-100 text-[11px] text-blue-600 truncate">` +
          (isDerived ? `由字段赋值${depthStr} · 当前值：${esc(derived[vName])}` : "") +
          "</div>";
        list.appendChild(row);

        const valInput = row.querySelector('[data-k="value"]');
        row.querySelector('[data-k="name"]').addEventListener("input", (e) => editor.variables.update(v.id, "name", e.target.value));
        row.querySelector('[data-k="type"]').addEventListener("change", (e) => {
          const nextType = e.target.value;
          editor.variables.update(v.id, "type", nextType);
          valInput.placeholder = valPlaceholder(nextType);
        });
        valInput.addEventListener("input", (e) => editor.variables.update(v.id, "value", e.target.value));
        row.querySelector('[data-k="remove"]').addEventListener("click", () => editor.variables.remove(v.id));
      });
    },
  },

  bindPropsEvents: function () {
    this.canvas.on("mouse:down", (e) => {
      if (e.target && e.target.type !== "activeSelection") {
        if (!e.e.shiftKey) {
          editor.state.alignAnchor = e.target;
        } else if (!editor.state.alignAnchor) {
          editor.state.alignAnchor = e.target;
        }
      } else if (!e.target) {
        editor.state.alignAnchor = null;
      }
    });

    this.canvas.on("selection:created", (e) => {
      if (!this.state.suppressSelectionEvent) this.handleSelection(true);

      if (!editor.state.alignAnchor && e.selected && e.selected.length > 0) {
        editor.state.alignAnchor = e.selected[0];
      }
    });

    this.canvas.on("before:transform", (e) => {
      if (e.transform && e.target) {
        e.target.set("objectCaching", false);
      }
    });

    this.canvas.on("object:modified", (e) => {
      if (e.target) {
        e.target.set("objectCaching", true);
      }
      if (editor.snap && editor.snap.clearGuides) {
        editor.snap.clearGuides();
      }
    });

    this.canvas.on("selection:updated", (e) => {
      if (!this.state.suppressSelectionEvent) this.handleSelection(true);

      if (editor.state.alignAnchor && e.deselected && e.deselected.includes(editor.state.alignAnchor)) {
        const sel = this.canvas.getActiveObject();
        if (sel && sel.type === "activeSelection") {
          editor.state.alignAnchor = sel.getObjects()[0];
        }
      }
    });

    this.canvas.on("selection:cleared", () => {
      if (!this.state.suppressSelectionEvent) this.handleSelection(false);
      editor.state.alignAnchor = null;
      if (editor.snap && editor.snap.clearGuides) editor.snap.clearGuides();
    });
    const onTransform = this.utils.rafThrottle((e) => {
      if (e.target) this.ui.syncTransformProps(e.target);
    });

    this.canvas.on("object:moving", (e) => {
      if (editor.snap) editor.snap.handleMoving(e);
      onTransform(e);
    });
    this.canvas.on("object:resizing", (e) => {
      if (editor.snap) editor.snap.handleResizing(e);
      onTransform(e);
    });
    this.canvas.on("object:scaling", (e) => {
      if (editor.snap) editor.snap.handleScaling(e);
      const obj = e.target;
      if (obj && obj.type === "rect") {
        obj.set({
          width: obj.width * obj.scaleX,
          height: obj.height * obj.scaleY,
          scaleX: 1,
          scaleY: 1,
        });
        obj.setCoords();
      }
      onTransform(e);
    });
    this.canvas.on("object:rotating", onTransform);
    this.canvas.on("object:modified", (e) => {
      const obj = e.target;
      if (obj && obj.customType === "barcode") {
        const cfg = obj.barcodeConfig || {};
        const lastScaleX = obj.lastScaleX || obj.scaleX || 1;
        const lastScaleY = obj.lastScaleY || obj.scaleY || lastScaleX;
        const scaleChanged =
          Math.abs((obj.scaleX || 1) - lastScaleX) > 0.001 ||
          Math.abs((obj.scaleY || 1) - lastScaleY) > 0.001;
        if (!scaleChanged) {
          obj.lastScaleX = obj.scaleX || 1;
          obj.lastScaleY = obj.scaleY || 1;
          return;
        }
        const newVisualHeight = ((cfg.barHeight || 30) / lastScaleX) * (obj.scaleY || lastScaleX);
        cfg.barHeight = Math.max(10, Math.round(newVisualHeight));
        const scaleRatio = (obj.scaleX || 1) / lastScaleX;
        if (!editor.utils.isNotchedBarcode(cfg.format)) {
          if (cfg.fontSize) {
            cfg.fontSize = Math.max(6, Math.round(cfg.fontSize * scaleRatio));
          }
          if (cfg.textGap !== undefined) {
            cfg.textGap = Math.max(0, Math.round(cfg.textGap * scaleRatio));
          }
        }
        obj.set({ scaleY: obj.scaleX });
        obj.lastScaleX = obj.scaleX;
        obj.lastScaleY = obj.scaleX;
        editor.barcodeProps.syncUI(obj);
        editor.builder.refreshObjectAndRender(obj);
      } else if (obj && obj.customType === "qrcode") {
        if (Math.abs(obj.scaleX - obj.scaleY) > 0.001) {
          obj.set({ scaleY: obj.scaleX });
          editor.canvas.requestRenderAll();
        }
        editor.ui.renderElementProps(obj);
      } else if (obj && obj.type === "image" && editor.imageProps) {
        editor.imageProps.syncBoxFromTransform(obj);
      }
    });

    ["left", "top", "width", "height", "angle"].forEach((k) => {
      const el = k === "left" ? this.dom.propLeft : k === "top" ? this.dom.propTop : k === "angle" ? this.dom.propAngle : document.getElementById(`prop-${k}`);
      if (!el) return;
      el.addEventListener("input", (e) => {
        const o = this.canvas.getActiveObject();
        if (!o) return;
        let v = parseFloat(e.target.value);
        if (isNaN(v)) return;
        if (k === "width" || k === "height") v = Math.max(0.1, v);
        if (k === "angle") {
          const c = o.getCenterPoint();
          o.set({
            originX: "center",
            originY: "center",
            left: c.x,
            top: c.y,
          });
          o.set("angle", v);
          if (o.customType === "table") o.tableData.angle = v;
          o.set({
            originX: "left",
            originY: "top",
          });
          o.setPositionByOrigin(c, "center", "center");
        } else if (["left", "top"].includes(k)) {
          o.set(k, this.utils.mmToPx(v));
          if (o.customType === "table") {
            o.tableData[k] = this.utils.mmToPx(v);
          }
        } else if (k === "width") {
          const pxVal = this.utils.mmToPx(v);
          if (o.customType === "shape" && editor.shapes) editor.shapes.setDimensions(o, pxVal, null);
          else if (o.type === "rect") o.set("width", pxVal / o.scaleX);
          else if (o.type === "textbox") {
            const minW = Math.max(o.minWidth || 20, o.dynamicMinWidth || 0);
            o.set({ width: Math.max(minW, pxVal), scaleX: 1, scaleY: 1 });
          } else if (o.customType === "qrcode") {
            const sc = pxVal / (o.width || 1);
            o.set({ scaleX: sc, scaleY: sc });
          } else o.set("scaleX", pxVal / (o.width || 1));
        } else if (k === "height") {
          if (o.type === "line" || (editor.shapes && editor.shapes.isPureLine(o))) return;
          const pxVal = this.utils.mmToPx(v);
          if (o.customType === "shape" && editor.shapes) editor.shapes.setDimensions(o, null, pxVal);
          else if (o.type === "rect") o.set("height", pxVal / o.scaleY);
          else if (o.type === "textbox") {
            o.set({ boxHeight: Math.max(12, pxVal), scaleX: 1, scaleY: 1 });
          } else if (o.customType === "qrcode") {
            const sc = pxVal / (o.height || 1);
            o.set({ scaleX: sc, scaleY: sc });
          } else o.set("scaleY", pxVal / (o.height || 1));
        }
        o.setCoords();
        if (["width", "height"].includes(k) && o.type === "image" && editor.imageProps) {
          editor.imageProps.syncBoxFromTransform(o);
        }
        this.canvas.requestRenderAll();
        if (["width", "height"].includes(k) && (o.customType === "barcode" || o.customType === "qrcode")) {
          clearTimeout(o._inputTimer);
          o._inputTimer = setTimeout(() => {
            this.canvas.fire("object:modified", { target: o });
          }, 300);
        }
      });
    });

    const d = this.dom;
    const updateFillVisual = (type) => {
      const isNone = type === "none";
      if (d.propFillType) d.propFillType.value = isNone ? "none" : "solid";
      if (d.propFill) d.propFill.disabled = false;
      const slash = document.getElementById("prop-fill-none-slash");
      if (slash) slash.classList.toggle("hidden", !isNone);
      const lbl = document.getElementById("prop-fill-label");
      if (lbl) {
        lbl.textContent = isNone ? "无" : "实心";
        lbl.classList.toggle("text-slate-400", isNone);
        lbl.classList.toggle("text-slate-600", !isNone);
      }
      const clearBtn = document.getElementById("prop-fill-clear");
      if (clearBtn) {
        clearBtn.classList.toggle("hidden", isNone);
        clearBtn.classList.toggle("flex", !isNone);
      }
    };

    const fillLabelBtn = document.getElementById("prop-fill-label");
    if (fillLabelBtn && d.propFill) {
      fillLabelBtn.addEventListener("click", () => d.propFill.click());
    }
    const fillClearBtn = document.getElementById("prop-fill-clear");
    if (fillClearBtn && d.propFillType) {
      fillClearBtn.addEventListener("click", () => {
        d.propFillType.value = "none";
        d.propFillType.dispatchEvent(new Event("change"));
      });
    }

    if (d.propFillType)
      d.propFillType.addEventListener("change", (e) => {
        const o = this.canvas.getActiveObject();
        if (!o) return;
        const val = e.target.value;
        const color = val === "none" ? "transparent" : d.propFill.value;
        updateFillVisual(val);
        if (o.customType === "tableEdit" || editor.table.isEditing) {
          editor.table.applyStyle("fill", color);
          return;
        }
        if (o.customType === "table" && o.tableData) {
          const td = o.tableData;
          for (let r = 0; r < td.rows; r++) {
            for (let c = 0; c < td.cols; c++) {
              td.data[r][c].fill = color;
              if (!td.data[r][c].textInverted) td.data[r][c].textBg = "transparent";
            }
          }
          editor.table.renderGroupMode(td, o);
          if (editor.history && !editor.history.isProcessing) editor.history.saveState();
          return;
        }

        o.set("fill", color);
        this.canvas.requestRenderAll();
        if (editor.history && !editor.history.isProcessing) editor.history.saveState();
      });

    if (d.propFill) {
      d.propFill.addEventListener("input", (e) => {
        const val = e.target.value;
        const o = this.canvas.getActiveObject();
        if (!o) return;
        updateFillVisual("solid");

        if (o.customType === "tableEdit" || editor.table.isEditing) {
          editor.table.applyStyle("fill", val);
          return;
        }

        if (o.customType === "table" && o.tableData) {
          const td = o.tableData;
          for (let r = 0; r < td.rows; r++) {
            for (let c = 0; c < td.cols; c++) {
              td.data[r][c].fill = val;
              if (!td.data[r][c].textInverted) td.data[r][c].textBg = "transparent";
            }
          }
          editor.table.renderGroupMode(td, o);
          if (editor.history && !editor.history.isProcessing) editor.history.saveState();
          return;
        }
        o.set("fill", val);
        this.canvas.requestRenderAll();
      });
      d.propFill.addEventListener("change", (e) => {
        if (editor.history && !editor.history.isProcessing) editor.history.saveState();
      });
    }

    if (d.propStroke) {
      d.propStroke.addEventListener("input", (e) => {
        const val = e.target.value;
        const o = this.canvas.getActiveObject();
        if (!o) return;

        if (o.customType === "table") {
          const td = o.tableData;
          for (let r = 0; r < td.rows; r++) for (let c = 0; c < td.cols; c++) td.data[r][c].stroke = val;
          editor.table.renderGroupMode(td, o);
          if (editor.history && !editor.history.isProcessing) editor.history.saveState();
          return;
        }

        o.set("stroke", val);
        this.canvas.requestRenderAll();
      });
      d.propStroke.addEventListener("change", (e) => {
        if (editor.history && !editor.history.isProcessing) editor.history.saveState();
      });
    }

    const getAppearanceTargets = () => {
      const o = this.canvas.getActiveObject();
      if (!o) return [];
      if (o.customType === "table" || o.customType === "tableEdit") return [];
      if (o.type === "activeSelection" && typeof o.getObjects === "function") return o.getObjects();
      return [o];
    };

    const invertMaskCb = document.getElementById("prop-invert-mask");
    if (invertMaskCb) {
      invertMaskCb.addEventListener("change", (e) => {
        const targets = getAppearanceTargets();
        if (!targets.length) return;
        const on = !!e.target.checked;
        const cvs = this.canvas;
        const idxOf = (t) => cvs.getObjects().indexOf(t);
        if (on) {
          // 启用：记住原层级，并按原相对顺序置顶，使其覆盖下方所有图形
          targets
            .filter((t) => !t.invertMask)
            .sort((a, b) => idxOf(a) - idxOf(b))
            .forEach((t) => {
              t.invertPrevIndex = idxOf(t);
              cvs.bringToFront(t);
            });
        } else {
          // 关闭：按记录的原层级还原（从低到高依次插回，保证相对顺序）
          targets
            .filter((t) => t.invertMask && typeof t.invertPrevIndex === "number")
            .sort((a, b) => a.invertPrevIndex - b.invertPrevIndex)
            .forEach((t) => {
              const maxIdx = cvs.getObjects().length - 1;
              cvs.moveTo(t, Math.max(0, Math.min(t.invertPrevIndex, maxIdx)));
            });
          targets.forEach((t) => delete t.invertPrevIndex);
        }
        targets.forEach((t) => t.set({ invertMask: on, dirty: true }));
        this.canvas.requestRenderAll();
        if (editor.history && !editor.history.isProcessing) editor.history.saveState();
      });
    }

    const swapBtn = document.getElementById("btn-swap-fill-stroke");
    if (swapBtn) {
      swapBtn.addEventListener("click", () => {
        const targets = getAppearanceTargets().filter(
          (t) => !(t.type === "line" || (editor.shapes && editor.shapes.isOpenShape(t))),
        );
        if (!targets.length) return;
        const isPaint = (c) => typeof c === "string" && !!c && c !== "transparent" && c !== "none";
        targets.forEach((t) => {
          const prevFill = isPaint(t.fill) ? t.fill : "transparent";
          const prevStroke = isPaint(t.stroke) && (t.strokeWidth || 0) > 0 ? t.stroke : "transparent";
          const next = { fill: prevStroke, stroke: prevFill, dirty: true };
          if (isPaint(prevFill) && !(t.strokeWidth > 0)) next.strokeWidth = 1.5;
          t.set(next);
          t.setCoords();
        });
        this.canvas.requestRenderAll();
        const active = this.canvas.getActiveObject();
        if (active && editor.ui && editor.ui.renderElementProps) editor.ui.renderElementProps(active);
        if (editor.history && !editor.history.isProcessing) editor.history.saveState();
      });
    }

    if (d.propStrokeWidth) {
      d.propStrokeWidth.addEventListener("input", (e) => {
        let v = parseFloat(e.target.value);
        if (isNaN(v) || v < 0) v = 0.1;
        const o = this.canvas.getActiveObject();
        if (!o) return;

        if (o.customType === "table") {
          const td = o.tableData;
          for (let r = 0; r < td.rows; r++) for (let c = 0; c < td.cols; c++) td.data[r][c].strokeWidth = v;
          editor.table.renderGroupMode(td, o);
          if (editor.history && !editor.history.isProcessing) editor.history.saveState();
          return;
        }

        o.set("strokeWidth", v);
        o.setCoords();
        if (this.ui && this.ui.syncTransformProps) this.ui.syncTransformProps(o);
        this.canvas.requestRenderAll();
      });
      if (d.propRx) {
        d.propRx.addEventListener("input", (e) => {
          const o = this.canvas.getActiveObject();
          if (o && o.type === "rect") {
            let v = parseFloat(e.target.value);
            if (isNaN(v) || v < 0) v = 0;
            o.set("rx", v);
            o.set("ry", v);
            this.canvas.requestRenderAll();
          }
        });
      }
    }

    const updateDashArray = () => {
      const o = this.canvas.getActiveObject();
      if (o) {
        const len = parseFloat(document.getElementById("prop-dash-len").value);
        const gap = parseFloat(document.getElementById("prop-dash-gap").value);
        if (len > 0 && gap > 0) {
          o.set("strokeDashArray", [len, gap]);
        } else {
          o.set("strokeDashArray", null);
        }
        this.canvas.requestRenderAll();
      }
    };
    document.getElementById("prop-dash-len")?.addEventListener("input", updateDashArray);
    document.getElementById("prop-dash-gap")?.addEventListener("input", updateDashArray);

    const getRefCell = (o) => {
      if (o && o.customType === "table" && o.tableData && o.tableData.data && o.tableData.data[0]) {
        return o.tableData.data[0][0];
      }
      if (o && o.customType === "tableEdit" && o.cells && o.cells.length > 0) {
        return o.cells[0];
      }
      return o;
    };

    const setStyle = (prop, val) => {
      if (editor.table.isEditing) {
        let tProp = prop;
        if (prop === "fill") tProp = "textFill";
        if (prop === "backgroundColor") tProp = "fill";
        editor.table.applyStyle(tProp, val);
        const active = this.canvas.getActiveObject();
        if (active) this.ui.renderElementProps(active);
        return;
      }
      const o = this.canvas.getActiveObject();
      if (!o) return;
      if (o.customType === "table" && o.tableData) {
        let tProp = prop;
        if (prop === "fill") tProp = "textFill";
        if (prop === "backgroundColor") tProp = "fill";
        const td = o.tableData;
        for (let r = 0; r < td.rows; r++) {
          for (let c = 0; c < td.cols; c++) {
            td.data[r][c][tProp] = val;
          }
        }
        editor.table.renderGroupMode(td, o);
        this.ui.renderElementProps(o);
        if (editor.history && !editor.history.isProcessing) editor.history.saveState();
        return;
      }
      o.set(prop, val);
      if (prop === "backgroundColor") o.dirty = true;
      this.canvas.requestRenderAll();
      this.ui.renderElementProps(o);
    };
    const $ = this.ui.$;
    $("btn-bold").onclick = () => {
      const ref = getRefCell(this.canvas.getActiveObject());
      if (ref) setStyle("fontWeight", ref.fontWeight === "bold" ? "normal" : "bold");
    };
    $("btn-italic").onclick = () => {
      const ref = getRefCell(this.canvas.getActiveObject());
      if (ref) setStyle("fontStyle", ref.fontStyle === "italic" ? "normal" : "italic");
    };
    $("btn-underline").onclick = () => {
      const ref = getRefCell(this.canvas.getActiveObject());
      if (ref) setStyle("underline", !ref.underline);
    };
    $("btn-linethrough").onclick = () => {
      const ref = getRefCell(this.canvas.getActiveObject());
      if (ref) setStyle("linethrough", !ref.linethrough);
    };
    $("btn-align-left").onclick = () => setStyle("textAlign", "left");
    $("btn-align-center").onclick = () => setStyle("textAlign", "center");
    $("btn-align-right").onclick = () => setStyle("textAlign", "right");
    $("btn-align-justify").onclick = () => setStyle("textAlign", "justify-left");
    $("btn-align-distribute").onclick = () => setStyle("textAlign", "justify");
    $("prop-font-size").oninput = (e) => {
      const v = parseInt(e.target.value, 10);
      if (!Number.isFinite(v) || v <= 0) return;
      setStyle("fontSize", v);
    };
    $("prop-line-height").oninput = (e) => {
      const v = parseFloat(e.target.value);
      if (!Number.isFinite(v) || v <= 0) return;
      setStyle("lineHeight", v);
    };
    $("prop-char-spacing").oninput = (e) => {
      const v = parseFloat(e.target.value);
      if (!Number.isFinite(v)) return;
      setStyle("charSpacing", Math.round(v * 100));
    };
    const rowHeightInput = $("prop-table-row-height");
    if (rowHeightInput) {
      rowHeightInput.addEventListener("input", (e) => {
        if (editor.table && editor.table.setTrackSize) editor.table.setTrackSize("row", e.target.value, false);
      });
      rowHeightInput.addEventListener("change", (e) => {
        if (editor.table && editor.table.setTrackSize) editor.table.setTrackSize("row", e.target.value, true);
      });
    }
    const colWidthInput = $("prop-table-col-width");
    if (colWidthInput) {
      colWidthInput.addEventListener("input", (e) => {
        if (editor.table && editor.table.setTrackSize) editor.table.setTrackSize("col", e.target.value, false);
      });
      colWidthInput.addEventListener("change", (e) => {
        if (editor.table && editor.table.setTrackSize) editor.table.setTrackSize("col", e.target.value, true);
      });
    }
    $("prop-text-color").oninput = (e) => setStyle("fill", e.target.value);
    $("prop-text-bg").oninput = (e) => setStyle("backgroundColor", e.target.value);
    $("prop-font-family").oninput = (e) => setStyle("fontFamily", e.target.value);
    const svgColorEl = editor.dom.propSvgColor;
    if (svgColorEl) {
      svgColorEl.addEventListener("input", (e) => {
        const o = this.canvas.getActiveObject();
        if (o && o.customType === "svgIcon") {
          const newColor = e.target.value;
          o.svgFillColor = newColor;
          const applyColor = (obj, color) => {
            if (obj._objects && obj._objects.length > 0) {
              obj._objects.forEach((child) => applyColor(child, color));
            } else {
              if (obj.fill && obj.fill !== "none" && obj.fill !== "transparent") {
                obj.set("fill", color);
              }
              if (obj.stroke && obj.stroke !== "none" && obj.stroke !== "transparent") {
                obj.set("stroke", color);
              }
              if (!obj.fill && !obj.stroke) {
                obj.set("fill", color);
              }
            }
          };

          applyColor(o, newColor);
          o.set("dirty", true);
          this.canvas.requestRenderAll();
        }
      });
    }
    const invertCb = $("prop-text-invert");
    if (invertCb) {
      invertCb.onchange = (e) => {
        const checked = !!e.target.checked;
        const textCol = checked ? "#ffffff" : "#000000";
        const bgCol = checked ? "#000000" : "transparent";
        $("prop-text-color").value = textCol;
        $("prop-text-bg").value = checked ? "#000000" : "#ffffff";
        const padWrap = $("text-invert-pad-wrap");
        if (padWrap) {
          padWrap.classList.toggle("hidden", !checked);
          padWrap.classList.toggle("flex", checked);
        }

        if (editor.table.isEditing && editor.table.activeTableData) {
          editor.table.activeTableData.selectedCells.forEach((c) => {
            c.textFill = textCol;
            c.textBg = bgCol;
            c.textInverted = checked;
          });
          const prevSel = editor.table.activeTableData.selectedCells.slice();
          editor.table.renderEditMode();
          if (prevSel.length > 0 && editor.table._applySelectedCells) {
            editor.table._applySelectedCells(prevSel);
          }
          if (editor.history && !editor.history.isProcessing) editor.history.saveState();
          return;
        }
        const o = this.canvas.getActiveObject();
        if (!o) return;
        if (o.customType === "table" && o.tableData) {
          const td = o.tableData;
          for (let r = 0; r < td.rows; r++) {
            for (let c = 0; c < td.cols; c++) {
              td.data[r][c].textFill = textCol;
              td.data[r][c].textBg = bgCol;
              td.data[r][c].textInverted = checked;
            }
          }
          editor.table.renderGroupMode(td, o);
          if (editor.history && !editor.history.isProcessing) editor.history.saveState();
          return;
        }
        o.set({
          fill: textCol,
          backgroundColor: bgCol,
          textInverted: checked,
        });
        o.dirty = true;
        this.canvas.requestRenderAll();
        if (editor.history && !editor.history.isProcessing) editor.history.saveState();
      };
    }
    let saveTimeout = null;
    const saveHistory = () => {
      if (editor.history && !editor.history.isProcessing) {
        if (saveTimeout) clearTimeout(saveTimeout);
        saveTimeout = setTimeout(() => {
          editor.history.saveState();
        }, 300);
      }
    };

    const bindBgPadInput = (inputId, propName) => {
      const el = $(inputId);
      if (!el) return;
      el.addEventListener("input", () => {
        const val = Math.max(0, Math.min(200, parseFloat(el.value) || 0));
        if (editor.table.isEditing && editor.table.activeTableData) {
          editor.table.activeTableData.selectedCells.forEach((c) => {
            c[propName] = val;
          });
          const prevSel = editor.table.activeTableData.selectedCells.slice();
          editor.table.renderEditMode();
          if (prevSel.length > 0 && editor.table._applySelectedCells) {
            editor.table._applySelectedCells(prevSel);
          }
          saveHistory();
          return;
        }
        const o = this.canvas.getActiveObject();
        if (!o) return;
        if (o.customType === "table" && o.tableData) {
          const td = o.tableData;
          for (let r = 0; r < td.rows; r++) {
            for (let c = 0; c < td.cols; c++) {
              td.data[r][c][propName] = val;
            }
          }
          editor.table.renderGroupMode(td, o);
          saveHistory();
          return;
        }
        o.set(propName, val);
        o.dirty = true;
        this.canvas.requestRenderAll();
        saveHistory();
      });
    };
    bindBgPadInput("prop-bg-pad-top", "bgPadTop");
    bindBgPadInput("prop-bg-pad-bottom", "bgPadBottom");
    bindBgPadInput("prop-bg-pad-left", "bgPadLeft");
    bindBgPadInput("prop-bg-pad-right", "bgPadRight");
    this.canvas.on("object:modified", saveHistory);
    this.canvas.on("object:added", saveHistory);
    this.canvas.on("object:removed", saveHistory);
  },

  handleSelection: function (has) {
    const active = this.canvas.getActiveObject();
    const isMultiSelection = active && active.type === "activeSelection";
    if (has && !isMultiSelection) {
      this.ui.togglePropsPanel(true);
      this.ui.renderElementProps(active);
    } else {
      this.ui.togglePropsPanel(false);
    }
  },

  barcodeProps: {
    update: function (key, val) {
      const obj = editor.canvas.getActiveObject();
      if (!obj || obj.customType !== "barcode") return;
      obj.barcodeConfig = obj.barcodeConfig || {};

      if (key === "format") {
        const prevFormat = obj.barcodeConfig.format || "code128";
        const typeDef = editor.BARCODES.find((b) => b.val === val);
        if (typeDef) {
          const baseKeys = ["format", "lineColor", "bgColor", "barHeight", "barWidth", "showText", "fontSize", "textPosition", "textAlign", "textGap", "fontFamily"];
          const newConfig = {};
          baseKeys.forEach((k) => {
            if (obj.barcodeConfig[k] !== undefined) newConfig[k] = obj.barcodeConfig[k];
          });
          // Copy only non-conflicting symbology extras (never override showText / barHeight / textAlign)
          const extraCfg = editor.utils._pickBwipExtraOptions(typeDef.cfg, editor.utils._BARCODE_RESERVED_KEYS);
          Object.assign(newConfig, extraCfg);

          const wasNotched = editor.utils.isNotchedBarcode(prevFormat);
          const nextNotched = editor.utils.isNotchedBarcode(val);
          if (nextNotched && (!newConfig.fontSize || newConfig.fontSize > 10.5)) {
            newConfig.fontSize = 10;
          } else if (wasNotched && !nextNotched && newConfig.fontSize && newConfig.fontSize <= 10.5) {
            newConfig.fontSize = 16;
          }
          if (!editor.utils.supportsBarRatio(val)) {
            delete newConfig.barWidth;
          }

          obj.barcodeConfig = newConfig;
          obj._formatSwitched = true;
          if (obj.smartConfig?.segments?.length === 1 && obj.smartConfig.segments[0].type === "fixed") {
            obj.smartConfig.segments[0].value = typeDef.sample;
            editor.ui.renderSegmentsList(obj);
          }
        }
      }
      if (key === "fontSize" && editor.utils.isNotchedBarcode(obj.barcodeConfig.format)) {
        val = Math.min(10.5, Math.max(6, Number(val) || 10));
      }
      obj.barcodeConfig[key] = val;
      if (key === "showText") {
        document.getElementById("bc-text-opts").style.display = val ? "" : "none";
      }
      this.syncUI(obj);
      editor.builder.refreshObjectAndRender(obj);
    },
    syncUI: function (obj) {
      const cfg = obj.barcodeConfig || {};
      const sv = (id, val) => {
        const el = document.getElementById(id);
        if (el) {
          if (document.activeElement === el) return;
          if (el.type === "color") {
            el.value = val === "transparent" || !val ? "#ffffff" : val;
          } else {
            el.value = typeof val === "number" ? String(val) : val;
          }
        }
      };
      const sc = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.checked = !!val;
      };
      const currentFormat = cfg.format || "code128";
      const isNotched = editor.utils.isNotchedBarcode(currentFormat);
      const supportsRatio = editor.utils.supportsBarRatio(currentFormat);

      sv("bc-format", currentFormat);
      sv("bc-linecolor", cfg.lineColor || "#000000");
      sv("bc-bgcolor", cfg.bgColor || "#ffffff");
      sv("bc-height", cfg.barHeight || 60);
      sv("bc-width", supportsRatio ? (cfg.barWidth || 1) : 1);
      const widthEl = document.getElementById("bc-width");
      if (widthEl) {
        widthEl.disabled = !supportsRatio;
        widthEl.classList.toggle("opacity-50", !supportsRatio);
        widthEl.classList.toggle("cursor-not-allowed", !supportsRatio);
        widthEl.title = supportsRatio ? "宽条与窄条的比例倍数（默认 1 为标准比例）" : "当前码制为固定模数标准，不支持修改条宽比";
      }

      sc("bc-showtext", cfg.showText !== false);
      const defaultFs = isNotched ? 10 : 14;
      const shownFs = isNotched ? Math.min(10.5, Math.max(6, Number(cfg.fontSize) || 10)) : (cfg.fontSize || defaultFs);
      sv("bc-fontsize", shownFs);
      const fsEl = document.getElementById("bc-fontsize");
      if (fsEl) {
        fsEl.max = isNotched ? "10.5" : "80";
        fsEl.step = isNotched ? "0.5" : "1";
        fsEl.title = isNotched ? "商品条码字号范围为 6~10.5，以保证文字不与条码重叠" : "";
      }

      sv("bc-textpos", cfg.textPosition || "bottom");
      sv("bc-textalign", cfg.textAlign || "center");
      sv("bc-textgap", cfg.textGap !== undefined ? cfg.textGap : 2);
      sv("bc-font-family", cfg.fontFamily || "SimHei");
      ["bc-textpos", "bc-textalign"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) {
          el.disabled = isNotched;
          el.classList.toggle("opacity-50", isNotched);
          el.classList.toggle("cursor-not-allowed", isNotched);
          el.title = isNotched ? "当前商品条码的文字位置和对齐方式由标准码制固定" : "";
        }
      });

      const hasGuardOption = ["ean13", "ean8", "ean5", "ean2", "ismn", "issn"].includes(currentFormat);
      const hideGuardWrap = document.getElementById("bc-hide-guard-wrap");
      if (hideGuardWrap) {
        hideGuardWrap.classList.toggle("hidden", !hasGuardOption);
        sc("bc-hide-guard", cfg.guardwhitespace === false);
      }
      document.getElementById("bc-text-opts").style.display = cfg.showText !== false ? "" : "none";
    },
  },

  qrcodeProps: {
    update: function (key, val) {
      const obj = editor.canvas.getActiveObject();
      if (!obj || obj.customType !== "qrcode") return;
      obj.qrcodeConfig = obj.qrcodeConfig || {};

      if (key === "codeType") {
        const typeDef = editor.QRCODES.find((q) => q.val === val);
        if (typeDef) {
          const baseKeys = ["codeType", "ecLevel", "darkColor"];
          const newConfig = {};
          baseKeys.forEach((k) => {
            if (obj.qrcodeConfig[k] !== undefined) newConfig[k] = obj.qrcodeConfig[k];
          });
          const extraCfg = editor.utils._pickBwipExtraOptions(typeDef.cfg, editor.utils._QRCODE_RESERVED_KEYS);
          Object.assign(newConfig, extraCfg);
          obj.qrcodeConfig = newConfig;
          obj._formatSwitched = true;
          if (obj.smartConfig?.segments?.length === 1 && obj.smartConfig.segments[0].type === "fixed") {
            obj.smartConfig.segments[0].value = typeDef.sample;
            editor.ui.renderSegmentsList(obj);
          }
        }
        const showEc = ["qrcode", "microqrcode"].includes(val);
        const ecRow = document.getElementById("qr-eclevel-row");
        if (ecRow) ecRow.style.display = showEc ? "" : "none";
      }
      obj.qrcodeConfig[key] = val;
      this.syncUI(obj);
      editor.builder.refreshObjectAndRender(obj);
    },

    syncUI: function (obj) {
      const cfg = obj.qrcodeConfig || {};
      const sv = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.value = val;
      };

      const currentCodeType = cfg.codeType || "qrcode";
      sv("qr-codetype", currentCodeType);
      const ecVal = currentCodeType === "microqrcode" && cfg.ecLevel === "H" ? "Q" : (cfg.ecLevel || "M");
      sv("qr-eclevel", ecVal);
      const ecSelect = document.getElementById("qr-eclevel");
      if (ecSelect) {
        const optH = ecSelect.querySelector('option[value="H"]');
        if (optH) optH.disabled = currentCodeType === "microqrcode";
      }
      sv("qr-darkcolor", cfg.darkColor || "#000000");
      const showEc = ["qrcode", "microqrcode"].includes(currentCodeType);
      const ecRow = document.getElementById("qr-eclevel-row");
      if (ecRow) ecRow.style.display = showEc ? "" : "none";
    },
  },

};
