import { editor } from "./editor-instance.js";
import { Modal } from "./fabric-setup.js";

export const workspaceModule = {
  canvas: null,

  dom: {},

  state: {
    widthMm: 90,
    heightMm: 60,
    labelShape: "rect",
    viewZoom: 1,
    viewPanX: 0,
    viewPanY: 0,
    toolMode: "select",
    isDragging: false,
    lastMouseX: 0,
    lastMouseY: 0,
    suppressSelectionEvent: false,
    variables: [],
    dataRows: [],
    headers: [],
    canvasPreviewIndex: 0,
    printExcludedPages: new Set(),
    excelData: {
      workbook: null,
      sheetNames: [],
      currentSheet: "",
      sheetCache: {},
      allHeaders: {},
      firstRowAsHeader: true,
    },
    paper: {
      matchLabel: true,
      preset: "custom",
      width: 210,
      height: 297,
      landscape: false,
      marginTop: 10,
      marginLeft: 5,
      marginBottom: 10,
      marginRight: 5,
      gapX: 2,
      gapY: 2,
    },
    previewIndex: 0,
    tempPrintVars: {},
    printCopies: 1,
    printShowBorder: false,
    draggedSegmentIndex: null,
    printOffsetX: 0,
    printOffsetY: 0,
    printMode: "all",
    printRange: "",
    printColumns: 1,
    printColumnGap: 2,
    printRotation: 0,
    _clipboard: null,
  },

  init: function () {
    this.state.variables = [];
    this.state.dataRows = [];
    this.state.headers = [];
    this.dom = {
      btnUndo: document.getElementById("btn-undo"),
      btnRedo: document.getElementById("btn-redo"),
      canvasNavInput: document.getElementById("canvas-nav-input"),
      canvasNavTotal: document.getElementById("canvas-nav-total"),
      canvasDataNav: document.getElementById("canvas-data-nav"),
      zoomInput: document.getElementById("zoom-input"),
      labelPropsContainer: document.getElementById("label-props-container"),
      elementPropsContainer: document.getElementById("element-props-container"),
      toolbarElProps: document.getElementById("toolbar-el-props"),
      topWidth: document.getElementById("top-width"),
      topHeight: document.getElementById("top-height"),
      propAngle: document.getElementById("prop-angle"),
      propLeft: document.getElementById("prop-left"),
      propTop: document.getElementById("prop-top"),
      propFill: document.getElementById("prop-fill"),
      propFillType: document.getElementById("prop-fill-type"),
      propFillColorWrapper: document.getElementById("fill-color-wrapper"),
      propStroke: document.getElementById("prop-stroke"),
      propStrokeWidth: document.getElementById("prop-stroke-width"),
      tableGroup: document.getElementById("table-props-group"),
      tableGeneralGroup: document.getElementById("table-general-group"),
      tableCellSizeGroup: document.getElementById("table-cell-size-group"),
      fontSettings: document.getElementById("font-settings"),
      contentBuilder: document.getElementById("content-builder-group"),
      barcodeGroup: document.getElementById("barcode-props-group"),
      qrcodeGroup: document.getElementById("qrcode-props-group"),
      appearanceGroup: document.getElementById("appearance-group"),
      shapeGroup: document.getElementById("shape-props-group"),
      imageGroup: document.getElementById("image-props-group"),
      svgIconGroup: document.getElementById("svg-icon-props-group"),
      propSvgColor: document.getElementById("prop-svg-color"),
      workspaceContainer: document.getElementById("workspace-container"),
      startView: document.getElementById("start-view"),
      tabsContainer: document.getElementById("tabs-container"),
      excelDropZone: document.getElementById("excel-drop-zone"),
      sidebarToggle: document.getElementById("sidebar-toggle"),
      leftSidebar: document.getElementById("left-sidebar"),
      propRx: document.getElementById("prop-rx"),
      modals: {
        newFile: new Modal("new-file-modal"),
        print: new Modal("print-modal"),
        icons: new Modal("icons-modal"),
        variables: new Modal("variables-modal"),
        datasource: new Modal("datasource-modal"),
      },
    };

    this.canvas = new fabric.Canvas("c", {
      preserveObjectStacking: true,
      backgroundColor: "#ffffff",
      selection: true,
      uniScaleKey: null,
      centeredKey: "shiftKey",
      targetFindTolerance: 6,
    });

    // Render label artboard (white paper + drop shadow + clipped background image)
    // inside the full-workspace canvas so overflowing objects remain visible outside the label.
    const traceLabelShapePath = (ctx, w, h, shape) => {
      if (shape === "circle") {
        ctx.ellipse(w / 2, h / 2, Math.max(0.5, w / 2), Math.max(0.5, h / 2), 0, 0, Math.PI * 2);
      } else if (shape === "rounded") {
        const r = Math.min(editor.utils.mmToPx(3.5), Math.min(w, h) * 0.18);
        ctx.moveTo(r, 0);
        ctx.arcTo(w, 0, w, h, r);
        ctx.arcTo(w, h, 0, h, r);
        ctx.arcTo(0, h, 0, 0, r);
        ctx.arcTo(0, 0, w, 0, r);
        ctx.closePath();
      } else {
        ctx.rect(0, 0, w, h);
      }
    };

    this.canvas._renderBackground = function (ctx) {
      const vpt = this.viewportTransform || [1, 0, 0, 1, 0, 0];
      const baseW = editor.utils.mmToPx(editor.state.widthMm);
      const baseH = editor.utils.mmToPx(editor.state.heightMm);
      const bgColor = this.backgroundColor || "#ffffff";
      const bgImage = this.backgroundImage;
      const shape = this._isExporting ? "rect" : (editor.state.labelShape || "rect");

      ctx.save();
      ctx.transform(vpt[0], vpt[1], vpt[2], vpt[3], vpt[4], vpt[5]);

      if (!this._isExporting) {
        const dpr = this.getRetinaScaling ? this.getRetinaScaling() : 1;
        ctx.save();
        ctx.shadowColor = "rgba(15, 23, 42, 0.12)";
        ctx.shadowBlur = 32 * dpr;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 12 * dpr;
        ctx.fillStyle = bgColor.toLive ? bgColor.toLive(ctx, this) : bgColor;
        ctx.beginPath();
        traceLabelShapePath(ctx, baseW, baseH, shape);
        ctx.fill();
        ctx.restore();
      } else {
        ctx.fillStyle = bgColor.toLive ? bgColor.toLive(ctx, this) : bgColor;
        ctx.fillRect(0, 0, baseW, baseH);
      }

      if (bgImage) {
        ctx.save();
        ctx.beginPath();
        traceLabelShapePath(ctx, baseW, baseH, shape);
        ctx.clip();
        bgImage.render(ctx);
        ctx.restore();
      }

      // 画布网格（仅编辑视图，导出/打印不绘制）
      if (!this._isExporting && editor.snapUi && editor.snapSettings && editor.snapSettings.showGrid) {
        ctx.save();
        ctx.beginPath();
        traceLabelShapePath(ctx, baseW, baseH, shape);
        ctx.clip();
        editor.snapUi.renderGrid(ctx, baseW, baseH, this.getZoom() || 1);
        ctx.restore();
      }

      if (!this._isExporting) {
        const zoom = this.getZoom() || 1;
        ctx.strokeStyle = shape === "rect" ? "rgba(15, 23, 42, 0.08)" : "rgba(15, 23, 42, 0.12)";
        ctx.lineWidth = 1 / zoom;
        ctx.beginPath();
        traceLabelShapePath(ctx, baseW, baseH, shape);
        ctx.stroke();
      }

      ctx.restore();
    };

    // Ensure print / PDF / thumbnail / preview exports strictly capture the label artboard
    // without workspace background, drop shadow, or overflow warning borders.
    const origToCanvasElement = this.canvas.toCanvasElement.bind(this.canvas);
    this.canvas.toCanvasElement = (multiplier, cropping) => {
      const prevExporting = this.canvas._isExporting;
      this.canvas._isExporting = true;
      try {
        const hasExplicitCrop =
          cropping &&
          (cropping.left !== undefined ||
            cropping.top !== undefined ||
            cropping.width !== undefined ||
            cropping.height !== undefined);
        let effectiveCrop = cropping;
        if (!hasExplicitCrop) {
          const vpt = this.canvas.viewportTransform || [1, 0, 0, 1, 0, 0];
          const zoom = this.canvas.getZoom() || 1;
          const baseW = editor.utils.mmToPx(editor.state.widthMm);
          const baseH = editor.utils.mmToPx(editor.state.heightMm);
          effectiveCrop = Object.assign({}, cropping || {}, {
            left: vpt[4],
            top: vpt[5],
            width: baseW * zoom,
            height: baseH * zoom,
          });
        }
        return origToCanvasElement(multiplier, effectiveCrop);
      } finally {
        this.canvas._isExporting = prevExporting;
      }
    };

    this.canvas.on("after:render", (opt) => {
      const ctx = opt && opt.ctx;
      this._renderOverflowIndicators(ctx);
      if (this.snap && this.snap.renderGuides) {
        this.snap.renderGuides(ctx);
      }
    });
    const originalGetActiveObject = this.canvas.getActiveObject.bind(this.canvas);
    this.canvas.getActiveObject = function () {
      if (editor.state._mockActiveTableObj) {
        return editor.state._mockActiveTableObj;
      }
      return originalGetActiveObject();
    };
    this.label.switchTab("home");
    this.canvas.on("mouse:down", (opt) => {
      if (editor.textEdit && editor.textEdit.isEditing) {
        editor.textEdit.close(true);
      }
      editor.table.handlePointer(opt, "down");
    });
    this.canvas.on("mouse:dblclick", (opt) => {
      if (editor.table.isEditing) {
        if (opt.e && opt.e.preventDefault) opt.e.preventDefault();
        editor.table.handlePointer(opt, "dblclick");
        return;
      }
      let target = opt.target;
      if (!target || target.customType !== "table") {
        const pointer = this.canvas.getPointer(opt.e);
        const objs = this.canvas.getObjects();
        for (let i = objs.length - 1; i >= 0; i--) {
          const o = objs[i];
          if (o.customType === "table" && o.visible !== false && o.containsPoint && o.containsPoint(pointer)) {
            target = o;
            break;
          }
        }
      }
      if (target && target.customType === "table") {
        if (opt.e && opt.e.preventDefault) opt.e.preventDefault();
        editor.table.enterEditMode(target, opt.e, true);
        return;
      }
      if (target && (target.type === "text" || target.type === "i-text" || target.type === "textbox") && target.customType !== "table") {
        if (opt.e && opt.e.preventDefault) opt.e.preventDefault();
        editor.textEdit.open(target);
      }
    });
    this.canvas.on("mouse:move", (opt) => {
      if (editor.table) {
        editor.table.handlePointer(opt, "move");
      }

      if (this.ruler) {
        this.ruler.draw(opt.e.clientX, opt.e.clientY);
      }
      const t = this.canvas.getActiveObject();
      if (t && t.__corner !== t._lastHoveredCorner) {
        t._lastHoveredCorner = t.__corner;
        this.canvas.requestRenderAll();
      }
    });
    this.canvas.on("object:modified", (e) => {
      if (e.target && e.target.customType === "table") {
        const td = e.target.tableData;
        td.left = e.target.left;
        td.top = e.target.top;
        td.angle = e.target.angle || 0;

        if (e.target.scaleX !== 1 || e.target.scaleY !== 1) {
          const outer = editor.table._getOuterDimensions ? editor.table._getOuterDimensions(td) : null;
          const totalW = outer ? outer.innerWidth : td.colWidths.reduce((a, b) => a + b, 0);
          const totalH = outer ? outer.innerHeight : td.rowHeights.reduce((a, b) => a + b, 0);
          const extraW = outer ? outer.extraWidth : Math.max(0, (e.target.width || totalW) - totalW);
          const extraH = outer ? outer.extraHeight : Math.max(0, (e.target.height || totalH) - totalH);
          const targetOuterW = (e.target.width || totalW + extraW) * Math.abs(e.target.scaleX || 1);
          const targetOuterH = (e.target.height || totalH + extraH) * Math.abs(e.target.scaleY || 1);
          const ratioX = totalW > 0 ? Math.max(td.cols * 2, targetOuterW - extraW) / totalW : e.target.scaleX;
          const ratioY = totalH > 0 ? Math.max(td.rows * 2, targetOuterH - extraH) / totalH : e.target.scaleY;
          td.colWidths = td.colWidths.map((w) => Math.max(2, w * ratioX));
          td.rowHeights = td.rowHeights.map((h) => Math.max(2, h * ratioY));
          e.target.scaleX = 1;
          e.target.scaleY = 1;
          editor.table.renderGroupMode(td, e.target);
        }
      } else if (e.target && e.target.customType === "shape" && editor.shapes) {
        if (editor.shapes.bakeScale(e.target) && editor.ui) {
          editor.ui.syncTransformProps(e.target);
        }
      }
    });
    this.canvas.on("mouse:up", (opt) => {
      editor.table.handlePointer(opt, "up");
      if (this.snap && this.snap.clearGuides) this.snap.clearGuides();
    });
    this.recentFiles.render();
    if (this.recentFiles.pruneExpired) this.recentFiles.pruneExpired();
    if (this.drafts && this.drafts.init) this.drafts.init();
    if (this.recentFiles.pruneOrphanPreviews) this.recentFiles.pruneOrphanPreviews();
    if (this.recentFiles.verifyLocalFiles) this.recentFiles.verifyLocalFiles(true);
    this.page.initPresets();
    this.bindPropsEvents();
    this.initViewControls();
    this.ruler.init();
    this.fonts.init();
    this.background.initUI();
    if (this.print && this.print.initStatusPrinterUI) {
      this.print.initStatusPrinterUI();
    }
    this.initGlobalTooltipGuard();
    this.initToolbarResponsive();

    this.updateViewTransform();
    this.ui.renderVariables();

    const dz = this.dom.excelDropZone;
    if (dz) {
      dz.addEventListener("dragover", (e) => {
        e.preventDefault();
        dz.classList.add("dragover");
      });
      dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
      dz.addEventListener("drop", async (e) => {
        dz.classList.remove("dragover");
        // 桌面宿主通过 HostBridge.files.enableDrop(document) 拿到真实路径后再由 C# 读取；非宿主环境不支持读取表格
        if (editor.nativeFiles && editor.nativeFiles.isAvailable()) return;
        e.preventDefault();
        toast.error("读取表格需要桌面版宿主");
      });
    }

    const renderOptions = (id, list) => {
      const el = document.getElementById(id);
      if (el) {
        el.innerHTML = list.map((item) => `<option value="${item.val}">${item.label}</option>`).join("");
      }
    };

    renderOptions("bc-format", this.BARCODES);
    renderOptions("qr-codetype", this.QRCODES);

    // 键盘快捷键
    document.addEventListener("keydown", (e) => {
      const tag = document.activeElement.tagName;
      const isDomEditable = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || document.activeElement.isContentEditable;

      const activeObj = editor.canvas && editor.canvas.getActiveObject();
      const isCanvasTextEditing = activeObj && activeObj.isEditing;

      const editable = isDomEditable || isCanvasTextEditing;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        editor.actions.saveFile(!!e.shiftKey);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "o") {
        e.preventDefault();
        editor.actions.openFile();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") {
        e.preventDefault();
        editor.print.openModal();
        return;
      }

      if (!editable && editor.table && editor.table.isEditing) {
        if (editor.table.handleKeyDown(e)) return;
      } else if (!editable && activeObj && activeObj.customType === "table" && (e.key === "Enter" || e.key === "F2")) {
        e.preventDefault();
        editor.table.enterEditMode(activeObj, null, true);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a" && !editable) {
        e.preventDefault();
        const objs = editor.canvas.getObjects().filter((o) => o.selectable);
        if (objs.length === 0) return;
        if (objs.length === 1) {
          editor.canvas.setActiveObject(objs[0]);
        } else {
          const sel = new fabric.ActiveSelection(objs, { canvas: editor.canvas });
          editor.canvas.setActiveObject(sel);
        }
        editor.canvas.requestRenderAll();
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "g" && !editable) {
        e.preventDefault();
        if (e.shiftKey) {
          editor.actions.ungroupObjects();
        } else {
          editor.actions.groupObjects();
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "]" && !editable) {
        e.preventDefault();
        editor.actions.bringForward();
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "[" && !editable) {
        e.preventDefault();
        editor.actions.sendBackward();
      }

      if ((e.key === "Delete" || e.key === "Backspace") && !editable) {
        this.actions.deleteActive();
      }

      if (e.code === "Space" && !e.repeat && !editable) editor.tools.setMode("hand");
      if (e.key === "Shift") {
        const activeObj = editor.canvas && editor.canvas.getActiveObject();
        if (activeObj) activeObj.set({ snapAngle: 15, snapThreshold: 45 });
        if (editor.canvas) {
          editor.canvas.forEachObject((obj) => obj.set({ snapAngle: 15, snapThreshold: 45 }));
        }
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c" && !editable) editor.actions.copyActive();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "x" && !editable) {
        editor.actions.copyActive();
        editor.actions.deleteActive();
      }
      // Ctrl+V 由 smartPaste 的 paste 事件统一处理（自动识别元素 / 图片 / 表格 / 文字）
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d" && !editable) {
        e.preventDefault();
        editor.actions.copyActive();
        editor.actions.pasteActive();
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !editable) {
        e.preventDefault();
        if (e.shiftKey) {
          editor.history.redo();
        } else {
          editor.history.undo();
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y" && !editable) {
        e.preventDefault();
        editor.history.redo();
      }

      if (!editable && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
        if (activeObj) {
          e.preventDefault();
          const step = e.shiftKey ? 10 : 1;
          if (e.key === "ArrowUp") activeObj.top -= step;
          if (e.key === "ArrowDown") activeObj.top += step;
          if (e.key === "ArrowLeft") activeObj.left -= step;
          if (e.key === "ArrowRight") activeObj.left += step;
          activeObj.setCoords();
          if (activeObj.customType === "table") {
            activeObj.tableData.left = activeObj.left;
            activeObj.tableData.top = activeObj.top;
          }
          editor.canvas.fire("object:modified", { target: activeObj });

          editor.canvas.requestRenderAll();
          editor.ui.syncTransformProps(activeObj);
        }
      }
    });

    document.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-modal-close]");
      if (!btn) return;
      const key = btn.dataset.modalClose;
      const modal = editor.dom.modals[key];
      if (modal) modal.close();
    });

    document.addEventListener("keyup", (e) => {
      if (e.code === "Space") editor.tools.setMode("select");
      if (e.key === "Shift") {
        const activeObj = editor.canvas && editor.canvas.getActiveObject();
        if (activeObj) activeObj.set({ snapAngle: 0, snapThreshold: 0 });

        if (editor.canvas) {
          editor.canvas.forEachObject((obj) => obj.set({ snapAngle: 0, snapThreshold: 0 }));
        }
      }
    });

    const enforceLimits = (target) => {
      if (target.value === "") return;
      const min = target.hasAttribute("min") ? parseFloat(target.getAttribute("min")) : -Infinity;
      const max = target.hasAttribute("max") ? parseFloat(target.getAttribute("max")) : Infinity;
      let val = parseFloat(target.value);
      if (val > max) target.value = max;
      if (val < min) target.value = min;
    };

    document.addEventListener("input", (e) => {
      const target = e.target;
      if (target.tagName === "INPUT" && target.type === "number") {
        if (target.value === "") return;
        if (target.value.includes(".")) {
          const parts = target.value.split(".");
          if (parts[1].length > 1) {
            target.value = `${parts[0]}.${parts[1].substring(0, 1)}`;
          }
        }
        enforceLimits(target);
      }
    });

    document.addEventListener(
      "blur",
      (e) => {
        const target = e.target;
        if (target.tagName === "INPUT" && target.type === "number") {
          enforceLimits(target);
        }
      },
      true,
    );

    window.addEventListener("resize", () => {
      this.ruler.draw();
      this.actions.zoomToFit();
    });

    const sidebarCb = this.dom.sidebarToggle;
    if (sidebarCb && localStorage.getItem("sidebarCollapsed") === "1") {
      const sidebar = this.dom.leftSidebar;
      if (sidebar) sidebar.style.transition = "none";
      sidebarCb.checked = true;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (sidebar) sidebar.style.transition = "";
        });
      });
    }
  },

  label: {
    list: [],
    activeId: "home",
    maxLimit: 8,
    FABRIC_PROPS: [
      "smartConfig",
      "customType",
      "barcodeConfig",
      "qrcodeConfig",
      "imageConfig",
      "shapeConfig",
      "svgFillColor",
      "editable",
      "textInverted",
      "invertMask",
      "invertPrevIndex",
      "bgPadTop",
      "bgPadRight",
      "bgPadBottom",
      "bgPadLeft",
      "lockScalingX",
      "lockScalingY",
      "lockUniScaling",
      "lastScaleX",
      "lastScaleY",
      "flipX",
      "flipY",
      "tableData",
      "boxHeight",
    ],
    _untitledCounter: 1,
    _NEW_LABEL_CACHE_KEY: "novalabel_new_label_defaults_v1",

    _loadNewLabelDefaults: function () {
      try {
        const raw = localStorage.getItem(this._NEW_LABEL_CACHE_KEY);
        if (!raw) return null;
        const data = JSON.parse(raw);
        return data && typeof data === "object" ? data : null;
      } catch (_) {
        return null;
      }
    },

    _saveNewLabelDefaults: function (cfg) {
      if (!cfg || !(cfg.widthMm > 0) || !(cfg.heightMm > 0)) return;
      try {
        localStorage.setItem(this._NEW_LABEL_CACHE_KEY, JSON.stringify(cfg));
      } catch (_) {}
    },

    _applyCachedNewLabelInputs: function (cached) {
      if (!cached) return;
      const setNum = (id, val, min = 0) => {
        const el = document.getElementById(id);
        if (el && typeof val === "number" && isFinite(val) && val >= min) {
          el.value = String(val);
        }
      };
      setNum("new-label-width", cached.widthMm, 1);
      setNum("new-label-height", cached.heightMm, 1);
      setNum("new-label-cols", cached.printColumns, 1);
      setNum("new-label-col-gap", cached.printColumnGap, 0);
      setNum("new-label-paper-w", cached.paperWidth, 1);
      setNum("new-label-paper-h", cached.paperHeight, 1);
      setNum("new-label-mt", cached.marginTop, 0);
      setNum("new-label-mb", cached.marginBottom, 0);
      setNum("new-label-ml", cached.marginLeft, 0);
      setNum("new-label-mr", cached.marginRight, 0);
      setNum("new-label-gx", cached.gapX, 0);
      setNum("new-label-gy", cached.gapY, 0);
    },

    openNewModal: function () {
      if (this.list.length >= this.maxLimit) {
        return toast.warning(`数量限制，最多只能同时打开 ${this.maxLimit} 个标签`);
      }
      const nameInput = document.getElementById("new-label-name");
      if (nameInput) {
        nameInput.value = `未命名标签 ${this._untitledCounter++}`;
      }

      const cached = this._loadNewLabelDefaults();
      this._applyCachedNewLabelInputs(cached);

      this.populateNewModalPrinters();
      const targetType = cached && cached.type === "flat" ? "flat" : "roll";
      this.switchNewLabelType(targetType);

      if (cached && targetType === "flat") {
        if (typeof cached.landscape === "boolean") {
          this.setNewModalDir(cached.landscape);
        }
        const presetSel = document.getElementById("new-label-paper-preset");
        if (presetSel && cached.paperPreset) {
          if (Array.from(presetSel.options).some((o) => o.value === cached.paperPreset)) {
            presetSel.value = cached.paperPreset;
          } else {
            presetSel.value = "custom";
          }
        }
        this._applyCachedNewLabelInputs(cached);
        this.handleNewModalPaperChange();
      }

      editor.dom.modals.newFile.open();
      setTimeout(() => this.updatePreview(), 50);
      if (editor.print && !editor.print._printersLoaded) {
        editor.print.loadPrinters(false).then(() => {
          this.populateNewModalPrinters();
          const isRoll = document.getElementById("type-card-roll")?.className.includes("border-blue-500");
          if (!isRoll) {
            const prName = document.getElementById("new-label-printer-select")?.value || "";
            this.populateNewModalPaperPresets(prName, true);
            const presetSel = document.getElementById("new-label-paper-preset");
            if (cached && cached.paperPreset && presetSel && Array.from(presetSel.options).some((o) => o.value === cached.paperPreset)) {
              presetSel.value = cached.paperPreset;
            }
            this.handleNewModalPaperChange();
          }
        });
      }
    },
    populateNewModalPrinters: function (preferredPrinter = "") {
      const sel = document.getElementById("new-label-printer-select");
      if (!sel) return;
      const printers = (editor.print && Array.isArray(editor.print._printers)) ? editor.print._printers : [];
      sel.innerHTML = "";
      if (printers.length === 0) {
        const opt = document.createElement("option");
        opt.value = "";
        opt.textContent = editor.print && editor.print._printersLoaded ? "未检测到系统打印机" : "正在加载打印机...";
        sel.appendChild(opt);
        return;
      }
      const activePr = preferredPrinter || (editor.print && editor.print.getActivePrinterName ? editor.print.getActivePrinterName() : "") || printers[0].name;
      printers.forEach((pr) => {
        const opt = document.createElement("option");
        opt.value = pr.name;
        let label = pr.name;
        if (pr.isDefault) label += " [默认]";
        if (pr.isOffline) label += " (脱机)";
        opt.textContent = label;
        sel.appendChild(opt);
      });
      if (printers.some((p) => p.name === activePr)) {
        sel.value = activePr;
      } else {
        sel.value = printers[0].name;
      }
    },
    populateNewModalPaperPresets: function (printerName, selectFirstOrCustom = true) {
      const sel = document.getElementById("new-label-paper-preset");
      if (!sel) return;
      const prevVal = sel.value;
      const papers = (editor.print && editor.print.getDriverPaperPresets)
        ? editor.print.getDriverPaperPresets(printerName)
        : [];

      sel.innerHTML = "";
      const matchOpt = document.createElement("option");
      matchOpt.value = "match";
      matchOpt.textContent = "标签纸";
      sel.appendChild(matchOpt);

      const customOpt = document.createElement("option");
      customOpt.value = "custom";
      customOpt.textContent = "自定义纸张";
      sel.appendChild(customOpt);

      papers.forEach((p) => {
        const opt = document.createElement("option");
        opt.value = p.val;
        opt.textContent = p.label;
        sel.appendChild(opt);
      });

      if (selectFirstOrCustom) {
        if (papers.length > 0) {
          sel.value = papers[0].val;
        } else {
          sel.value = "custom";
          const wEl = document.getElementById("new-label-paper-w");
          const hEl = document.getElementById("new-label-paper-h");
          const isLandscape = document.getElementById("new-label-dir-l")?.classList.contains("border-blue-500");
          if (wEl) wEl.value = isLandscape ? 297 : 210;
          if (hEl) hEl.value = isLandscape ? 210 : 297;
        }
      } else if (prevVal && Array.from(sel.options).some((o) => o.value === prevVal)) {
        sel.value = prevVal;
      }
    },
    handleNewModalPrinterChange: function () {
      const prName = document.getElementById("new-label-printer-select")?.value || "";
      const isRoll = document.getElementById("type-card-roll")?.className.includes("border-blue-500");
      this.populateNewModalPaperPresets(prName, !isRoll);
      if (isRoll) {
        const sel = document.getElementById("new-label-paper-preset");
        if (sel) sel.value = "match";
      }
      this.handleNewModalPaperChange();
    },
    switchNewLabelType: function (type) {
      const isRoll = type === "roll";

      const nodes = {
        cardRoll: document.getElementById("type-card-roll"),
        cardFlat: document.getElementById("type-card-flat"),
        printerWrap: document.getElementById("new-label-printer-wrap"),
        presetWrap: document.getElementById("new-label-paper-preset-wrap"),
        rollSettings: document.getElementById("new-label-roll-settings"),
        advancedPanel: document.getElementById("new-label-advanced"),
        presetSelect: document.getElementById("new-label-paper-preset"),
      };

      const updateCardStyle = (el, isActive) => {
        const color = isActive ? "blue" : "slate";
        const weight = isActive ? "700" : "600";

        el.className = `flex-1 border-2 rounded-lg p-2 cursor-pointer flex items-center gap-2 transition-all ${isActive ? "border-blue-500 bg-blue-50 shadow-sm" : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"}`;

        el.querySelector("i").className = `iconfont ${el.id.includes("roll") ? "icon-toilet-paper1" : "icon-biaoqianzhi"} text-${isActive ? "blue-500" : "slate-400"} text-2xl`;
        el.querySelectorAll("span")[0].className = `text-sm font-semibold text-${color}-${weight} leading-tight`;
        el.querySelectorAll("span")[1].className = `text-xs text-${isActive ? "blue-400" : "slate-400"} mt-0.5`;
      };
      const advIcon = document.getElementById("advanced-icon");
      if (advIcon) advIcon.classList.toggle("rotate-180", !isRoll);
      updateCardStyle(nodes.cardRoll, isRoll);
      updateCardStyle(nodes.cardFlat, !isRoll);

      if (nodes.printerWrap) nodes.printerWrap.classList.remove("hidden");
      nodes.presetWrap.classList.toggle("hidden", isRoll);
      nodes.rollSettings.classList.toggle("hidden", !isRoll);
      nodes.advancedPanel.classList.toggle("hidden", isRoll);

      this.populateNewModalPrinters(document.getElementById("new-label-printer-select")?.value || "");
      const prName = document.getElementById("new-label-printer-select")?.value || "";
      this.populateNewModalPaperPresets(prName, !isRoll);

      if (isRoll) {
        nodes.presetSelect.value = "match";
      }

      this.handleNewModalPaperChange();
      this.updatePreview();
    },

    syncActiveTab: function () {
      if (!this.activeId || this.activeId === "home") return;
      const currentTab = this.list.find((t) => t.id === this.activeId);
      if (currentTab) {
        currentTab.canvasPreviewIndex = editor.state.canvasPreviewIndex;
        if (editor.canvas) {
          const objs = editor.canvas.getObjects();
          const toRemove = objs.filter((o) => {
            if (o.type === "text" || o.type === "textbox") {
              if (o.smartConfig && o.smartConfig.segments && o.smartConfig.segments.length === 0) return true;
              if (!o.text || o.text.trim() === "") return true;
            }
            return false;
          });
          if (toRemove.length > 0) {
            toRemove.forEach((o) => editor.canvas.remove(o));
          }
        }
        currentTab.fabricJSON = editor.canvas ? editor.canvas.toJSON(this.FABRIC_PROPS) : null;
        currentTab.widthMm = editor.state.widthMm;
        currentTab.heightMm = editor.state.heightMm;
        currentTab.labelShape = editor.state.labelShape || "rect";

        currentTab.paper = structuredClone(editor.state.paper);
        currentTab.variables = structuredClone(editor.state.variables);

        currentTab.viewZoom = editor.state.viewZoom;
        currentTab.viewPanX = editor.state.viewPanX;
        currentTab.viewPanY = editor.state.viewPanY;
        currentTab.printOffsetX = editor.state.printOffsetX;
        currentTab.printOffsetY = editor.state.printOffsetY;
        currentTab.printCopies = Math.max(1, editor.state.printCopies || 1);
        currentTab.printShowBorder = !!editor.state.printShowBorder;
        currentTab.printMode = editor.state.printMode;
        currentTab.printRange = editor.state.printRange;
        currentTab.printColumns = editor.state.printColumns;
        currentTab.printColumnGap = editor.state.printColumnGap;
        currentTab.printRotation = editor.state.printRotation;
        currentTab.printExcludedPages = Array.from(editor.state.printExcludedPages);
        currentTab.printerSettings = editor.state.printerSettings ? structuredClone(editor.state.printerSettings) : null;

        currentTab.excelData = editor.state.excelData;
        currentTab.dataRows = editor.state.dataRows;
        currentTab.headers = editor.state.headers;
      }
    },

    handleNewModalPaperChange: function () {
      const val = document.getElementById("new-label-paper-preset").value;
      if (val === "match" && !document.getElementById("new-label-paper-preset-wrap").classList.contains("hidden")) {
        this.switchNewLabelType("roll");
        return;
      }

      const isMatch = val === "match";
      const isCustom = val === "custom";
      const isLandscape = document.getElementById("new-label-dir-l")?.classList.contains("border-blue-500");
      document.getElementById("new-label-paper-wh").style.display = isCustom ? "flex" : "none";
      document.getElementById("new-label-paper-margins").style.display = isMatch ? "none" : "grid";

      const wInput = document.getElementById("new-label-paper-w");
      const hInput = document.getElementById("new-label-paper-h");
      if (isCustom) {
        let cw = parseFloat(wInput?.value) || 210;
        let ch = parseFloat(hInput?.value) || 297;
        if ((isLandscape && cw < ch) || (!isLandscape && cw > ch)) {
          const t = cw;
          cw = ch;
          ch = t;
        }
        if (wInput) wInput.value = cw;
        if (hInput) hInput.value = ch;
      } else if (!isMatch) {
        const prName = document.getElementById("new-label-printer-select")?.value || "";
        const ps = (editor.print && editor.print.findDriverPaperPreset)
          ? editor.print.findDriverPaperPreset(prName, val)
          : null;
        let pw = ps ? ps.widthMm : (editor.page.PRESETS[val] ? editor.page.PRESETS[val].w : 210);
        let ph = ps ? ps.heightMm : (editor.page.PRESETS[val] ? editor.page.PRESETS[val].h : 297);
        if ((isLandscape && pw < ph) || (!isLandscape && pw > ph)) {
          const t = pw;
          pw = ph;
          ph = t;
        }
        if (wInput) wInput.value = pw;
        if (hInput) hInput.value = ph;
      }
      this.updatePreview();
    },

    setNewModalDir: function (isLandscape) {
      const wInput = document.getElementById("new-label-paper-w");
      const hInput = document.getElementById("new-label-paper-h");
      let w = parseFloat(wInput.value),
        h = parseFloat(hInput.value);
      if ((isLandscape && w < h) || (!isLandscape && w > h)) {
        wInput.value = h;
        hInput.value = w;
      }

      const updateDirStyle = (el, isActive) => {
        el.className = `flex-1 border-2 rounded-lg p-1 cursor-pointer flex items-center justify-center gap-2 transition-all ${isActive ? "border-blue-500 bg-blue-50 shadow-sm" : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"}`;

        const i = el.querySelector("i");
        const span = el.querySelector("span");
        if (isActive) {
          i.classList.replace("text-slate-400", "text-blue-500");
          span.className = "text-xs text-blue-700";
        } else {
          i.classList.replace("text-blue-500", "text-slate-400");
          span.className = "text-xs text-slate-600";
        }
      };

      updateDirStyle(document.getElementById("new-label-dir-p"), !isLandscape);
      updateDirStyle(document.getElementById("new-label-dir-l"), isLandscape);

      this.updatePreview();
    },

    updatePreview: function () {
      const box = document.getElementById("preview-box");
      const grid = document.getElementById("preview-grid");
      if (!box || !grid) return;

      const val = (id, def = 0) => parseFloat(document.getElementById(id)?.value) || def;

      const isRoll = document.getElementById("type-card-roll").className.includes("border-blue-500");
      const lblW = val("new-label-width");
      const lblH = val("new-label-height");

      let outerW = 0,
        outerH = 0;
      let gridHtml = "";

      const PREVIEW_SIZE = 390;
      let labelIndex = 1;
      let rollCols = 1;
      if (isRoll) {
        rollCols = Math.max(1, parseInt(document.getElementById("new-label-cols")?.value, 10) || 1);
        const gapX = val("new-label-col-gap");
        outerW = lblW * rollCols + gapX * (rollCols - 1);
        outerH = lblH;
        const wPct = (lblW / outerW) * 100;
        for (let i = 0; i < rollCols; i++) {
          const leftPct = (((lblW + gapX) * i) / outerW) * 100;
          const scale = PREVIEW_SIZE / Math.max(outerW, outerH);
          const iconPx = Math.min(Math.max(Math.round(lblW * scale * 0.2), 10), 32);
          gridHtml += `<div class="absolute border border-blue-200 bg-blue-50/40 rounded-sm flex items-center justify-center" style="left:${leftPct}%; top:0%; width:${wPct}%; height:100%;"><span class="text-blue-400/70" style="font-size:${iconPx}px;pointer-events:none;">${labelIndex++}</span></div>`;
        }
      } else {
        outerW = val("new-label-paper-w", 210);
        outerH = val("new-label-paper-h", 297);

        const mt = val("new-label-mt"),
          mb = val("new-label-mb");
        const ml = val("new-label-ml"),
          mr = val("new-label-mr");
        const gx = val("new-label-gx"),
          gy = val("new-label-gy");

        const cols = Math.max(1, Math.floor((outerW - ml - mr + gx) / (lblW + gx)));
        const rows = Math.max(1, Math.floor((outerH - mt - mb + gy) / (lblH + gy)));

        if (lblW > 0 && lblH > 0 && outerW > 0 && outerH > 0) {
          const wPct = (lblW / outerW) * 100;
          const hPct = (lblH / outerH) * 100;
          const scale = PREVIEW_SIZE / Math.max(outerW, outerH);
          const iconPx = Math.min(Math.max(Math.round(Math.min(lblW, lblH) * scale * 0.2), 10), 32);
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              const leftPct = ((ml + c * (lblW + gx)) / outerW) * 100;
              const topPct = ((mt + r * (lblH + gy)) / outerH) * 100;
              gridHtml += `<div class="absolute border border-blue-200 bg-blue-50/40 rounded-sm shadow-sm flex items-center justify-center" style="left:${leftPct}%; top:${topPct}%; width:${wPct}%; height:${hPct}%;"><span class="text-blue-400/70" style="font-size:${iconPx}px;pointer-events:none;">${labelIndex++}</span></div>`;
            }
          }
        }
      }

      grid.innerHTML = gridHtml;
      document.getElementById("preview-dim-w").innerText = `${outerW.toFixed(1)} mm`;
      document.getElementById("preview-dim-h").innerText = `${outerH.toFixed(1)} mm`;

      const singleWrap = document.getElementById("preview-dim-single-wrap");
      const singleDimW = document.getElementById("preview-dim-single-w");
      if (singleWrap && singleDimW) {
        if (isRoll && rollCols > 1 && lblW > 0 && outerW > 0 && outerH > 0) {
          singleWrap.style.width = `${(lblW / outerW) * 100}%`;
          singleDimW.innerText = `${lblW.toFixed(1)} mm`;
          singleWrap.classList.remove("hidden");
        } else {
          singleWrap.classList.add("hidden");
        }
      }

      if (outerW <= 0 || outerH <= 0) {
        box.style.opacity = 0;
        return;
      }

      box.style.opacity = 1;
      const scale = PREVIEW_SIZE / Math.max(outerW, outerH);
      box.style.width = `${outerW * scale}px`;
      box.style.height = `${outerH * scale}px`;
    },

    createNewFromModal: function () {
      const name = document.getElementById("new-label-name").value || "未命名标签";
      const widthMm = parseFloat(document.getElementById("new-label-width").value) || 99;
      const heightMm = parseFloat(document.getElementById("new-label-height").value) || 67.5;

      const paperPreset = document.getElementById("new-label-paper-preset").value;
      const isMatch = paperPreset === "match";
      const isLandscape = document.getElementById("new-label-dir-l").classList.contains("border-blue-500");
      const printColumns = isMatch ? parseInt(document.getElementById("new-label-cols").value) || 1 : 1;
      const printColumnGap = isMatch ? parseFloat(document.getElementById("new-label-col-gap").value) || 0 : 0;

      const paper = {
        matchLabel: isMatch,
        preset: paperPreset,
        width: isMatch ? widthMm : parseFloat(document.getElementById("new-label-paper-w").value) || 210,
        height: isMatch ? heightMm : parseFloat(document.getElementById("new-label-paper-h").value) || 297,
        landscape: isMatch ? false : isLandscape,
        marginTop: isMatch ? 0 : parseFloat(document.getElementById("new-label-mt").value) || 0,
        marginBottom: isMatch ? 0 : parseFloat(document.getElementById("new-label-mb").value) || 0,
        marginLeft: isMatch ? 0 : parseFloat(document.getElementById("new-label-ml").value) || 0,
        marginRight: isMatch ? 0 : parseFloat(document.getElementById("new-label-mr").value) || 0,
        gapX: isMatch ? 0 : parseFloat(document.getElementById("new-label-gx").value) || 0,
        gapY: isMatch ? 0 : parseFloat(document.getElementById("new-label-gy").value) || 0,
      };

      const selectedPrinterName = document.getElementById("new-label-printer-select")?.value
        || (editor.print && editor.print.getActivePrinterName ? editor.print.getActivePrinterName() : "")
        || "";
      const boundPaperPreset = (!isMatch && paperPreset && paperPreset !== "custom" && paperPreset !== "match") ? paperPreset : "";
      const initialPrinterSettings = selectedPrinterName
        ? Object.assign({}, (editor.print && editor.print._loadPrinterPrefs ? editor.print._loadPrinterPrefs() : {}), {
            printerName: selectedPrinterName,
            paperPreset: boundPaperPreset,
            language: "AUTO",
          })
        : null;

      this._saveNewLabelDefaults({
        type: isMatch ? "roll" : "flat",
        widthMm,
        heightMm,
        printColumns,
        printColumnGap,
        paperPreset,
        paperWidth: paper.width,
        paperHeight: paper.height,
        landscape: paper.landscape,
        marginTop: paper.marginTop,
        marginBottom: paper.marginBottom,
        marginLeft: paper.marginLeft,
        marginRight: paper.marginRight,
        gapX: paper.gapX,
        gapY: paper.gapY,
      });

      const newTab = {
        id: "tab_" + Date.now(),
        name: name,
        widthMm: widthMm,
        heightMm: heightMm,
        labelShape: "rect",
        paper: structuredClone(paper),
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
        printColumns: printColumns,
        printColumnGap: printColumnGap,
        printRotation: 0,
        printExcludedPages: [],
        printerSettings: initialPrinterSettings,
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

      this.list.push(newTab);
      editor.dom.modals.newFile.close();
      this.switchTab(newTab.id);
    },

    switchTab: function (targetId) {
      const prevTab = this.activeId && this.activeId !== "home" ? this.list.find((t) => t.id === this.activeId) : null;
      if (targetId === "home") {
        this.syncActiveTab();
        if (prevTab && prevTab.isDirty && editor.drafts && editor.drafts.saveTabNow) {
          editor.drafts.saveTabNow(prevTab, true);
        }
        this.activeId = "home";
        if (editor.dom.startView) editor.dom.startView.classList.remove("hidden");
        if (editor.recentFiles) {
          editor.recentFiles.render();
          if (editor.recentFiles.verifyLocalFiles) editor.recentFiles.verifyLocalFiles(false);
        }
        this.renderTabsUI();
        return;
      }

      if (editor.dom.startView) editor.dom.startView.classList.add("hidden");

      this.syncActiveTab();
      if (prevTab && prevTab.id !== targetId && prevTab.isDirty && editor.drafts && editor.drafts.saveTabNow) {
        editor.drafts.saveTabNow(prevTab, true);
      }
      const targetTab = this.list.find((t) => t.id === targetId);
      if (!targetTab) return;
      editor.state.canvasPreviewIndex = targetTab.canvasPreviewIndex || 0;

      this.activeId = targetId;
      editor.state.widthMm = targetTab.widthMm;
      editor.state.heightMm = targetTab.heightMm;
      editor.state.labelShape = ["rect", "rounded", "circle"].includes(targetTab.labelShape) ? targetTab.labelShape : "rect";

      editor.state.paper = structuredClone(targetTab.paper);
      editor.state.variables = structuredClone(targetTab.variables);

      editor.state.viewZoom = targetTab.viewZoom || 1;
      editor.state.viewPanX = targetTab.viewPanX || 0;
      editor.state.viewPanY = targetTab.viewPanY || 0;
      editor.state.printOffsetX = targetTab.printOffsetX || 0;
      editor.state.printOffsetY = targetTab.printOffsetY || 0;
      editor.state.printCopies = Math.max(1, targetTab.printCopies || 1);
      editor.state.printShowBorder = !!targetTab.printShowBorder;
      editor.state.printMode = targetTab.printMode || "all";
      editor.state.printRange = targetTab.printRange || "";
      editor.state.printColumns = targetTab.printColumns || 1;
      editor.state.printColumnGap = targetTab.printColumnGap != null ? targetTab.printColumnGap : 2;
      editor.state.printRotation = targetTab.printRotation || 0;
      editor.state.printExcludedPages = new Set(targetTab.printExcludedPages || []);
      editor.state.printerSettings = targetTab.printerSettings ? structuredClone(targetTab.printerSettings) : null;

      editor.state.excelData = targetTab.excelData;
      editor.state.dataRows = targetTab.dataRows;
      editor.state.headers = targetTab.headers;

      this.renderTabsUI();

      if (editor.canvas) {
        editor.canvas.clear();
        editor.canvas.backgroundColor = "#ffffff";
        editor.history.isProcessing = true;
        if (targetTab.fabricJSON) {
          const preparedJSON = editor.imageProps
            ? editor.imageProps.prepareLoadedJSON(JSON.parse(JSON.stringify(targetTab.fabricJSON)))
            : targetTab.fabricJSON;
          editor.canvas.loadFromJSON(preparedJSON, () => {
            const objects = editor.canvas.getObjects();
            const tableGroups = objects.filter((o) => o.customType === "table" && o.tableData);
            tableGroups.forEach((g) => {
              editor.table.renderGroupMode(g.tableData, g);
            });
            objects.forEach((o) => {
              if (o && o.customType === "qrcode") {
                o.set("lockUniScaling", true);
                o.setControlsVisibility({ mt: false, mb: false, ml: false, mr: false });
              }
            });
            if (editor.shapes) editor.shapes.restoreLoadedShapes(editor.canvas);

            editor.canvas.requestRenderAll();
            editor.builder.refreshAllText();
            editor.updateViewTransform();
            editor.background.syncUI();
            setTimeout(() => {
              editor.history.isProcessing = false;
              editor.history.init();
            }, 50);
          });
        } else {
          editor.canvas.requestRenderAll();
          editor.updateViewTransform();
          editor.background.syncUI();
          setTimeout(() => {
            editor.history.isProcessing = false;
            editor.history.init();
          }, 50);
        }
      }
      this.syncToolbarUI();
      editor.ui.renderVariables();

      const hasData = editor.state.excelData && editor.state.excelData.workbook;
      const panel = document.getElementById("data-panel-wrap");
      const dropZone = editor.dom.excelDropZone;
      const tip = document.getElementById("datasource-tip");
      const actions = document.getElementById("data-actions");
      const rowCount = document.getElementById("data-row-count");
      const firstRowHeaderCheckbox = document.getElementById("first-row-header-checkbox");

      const toggle = (el, show, showClass = "flex") => {
        if (!el) return;
        el.classList.toggle("hidden", !show);
        if (showClass) {
          el.classList.toggle(showClass, show);
        }
      };

      toggle(panel, hasData);
      toggle(dropZone, !hasData, null);
      toggle(tip, !hasData, null);
      toggle(actions, !hasData, null);

      if (firstRowHeaderCheckbox) {
        firstRowHeaderCheckbox.checked = editor.state.excelData?.firstRowAsHeader !== false;
      }

      if (hasData) {
        editor.excelData.renderSheetTabs();
        editor.excelData.renderFieldChips(editor.state.headers);
        rowCount.innerText = `${editor.state.dataRows.length} 条记录`;
      } else {
        rowCount.innerText = "0 条记录";
      }
      if (editor.canvasNav) editor.canvasNav.updateVisibility();
    },

    _forceCloseTab: function (id) {
      const index = this.list.findIndex((t) => t.id === id);
      if (index === -1) return;

      this.list.splice(index, 1);

      if (this.list.length === 0) {
        if (editor.canvas) editor.canvas.clear();
        this.switchTab("home");
      } else if (this.activeId === id) {
        const nextTab = this.list[index] || this.list[index - 1];
        this.switchTab(nextTab.id);
      } else {
        this.renderTabsUI();
      }
    },

    closeTab: function (id, event) {
      if (event) event.stopPropagation();
      const index = this.list.findIndex((t) => t.id === id);
      if (index === -1) return;

      const tab = this.list[index];

      if (tab.isDirty) {
        if (this.activeId !== id) {
          this.switchTab(id);
        }
        editor.ui.showCloseConfirm(id, tab.name);
        return;
      }

      this._forceCloseTab(id);
    },
    renderTabsUI: function () {
      const container = editor.dom.tabsContainer;
      container.innerHTML = "";
      const isHomeActive = this.activeId === "home";
      const homeDiv = document.createElement("div");
      homeDiv.className = isHomeActive
        ? "tab-active relative cursor-pointer flex-1 w-[95px] self-stretch box-border bg-white rounded-t-[10px] z-[19] flex-shrink-0"
        : "relative cursor-pointer flex-1 w-[95px] self-stretch box-border group flex-shrink-0";

      const homeInnerClass = isHomeActive ? "tab-name w-full h-full relative inline-flex items-center" : "w-full h-full relative inline-flex items-center rounded-t-[10px] transition-colors";

      homeDiv.onclick = () => this.switchTab("home");
      homeDiv.innerHTML = `
             <div class="${homeInnerClass}">
                 <div class="w-full truncate relative">
                     <img src="./static/logo.svg"  class="m-auto h-[23px] w-auto object-contain cursor-pointer" />
                 </div>
             </div>
              <span class="absolute right-0 top-1/2 -translate-y-1/2 w-1 text-xs border-r-2 border-slate-300 ${isHomeActive ?"hidden" : ""}">&#8203;</span>
           `;
      container.appendChild(homeDiv);

      this.list.forEach((tab, index) => {
        const isActive = tab.id === this.activeId;
        const div = document.createElement("div");

        div.className = isActive
          ? "tab-active relative cursor-pointer w-[165px] self-stretch box-border bg-white rounded-t-[10px] z-[19] flex-shrink-0 -ml-[2px]"
          : "relative cursor-pointer w-[165px] self-stretch box-border group flex-shrink-0 -ml-[2px]";

        const innerBoxClass = isActive ? "tab-name w-full h-full relative inline-flex items-center" : "w-full h-full relative inline-flex items-center rounded-t-[10px] transition-colors";

        const spanClass = isActive
          ? "w-full overflow-hidden box-border text-xs truncate relative pl-[20px] pr-[32px]"
          : "w-full overflow-hidden box-border text-xs truncate relative pl-[20px] pr-[32px] border-r-2 border-slate-300";

        const closeWrapClass = isActive ? "bg-white" : "bg-[#e6e9ec] transition-colors";
        const closeIconClass = isActive ? "hover:bg-slate-100" : "hover:bg-[#cfd1d3]";
        div.onclick = () => this.switchTab(tab.id);
        const dirtyStar = tab.isDirty ? `<span class="text-red-500 font-semibold ml-1 text-base leading-[10px]">*</span>` : "";
        div.innerHTML = `
               <div class="${innerBoxClass}">
                   <div class="${spanClass}">
                       <i class="ri-file-list-line h-full text-[14px] text-[#a7a7a7]"></i>
                       <span class="truncate w-full ml-1">${tab.name}${dirtyStar}</span>
                       <div class="absolute right-0 pr-[15px] w-[25px] h-full top-1/2 -translate-y-1/2 flex items-center justify-center ${closeWrapClass} z-[20]" onclick="editor.label.closeTab('${tab.id}', event)" title="关闭">
                           <i class="ri-close-line text-[14px] text-[#a7a7a7] ${closeIconClass} hover:text-red-500 rounded-full w-[16px] h-[16px] flex items-center justify-center"></i>
                       </div>
                   </div>
               </div>
           `;
        container.appendChild(div);
      });
    },

    syncToolbarUI: function () {
      if (!this.activeId) return;
      const ui = editor.ui;
      const tW = ui.$("top-width"),
        tH = ui.$("top-height"),
        tPreset = ui.$("top-paper-preset");
      const ae = document.activeElement;
      if (tW && ae !== tW) tW.value = editor.state.widthMm;
      if (tH && ae !== tH) tH.value = editor.state.heightMm;

      const activePrinter = (editor.print && editor.print.getActivePrinterName)
        ? editor.print.getActivePrinterName()
        : "";
      if (editor.page && editor.page.refreshTopPaperPresets) {
        editor.page.refreshTopPaperPresets(activePrinter, false);
      }

      const p = editor.state.paper;
      if (tPreset) {
        const want = p.matchLabel ? "match" : (p.preset || "custom");
        if (Array.from(tPreset.options).some((o) => o.value === want)) {
          tPreset.value = want;
        } else {
          tPreset.value = p.matchLabel ? "match" : "custom";
          p.preset = tPreset.value;
        }
      }

      const isMatch = p.matchLabel;
      const isCustom = !isMatch && (p.preset === "custom" || !tPreset || tPreset.value === "custom");

      ui.show("top-paper-orientation", !isMatch);
      ui.show("top-paper-advanced", !isMatch);
      ui.show("top-paper-wh", isCustom);

      if (!isMatch) {
        const ids = ["top-paper-width", "top-paper-height", "top-margin-top", "top-margin-bottom", "top-margin-left", "top-margin-right", "top-gap-x", "top-gap-y"];
        const vals = [p.width, p.height, p.marginTop, p.marginBottom, p.marginLeft, p.marginRight, p.gapX, p.gapY];
        ids.forEach((id, i) => {
          const el = ui.$(id);
          if (el) el.value = vals[i];
        });

        const activeClass = "p-1 text-[14px] rounded bg-blue-100 text-blue-600 leading-none transition-colors";
        const inactiveClass = "p-1 text-[14px] rounded text-slate-400 hover:bg-slate-50 hover:text-slate-600 leading-none transition-colors";
        const btnP = ui.$("btn-portrait"),
          btnL = ui.$("btn-landscape");
        if (btnP) btnP.className = p.landscape ? inactiveClass : activeClass;
        if (btnL) btnL.className = p.landscape ? activeClass : inactiveClass;
      }
      if (editor.print && editor.print.syncPaperPresetFromEditor) {
        editor.print.syncPaperPresetFromEditor();
      }
      editor.updateStatusBarSizes();
    },
  },

  textEdit: {
    isEditing: false,
    editingObj: null,
    _origOpacity: 1,
    _origHasControls: true,
    _origHasBorders: true,
    _origText: "",
    _origSegments: null,
    _isComposing: false,

    _ensureTextarea: function () {
      let ta = document.getElementById("canvas-text-inline-editor");
      if (ta) return ta;
      const ws = editor.dom.workspaceContainer;
      if (!ws) return null;

      ta = document.createElement("textarea");
      ta.id = "canvas-text-inline-editor";
      ta.className = "hidden absolute z-40 bg-white/95 border border-blue-500 rounded-sm shadow-sm outline-none resize-none overflow-hidden px-0.5 py-0 text-slate-900";
      ta.style.boxSizing = "border-box";
      ta.spellcheck = false;

      ta.addEventListener("compositionstart", () => {
        this._isComposing = true;
      });
      ta.addEventListener("compositionend", () => {
        this._isComposing = false;
        this._autoResize(ta);
      });
      ta.addEventListener("input", () => {
        this._autoResize(ta);
      });
      ta.addEventListener("keydown", (e) => {
        if (this._isComposing) return;
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          this.close(false);
          return;
        }
        const isParagraph = this.editingObj && this.editingObj.type === "textbox";
        if (e.key === "Enter" && ((!isParagraph && !e.shiftKey) || (isParagraph && (e.ctrlKey || e.metaKey)))) {
          e.preventDefault();
          e.stopPropagation();
          this.close(true);
        }
      });
      ta.addEventListener("blur", () => {
        if (this.isEditing) {
          this.close(true);
        }
      });

      ws.appendChild(ta);
      return ta;
    },

    _autoResize: function (ta) {
      if (!ta || !this.editingObj) return;
      const obj = this.editingObj;
      const baseW = parseFloat(ta.dataset.baseWidth || "0") || 24;
      const baseH = parseFloat(ta.dataset.baseHeight || "0") || 18;
      if (obj.type !== "textbox") {
        const wsW = editor.dom.workspaceContainer ? editor.dom.workspaceContainer.clientWidth : 600;
        const curLeft = parseFloat(ta.style.left) || 0;
        ta.style.width = "1px";
        const neededW = Math.max(baseW, ta.scrollWidth + 6);
        ta.style.width = `${Math.min(neededW, Math.max(baseW, wsW - curLeft - 10))}px`;
      }
      ta.style.height = `${baseH}px`;
      const neededH = Math.max(baseH, ta.scrollHeight);
      ta.style.height = `${neededH}px`;
    },

    open: function (obj) {
      if (!obj) return;
      if (this.isEditing) this.close(true);

      const ta = this._ensureTextarea();
      const ws = editor.dom.workspaceContainer;
      const upper = editor.canvas && editor.canvas.upperCanvasEl;
      if (!ta || !ws || !upper) return;

      this.isEditing = true;
      this.editingObj = obj;
      this._isComposing = false;
      this._origOpacity = typeof obj.opacity === "number" ? obj.opacity : 1;
      this._origHasControls = obj.hasControls !== false;
      this._origHasBorders = obj.hasBorders !== false;
      this._origText = obj.text || "";
      this._origSegments = obj.smartConfig && Array.isArray(obj.smartConfig.segments)
        ? JSON.parse(JSON.stringify(obj.smartConfig.segments))
        : null;

      // Prepare initial editable text
      let editStr = obj.text || "";
      if (this._origSegments) {
        const allFixed = this._origSegments.every((s) => s && s.type === "fixed");
        if (allFixed) {
          editStr = this._origSegments.map((s) => s.value || "").join("");
        } else if (editor.table && typeof editor.table.segmentsToTemplate === "function") {
          editStr = editor.table.segmentsToTemplate(this._origSegments);
        }
      }

      // Hide underlying text, selection border & 8 corner control handles while editing
      obj.set({ opacity: 0, hasControls: false, hasBorders: false });
      editor.canvas.requestRenderAll();

      const canvasRect = upper.getBoundingClientRect();
      const wsRect = ws.getBoundingClientRect();
      const zoom = editor.canvas.getZoom() || 1;
      const vpt = editor.canvas.viewportTransform || [1, 0, 0, 1, 0, 0];
      const br = obj.getBoundingRect(true, true);

      const baseLeft = canvasRect.left - wsRect.left;
      const baseTop = canvasRect.top - wsRect.top;
      const objLeft = baseLeft + (br.left * vpt[0] + vpt[4]);
      const objTop = baseTop + (br.top * vpt[3] + vpt[5]);
      const isParagraph = obj.type === "textbox";
      let objW = Math.max(24, Math.round(br.width * zoom + 8));
      const objH = Math.max(18, Math.round(br.height * zoom + 2));

      const clampedLeft = Math.max(8, Math.min(objLeft, wsRect.width - objW - 10));
      const clampedTop = Math.max(8, Math.min(objTop, wsRect.height - objH - 10));

      const fontPx = Math.max(8, Math.round((obj.fontSize || 20) * (obj.scaleY || 1) * zoom));
      ta.dataset.baseWidth = String(objW);
      ta.dataset.baseHeight = String(objH);
      ta.style.left = `${Math.round(clampedLeft)}px`;
      ta.style.top = `${Math.round(clampedTop)}px`;
      ta.style.width = `${objW}px`;
      ta.style.height = `${objH}px`;
      ta.style.whiteSpace = isParagraph ? "pre-wrap" : "pre";
      ta.wrap = isParagraph ? "soft" : "off";
      ta.style.fontFamily = obj.fontFamily || "SimHei";
      ta.style.fontSize = `${fontPx}px`;
      ta.style.fontWeight = obj.fontWeight || "normal";
      ta.style.fontStyle = obj.fontStyle || "normal";
      {
        const al = obj.textAlign || "left";
        // fabric 的 justify-left = 两端对齐，justify = 分散对齐
        ta.style.textAlign = al.indexOf("justify") === 0 ? "justify" : al;
        ta.style.textAlignLast = al === "justify" ? "justify" : al.indexOf("justify-") === 0 ? al.slice(8) : "auto";
        ta.style.textJustify = "inter-character";
      }
      ta.style.lineHeight = String(obj.lineHeight || 1.2);
      ta.style.letterSpacing = `${((obj.charSpacing || 0) / 1000) * fontPx}px`;

      ta.value = editStr;
      ta.classList.remove("hidden");

      // Keep a single-line paragraph on one line when entering edit mode (compensating DOM vs Canvas font metrics)
      const isSingleLineParagraph = isParagraph && (!Array.isArray(obj._textLines) || obj._textLines.length <= 1) && !editStr.includes("\n");
      if (isSingleLineParagraph) {
        ta.style.whiteSpace = "pre";
        ta.style.width = "1px";
        const neededSingleW = Math.max(objW, ta.scrollWidth + 6);
        objW = Math.min(neededSingleW, Math.max(objW, wsRect.width - clampedLeft - 10));
        ta.dataset.baseWidth = String(objW);
        ta.style.width = `${objW}px`;
        ta.style.whiteSpace = "pre-wrap";
      }

      this._autoResize(ta);

      requestAnimationFrame(() => {
        if (!this.isEditing) return;
        ta.focus({ preventScroll: true });
        ta.select();
      });
    },

    close: function (commit = true) {
      if (!this.isEditing) return;
      const obj = this.editingObj;
      const ta = document.getElementById("canvas-text-inline-editor");
      this.isEditing = false;
      this.editingObj = null;
      this._isComposing = false;

      if (ta) ta.classList.add("hidden");
      if (!obj) return;

      obj.set({
        opacity: this._origOpacity,
        hasControls: this._origHasControls,
        hasBorders: this._origHasBorders,
      });

      if (commit && ta) {
        const newVal = ta.value;
        let changed = false;

        if (obj.smartConfig && Array.isArray(obj.smartConfig.segments)) {
          const allFixed = this._origSegments && this._origSegments.every((s) => s && s.type === "fixed");
          let nextSegments = null;
          if (allFixed) {
            const oldVal = this._origSegments.map((s) => s.value || "").join("");
            if (newVal !== oldVal) {
              nextSegments = [{ type: "fixed", value: newVal }];
            }
          } else if (editor.table && typeof editor.table.templateToSegments === "function") {
            const oldTpl = editor.table.segmentsToTemplate(this._origSegments || []);
            if (newVal !== oldTpl) {
              nextSegments = editor.table.templateToSegments(newVal, this._origSegments || []);
            }
          } else if (newVal !== this._origText) {
            nextSegments = [{ type: "fixed", value: newVal }];
          }

          if (nextSegments) {
            const assignVar = obj.smartConfig.assignToVar ? String(obj.smartConfig.assignToVar).trim() : "";
            if (assignVar && editor.builder && typeof editor.builder.validateFieldBinding === "function") {
              const check = editor.builder.validateFieldBinding(obj, assignVar, nextSegments);
              if (!check.valid) {
                toast.warning(check.message || "变量引用无效（存在循环或超过最大嵌套层级）");
                nextSegments = null;
              }
            }
            if (nextSegments) {
              obj.smartConfig.segments = nextSegments;
              changed = true;
            }
          }

          if (changed) {
            editor.builder.refreshObjectAndRender(obj);
            if (editor.ui && typeof editor.ui.renderSegmentsList === "function") {
              editor.ui.renderSegmentsList(obj);
            }
          }
        } else if (newVal !== this._origText) {
          obj.set("text", newVal);
          changed = true;
        }

        if (changed && editor.history && !editor.history.isProcessing) {
          editor.history.saveState();
        }
      }

      editor.canvas.requestRenderAll();
    },
  },

  background: {
    initUI: function () {
      const bgColorInput = document.getElementById("canvas-bg-color");
      if (bgColorInput) {
        bgColorInput.addEventListener("input", (e) => {
          editor.canvas.backgroundColor = e.target.value;
          editor.canvas.requestRenderAll();
        });
        bgColorInput.addEventListener("change", (e) => {
          if (editor.history && !editor.history.isProcessing) editor.history.saveState();
        });
      }
    },
    syncUI: function () {
      const bgColorInput = document.getElementById("canvas-bg-color");
      const colorMode = document.getElementById("bg-color-mode");
      const imgMode = document.getElementById("bg-img-mode");
      const btnAdd = document.getElementById("btn-bg-add");
      const btnRemove = document.getElementById("btn-bg-remove");

      if (bgColorInput) {
        const color = editor.canvas.backgroundColor;
        bgColorInput.value = typeof color === "string" && color.startsWith("#") ? color : "#ffffff";
      }

      if (editor.canvas.backgroundImage) {
        colorMode.style.display = "none";
        imgMode.style.display = "flex";
        btnAdd.style.display = "none";
        btnRemove.style.display = "flex";
      } else {
        colorMode.style.display = "flex";
        imgMode.style.display = "none";
        btnAdd.style.display = "flex";
        btnRemove.style.display = "none";
      }

      this.syncShapeUI();
    },
    setShape: function (shape) {
      const normalized = ["rect", "rounded", "circle"].includes(shape) ? shape : "rect";
      if (editor.state.labelShape === normalized) {
        this.syncShapeUI();
        return;
      }
      editor.state.labelShape = normalized;
      const activeTab = editor.label && editor.label.list ? editor.label.list.find((t) => t.id === editor.label.activeId) : null;
      if (activeTab) {
        activeTab.labelShape = normalized;
        activeTab.isDirty = true;
        if (editor.label.renderTabsUI) editor.label.renderTabsUI();
        if (editor.drafts && editor.drafts.scheduleSave) editor.drafts.scheduleSave(activeTab);
      }
      this.syncShapeUI();
      if (editor.canvas) editor.canvas.requestRenderAll();
    },
    syncShapeUI: function () {
      const current = ["rect", "rounded", "circle"].includes(editor.state.labelShape) ? editor.state.labelShape : "rect";
      const btns = document.querySelectorAll("#label-shape-selector .label-shape-btn");
      btns.forEach((btn) => {
        const isActive = btn.dataset.labelShape === current;
        btn.classList.toggle("border-blue-500", isActive);
        btn.classList.toggle("bg-blue-50/70", isActive);
        btn.classList.toggle("text-blue-600", isActive);
        btn.classList.toggle("border-slate-200", !isActive);
        btn.classList.toggle("bg-slate-50/70", !isActive);
        btn.classList.toggle("text-slate-500", !isActive);
        const shapeEl = btn.querySelector("rect, ellipse");
        if (shapeEl) shapeEl.setAttribute("fill-opacity", isActive ? "0.12" : "0.04");
      });
    },
    setImage: async function (input) {
      if (input.files && input.files[0]) {
        const dataUrl = await editor.utils.compressImageAsync(input.files[0]);
        fabric.Image.fromURL(dataUrl, (img) => {
          const lW = editor.utils.mmToPx(editor.state.widthMm);
          const lH = editor.utils.mmToPx(editor.state.heightMm);

          img.set({
            originX: "left",
            originY: "top",
            left: 0,
            top: 0,
            scaleX: lW / img.width,
            scaleY: lH / img.height,
          });

          editor.canvas.setBackgroundImage(img, editor.canvas.renderAll.bind(editor.canvas));
          this.syncUI();
          if (editor.history && !editor.history.isProcessing) editor.history.saveState();
        });
        input.value = "";
      }
    },
    removeImage: function () {
      editor.canvas.setBackgroundImage(null, editor.canvas.renderAll.bind(editor.canvas));
      const bgColorInput = document.getElementById("canvas-bg-color");
      if (bgColorInput) {
        bgColorInput.value = "#ffffff";
        editor.canvas.backgroundColor = "#ffffff";
      }
      this.syncUI();
      editor.canvas.requestRenderAll();
      if (editor.history && !editor.history.isProcessing) editor.history.saveState();
    },
  },

  utils: {
    mmToPx: (mm) => mm * 3.7795275591,
    pxToMm: (px) => px / 3.7795275591,
    rafThrottle: (fn) => {
      let raf = null;
      return (...args) => {
        if (raf) return;
        raf = requestAnimationFrame(() => {
          fn(...args);
          raf = null;
        });
      };
    },
    bwipLoadedFonts: new Set(),

    loadBwipFontAsync: async function (fontFamily) {
      if (!fontFamily || this.bwipLoadedFonts.has(fontFamily)) return;
      if (!window.HostBridge || !window.HostBridge.fonts || typeof window.HostBridge.fonts.getData !== "function") return;

      try {
        const res = await window.HostBridge.fonts.getData({ value: fontFamily });
        if (res && res.ok && res.dataBase64) {
          const binaryStr = atob(res.dataBase64);
          const len = binaryStr.length;
          const fontUint8 = new Uint8Array(len);
          for (let i = 0; i < len; i++) {
            fontUint8[i] = binaryStr.charCodeAt(i);
          }
          bwipjs.loadFont(fontFamily, 100, fontUint8);
          this.bwipLoadedFonts.add(fontFamily);
        }
      } catch (err) { }
    },

    compressImageAsync: function (file, maxSizeKB = 1024) {
      return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = function (e) {
          if (file.size / 1024 <= maxSizeKB) {
            resolve(e.target.result);
            return;
          }
          const img = new Image();
          img.onload = function () {
            const canvas = document.createElement("canvas");
            const ctx = canvas.getContext("2d");
            const MAX_SIZE = 1200;
            let width = img.width;
            let height = img.height;

            if (width > height && width > MAX_SIZE) {
              height *= MAX_SIZE / width;
              width = MAX_SIZE;
            } else if (height > MAX_SIZE) {
              width *= MAX_SIZE / height;
              height = MAX_SIZE;
            }
            canvas.width = Math.round(width);
            canvas.height = Math.round(height);
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            resolve(canvas.toDataURL("image/jpeg", 0.8));
          };
          img.src = e.target.result;
        };
        reader.readAsDataURL(file);
      });
    },
    isDarkColor: function (hex) {
      if (hex === "transparent" || !hex) return false;
      let c = hex.replace("#", "");
      if (c.length === 3)
        c = c
          .split("")
          .map((x) => x + x)
          .join("");
      if (c.length !== 6) return false;
      const r = parseInt(c.substr(0, 2), 16),
        g = parseInt(c.substr(2, 2), 16),
        b = parseInt(c.substr(4, 2), 16);
      return r * 0.299 + g * 0.587 + b * 0.114 < 140;
    },

    _bwipHex: function (c) {
      return c && c !== "transparent" ? c.replace("#", "") : null;
    },

    _svgToFabricGroup: function (svgStr, resolve) {
      fabric.loadSVGFromString(svgStr, (objects, svgOptions) => {
        const disableStrokeUniform = (obj) => {
          if (obj._objects) obj._objects.forEach(disableStrokeUniform);
          else obj.set("strokeUniform", false);
        };
        objects.forEach(disableStrokeUniform);
        resolve(fabric.util.groupSVGElements(objects, svgOptions));
      });
    },

    NOTCHED_BARCODES: new Set(["ean13", "ean8", "upca", "upce", "ean5", "ean2", "isbn", "ismn", "issn", "mands"]),
    BOTTOM_NOTCHED_BARCODES: new Set(["ean13", "ean8", "upca", "upce", "isbn", "ismn", "issn", "mands"]),
    TWO_WIDTH_BARCODES: new Set([
      "code39", "code39ext", "hibccode39", "rationalizedCodabar",
      "interleaved2of5", "itf14", "identcode", "leitcode",
      "industrial2of5", "iata2of5", "matrix2of5", "coop2of5", "datalogic2of5", "code2of5",
      "code11", "bc412", "msi", "plessey", "telepen", "telepennumeric",
      "code32", "pzn", "pharmacode", "pharmacode2",
    ]),
    _BARCODE_RESERVED_KEYS: new Set([
      "format", "lineColor", "bgColor", "barHeight", "barWidth", "showText",
      "fontSize", "textPosition", "textAlign", "textGap", "fontFamily",
      "bcid", "text", "scale", "height", "includetext", "textfont",
      "barcolor", "textcolor", "backgroundcolor",
      "textxalign", "textyalign", "textsize", "textyoffset",
      "barratio", "spaceratio", "guardheight", "guardwidth",
    ]),
    _QRCODE_RESERVED_KEYS: new Set([
      "codeType", "ecLevel", "darkColor",
      "bcid", "text", "scale", "barcolor",
    ]),

    isNotchedBarcode: function (format) {
      return this.NOTCHED_BARCODES.has(format || "code128");
    },

    supportsBarRatio: function (format) {
      return this.TWO_WIDTH_BARCODES.has(format || "code128");
    },

    _pickBwipExtraOptions: function (source, reservedSet) {
      const out = {};
      if (!source || typeof source !== "object") return out;
      for (const [k, v] of Object.entries(source)) {
        if (v === undefined || reservedSet.has(k)) continue;
        out[k] = v;
      }
      return out;
    },

    renderBarcodeVectorAsync: function (text, cfg, currentScale = 1) {
      return new Promise(async (resolve) => {
        try {
          const FIXED_SCALE = 3;
          const safeCfg = cfg || {};
          const format = safeCfg.format || "code128";
          const isNotched = this.NOTCHED_BARCODES.has(format);
          const isBottomNotched = this.BOTTOM_NOTCHED_BARCODES.has(format);
          const fontFamily = safeCfg.fontFamily || "SimHei";
          const showText = safeCfg.showText !== false;
          const safeScale = Math.max(Number(currentScale) || 1, 0.05);
          const typeDef = Array.isArray(editor.BARCODES) ? editor.BARCODES.find((b) => b.val === format) : null;

          // Symbology defaults first, then persisted symbology extras, then user-controlled options
          const options = {
            ...this._pickBwipExtraOptions(typeDef && typeDef.cfg, this._BARCODE_RESERVED_KEYS),
            ...this._pickBwipExtraOptions(safeCfg, this._BARCODE_RESERVED_KEYS),
            bcid: format,
            text: text,
            scale: FIXED_SCALE,
            height: Math.max(isNotched ? 6 : 2, (Number(safeCfg.barHeight) || 40) / safeScale / FIXED_SCALE),
            includetext: format === "mands" ? true : showText,
            textfont: fontFamily,
          };

          const lineC = this._bwipHex(safeCfg.lineColor);
          if (lineC) {
            options.barcolor = lineC;
            options.textcolor = lineC;
          }
          const bgC = this._bwipHex(safeCfg.bgColor);
          if (bgC) options.backgroundcolor = bgC;

          if (!showText) {
            delete options.guardwhitespace;
          } else if (!isNotched) {
            options.textxalign = safeCfg.textAlign || "center";
            options.textyalign = safeCfg.textPosition === "top" ? "above" : "below";
            const rawFs = safeCfg.fontSize !== undefined && Number.isFinite(Number(safeCfg.fontSize)) ? Number(safeCfg.fontSize) : 14;
            const rawGap = safeCfg.textGap !== undefined && Number.isFinite(Number(safeCfg.textGap)) ? Number(safeCfg.textGap) : 2;
            options.textsize = Math.max(3, rawFs / safeScale / FIXED_SCALE);
            options.textyoffset = Math.max(0, rawGap / safeScale / FIXED_SCALE);
          } else {
            // Guard-bar notched codes (EAN/UPC/ISBN/ISMN/ISSN/M&S) anchor digits inside fixed
            // module-width slots & a fixed 5pt notch: keep textsize scale-invariant and bounded
            // so digits scale proportionally with bars and never collide with bars or guard bars.
            const rawFs = safeCfg.fontSize !== undefined && Number.isFinite(Number(safeCfg.fontSize)) ? Number(safeCfg.fontSize) : 10;
            options.textsize = Math.min(10.5, Math.max(6, rawFs));
            if (isBottomNotched && safeCfg.textGap !== undefined && Number.isFinite(Number(safeCfg.textGap)) && Number(safeCfg.textGap) > 2) {
              options.textyoffset = -7 - Math.min(12, (Number(safeCfg.textGap) - 2) * 0.5);
            }
            if (options.guardwhitespace) {
              const guardSize = Math.max(1, options.textsize * 0.5);
              options.guardheight = guardSize;
              options.guardwidth = guardSize;
            }
          }

          // Only two-width linear symbologies support wide-to-narrow barratio; applying barratio
          // to modular symbologies (EAN/UPC/Code128/etc.) breaks module ratios & EAN digit alignment.
          if (this.TWO_WIDTH_BARCODES.has(format) && Number.isFinite(Number(safeCfg.barWidth)) && Number(safeCfg.barWidth) > 1) {
            const ratio = Math.min(5, Math.max(1, Number(safeCfg.barWidth)));
            options.barratio = ratio;
            options.spaceratio = ratio;
          }

          await editor.utils.loadBwipFontAsync(fontFamily);
          let svgStr = bwipjs.toSVG(options);
          // Workaround: BWIPP 2023-04-03 mands crashes when includetext=false; strip glyph fill paths instead.
          if (format === "mands" && !showText) {
            svgStr = svgStr.replace(/<path(?![^>]*stroke=)[^>]*\/>\s*/g, "");
          }
          this._svgToFabricGroup(svgStr, resolve);
        } catch (e) {
          const errSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="60"><rect width="160" height="60" fill="#fee2e2" stroke="#ef4444"/><text x="80" y="30" font-family="sans-serif" font-size="12" fill="#ef4444" text-anchor="middle">格式不符</text></svg>`;
          this._svgToFabricGroup(errSvg, resolve);
        }
      });
    },

    renderCodeVectorAsync: function (text, cfg) {
      return new Promise(async (resolve) => {
        try {
          const safeCfg = cfg || {};
          const codeType = safeCfg.codeType || "qrcode";
          const typeDef = Array.isArray(editor.QRCODES) ? editor.QRCODES.find((q) => q.val === codeType) : null;
          const options = {
            ...this._pickBwipExtraOptions(typeDef && typeDef.cfg, this._QRCODE_RESERVED_KEYS),
            ...this._pickBwipExtraOptions(safeCfg, this._QRCODE_RESERVED_KEYS),
            bcid: codeType,
            text: text,
            scale: 5,
            barcolor: this._bwipHex(safeCfg.darkColor) || "000000",
          };
          if (safeCfg.ecLevel && ["qrcode", "microqrcode"].includes(codeType)) {
            options.eclevel = codeType === "microqrcode" && safeCfg.ecLevel === "H" ? "Q" : safeCfg.ecLevel;
          }
          this._svgToFabricGroup(bwipjs.toSVG(options), resolve);
        } catch (e) {
          const errSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#fee2e2" stroke="#ef4444"/><text x="50" y="50" font-family="sans-serif" font-size="12" fill="#ef4444" text-anchor="middle">格式异常</text></svg>`;
          this._svgToFabricGroup(errSvg, resolve);
        }
      });
    },
  },

  ruler: {
    h: null,
    v: null,
    ctxH: null,
    ctxV: null,
    init: function () {
      this.h = document.getElementById("ruler-h");
      this.v = document.getElementById("ruler-v");
      this.ctxH = this.h.getContext("2d");
      this.ctxV = this.v.getContext("2d");
    },
    draw: function (mouseX, mouseY) {
      if (!this.h || !this.v) return;
      const zoom = editor.state.viewZoom;
      const container = editor.dom.workspaceContainer;
      const wrapper = document.getElementById("canvas-wrapper");
      const cw = container.clientWidth - 20,
        ch = container.clientHeight - 20;
      const dpr = window.devicePixelRatio || 1;
      this.h.width = cw * dpr;
      this.h.height = 20 * dpr;
      this.v.width = 20 * dpr;
      this.v.height = ch * dpr;
      this.ctxH.scale(dpr, dpr);
      this.ctxV.scale(dpr, dpr);
      this.ctxH.clearRect(0, 0, cw, 20);
      this.ctxV.clearRect(0, 0, 20, ch);
      this.ctxH.fillStyle = "#f8fafc";
      this.ctxH.fillRect(0, 0, cw, 20);
      this.ctxV.fillStyle = "#f8fafc";
      this.ctxV.fillRect(0, 0, 20, ch);
      const cRect = container.getBoundingClientRect();
      const vpt = (editor.canvas && editor.canvas.viewportTransform) || [1, 0, 0, 1, 0, 0];
      const startX = vpt[4] - 20,
        startY = vpt[5] - 20;
      const pxPerMm = editor.utils.mmToPx(1) * zoom;
      let stepMm = 1;
      if (pxPerMm < 4) stepMm = 5;
      if (pxPerMm < 2) stepMm = 10;
      if (pxPerMm < 0.5) stepMm = 50;
      this.ctxH.fillStyle = this.ctxV.fillStyle = "#64748b";
      this.ctxH.font = this.ctxV.font = "10px sans-serif";
      this.ctxH.strokeStyle = this.ctxV.strokeStyle = "#cbd5e1";
      this.ctxH.beginPath();
      const minMmX = Math.floor(-startX / pxPerMm),
        maxMmX = Math.ceil((cw - startX) / pxPerMm);
      for (let mm = Math.floor(minMmX / stepMm) * stepMm; mm <= maxMmX; mm += stepMm) {
        const x = startX + mm * pxPerMm,
          isMajor = mm % (stepMm * 10) === 0;
        const h = isMajor ? 12 : mm % (stepMm * 5) === 0 ? 8 : 5;
        this.ctxH.moveTo(x, 20);
        this.ctxH.lineTo(x, 20 - h);
        if (isMajor) this.ctxH.fillText(mm, x + 2, 10);
      }
      this.ctxH.stroke();
      this.ctxV.beginPath();
      const minMmY = Math.floor(-startY / pxPerMm),
        maxMmY = Math.ceil((ch - startY) / pxPerMm);
      for (let mm = Math.floor(minMmY / stepMm) * stepMm; mm <= maxMmY; mm += stepMm) {
        const y = startY + mm * pxPerMm,
          isMajor = mm % (stepMm * 10) === 0;
        const w = isMajor ? 12 : mm % (stepMm * 5) === 0 ? 8 : 5;
        this.ctxV.moveTo(20, y);
        this.ctxV.lineTo(20 - w, y);
        if (isMajor) {
          this.ctxV.save();
          this.ctxV.translate(10, y + 2);
          this.ctxV.rotate(-Math.PI / 2);
          this.ctxV.fillText(mm, 2, 0);
          this.ctxV.restore();
        }
      }
      this.ctxV.stroke();
      if (mouseX !== undefined) {
        const relX = mouseX - cRect.left - 20,
          relY = mouseY - cRect.top - 20;
        if (relX >= 0 && relX <= cw) {
          this.ctxH.strokeStyle = "#ef4444";
          this.ctxH.beginPath();
          this.ctxH.moveTo(relX, 0);
          this.ctxH.lineTo(relX, 20);
          this.ctxH.stroke();
        }
        if (relY >= 0 && relY <= ch) {
          this.ctxV.strokeStyle = "#ef4444";
          this.ctxV.beginPath();
          this.ctxV.moveTo(0, relY);
          this.ctxV.lineTo(20, relY);
          this.ctxV.stroke();
        }
      }
    },
  },

  initViewControls: function () {
    const container = editor.dom.workspaceContainer;
    setTimeout(() => this.actions.zoomToFit(), 100);

    container.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        let newZoom = this.state.viewZoom * (e.deltaY > 0 ? 0.9 : 1.1);
        newZoom = Math.min(Math.max(newZoom, 0.1), 10);
        this.state.viewZoom = newZoom;
        this.updateViewTransform();
      },
      {
        passive: false,
      },
    );
    container.addEventListener(
      "mousedown",
      (e) => {
        if (e.button === 1 || this.state.toolMode === "hand" || e.altKey) {
          this.state.isDragging = true;
          this.state.lastMouseX = e.clientX;
          this.state.lastMouseY = e.clientY;
          container.style.cursor = "grabbing";
          if (e.button === 1 || e.altKey) {
            this._prevCanvasSelection = editor.canvas.selection;
            editor.canvas.selection = false;
          }
          if (e.button === 1) e.preventDefault();
        } else if (e.target === container) {
          if (editor.canvas.getActiveObject()) {
            editor.canvas.discardActiveObject();
            editor.canvas.requestRenderAll();
          }
          if (editor.table && editor.table.isEditing) {
            editor.table.exitEditMode();
          }
        }
      },
      true,
    );
    window.addEventListener("mousemove", (e) => {
      if (this.state.isDragging) {
        this.state.viewPanX += e.clientX - this.state.lastMouseX;
        this.state.viewPanY += e.clientY - this.state.lastMouseY;
        this.state.lastMouseX = e.clientX;
        this.state.lastMouseY = e.clientY;
        this.updateViewTransform();
      }
    });
    window.addEventListener("mouseup", () => {
      if (this.state.isDragging && this._prevCanvasSelection !== undefined) {
        editor.canvas.selection = this._prevCanvasSelection;
        this._prevCanvasSelection = undefined;
      }
      this.state.isDragging = false;
      editor.dom.workspaceContainer.style.cursor = this.state.toolMode === "hand" ? "grab" : "default";
    });
    if (window.ResizeObserver) {
      this._workspaceResizeObserver = new ResizeObserver(() => {
        this.updateViewTransform();
      });
      this._workspaceResizeObserver.observe(container);
    }
  },

  getLabelCanvasSize: function () {
    const zoom = this.state.viewZoom || 1;
    const baseW = editor.utils.mmToPx(editor.state.widthMm);
    const baseH = editor.utils.mmToPx(editor.state.heightMm);
    return {
      width: baseW * zoom,
      height: baseH * zoom,
    };
  },

  _getObjectLogicalCorners: function (obj) {
    if (!obj || typeof obj.calcACoords !== "function") return null;
    const ac = obj.calcACoords();
    const raw = [ac.tl, ac.tr, ac.br, ac.bl];
    if (obj.group && obj.group.type === "activeSelection") {
      const gm = obj.group.calcTransformMatrix();
      return raw.map((pt) => fabric.util.transformPoint(new fabric.Point(pt.x, pt.y), gm));
    }
    return raw;
  },

  _getObjectVisualLogicalCorners: function (obj) {
    if (!obj) return null;
    const t = obj.type;
    if (t !== "text" && t !== "i-text" && t !== "textbox") {
      return this._getObjectLogicalCorners(obj);
    }
    const hasBg = !!(obj.backgroundColor && obj.backgroundColor !== "transparent");
    const tight =
      fabric.util && typeof fabric.util.getTextTightInkBounds === "function"
        ? fabric.util.getTextTightInkBounds(obj)
        : null;
    let rect = tight;
    if (hasBg && fabric.util && typeof fabric.util.getTextBgRect === "function") {
      const bg = fabric.util.getTextBgRect(obj);
      if (bg && bg.width > 0 && bg.height > 0) {
        if (rect && rect.width > 0 && rect.height > 0) {
          const minX = Math.min(rect.left, bg.left);
          const minY = Math.min(rect.top, bg.top);
          const maxX = Math.max(rect.left + rect.width, bg.left + bg.width);
          const maxY = Math.max(rect.top + rect.height, bg.top + bg.height);
          rect = { left: minX, top: minY, width: maxX - minX, height: maxY - minY };
        } else {
          rect = bg;
        }
      }
    }
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      return null;
    }
    const mat = obj.calcTransformMatrix();
    return [
      fabric.util.transformPoint(new fabric.Point(rect.left, rect.top), mat),
      fabric.util.transformPoint(new fabric.Point(rect.left + rect.width, rect.top), mat),
      fabric.util.transformPoint(new fabric.Point(rect.left + rect.width, rect.top + rect.height), mat),
      fabric.util.transformPoint(new fabric.Point(rect.left, rect.top + rect.height), mat),
    ];
  },

  _isObjectOverflowing: function (corners, baseW, baseH, eps = 0.5) {
    if (!corners || !corners.length) return false;
    for (let i = 0; i < corners.length; i++) {
      const p = corners[i];
      if (p.x < -eps || p.x > baseW + eps || p.y < -eps || p.y > baseH + eps) {
        return true;
      }
    }
    return false;
  },

  _renderOverflowIndicators: function (ctx) {
    if (!ctx || !this.canvas || this.canvas._isExporting) return;
    const baseW = editor.utils.mmToPx(editor.state.widthMm);
    const baseH = editor.utils.mmToPx(editor.state.heightMm);
    const vpt = this.canvas.viewportTransform || [1, 0, 0, 1, 0, 0];
    const overflowing = [];

    const objects = this.canvas.getObjects();
    for (let i = 0; i < objects.length; i++) {
      const obj = objects[i];
      if (!obj || obj.visible === false || obj.opacity === 0) continue;
      if (obj.isTableCell) continue;
      if (editor.table && obj === editor.table.selectionRect) continue;

      const isTextboxOverset =
        obj.type === "textbox" &&
        typeof obj.boxHeight === "number" &&
        isFinite(obj.boxHeight) &&
        obj.boxHeight > 0 &&
        ((typeof obj._naturalTextHeight === "number" ? obj._naturalTextHeight : obj.calcTextHeight()) > obj.boxHeight + 0.5);

      const corners = this._getObjectLogicalCorners(obj);
      const isTextLike = obj.type === "text" || obj.type === "i-text" || obj.type === "textbox";
      const overflowCorners = isTextLike ? this._getObjectVisualLogicalCorners(obj) : corners;
      const isLabelOverflow = this._isObjectOverflowing(overflowCorners, baseW, baseH, isTextLike ? 1.0 : 0.5);
      if (isLabelOverflow || isTextboxOverset) {
        overflowing.push(corners);
      }

      if (obj.customType === "table" && Array.isArray(obj._objects)) {
        const gm = obj.calcTransformMatrix();
        const sx = Math.abs(obj.scaleX || 1);
        const sy = Math.abs(obj.scaleY || 1);
        for (let j = 0; j < obj._objects.length; j++) {
          const child = obj._objects[j];
          if (!child || !child.isTableCellText) continue;
          const hasText = String(child.text || "").length > 0;
          const isLiveOverflow =
            !!child._isCellTextOverflow ||
            (hasText &&
              ((typeof child._naturalTextHeight === "number" && child._naturalTextHeight > (child.height || 0) * sy + 0.5) ||
                ((child.dynamicMinWidth || 0) > (child.width || 0) * sx + 0.5)));
          if (!isLiveOverflow) continue;
          const cm = fabric.util.multiplyTransformMatrices(gm, child.calcOwnMatrix());
          const hw = (child.width || 0) / 2;
          const hh = (child.height || 0) / 2;
          overflowing.push([
            fabric.util.transformPoint(new fabric.Point(-hw, -hh), cm),
            fabric.util.transformPoint(new fabric.Point(hw, -hh), cm),
            fabric.util.transformPoint(new fabric.Point(hw, hh), cm),
            fabric.util.transformPoint(new fabric.Point(-hw, hh), cm),
          ]);
        }
      }
    }

    if (editor.table && editor.table.isEditing && editor.table.activeTableData) {
      const td = editor.table.activeTableData;
      const totalW = (td.colWidths || []).reduce((a, b) => a + b, 0);
      const totalH = (td.rowHeights || []).reduce((a, b) => a + b, 0);
      const left = td.left || 0;
      const top = td.top || 0;
      const tableCorners = [
        { x: left, y: top },
        { x: left + totalW, y: top },
        { x: left + totalW, y: top + totalH },
        { x: left, y: top + totalH },
      ];
      if (this._isObjectOverflowing(tableCorners, baseW, baseH)) {
        overflowing.push(tableCorners);
      }
      if (Array.isArray(td.data)) {
        for (let r = 0; r < td.rows; r++) {
          const row = td.data[r];
          if (!Array.isArray(row)) continue;
          for (let c = 0; c < td.cols; c++) {
            const cell = row[c];
            if (!cell || cell.hidden || !cell.rectObj || !cell.textObj || !cell.textObj._isCellTextOverflow) continue;
            const rx = cell.rectObj.left || 0;
            const ry = cell.rectObj.top || 0;
            const rw = cell.rectObj.width || 0;
            const rh = cell.rectObj.height || 0;
            overflowing.push([
              { x: rx, y: ry },
              { x: rx + rw, y: ry },
              { x: rx + rw, y: ry + rh },
              { x: rx, y: ry + rh },
            ]);
          }
        }
      }
    }

    if (overflowing.length === 0) return;

    ctx.save();
    ctx.strokeStyle = "#ef4444";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.lineJoin = "miter";
    for (let i = 0; i < overflowing.length; i++) {
      const c = overflowing[i];
      const p0 = fabric.util.transformPoint(new fabric.Point(c[0].x, c[0].y), vpt);
      const p1 = fabric.util.transformPoint(new fabric.Point(c[1].x, c[1].y), vpt);
      const p2 = fabric.util.transformPoint(new fabric.Point(c[2].x, c[2].y), vpt);
      const p3 = fabric.util.transformPoint(new fabric.Point(c[3].x, c[3].y), vpt);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.lineTo(p3.x, p3.y);
      ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
  },

  snap: {
    // 吸附判定距离（屏幕像素），实际值取自 editor.snapSettings.threshold
    SNAP_SCREEN_PX: 6,
    _guides: { x: [], y: [] },
    _cache: null,
    _cfgVersion: 0,

    _cfg: function () {
      return editor.snapSettings || { enabled: true, toCanvas: true, toObjects: true, toGrid: false, gridMm: 5, threshold: 6, showGuides: true };
    },

    clearGuides: function () {
      this._cache = null;
      if (this._guides.x.length || this._guides.y.length) {
        this._guides.x = [];
        this._guides.y = [];
        if (editor.canvas) editor.canvas.requestRenderAll();
      }
    },

    _getThreshold: function () {
      const zoom = (editor.canvas && editor.canvas.getZoom()) || 1;
      const px = Math.max(1, Number(this._cfg().threshold) || this.SNAP_SCREEN_PX);
      return px / Math.max(0.1, zoom);
    },

    _gridPx: function () {
      const mm = Math.max(0.1, Number(this._cfg().gridMm) || 5);
      return editor.utils.mmToPx(mm);
    },

    // 本次拖拽中不参与吸附的对象（自身 / 多选成员 / 辅助对象）
    _isExcluded: function (o, exclude) {
      if (!o || o.visible === false || o.evented === false) return true;
      if (!exclude) return false;
      if (o === exclude) return true;
      if (exclude._objects && exclude._objects.indexOf(o) >= 0) return true;
      if (o.group && o.group === exclude) return true;
      return false;
    },

    // 吸附目标：画布边缘/中心 + 其他元素的边缘/中心（带另一轴的范围，用于绘制参考线）
    _getLabelTargets: function (exclude) {
      const w = editor.utils.mmToPx(editor.state.widthMm);
      const h = editor.utils.mmToPx(editor.state.heightMm);
      const cfg = this._cfg();
      const key = exclude || null;
      if (this._cache && this._cache.key === key && this._cache.w === w && this._cache.h === h && this._cache.ver === this._cfgVersion) {
        return this._cache.data;
      }
      const xTargets = [];
      const yTargets = [];
      if (cfg.enabled) {
        if (cfg.toCanvas) {
          xTargets.push({ pos: 0, kind: "edge" }, { pos: w, kind: "edge" }, { pos: w / 2, kind: "center" });
          yTargets.push({ pos: 0, kind: "edge" }, { pos: h, kind: "edge" }, { pos: h / 2, kind: "center" });
        }
        if (cfg.toObjects && editor.canvas) {
          const objs = editor.canvas.getObjects();
          for (let i = 0; i < objs.length; i++) {
            const o = objs[i];
            if (this._isExcluded(o, exclude)) continue;
            const b = this._getObjectBounds(o);
            if (!b) continue;
            const yr = { lo: b.minY, hi: b.maxY };
            const xr = { lo: b.minX, hi: b.maxX };
            xTargets.push(
              { pos: b.minX, kind: "object", lo: yr.lo, hi: yr.hi },
              { pos: b.maxX, kind: "object", lo: yr.lo, hi: yr.hi },
              { pos: b.midX, kind: "object-center", lo: yr.lo, hi: yr.hi }
            );
            yTargets.push(
              { pos: b.minY, kind: "object", lo: xr.lo, hi: xr.hi },
              { pos: b.maxY, kind: "object", lo: xr.lo, hi: xr.hi },
              { pos: b.midY, kind: "object-center", lo: xr.lo, hi: xr.hi }
            );
          }
        }
      }
      const data = { w, h, xTargets, yTargets };
      this._cache = { key, w, h, ver: this._cfgVersion, data };
      return data;
    },

    _kindRank: function (kind) {
      return kind === "edge" ? 0 : kind === "object" ? 1 : kind === "center" ? 2 : kind === "object-center" ? 3 : 4;
    },

    // 先找离散目标（边缘/中心/元素），找不到时再按网格吸附
    _findNearestTarget: function (val, targets, threshold) {
      let best = null;
      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        const dist = Math.abs(val - t.pos);
        if (dist > threshold) continue;
        if (
          !best ||
          dist < best.dist - 1e-4 ||
          (Math.abs(dist - best.dist) <= 1e-4 && this._kindRank(t.kind) < this._kindRank(best.kind))
        ) {
          best = { pos: t.pos, kind: t.kind, delta: t.pos - val, dist, lo: t.lo, hi: t.hi };
        }
      }
      if (best) return best;
      const cfg = this._cfg();
      if (cfg.enabled && cfg.toGrid) {
        const g = this._gridPx();
        const pos = Math.round(val / g) * g;
        const dist = Math.abs(pos - val);
        // 网格吸附为强制量化：未命中边缘/元素对齐时，始终落到最近的网格线上
        return { pos, kind: "grid", delta: pos - val, dist };
      }
      return null;
    },

    _getObjectBounds: function (obj) {
      if (!obj || typeof obj.calcACoords !== "function") return null;
      const ac = obj.calcACoords();
      const minX = Math.min(ac.tl.x, ac.tr.x, ac.br.x, ac.bl.x);
      const maxX = Math.max(ac.tl.x, ac.tr.x, ac.br.x, ac.bl.x);
      const minY = Math.min(ac.tl.y, ac.tr.y, ac.br.y, ac.bl.y);
      const maxY = Math.max(ac.tl.y, ac.tr.y, ac.br.y, ac.bl.y);
      return {
        minX,
        maxX,
        midX: (minX + maxX) / 2,
        minY,
        maxY,
        midY: (minY + maxY) / 2,
      };
    },

    _calcScaleForLocalDim: function (obj, axis, targetDim) {
      const dim = obj._getTransformedDimensions();
      const isX = axis === "x";
      const curDim = isX ? dim.x : dim.y;
      const curScale = isX ? obj.scaleX : obj.scaleY;
      const baseSize = isX ? obj.width : obj.height;
      const minLimit = obj.minScaleLimit || 0.02;
      if (obj.strokeUniform) {
        const extraStroke = curDim - baseSize * curScale;
        const inner = Math.max(0.5, targetDim - extraStroke);
        return Math.max(minLimit, inner / Math.max(1e-4, baseSize));
      }
      return Math.max(minLimit, curScale * (Math.max(0.5, targetDim) / Math.max(1e-4, curDim)));
    },

    _isRightAngle: function (angle) {
      const a = (((angle || 0) % 90) + 90) % 90;
      return a < 0.5 || a > 89.5;
    },

    _bypass: function (eventData) {
      return !this._cfg().enabled || !!(eventData && eventData.altKey);
    },

    snapPoint: function (x, y, eventData, target) {
      if (this._bypass(eventData)) {
        this._guides.x = [];
        this._guides.y = [];
        return { x, y };
      }
      const threshold = this._getThreshold();
      const { xTargets, yTargets } = this._getLabelTargets(target || null);
      const hitX = this._findNearestTarget(x, xTargets, threshold);
      const hitY = this._findNearestTarget(y, yTargets, threshold);
      const toGuide = (hit, other) =>
        hit && hit.kind !== "grid" ? [{ pos: hit.pos, kind: hit.kind, lo: hit.lo != null ? Math.min(hit.lo, other) : undefined, hi: hit.hi != null ? Math.max(hit.hi, other) : undefined }] : [];
      this._guides.x = toGuide(hitX, y);
      this._guides.y = toGuide(hitY, x);
      return {
        x: hitX ? hitX.pos : x,
        y: hitY ? hitY.pos : y,
      };
    },

    // 移动元素：左/中/右（上/中/下）三条线分别与画布、其他元素对齐；都未命中时左上角吸附到网格
    handleMoving: function (e) {
      const obj = e && e.target;
      if (!obj || this._bypass(e.e)) {
        this._guides.x = [];
        this._guides.y = [];
        return;
      }
      const b = this._getObjectBounds(obj);
      if (!b) return;
      const threshold = this._getThreshold();
      const { xTargets, yTargets } = this._getLabelTargets(obj);
      const cfg = this._cfg();

      const pickAxis = (vals, targets) => {
        let best = null;
        for (let i = 0; i < vals.length; i++) {
          for (let j = 0; j < targets.length; j++) {
            const t = targets[j];
            const dist = Math.abs(t.pos - vals[i]);
            if (dist > threshold) continue;
            if (
              !best ||
              dist < best.dist - 1e-4 ||
              (Math.abs(dist - best.dist) <= 1e-4 && this._kindRank(t.kind) < this._kindRank(best.kind))
            ) {
              best = { delta: t.pos - vals[i], dist, kind: t.kind };
            }
          }
        }
        return best;
      };
      const gridSnap = (val) => {
        if (!cfg.toGrid) return null;
        const g = this._gridPx();
        const pos = Math.round(val / g) * g;
        return { delta: pos - val, kind: "grid" };
      };

      const bestX = pickAxis([b.minX, b.midX, b.maxX], xTargets) || gridSnap(b.minX);
      const bestY = pickAxis([b.minY, b.midY, b.maxY], yTargets) || gridSnap(b.minY);

      if (bestX) obj.set("left", obj.left + bestX.delta);
      if (bestY) obj.set("top", obj.top + bestY.delta);
      if (bestX || bestY) {
        obj.setCoords();
        if (obj.customType === "table" && obj.tableData) {
          obj.tableData.left = obj.left;
          obj.tableData.top = obj.top;
        }
      }

      const after = this._getObjectBounds(obj) || b;
      const eps = 0.35;
      const collect = (vals, targets, selfLo, selfHi) => {
        const out = [];
        const seen = new Set();
        for (let j = 0; j < targets.length; j++) {
          const t = targets[j];
          let hit = false;
          for (let i = 0; i < vals.length; i++) {
            if (Math.abs(vals[i] - t.pos) <= eps) {
              hit = true;
              break;
            }
          }
          if (!hit) continue;
          const isObj = t.kind === "object" || t.kind === "object-center";
          const key = (isObj ? "o" : t.kind) + ":" + t.pos.toFixed(2);
          if (isObj && seen.has(key)) {
            // 同一条线上多个元素：合并成一条更长的参考线
            const g = out.find((x) => x._key === key);
            if (g) {
              g.lo = Math.min(g.lo, t.lo);
              g.hi = Math.max(g.hi, t.hi);
            }
            continue;
          }
          seen.add(key);
          out.push(
            isObj
              ? { _key: key, pos: t.pos, kind: t.kind, lo: Math.min(t.lo, selfLo), hi: Math.max(t.hi, selfHi) }
              : { _key: key, pos: t.pos, kind: t.kind }
          );
        }
        return out;
      };
      this._guides.x = collect([after.minX, after.midX, after.maxX], xTargets, after.minY, after.maxY);
      this._guides.y = collect([after.minY, after.midY, after.maxY], yTargets, after.minX, after.maxX);
    },

    handleScaling: function (e) {
      const obj = e && e.target;
      const transform = e && e.transform;
      if (!obj || !transform || this._bypass(e.e)) {
        this._guides.x = [];
        this._guides.y = [];
        return;
      }

      const corner = transform.corner || "";
      const originX = transform.originX;
      const originY = transform.originY;
      const anchor = obj.getPointByOrigin(originX, originY);
      const threshold = this._getThreshold();
      const { xTargets, yTargets } = this._getLabelTargets(obj);

      const isPureLine = obj.type === "line" || (editor.shapes && editor.shapes.isPureLine(obj));
      if (isPureLine && (corner === "ml" || corner === "mr")) {
        const movingOriginX = corner === "ml" ? "left" : "right";
        const movingPt = obj.getPointByOrigin(movingOriginX, "center");
        const vx = movingPt.x - anchor.x;
        const vy = movingPt.y - anchor.y;
        const dist = Math.hypot(vx, vy);
        if (dist < 1e-3) {
          this._guides.x = [];
          this._guides.y = [];
          return;
        }
        const ux = vx / dist;
        const uy = vy / dist;
        const hitX = Math.abs(ux) > 0.15 ? this._findNearestTarget(movingPt.x, xTargets, threshold) : null;
        const hitY = Math.abs(uy) > 0.15 ? this._findNearestTarget(movingPt.y, yTargets, threshold) : null;

        let chosen = null;
        if (hitX && hitY) {
          chosen = hitX.dist <= hitY.dist ? { axis: "x", hit: hitX } : { axis: "y", hit: hitY };
        } else if (hitX) {
          chosen = { axis: "x", hit: hitX };
        } else if (hitY) {
          chosen = { axis: "y", hit: hitY };
        }

        if (chosen) {
          const newRayDist =
            chosen.axis === "x"
              ? (chosen.hit.pos - anchor.x) / ux
              : (chosen.hit.pos - anchor.y) / uy;
          if (newRayDist > 1) {
            const newDimX = originX === "center" ? newRayDist * 2 : newRayDist;
            const newScaleX = this._calcScaleForLocalDim(obj, "x", newDimX);
            obj.set("scaleX", newScaleX);
            obj.setPositionByOrigin(anchor, originX, originY);
            obj.setCoords();
          }
        }

        const afterPt = obj.getPointByOrigin(movingOriginX, "center");
        const gX = [];
        const gY = [];
        for (let i = 0; i < xTargets.length; i++) {
          if (Math.abs(afterPt.x - xTargets[i].pos) <= 0.35) gX.push(xTargets[i]);
        }
        for (let i = 0; i < yTargets.length; i++) {
          if (Math.abs(afterPt.y - yTargets[i].pos) <= 0.35) gY.push(yTargets[i]);
        }
        this._guides.x = gX;
        this._guides.y = gY;
        return;
      }

      if (!this._isRightAngle(obj.angle)) {
        this._guides.x = [];
        this._guides.y = [];
        return;
      }

      const b = this._getObjectBounds(obj);
      if (!b) return;
      const normAngle = (((Math.round((obj.angle || 0) / 90) * 90) % 360) + 360) % 360;
      const swapped = normAngle === 90 || normAngle === 270;

      const scalesLocalX = corner.includes("l") || corner.includes("r");
      const scalesLocalY = corner.includes("t") || corner.includes("b");
      const scalesCanvasX = swapped ? scalesLocalY : scalesLocalX;
      const scalesCanvasY = swapped ? scalesLocalX : scalesLocalY;

      const cOrigX = corner.includes("l") ? "left" : corner.includes("r") ? "right" : "center";
      const cOrigY = corner.includes("t") ? "top" : corner.includes("b") ? "bottom" : "center";
      const handlePt = obj.getPointByOrigin(cOrigX, cOrigY);

      const centeredX = (swapped ? originY : originX) === "center";
      const centeredY = (swapped ? originX : originY) === "center";

      let snapX = null;
      if (scalesCanvasX) {
        if (centeredX) {
          const hitMin = this._findNearestTarget(b.minX, xTargets, threshold);
          const hitMax = this._findNearestTarget(b.maxX, xTargets, threshold);
          const pick = hitMin && hitMax ? (hitMin.dist <= hitMax.dist ? hitMin : hitMax) : hitMin || hitMax;
          if (pick) {
            const newSpan = Math.abs(pick.pos - anchor.x) * 2;
            if (newSpan > 2) snapX = { hit: pick, newSpan };
          }
        } else if (handlePt.x >= anchor.x) {
          const hit = this._findNearestTarget(b.maxX, xTargets, threshold);
          if (hit && hit.pos - b.minX > 2) snapX = { hit, newSpan: hit.pos - b.minX };
        } else {
          const hit = this._findNearestTarget(b.minX, xTargets, threshold);
          if (hit && b.maxX - hit.pos > 2) snapX = { hit, newSpan: b.maxX - hit.pos };
        }
      }

      let snapY = null;
      if (scalesCanvasY) {
        if (centeredY) {
          const hitMin = this._findNearestTarget(b.minY, yTargets, threshold);
          const hitMax = this._findNearestTarget(b.maxY, yTargets, threshold);
          const pick = hitMin && hitMax ? (hitMin.dist <= hitMax.dist ? hitMin : hitMax) : hitMin || hitMax;
          if (pick) {
            const newSpan = Math.abs(pick.pos - anchor.y) * 2;
            if (newSpan > 2) snapY = { hit: pick, newSpan };
          }
        } else if (handlePt.y >= anchor.y) {
          const hit = this._findNearestTarget(b.maxY, yTargets, threshold);
          if (hit && hit.pos - b.minY > 2) snapY = { hit, newSpan: hit.pos - b.minY };
        } else {
          const hit = this._findNearestTarget(b.minY, yTargets, threshold);
          if (hit && b.maxY - hit.pos > 2) snapY = { hit, newSpan: b.maxY - hit.pos };
        }
      }

      const isUniformCorner = scalesLocalX && scalesLocalY && (!editor.canvas.uniScaleKey || obj.lockUniScaling);
      if (isUniformCorner) {
        let primary = null;
        if (snapX && snapY) {
          primary = snapX.hit.dist <= snapY.hit.dist ? { canvasAxis: "x", snap: snapX } : { canvasAxis: "y", snap: snapY };
        } else if (snapX) {
          primary = { canvasAxis: "x", snap: snapX };
        } else if (snapY) {
          primary = { canvasAxis: "y", snap: snapY };
        }
        if (primary) {
          const localAxis =
            primary.canvasAxis === "x" ? (swapped ? "y" : "x") : swapped ? "x" : "y";
          const oldPrimaryScale = localAxis === "x" ? obj.scaleX : obj.scaleY;
          const newPrimaryScale = this._calcScaleForLocalDim(obj, localAxis, primary.snap.newSpan);
          const ratio = newPrimaryScale / Math.max(1e-4, oldPrimaryScale);
          obj.set({
            scaleX: Math.max(obj.minScaleLimit || 0.02, obj.scaleX * ratio),
            scaleY: Math.max(obj.minScaleLimit || 0.02, obj.scaleY * ratio),
          });
          obj.setPositionByOrigin(anchor, originX, originY);
          obj.setCoords();
        }
      } else {
        let changed = false;
        if (snapX) {
          const localAxis = swapped ? "y" : "x";
          const newScale = this._calcScaleForLocalDim(obj, localAxis, snapX.newSpan);
          obj.set(localAxis === "x" ? "scaleX" : "scaleY", newScale);
          changed = true;
        }
        if (snapY) {
          const localAxis = swapped ? "x" : "y";
          const newScale = this._calcScaleForLocalDim(obj, localAxis, snapY.newSpan);
          obj.set(localAxis === "x" ? "scaleX" : "scaleY", newScale);
          changed = true;
        }
        if (changed) {
          obj.setPositionByOrigin(anchor, originX, originY);
          obj.setCoords();
        }
      }

      const after = this._getObjectBounds(obj) || b;
      const gX = [];
      const gY = [];
      if (scalesCanvasX) {
        const edgeX = centeredX ? null : handlePt.x >= anchor.x ? after.maxX : after.minX;
        for (let i = 0; i < xTargets.length; i++) {
          const match = centeredX
            ? Math.abs(after.minX - xTargets[i].pos) <= 0.35 || Math.abs(after.maxX - xTargets[i].pos) <= 0.35
            : Math.abs(edgeX - xTargets[i].pos) <= 0.35;
          if (match) gX.push(xTargets[i]);
        }
      }
      if (scalesCanvasY) {
        const edgeY = centeredY ? null : handlePt.y >= anchor.y ? after.maxY : after.minY;
        for (let i = 0; i < yTargets.length; i++) {
          const match = centeredY
            ? Math.abs(after.minY - yTargets[i].pos) <= 0.35 || Math.abs(after.maxY - yTargets[i].pos) <= 0.35
            : Math.abs(edgeY - yTargets[i].pos) <= 0.35;
          if (match) gY.push(yTargets[i]);
        }
      }
      this._guides.x = gX;
      this._guides.y = gY;
    },

    handleResizing: function (e) {
      const obj = e && e.target;
      const transform = e && e.transform;
      if (!obj || !transform || obj.type !== "textbox" || this._bypass(e.e) || !this._isRightAngle(obj.angle)) {
        this._guides.x = [];
        this._guides.y = [];
        return;
      }
      const corner = transform.corner || "";
      const originX = transform.originX;
      const originY = transform.originY;
      const anchor = obj.getPointByOrigin(originX, originY);
      const b = this._getObjectBounds(obj);
      if (!b) return;

      const threshold = this._getThreshold();
      const { xTargets, yTargets } = this._getLabelTargets(obj);
      const normAngle = (((Math.round((obj.angle || 0) / 90) * 90) % 360) + 360) % 360;
      const swapped = normAngle === 90 || normAngle === 270;

      const scalesLocalX = corner.includes("l") || corner.includes("r");
      const scalesLocalY = corner.includes("t") || corner.includes("b");
      const scalesCanvasX = swapped ? scalesLocalY : scalesLocalX;
      const scalesCanvasY = swapped ? scalesLocalX : scalesLocalY;

      const cOrigX = corner.includes("l") ? "left" : corner.includes("r") ? "right" : "center";
      const cOrigY = corner.includes("t") ? "top" : corner.includes("b") ? "bottom" : "center";
      const handlePt = obj.getPointByOrigin(cOrigX, cOrigY);

      const centeredX = (swapped ? originY : originX) === "center";
      const centeredY = (swapped ? originX : originY) === "center";

      const minW = Math.max(obj.minWidth || 20, obj.dynamicMinWidth || 0);
      const minH = 12;
      const strokeW = obj.strokeWidth || 0;
      let changed = false;

      if (scalesCanvasX) {
        let hit = null;
        let span = 0;
        if (centeredX) {
          const hitMin = this._findNearestTarget(b.minX, xTargets, threshold);
          const hitMax = this._findNearestTarget(b.maxX, xTargets, threshold);
          hit = hitMin && hitMax ? (hitMin.dist <= hitMax.dist ? hitMin : hitMax) : hitMin || hitMax;
          if (hit) span = Math.abs(hit.pos - anchor.x) * 2;
        } else {
          const isRight = handlePt.x >= anchor.x;
          const movingX = isRight ? b.maxX : b.minX;
          hit = this._findNearestTarget(movingX, xTargets, threshold);
          if (hit) span = isRight ? hit.pos - b.minX : b.maxX - hit.pos;
        }
        if (hit && span > 2) {
          if (!swapped) {
            obj.set("width", Math.max(minW, span - strokeW));
          } else {
            obj.set("boxHeight", Math.max(minH, span - strokeW));
          }
          changed = true;
        }
      }
      if (scalesCanvasY) {
        let hit = null;
        let span = 0;
        if (centeredY) {
          const hitMin = this._findNearestTarget(b.minY, yTargets, threshold);
          const hitMax = this._findNearestTarget(b.maxY, yTargets, threshold);
          hit = hitMin && hitMax ? (hitMin.dist <= hitMax.dist ? hitMin : hitMax) : hitMin || hitMax;
          if (hit) span = Math.abs(hit.pos - anchor.y) * 2;
        } else {
          const isBottom = handlePt.y >= anchor.y;
          const movingY = isBottom ? b.maxY : b.minY;
          hit = this._findNearestTarget(movingY, yTargets, threshold);
          if (hit) span = isBottom ? hit.pos - b.minY : b.maxY - hit.pos;
        }
        if (hit && span > 2) {
          if (!swapped) {
            obj.set("boxHeight", Math.max(minH, span - strokeW));
          } else {
            obj.set("width", Math.max(minW, span - strokeW));
          }
          changed = true;
        }
      }
      if (changed) {
        obj.setPositionByOrigin(anchor, originX, originY);
        obj.setCoords();
      }

      const after = this._getObjectBounds(obj) || b;
      const gX = [];
      const gY = [];
      if (scalesCanvasX) {
        const edgeX = centeredX ? null : handlePt.x >= anchor.x ? after.maxX : after.minX;
        for (let i = 0; i < xTargets.length; i++) {
          const match = centeredX
            ? Math.abs(after.minX - xTargets[i].pos) <= 0.35 || Math.abs(after.maxX - xTargets[i].pos) <= 0.35
            : Math.abs(edgeX - xTargets[i].pos) <= 0.35;
          if (match) gX.push(xTargets[i]);
        }
      }
      if (scalesCanvasY) {
        const edgeY = centeredY ? null : handlePt.y >= anchor.y ? after.maxY : after.minY;
        for (let i = 0; i < yTargets.length; i++) {
          const match = centeredY
            ? Math.abs(after.minY - yTargets[i].pos) <= 0.35 || Math.abs(after.maxY - yTargets[i].pos) <= 0.35
            : Math.abs(edgeY - yTargets[i].pos) <= 0.35;
          if (match) gY.push(yTargets[i]);
        }
      }
      this._guides.x = gX;
      this._guides.y = gY;
    },

    renderGuides: function (ctx) {
      if (!ctx || !editor.canvas || editor.canvas._isExporting) return;
      if (this._cfg().showGuides === false) return;
      const gx = this._guides.x;
      const gy = this._guides.y;
      if (!gx.length && !gy.length) return;

      const vpt = editor.canvas.viewportTransform || [1, 0, 0, 1, 0, 0];
      const baseW = editor.utils.mmToPx(editor.state.widthMm);
      const baseH = editor.utils.mmToPx(editor.state.heightMm);
      const tl = fabric.util.transformPoint(new fabric.Point(0, 0), vpt);
      const br = fabric.util.transformPoint(new fabric.Point(baseW, baseH), vpt);
      const ext = 10;
      const css = getComputedStyle(document.documentElement);
      const cLabel = (css.getPropertyValue("--lt-guide") || "#2563eb").trim() || "#2563eb";
      const cObj = (css.getPropertyValue("--lt-guide-element") || "#ec4899").trim() || "#ec4899";

      // 元素对齐参考线的范围需包含当前拖动的元素（缩放时 _guides 中只带目标元素的范围）
      const active = editor.canvas.getActiveObject();
      const ab = active ? this._getObjectBounds(active) : null;

      const drawMark = (x, y) => {
        const s = 3;
        ctx.beginPath();
        ctx.moveTo(x - s, y - s);
        ctx.lineTo(x + s, y + s);
        ctx.moveTo(x + s, y - s);
        ctx.lineTo(x - s, y + s);
        ctx.stroke();
      };

      ctx.save();
      for (let i = 0; i < gx.length; i++) {
        const g = gx[i];
        const pt = fabric.util.transformPoint(new fabric.Point(g.pos, 0), vpt);
        const sx = Math.round(pt.x) + 0.5;
        const isObj = g.kind === "object" || g.kind === "object-center";
        let y1 = tl.y - ext;
        let y2 = br.y + ext;
        if (isObj && g.lo != null) {
          const lo = ab ? Math.min(g.lo, ab.minY) : g.lo;
          const hi = ab ? Math.max(g.hi, ab.maxY) : g.hi;
          y1 = fabric.util.transformPoint(new fabric.Point(0, lo), vpt).y - 6;
          y2 = fabric.util.transformPoint(new fabric.Point(0, hi), vpt).y + 6;
        }
        ctx.strokeStyle = isObj ? cObj : cLabel;
        ctx.lineWidth = g.kind === "edge" ? 1.5 : 1;
        ctx.setLineDash(g.kind === "center" || g.kind === "object-center" ? [4, 3] : []);
        ctx.beginPath();
        ctx.moveTo(sx, y1);
        ctx.lineTo(sx, y2);
        ctx.stroke();
        if (isObj) {
          ctx.setLineDash([]);
          drawMark(sx, y1 + 6);
          drawMark(sx, y2 - 6);
        }
      }
      for (let i = 0; i < gy.length; i++) {
        const g = gy[i];
        const pt = fabric.util.transformPoint(new fabric.Point(0, g.pos), vpt);
        const sy = Math.round(pt.y) + 0.5;
        const isObj = g.kind === "object" || g.kind === "object-center";
        let x1 = tl.x - ext;
        let x2 = br.x + ext;
        if (isObj && g.lo != null) {
          const lo = ab ? Math.min(g.lo, ab.minX) : g.lo;
          const hi = ab ? Math.max(g.hi, ab.maxX) : g.hi;
          x1 = fabric.util.transformPoint(new fabric.Point(lo, 0), vpt).x - 6;
          x2 = fabric.util.transformPoint(new fabric.Point(hi, 0), vpt).x + 6;
        }
        ctx.strokeStyle = isObj ? cObj : cLabel;
        ctx.lineWidth = g.kind === "edge" ? 1.5 : 1;
        ctx.setLineDash(g.kind === "center" || g.kind === "object-center" ? [4, 3] : []);
        ctx.beginPath();
        ctx.moveTo(x1, sy);
        ctx.lineTo(x2, sy);
        ctx.stroke();
        if (isObj) {
          ctx.setLineDash([]);
          drawMark(x1 + 6, sy);
          drawMark(x2 - 6, sy);
        }
      }
      ctx.restore();
    },
  },

  updateViewTransform: function () {
    const container = editor.dom.workspaceContainer;
    if (!container || !editor.canvas) return;
    const baseW = editor.utils.mmToPx(editor.state.widthMm),
      baseH = editor.utils.mmToPx(editor.state.heightMm);
    const zoom = this.state.viewZoom;
    const cw = Math.max(1, container.clientWidth);
    const ch = Math.max(1, container.clientHeight);

    if (editor.canvas.getWidth() !== cw || editor.canvas.getHeight() !== ch) {
      editor.canvas.setWidth(cw);
      editor.canvas.setHeight(ch);
    }

    const offsetX = (cw - baseW * zoom) / 2 + this.state.viewPanX;
    const offsetY = (ch - baseH * zoom) / 2 + this.state.viewPanY;
    editor.canvas.setViewportTransform([zoom, 0, 0, zoom, offsetX, offsetY]);
    editor.canvas.requestRenderAll();
    this.ruler.draw();
    container.style.backgroundPosition = `${this.state.viewPanX % 18}px ${this.state.viewPanY % 18}px`;
    const zi = editor.dom.zoomInput;
    if (zi) zi.value = Math.round(zoom * 100);
    editor.updateStatusBarSizes();
    if (editor.table && editor.table.isEditing && editor.table.repositionOverlay) {
      editor.table.repositionOverlay();
    }
  },

  updateStatusBarSizes: function () {
    const lW = editor.state.widthMm;
    const lH = editor.state.heightMm;
    const labelEl = document.getElementById("status-label-size-value");
    if (labelEl) {
      labelEl.textContent = `${(+lW).toFixed(1)} × ${(+lH).toFixed(1)} mm`;
    }
    if (editor.print && editor.print.renderStatusPrinterUI) {
      editor.print.renderStatusPrinterUI();
    }
  },

  history: {
    MAX_STEPS: 15,
    isProcessing: false,
    currentState: null,

    init: function () {
      if (editor.canvas) {
        this.currentState = JSON.stringify(editor.canvas.toJSON(editor.label.FABRIC_PROPS));
      }
      this.updateButtons();
    },

    saveState: function () {
      if (this.isProcessing || this._savePending) return;
      this._savePending = true;
      const executeSave = () => {
        this._savePending = false;
        if (this.isProcessing) return;

        const tab = editor.label.list.find((t) => t.id === editor.label.activeId);
        if (!tab || !editor.canvas) return;

        let canvasJson;
        if (editor.table && editor.table.isEditing && editor.table.activeTableData) {
          const currentObjs = editor.canvas.getObjects();
          const cleanObjs = currentObjs.filter((o) => !o.isTableCell && o !== editor.table.selectionRect);
          const jsonObj = editor.canvas.toObject(editor.label.FABRIC_PROPS);
          jsonObj.objects = cleanObjs.map((o) => o.toObject(editor.label.FABRIC_PROPS));
          const tempGroup = editor.table._createGroupFromData(editor.table.activeTableData);
          jsonObj.objects.push(tempGroup.toObject(editor.label.FABRIC_PROPS));
          canvasJson = JSON.stringify(jsonObj);
        } else {
          canvasJson = JSON.stringify(editor.canvas.toJSON(editor.label.FABRIC_PROPS));
        }

        if (canvasJson === this.currentState) return;
        if (tab.history) {
          tab.isDirty = true;
          editor.label.renderTabsUI();
        }
        if (tab.isDirty && editor.drafts && editor.drafts.scheduleSave) {
          editor.drafts.scheduleSave(tab);
        }
        if (!tab.history) tab.history = { undo: [], redo: [] };

        tab.history.undo.push(this.currentState);
        if (tab.history.undo.length > this.MAX_STEPS) {
          tab.history.undo.shift();
        }
        tab.history.redo = [];
        this.currentState = canvasJson;
        this.updateButtons();
      };

      if (window.requestIdleCallback) {
        window.requestIdleCallback(executeSave, { timeout: 500 });
      } else {
        setTimeout(executeSave, 100);
      }
    },

    _restoreState: function (stateJson) {
      this.currentState = stateJson;
      const parsedState = editor.imageProps
        ? editor.imageProps.prepareLoadedJSON(JSON.parse(stateJson))
        : JSON.parse(stateJson);
      editor.canvas.loadFromJSON(parsedState, () => {
        const tableGroups = editor.canvas.getObjects().filter((o) => o.customType === "table" && o.tableData);
        tableGroups.forEach((g) => editor.table.renderGroupMode(g.tableData, g));
        if (editor.shapes) editor.shapes.restoreLoadedShapes(editor.canvas);

        editor.canvas.requestRenderAll();
        editor.builder.refreshAllText();
        editor.ui.togglePropsPanel(false);

        this.isProcessing = false;
        this.updateButtons();
      });
    },

    undo: function () {
      const tab = editor.label.list.find((t) => t.id === editor.label.activeId);
      if (!tab || !tab.history || tab.history.undo.length === 0) return;
      this.isProcessing = true;
      if (editor.table && editor.table.isEditing) editor.table.exitEditMode();
      tab.history.redo.push(this.currentState);
      this._restoreState(tab.history.undo.pop());
    },

    redo: function () {
      const tab = editor.label.list.find((t) => t.id === editor.label.activeId);
      if (!tab || !tab.history || tab.history.redo.length === 0) return;
      this.isProcessing = true;
      if (editor.table && editor.table.isEditing) editor.table.exitEditMode();
      tab.history.undo.push(this.currentState);
      this._restoreState(tab.history.redo.pop());
    },

    updateButtons: function () {
      const tab = editor.label.list.find((t) => t.id === editor.label.activeId);
      const { btnUndo, btnRedo } = editor.dom;
      const menuUndo = document.getElementById("menu-btn-undo");
      const menuRedo = document.getElementById("menu-btn-redo");

      const setBtn = (btn, enabled) => {
        if (!btn) return;
        btn.style.opacity = enabled ? "1" : "0.4";
        btn.style.pointerEvents = enabled ? "auto" : "none";
      };

      const canUndo = !!(tab && tab.history && tab.history.undo.length > 0);
      const canRedo = !!(tab && tab.history && tab.history.redo.length > 0);
      setBtn(btnUndo, canUndo);
      setBtn(btnRedo, canRedo);
      setBtn(menuUndo, canUndo);
      setBtn(menuRedo, canRedo);
    },
  },

  zoomControl: {
    _clamp: function (z) {
      return Math.min(Math.max(z, 0.1), 10);
    },
    setZoom: function (z) {
      editor.state.viewZoom = this._clamp(z);
      editor.updateViewTransform();
    },
    setFromInput: function (val) {
      let pct = parseFloat(val);
      if (isNaN(pct)) return;
      pct = Math.min(Math.max(pct, 10), 1000);
      this.setZoom(pct / 100);
    },
    stepIn: function () {
      const steps = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 5, 6, 7, 8, 9, 10];
      const cur = editor.state.viewZoom;
      const next = steps.find((s) => s > cur + 0.001);
      this.setZoom(next !== undefined ? next : 10);
    },
    stepOut: function () {
      const steps = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 5, 6, 7, 8, 9, 10];
      const cur = editor.state.viewZoom;
      const prev = [...steps].reverse().find((s) => s < cur - 0.001);
      this.setZoom(prev !== undefined ? prev : 0.1);
    },
  },

  canvasNav: {
    updateVisibility: function () {
      const nav = editor.dom.canvasDataNav;
      if (!nav) return;
      let hasData = false;
      const checkSegs = (segments) => {
        if (segments && segments.some((s) => s.type === "datasource" || s.type === "serial")) hasData = true;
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

      const rows = editor.print.getRows();
      const total = rows.length * editor.print.getLoopFactor();

      if (hasData && total > 1) {
        nav.classList.remove("hidden");
        nav.classList.add("flex");
        if (editor.state.canvasPreviewIndex >= total) {
          editor.state.canvasPreviewIndex = total - 1;
        }
        editor.dom.canvasNavTotal.innerText = `/ ${total}`;
        editor.dom.canvasNavInput.value = editor.state.canvasPreviewIndex + 1;
        this._syncNavButtons(editor.state.canvasPreviewIndex, total);
      } else {
        nav.classList.add("hidden");
        nav.classList.remove("flex");
        if (editor.state.canvasPreviewIndex !== 0) {
          editor.state.canvasPreviewIndex = 0;
          editor.builder.refreshAllText();
        }
      }
    },
    _syncNavButtons: function (index, total) {
      const atStart = index <= 0;
      const atEnd = index >= total - 1;
      const btnFirst = document.getElementById("canvas-nav-first");
      const btnPrev = document.getElementById("canvas-nav-prev");
      const btnNext = document.getElementById("canvas-nav-next");
      const btnLast = document.getElementById("canvas-nav-last");
      if (btnFirst) btnFirst.disabled = atStart;
      if (btnPrev) btnPrev.disabled = atStart;
      if (btnNext) btnNext.disabled = atEnd;
      if (btnLast) btnLast.disabled = atEnd;
    },
    first: function () {
      if (editor.state.canvasPreviewIndex > 0) {
        this.jump(1);
      }
    },
    prev: function () {
      if (editor.state.canvasPreviewIndex > 0) {
        this.jump(editor.state.canvasPreviewIndex);
      }
    },
    next: function () {
      const total = editor.print.getRows().length * editor.print.getLoopFactor();
      if (editor.state.canvasPreviewIndex < total - 1) {
        this.jump(editor.state.canvasPreviewIndex + 2);
      }
    },
    last: function () {
      const total = editor.print.getRows().length * editor.print.getLoopFactor();
      if (total > 0 && editor.state.canvasPreviewIndex < total - 1) {
        this.jump(total);
      }
    },
    jump: function (val) {
      let index = parseInt(val) - 1;
      const total = editor.print.getRows().length * editor.print.getLoopFactor();
      if (isNaN(index) || index < 0) index = 0;
      if (index >= total) index = total - 1;

      editor.state.canvasPreviewIndex = index;
      editor.dom.canvasNavInput.value = index + 1;
      this._syncNavButtons(index, total);
      editor.builder.refreshAllText();
      if (editor.imageProps && editor.imageProps.prefetchAdjacentRows) {
        editor.imageProps.prefetchAdjacentRows(index);
      }
    },
  },

  align: {
    _canvasRect: () => ({
      left: 0,
      top: 0,
      width: editor.utils.mmToPx(editor.state.widthMm),
      height: editor.utils.mmToPx(editor.state.heightMm),
    }),
    _getLogicalBounds: function (obj) {
      obj.setCoords();
      const ac = obj.aCoords;
      const xs = [ac.tl.x, ac.tr.x, ac.br.x, ac.bl.x];
      const ys = [ac.tl.y, ac.tr.y, ac.br.y, ac.bl.y];
      return {
        left: Math.min(...xs),
        top: Math.min(...ys),
        width: Math.max(...xs) - Math.min(...xs),
        height: Math.max(...ys) - Math.min(...ys),
      };
    },
    _do: function (type) {
      const sel = editor.canvas.getActiveObject();
      if (!sel) return toast.warning("请先选中元素");

      if (sel.type === "activeSelection") {
        const objs = sel.getObjects();
        let anchor = editor.state.alignAnchor;
        if (!anchor || !objs.includes(anchor)) {
          anchor = objs[0];
        }

        editor.canvas.discardActiveObject();
        const anchorRect = this._getLogicalBounds(anchor);
        objs.forEach((o) => {
          if (o === anchor) return;
          const b = this._getLogicalBounds(o);
          let dx = 0,
            dy = 0;
          if (type === "left") dx = anchorRect.left - b.left;
          if (type === "centerH") dx = anchorRect.left + anchorRect.width / 2 - (b.left + b.width / 2);
          if (type === "right") dx = anchorRect.left + anchorRect.width - (b.left + b.width);
          if (type === "top") dy = anchorRect.top - b.top;
          if (type === "middleV") dy = anchorRect.top + anchorRect.height / 2 - (b.top + b.height / 2);
          if (type === "bottom") dy = anchorRect.top + anchorRect.height - (b.top + b.height);

          if (dx !== 0 || dy !== 0) {
            o.set({ left: o.left + dx, top: o.top + dy });
            o.setCoords();
            if (o.customType === "table") {
              o.tableData.left = o.left;
              o.tableData.top = o.top;
            }
          }
        });
        const newSel = new fabric.ActiveSelection(objs, {
          canvas: editor.canvas,
        });
        editor.canvas.setActiveObject(newSel);
      } else {
        const cr = this._canvasRect();
        const b = this._getLogicalBounds(sel);
        let dx = 0,
          dy = 0;
        if (type === "left") dx = cr.left - b.left;
        if (type === "centerH") dx = cr.left + cr.width / 2 - (b.left + b.width / 2);
        if (type === "right") dx = cr.left + cr.width - (b.left + b.width);
        if (type === "top") dy = cr.top - b.top;
        if (type === "middleV") dy = cr.top + cr.height / 2 - (b.top + b.height / 2);
        if (type === "bottom") dy = cr.top + cr.height - (b.top + b.height);

        if (dx !== 0 || dy !== 0) {
          sel.set({ left: sel.left + dx, top: sel.top + dy });
          sel.setCoords();
          if (sel.customType === "table") {
            sel.tableData.left = sel.left;
            sel.tableData.top = sel.top;
          }
        }
      }
      editor.canvas.requestRenderAll();
      editor.ui.syncTransformProps(editor.canvas.getActiveObject());
      if (editor.history && !editor.history.isProcessing) editor.history.saveState();
    },

    distributeH: function () {
      const sel = editor.canvas.getActiveObject();
      if (!sel || sel.type !== "activeSelection" || sel.getObjects().length < 3) return toast.warning("请至少选中 3 个元素");

      const objs = sel.getObjects();
      editor.canvas.discardActiveObject();

      const sorted = [...objs].sort((a, b) => this._getLogicalBounds(a).left - this._getLogicalBounds(b).left);
      const first = this._getLogicalBounds(sorted[0]),
        last = this._getLogicalBounds(sorted[sorted.length - 1]);
      const totalW = sorted.reduce((s, o) => s + this._getLogicalBounds(o).width, 0);
      const gap = (last.left + last.width - first.left - totalW) / (sorted.length - 1);

      let cursor = first.left;
      sorted.forEach((o) => {
        const b = this._getLogicalBounds(o);
        o.set({ left: o.left + (cursor - b.left) });
        o.setCoords();
        if (o.customType === "table") o.tableData.left = o.left;
        cursor += b.width + gap;
      });

      editor.canvas.setActiveObject(new fabric.ActiveSelection(objs, { canvas: editor.canvas }));
      editor.canvas.requestRenderAll();
      if (editor.history && !editor.history.isProcessing) editor.history.saveState();
    },

    distributeV: function () {
      const sel = editor.canvas.getActiveObject();
      if (!sel || sel.type !== "activeSelection" || sel.getObjects().length < 3) return toast.warning("请至少选中 3 个元素");

      const objs = sel.getObjects();
      editor.canvas.discardActiveObject();

      const sorted = [...objs].sort((a, b) => this._getLogicalBounds(a).top - this._getLogicalBounds(b).top);
      const first = this._getLogicalBounds(sorted[0]),
        last = this._getLogicalBounds(sorted[sorted.length - 1]);
      const totalH = sorted.reduce((s, o) => s + this._getLogicalBounds(o).height, 0);
      const gap = (last.top + last.height - first.top - totalH) / (sorted.length - 1);

      let cursor = first.top;
      sorted.forEach((o) => {
        const b = this._getLogicalBounds(o);
        o.set({ top: o.top + (cursor - b.top) });
        o.setCoords();
        if (o.customType === "table") o.tableData.top = o.top;
        cursor += b.height + gap;
      });

      editor.canvas.setActiveObject(new fabric.ActiveSelection(objs, { canvas: editor.canvas }));
      editor.canvas.requestRenderAll();
      if (editor.history && !editor.history.isProcessing) editor.history.saveState();
    },
  },

  page: {
    PRESETS: {
      a4: { name: "A4", w: 210, h: 297 },
      a5: { name: "A5", w: 148, h: 210 },
      a3: { name: "A3", w: 297, h: 420 },
      a6: { name: "A6", w: 105, h: 148 },
      b4: { name: "B4", w: 250, h: 353 },
      b5: { name: "B5 (ISO)", w: 176, h: 250 },
      b6: { name: "B6", w: 125, h: 176 },
      letter: { name: "Letter", w: 215.9, h: 279.4 },
      legal: { name: "Legal", w: 215.9, h: 355.6 },
    },
    initPresets: function () {
      this.refreshTopPaperPresets("", false);
      if (editor.label && editor.label.populateNewModalPaperPresets) {
        editor.label.populateNewModalPaperPresets("", false);
      }
    },
    refreshTopPaperPresets: function (printerName, applyOnSwitch = false) {
      const topSelect = document.getElementById("top-paper-preset");
      if (!topSelect) return;
      const prName = printerName || (editor.print && editor.print.getActivePrinterName ? editor.print.getActivePrinterName() : "");
      const papers = (editor.print && editor.print.getDriverPaperPresets)
        ? editor.print.getDriverPaperPresets(prName)
        : [];

      topSelect.innerHTML = "";
      const matchOpt = document.createElement("option");
      matchOpt.value = "match";
      matchOpt.textContent = "标签纸";
      topSelect.appendChild(matchOpt);

      const customOpt = document.createElement("option");
      customOpt.value = "custom";
      customOpt.textContent = "自定义纸张";
      topSelect.appendChild(customOpt);

      papers.forEach((ps) => {
        const opt = document.createElement("option");
        opt.value = ps.val;
        opt.textContent = ps.label;
        topSelect.appendChild(opt);
      });

      const p = editor.state.paper;
      if (!p) return;
      if (p.matchLabel) {
        topSelect.value = "match";
        p.preset = "match";
        return;
      }

      let wanted = p.preset || "";
      let matched = wanted && papers.find((ps) => ps.val === wanted);
      if (!matched && wanted && this.PRESETS[wanted]) {
        const legacy = this.PRESETS[wanted];
        matched = papers.find((ps) =>
          ps.name.toLowerCase() === legacy.name.toLowerCase() ||
          (Math.abs(ps.widthMm - legacy.w) <= 1.0 && Math.abs(ps.heightMm - legacy.h) <= 1.0)
        );
      }

      if (matched) {
        topSelect.value = matched.val;
        p.preset = matched.val;
      } else if (applyOnSwitch) {
        if (papers.length > 0) {
          topSelect.value = papers[0].val;
          p.preset = papers[0].val;
        } else {
          topSelect.value = "custom";
          p.preset = "custom";
          p.width = p.landscape ? 297 : 210;
          p.height = p.landscape ? 210 : 297;
          const wEl = document.getElementById("top-paper-width");
          const hEl = document.getElementById("top-paper-height");
          if (wEl) wEl.value = p.width;
          if (hEl) hEl.value = p.height;
        }
        this.applyPaperPreset();
      } else {
        topSelect.value = "custom";
        p.preset = "custom";
      }
    },
    updateSharedSize: function (type, valStr) {
      let v = parseFloat(valStr);
      if (isNaN(v)) return;
      const o = editor.canvas.getActiveObject();

      if (o) {
        v = Math.max(0.3, v);
        const pxVal = editor.utils.mmToPx(v);
        if ((o.customType === "table" && o.tableData) || (o.customType === "tableEdit" && editor.table && editor.table.activeTableData)) {
          const td = o.customType === "table" ? o.tableData : editor.table.activeTableData;
          const outer = editor.table._getOuterDimensions ? editor.table._getOuterDimensions(td) : null;
          if (type === "width") {
            const totalW = outer ? outer.innerWidth : td.colWidths.reduce((a, b) => a + b, 0) || 1;
            const extraW = outer ? outer.extraWidth : Math.max(0, (o.width || totalW) - totalW);
            const targetInnerW = Math.max(td.cols * 2, pxVal - extraW);
            const ratio = targetInnerW / (totalW || 1);
            td.colWidths = td.colWidths.map((w) => Math.max(2, w * ratio));
          } else {
            const totalH = outer ? outer.innerHeight : td.rowHeights.reduce((a, b) => a + b, 0) || 1;
            const extraH = outer ? outer.extraHeight : Math.max(0, (o.height || totalH) - totalH);
            const targetInnerH = Math.max(td.rows * 2, pxVal - extraH);
            const ratio = targetInnerH / (totalH || 1);
            td.rowHeights = td.rowHeights.map((h) => Math.max(2, h * ratio));
          }
          if (o.customType === "table") {
            editor.table.renderGroupMode(td, o);
          } else {
            editor.table.renderEditMode();
            const nextOuter = editor.table._getOuterDimensions ? editor.table._getOuterDimensions(td) : null;
            if (nextOuter) {
              o.width = nextOuter.width;
              o.height = nextOuter.height;
            }
            if (editor.ui && editor.ui.syncTransformProps) editor.ui.syncTransformProps(o);
          }
          editor.canvas.requestRenderAll();
          if (editor.history && !editor.history.isProcessing) editor.history.saveState();
          return;
        }
        const hasVisibleStroke = !!(o.stroke && o.stroke !== "transparent" && o.stroke !== "none" && o.strokeWidth > 0);
        const effSw = hasVisibleStroke ? Number(o.strokeWidth) || 0 : 0;
        const calcScale = (baseDim, targetPx) => {
          const safeBase = Math.max(1e-3, baseDim || 1);
          if (effSw > 0) {
            if (o.strokeUniform) return Math.max(0.02, (targetPx - effSw) / safeBase);
            return Math.max(0.02, targetPx / (safeBase + effSw));
          }
          return Math.max(0.02, targetPx / safeBase);
        };
        if (type === "width") {
          if (o.customType === "shape" && editor.shapes) {
            editor.shapes.setDimensions(o, pxVal, null);
          } else if (o.type === "rect") {
            const sx = Math.abs(o.scaleX || 1);
            const nextW = o.strokeUniform ? Math.max(1, (pxVal - effSw) / sx) : Math.max(1, pxVal / sx - effSw);
            o.set("width", nextW);
          } else if (o.type === "textbox") {
            const minW = Math.max(o.minWidth || 20, o.dynamicMinWidth || 0);
            o.set({ width: Math.max(minW, pxVal - effSw), scaleX: 1, scaleY: 1 });
          } else if (o.customType === "qrcode") {
            const sc = calcScale(o.width, pxVal);
            o.set({ scaleX: sc, scaleY: sc });
          } else {
            o.set("scaleX", calcScale(o.width, pxVal));
          }
        } else if (type === "height") {
          if (o.type === "line" || (editor.shapes && editor.shapes.isPureLine(o))) return;
          if (o.customType === "shape" && editor.shapes) {
            editor.shapes.setDimensions(o, null, pxVal);
          } else if (o.type === "rect") {
            const sy = Math.abs(o.scaleY || 1);
            const nextH = o.strokeUniform ? Math.max(1, (pxVal - effSw) / sy) : Math.max(1, pxVal / sy - effSw);
            o.set("height", nextH);
          } else if (o.type === "textbox") {
            o.set({ boxHeight: Math.max(12, pxVal - effSw), scaleX: 1, scaleY: 1 });
          } else if (o.customType === "qrcode") {
            const sc = calcScale(o.height, pxVal);
            o.set({ scaleX: sc, scaleY: sc });
          } else {
            o.set("scaleY", calcScale(o.height, pxVal));
          }
        }
        o.setCoords();
        if (o.type === "image" && editor.imageProps) editor.imageProps.syncBoxFromTransform(o);
        if (editor.ui && editor.ui.syncTransformProps) editor.ui.syncTransformProps(o);
        editor.canvas.requestRenderAll();
        if (o.customType === "barcode" || o.customType === "qrcode") {
          clearTimeout(o._inputTimer);
          o._inputTimer = setTimeout(() => {
            editor.canvas.fire("object:modified", { target: o });
          }, 300);
        }
      } else {
        v = Math.max(10, v);
        if (type === "width") {
          editor.state.widthMm = v;
        } else {
          editor.state.heightMm = v;
        }
        editor.updateViewTransform();
      }
    },

    commitSharedSize: function (type) {
      const el = document.getElementById(type === "width" ? "top-width" : "top-height");
      if (!el || el.disabled) return;
      const o = editor.canvas ? editor.canvas.getActiveObject() : null;
      if (o) {
        const pxVal = type === "width" ? (o.width || 0) * Math.abs(o.scaleX || 1) : (o.height || 0) * Math.abs(o.scaleY || 1);
        el.value = editor.utils.pxToMm(pxVal).toFixed(1);
      } else {
        el.value = type === "width" ? editor.state.widthMm : editor.state.heightMm;
      }
    },

    applyPaperPreset: function () {
      const ui = editor.ui;
      const preset = ui.$("top-paper-preset").value;
      const isMatch = preset === "match";
      const isCustom = preset === "custom";
      editor.state.paper.matchLabel = isMatch;
      editor.state.paper.preset = preset;

      ui.show("top-paper-orientation", !isMatch);
      ui.show("top-paper-advanced", !isMatch);
      ui.show("top-paper-wh", isCustom);

      if (!isMatch) {
        let w = 210,
          h = 297;
        if (isCustom) {
          w = ui.val("top-paper-width", editor.state.paper.width || 210);
          h = ui.val("top-paper-height", editor.state.paper.height || 297);
        } else {
          const prName = (editor.print && editor.print.getActivePrinterName)
            ? editor.print.getActivePrinterName()
            : "";
          const ps = (editor.print && editor.print.findDriverPaperPreset)
            ? editor.print.findDriverPaperPreset(prName, preset)
            : null;
          if (ps) {
            w = ps.widthMm;
            h = ps.heightMm;
          } else if (this.PRESETS[preset]) {
            w = this.PRESETS[preset].w;
            h = this.PRESETS[preset].h;
          }
        }
        if ((editor.state.paper.landscape && w < h) || (!editor.state.paper.landscape && w > h)) {
          let t = w;
          w = h;
          h = t;
        }
        const wEl = ui.$("top-paper-width"),
          hEl = ui.$("top-paper-height");
        if (wEl) wEl.value = w;
        if (hEl) hEl.value = h;
        editor.state.paper.width = w;
        editor.state.paper.height = h;
      }

      if (editor.print && editor.print.syncPaperPresetFromEditor) {
        editor.print.syncPaperPresetFromEditor();
      }
      editor.updateStatusBarSizes();
    },

    setOrientation: function (isLandscape) {
      editor.state.paper.landscape = isLandscape;
      const wI = editor.ui.$("top-paper-width"),
        hI = editor.ui.$("top-paper-height");
      const cw = parseFloat(wI.value),
        ch = parseFloat(hI.value);
      if ((isLandscape && cw < ch) || (!isLandscape && cw > ch)) {
        wI.value = ch;
        hI.value = cw;
        editor.state.paper.width = parseFloat(wI.value);
        editor.state.paper.height = parseFloat(hI.value);
      }

      const btnP = editor.ui.$("btn-portrait"),
        btnL = editor.ui.$("btn-landscape");
      const activeClass = "p-1 text-[14px] rounded bg-blue-100 text-blue-600 leading-none transition-colors";
      const inactiveClass = "p-1 text-[14px] rounded text-slate-400 hover:bg-slate-50 hover:text-slate-600 leading-none transition-colors";

      if (isLandscape) {
        btnL.className = activeClass;
        btnP.className = inactiveClass;
      } else {
        btnP.className = activeClass;
        btnL.className = inactiveClass;
      }
      if (editor.print && editor.print.syncPaperPresetFromEditor) {
        editor.print.syncPaperPresetFromEditor();
      }
    },

    updatePaperInput: function () {
      document.getElementById("top-paper-preset").value = "custom";
      editor.state.paper.preset = "custom";
      editor.state.paper.width = parseFloat(document.getElementById("top-paper-width").value) || 210;
      editor.state.paper.height = parseFloat(document.getElementById("top-paper-height").value) || 297;
      if (editor.print && editor.print.syncPaperPresetFromEditor) {
        editor.print.syncPaperPresetFromEditor();
      }
      editor.updateStatusBarSizes();
    },
  },

  window: {
    syncState: function (state) {
      const icon = document.getElementById("icon-win-maximize");
      const btn = document.getElementById("btn-win-maximize");
      const isMax = state === "maximized" || state === "fullscreen";
      if (icon) {
        icon.className = isMax ? "ri-file-copy-line text-sm" : "ri-checkbox-blank-line text-sm";
      }
      if (btn) {
        btn.title = isMax ? "向下还原" : "最大化";
      }
    },
    initStateListener: function () {
      if (window.HostBridge && window.HostBridge.available()) {
        window.HostBridge.window.getState().then((st) => this.syncState(st)).catch(function () {});
        if (window.HostBridge.events && typeof window.HostBridge.events.on === "function") {
          window.HostBridge.events.on("windowState", (st) => this.syncState(st));
        }
      }
    },
    minimize: function () {
      if (window.HostBridge && window.HostBridge.available()) {
        window.HostBridge.window.minimize().catch(function () {});
      }
    },
    maximize: function () {
      if (window.HostBridge && window.HostBridge.available()) {
        window.HostBridge.window.toggleMaximize().then((st) => this.syncState(st)).catch(function () {});
      }
    },
    close: function () {
      if (window.HostBridge && window.HostBridge.available()) {
        window.HostBridge.window.close().catch(function () {});
      } else {
        window.close();
      }
    },
  },

  initToolbarResponsive: function () {
    if (this._toolbarRespInited) return;
    this._toolbarRespInited = true;
    const toolbar = document.getElementById("toolbar");
    if (!toolbar) return;

    const scheduleSync = () => {
      if (this._toolbarSyncRaf) cancelAnimationFrame(this._toolbarSyncRaf);
      this._toolbarSyncRaf = requestAnimationFrame(() => {
        this._toolbarSyncRaf = 0;
        this.syncToolbarFileCollapse();
      });
    };

    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(scheduleSync);
      ro.observe(toolbar);
    }
    window.addEventListener("resize", scheduleSync);

    // Re-evaluate when paper preset/margins/orientation panels toggle inside #toolbar
    const mo = new MutationObserver(scheduleSync);
    ["top-paper-wh", "top-paper-orientation", "top-paper-advanced"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) mo.observe(el, { attributes: true, attributeFilter: ["class"] });
    });

    document.addEventListener("click", (e) => {
      const menu = document.getElementById("toolbar-file-menu");
      const btn = document.getElementById("toolbar-file-compact-btn");
      if (!menu || menu.classList.contains("hidden")) return;
      if (menu.contains(e.target) || (btn && btn.contains(e.target))) return;
      this.closeToolbarFileMenu();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") this.closeToolbarFileMenu();
    });

    scheduleSync();
  },

  syncToolbarFileCollapse: function () {
    const toolbar = document.getElementById("toolbar");
    const group = document.getElementById("toolbar-file-group");
    const compactBtn = document.getElementById("toolbar-file-compact-btn");
    if (!toolbar || !group || !compactBtn || toolbar.clientWidth <= 0) return;

    const collapsibles = group.querySelectorAll(".toolbar-file-collapsible");
    const setCompact = (compact) => {
      collapsibles.forEach((el) => el.classList.toggle("hidden", compact));
      compactBtn.classList.toggle("hidden", !compact);
    };

    const isCompact = !compactBtn.classList.contains("hidden");
    if (!isCompact) {
      if (toolbar.scrollWidth > toolbar.clientWidth + 2) {
        setCompact(true);
      }
    } else {
      setCompact(false);
      const fits = toolbar.scrollWidth <= toolbar.clientWidth + 2;
      if (fits) {
        this.closeToolbarFileMenu();
      } else {
        setCompact(true);
      }
    }
  },

  toggleToolbarFileMenu: function (e) {
    if (e) e.stopPropagation();
    const menu = document.getElementById("toolbar-file-menu");
    const btn = document.getElementById("toolbar-file-compact-btn");
    if (!menu || !btn) return;
    const willOpen = menu.classList.contains("hidden");
    if (!willOpen) {
      menu.classList.add("hidden");
      return;
    }
    const rect = btn.getBoundingClientRect();
    menu.style.left = `${Math.max(6, Math.round(rect.left))}px`;
    menu.style.top = `${Math.round(rect.bottom + 4)}px`;
    menu.classList.remove("hidden");
  },

  closeToolbarFileMenu: function () {
    const menu = document.getElementById("toolbar-file-menu");
    if (menu) menu.classList.add("hidden");
  },

  initGlobalTooltipGuard: function () {
    if (this._tooltipGuardInited) return;
    this._tooltipGuardInited = true;

    const migrateTitle = (el) => {
      if (!el || el.nodeType !== 1 || !el.hasAttribute("title")) return;
      const val = (el.getAttribute("title") || "").trim();
      el.removeAttribute("title");
      if (val) el.setAttribute("data-tip", val);
      else el.removeAttribute("data-tip");
    };

    const migrateTree = (root) => {
      if (!root || root.nodeType !== 1) return;
      migrateTitle(root);
      const list = root.querySelectorAll("[title]");
      for (let i = 0; i < list.length; i++) migrateTitle(list[i]);
    };

    migrateTree(document.body);

    const tipEl = document.createElement("div");
    tipEl.id = "global-app-tooltip";
    tipEl.className = "fixed pointer-events-none hidden z-[99999] px-2 py-1 text-[11px] leading-snug text-white bg-slate-800/95 rounded-md shadow-lg max-w-[260px] break-words select-none";
    document.body.appendChild(tipEl);

    let showTimer = null;
    let activeTarget = null;
    let lastMouseX = 0;
    let lastMouseY = 0;

    const hideTip = () => {
      if (showTimer) {
        clearTimeout(showTimer);
        showTimer = null;
      }
      activeTarget = null;
      tipEl.classList.add("hidden");
    };

    const getTopActiveScope = () => {
      // 1. Check visible popovers / dropups first
      const popovers = [
        document.getElementById("status-printer-dropup"),
        document.getElementById("table-token-popover"),
        ...Array.from(document.querySelectorAll("[data-font-picker] > div.absolute")),
      ].filter((el) => el && !el.classList.contains("hidden") && el.offsetParent !== null);
      if (popovers.length > 0) {
        return popovers[popovers.length - 1];
      }

      // 2. Check visible modals (fixed inset-0 overlays) and pick highest z-index
      const modals = Array.from(document.querySelectorAll(".fixed.inset-0:not(.hidden)")).filter(
        (el) => el.offsetParent !== null && getComputedStyle(el).display !== "none"
      );
      if (modals.length > 0) {
        modals.sort((a, b) => (parseInt(getComputedStyle(b).zIndex, 10) || 0) - (parseInt(getComputedStyle(a).zIndex, 10) || 0));
        return modals[0];
      }
      return null;
    };

    const positionTip = (target, mouseX, mouseY) => {
      const rect = target.getBoundingClientRect();
      const baseX = typeof mouseX === "number" ? mouseX : rect.left;
      const baseY = typeof mouseY === "number" ? mouseY : rect.bottom;

      // Reset to origin before measuring so prior right-edge clamping does not shrink natural width
      tipEl.style.left = "0px";
      tipEl.style.top = "0px";
      tipEl.classList.remove("hidden");
      const tipRect = tipEl.getBoundingClientRect();

      const pad = 8;
      const offsetX = 12;
      const offsetY = 18;

      // Native tooltip convention: tooltip top-left sits at cursor bottom-right
      let left = baseX + offsetX;
      let top = baseY + offsetY;

      if (left + tipRect.width > window.innerWidth - pad) {
        left = window.innerWidth - tipRect.width - pad;
      }
      if (top + tipRect.height > window.innerHeight - pad) {
        top = baseY - tipRect.height - 8;
      }

      left = Math.max(pad, Math.min(left, window.innerWidth - tipRect.width - pad));
      top = Math.max(pad, Math.min(top, window.innerHeight - tipRect.height - pad));

      tipEl.style.left = `${Math.round(left)}px`;
      tipEl.style.top = `${Math.round(top)}px`;
    };

    const isAllowedTarget = (target, x, y) => {
      if (!target || !target.isConnected) return false;
      const scope = getTopActiveScope();
      if (scope && !scope.contains(target)) return false;
      if (typeof x === "number" && typeof y === "number") {
        const topEl = document.elementFromPoint(x, y);
        if (!topEl) return false;
        if (scope && !scope.contains(topEl)) return false;
        if (!target.contains(topEl) && topEl !== target) return false;
      }
      return true;
    };

    document.addEventListener("pointermove", (e) => {
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
    }, true);

    document.addEventListener("pointerover", (e) => {
      const raw = e.target && e.target.nodeType === 1 ? e.target : null;
      if (!raw) return;
      // Defensively migrate any newly set title on hovered chain before browser schedules native tooltip
      let cur = raw;
      for (let depth = 0; cur && depth < 6; depth++) {
        migrateTitle(cur);
        cur = cur.parentElement;
      }

      const scope = getTopActiveScope();
      let tipHost = raw.closest("[data-tip]");
      if (scope && tipHost && !scope.contains(tipHost)) {
        tipHost = null;
      }
      if (!tipHost) {
        hideTip();
        return;
      }
      const text = (tipHost.getAttribute("data-tip") || "").trim();
      if (!text) {
        hideTip();
        return;
      }
      if (tipHost === activeTarget && !tipEl.classList.contains("hidden")) return;

      hideTip();
      activeTarget = tipHost;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
      showTimer = setTimeout(() => {
        if (activeTarget !== tipHost || !isAllowedTarget(tipHost, lastMouseX, lastMouseY)) {
          hideTip();
          return;
        }
        const latest = (tipHost.getAttribute("data-tip") || "").trim();
        if (!latest) {
          hideTip();
          return;
        }
        tipEl.textContent = latest;
        positionTip(tipHost, lastMouseX, lastMouseY);
      }, 420);
    }, true);

    document.addEventListener("pointerout", (e) => {
      if (!activeTarget) return;
      const related = e.relatedTarget;
      if (!related || (related.nodeType === 1 && !activeTarget.contains(related))) {
        hideTip();
      }
    }, true);

    ["pointerdown", "mousedown", "click", "keydown", "wheel", "scroll", "focusin", "contextmenu"].forEach((evt) => {
      document.addEventListener(evt, hideTip, true);
    });
    window.addEventListener("blur", hideTip);

    const mo = new MutationObserver((mutations) => {
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        if (m.type === "attributes") {
          if (m.attributeName === "title") {
            migrateTitle(m.target);
          } else if (m.attributeName === "class" && m.target && m.target.nodeType === 1) {
            const el = m.target;
            if (
              el.classList.contains("inset-0") ||
              el.id === "status-printer-dropup" ||
              el.id === "table-token-popover" ||
              (el.parentElement && el.parentElement.hasAttribute("data-font-picker"))
            ) {
              hideTip();
            }
          }
        } else if (m.type === "childList" && m.addedNodes && m.addedNodes.length > 0) {
          for (let j = 0; j < m.addedNodes.length; j++) {
            migrateTree(m.addedNodes[j]);
          }
        }
      }
    });
    mo.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["title", "class"],
    });
  },

  openExternalUrl: async function (url) {
    const target = String(url || "").trim();
    if (!target) {
      toast.info("暂未配置跳转链接");
      return;
    }
    try {
      if (
        window.HostBridge &&
        window.HostBridge.app &&
        typeof window.HostBridge.app.openExternal === "function" &&
        (typeof window.HostBridge.available !== "function" || window.HostBridge.available())
      ) {
        await window.HostBridge.app.openExternal(target);
      } else {
        window.open(target, "_blank", "noopener,noreferrer");
      }
    } catch (err) {
      toast.error(`打开链接失败：${(err && err.message) || "无法调用系统浏览器"}`);
    }
  },

  initHostUpdateListener: function () {
    if (this._hostUpdateBound) return;
    if (window.HostBridge && window.HostBridge.updates && typeof window.HostBridge.updates.onAvailable === "function") {
      this._hostUpdateBound = true;
      window.HostBridge.updates.onAvailable((notice) => {
        if (!notice || !notice.latestVersion) return;
        editor.ui.showUpdateModal({
          version: notice.latestVersion,
          releaseNotes: notice.releaseNotes || "",
          downloadUrl: notice.downloadUrl || "",
        });
      });
    }
  },

  checkAppUpdate: async function (isManual = false) {
    if (this._checkingUpdate) return;
    const hasHostUpdate =
      window.HostBridge &&
      window.HostBridge.updates &&
      typeof window.HostBridge.updates.check === "function" &&
      (typeof window.HostBridge.available !== "function" || window.HostBridge.available());
    if (!hasHostUpdate) {
      if (isManual) toast.warning("检查更新仅在桌面客户端中可用");
      return;
    }

    this._checkingUpdate = true;
    const btn = isManual ? document.getElementById("btn-check-update") : null;
    const prevBtnHtml = btn ? btn.innerHTML : "";
    if (btn) {
      btn.disabled = true;
      btn.classList.add("opacity-60", "cursor-not-allowed");
      btn.innerHTML = '<i class="ri-loader-4-line animate-spin"></i> 检查中...';
    }

    try {
      const hostRes = await window.HostBridge.updates.check();
      if (!hostRes || !hostRes.configured) {
        if (isManual) toast.info("暂未配置更新检查地址");
        return;
      }
      if (!hostRes.ok) {
        throw new Error(hostRes.error || "更新服务不可用");
      }
      if (hostRes.hasUpdate) {
        editor.ui.showUpdateModal({
          version: hostRes.latestVersion,
          releaseNotes: hostRes.releaseNotes || "",
          downloadUrl: hostRes.downloadUrl || "",
        });
      } else if (isManual) {
        toast.success("当前已是最新版本");
      }
    } catch (error) {
      if (isManual) {
        toast.error(`检查更新失败：${(error && error.message) || "网络异常"}`);
      }
    } finally {
      this._checkingUpdate = false;
      if (btn) {
        btn.disabled = false;
        btn.classList.remove("opacity-60", "cursor-not-allowed");
        btn.innerHTML = prevBtnHtml || "检查更新";
      }
    }
  },

};
