// Custom Fabric.js rotation/line controls and Modal helper
export function initFabricControls() {
  const rotateImg = new Image();
  rotateImg.src = "./static/rotate.png";
  function renderRotationControl(ctx, left, top, styleOverride, fabricObject) {
    if (fabricObject.__corner !== this.name) return;
    const size = this.cornerSize;
    ctx.save();
    ctx.translate(left, top);
    ctx.rotate(fabric.util.degreesToRadians(fabricObject.angle));

    const adj = {
      mtr_tr: 0,
      mtr_br: 90,
      mtr_bl: 180,
      mtr_tl: 270,
    };
    ctx.rotate(fabric.util.degreesToRadians(adj[this.name] || 0));

    if (rotateImg.complete && rotateImg.naturalWidth !== 0) {
      ctx.drawImage(rotateImg, -size / 2, -size / 2, size, size);
    } else {
      ctx.beginPath();
      ctx.arc(0, 0, size / 2, 0, 2 * Math.PI);
      ctx.fillStyle = "#2563eb";
      ctx.fill();
    }
    ctx.restore();
  }

  function createRotationControl(x, y, name) {
    return new fabric.Control({
      name: name,
      x: x,
      y: y,
      offsetX: x * 20,
      offsetY: y * 20,
      actionHandler: fabric.controlsUtils.rotationWithSnapping,
      actionName: "rotate",
      cursorStyle: "none",
      render: renderRotationControl,
      cornerSize: 24,
      withConnection: false,
    });
  }

  function applyCustomRotationControls(c) {
    c.mtr_tl = createRotationControl(-0.5, -0.5, "mtr_tl");
    c.mtr_tr = createRotationControl(0.5, -0.5, "mtr_tr");
    c.mtr_bl = createRotationControl(-0.5, 0.5, "mtr_bl");
    c.mtr_br = createRotationControl(0.5, 0.5, "mtr_br");
    delete c.mtr;
  }

  fabric.Object.prototype.set({
    transparentCorners: false,
    cornerColor: "#2563eb",
    cornerSize: 8,
    cornerStrokeColor: "#fff",
    borderColor: "#2563eb",
    borderScaleFactor: 1,
    centeredRotation: true,
    lockScalingFlip: true,
    strokeUniform: true,
    minScaleLimit: 0.02,
    objectCaching: true,
  });

  applyCustomRotationControls(fabric.Object.prototype.controls);

  // ---------------------------------------------------------------------------
  // 反白 (invert mask): a shape flagged with `invertMask` inverts whatever lies beneath
  // its painted area (fill and/or stroke). Implemented as white paint composited with
  // `difference`, so white paper -> black and black ink -> white.
  // ---------------------------------------------------------------------------
  const isPaintable = (c) => !!c && c !== "transparent" && c !== "none";

  fabric.Object.prototype.invertMask = false;

  const origSetupComposite = fabric.Object.prototype._setupCompositeOperation;
  fabric.Object.prototype._setupCompositeOperation = function (ctx) {
    if (this.invertMask) {
      ctx.globalCompositeOperation = "difference";
      return;
    }
    origSetupComposite.call(this, ctx);
  };

  const origSetFillStyles = fabric.Object.prototype._setFillStyles;
  fabric.Object.prototype._setFillStyles = function (ctx, decl) {
    if (this.invertMask && decl && isPaintable(decl.fill) && typeof decl.fill === "string") {
      ctx.fillStyle = "#ffffff";
      return;
    }
    origSetFillStyles.call(this, ctx, decl);
  };

  const origSetStrokeStyles = fabric.Object.prototype._setStrokeStyles;
  fabric.Object.prototype._setStrokeStyles = function (ctx, decl) {
    origSetStrokeStyles.call(this, ctx, decl);
    if (this.invertMask && decl && isPaintable(decl.stroke) && typeof decl.stroke === "string") {
      ctx.strokeStyle = "#ffffff";
    }
  };

  const origGetSvgStyles = fabric.Object.prototype.getSvgStyles;
  fabric.Object.prototype.getSvgStyles = function (skipShadow) {
    if (!this.invertMask) return origGetSvgStyles.call(this, skipShadow);
    const prevFill = this.fill;
    const prevStroke = this.stroke;
    if (typeof prevFill === "string" && isPaintable(prevFill)) this.fill = "#ffffff";
    if (typeof prevStroke === "string" && isPaintable(prevStroke)) this.stroke = "#ffffff";
    try {
      return origGetSvgStyles.call(this, skipShadow) + " mix-blend-mode: difference;";
    } finally {
      this.fill = prevFill;
      this.stroke = prevStroke;
    }
  };

  // Bypass per-object bitmap caching during high-res print/preview exports (`_isExporting === true`)
  // so text, barcodes, tables, and thin lines draw directly from crisp vectors without cache-boundary
  // subpixel blur or intermediate cache canvas allocation churn.
  function isTightInvertedTextBg(obj) {
    if (!obj || !obj.backgroundColor || obj.backgroundColor === "transparent") return false;
    const t = obj.type;
    return t === "text" || t === "i-text" || t === "textbox";
  }

  function getTextTightInkBounds(obj, ctxOverride) {
    if (!obj) return null;
    if ((!obj._textLines || obj._textLines.length === 0) && typeof obj.initDimensions === "function") {
      obj.initDimensions();
    }
    const textLines = obj._textLines;
    if (!Array.isArray(textLines) || textLines.length === 0) return null;

    const ctx = ctxOverride || (typeof obj.getMeasuringContext === "function" ? obj.getMeasuringContext() : null);
    if (!ctx || typeof ctx.measureText !== "function") return null;

    const leftOff = typeof obj._getLeftOffset === "function" ? obj._getLeftOffset() : -(obj.width || 0) / 2;
    const topOff = typeof obj._getTopOffset === "function" ? obj._getTopOffset() : -(obj.height || 0) / 2;
    const frac = typeof obj._fontSizeFraction === "number" ? obj._fontSizeFraction : 0.222;
    const lhMult = obj.lineHeight || 1.16;
    const alignRaw = String(obj.textAlign || "left").toLowerCase();
    const isJustify = alignRaw.indexOf("justify") !== -1;
    const hasCharSpacing = !!(obj.charSpacing && Math.abs(obj.charSpacing) > 0.01);
    const clipBottom =
      obj.type === "textbox" && typeof obj.boxHeight === "number" && obj.boxHeight > 0
        ? topOff + obj.height
        : obj.isTableCellText
          ? (obj.height || 0) / 2
          : null;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let yAcc = 0;

    ctx.save();
    try {
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      if (typeof obj._getFontDeclaration === "function") {
        ctx.font = obj._getFontDeclaration();
      }
      const baseFont = ctx.font;

      const expandMetrics = (m, drawX, baselineY) => {
        if (!m) return;
        const abl = m.actualBoundingBoxLeft;
        const abr = m.actualBoundingBoxRight;
        const aba = m.actualBoundingBoxAscent;
        const abd = m.actualBoundingBoxDescent;
        if (typeof abl !== "number" || typeof abr !== "number" || typeof aba !== "number" || typeof abd !== "number") {
          return;
        }
        if (aba + abd <= 0 && abl + abr <= 0) return;
        const l = drawX - abl;
        const r = drawX + abr;
        const t = baselineY - aba;
        const b = baselineY + abd;
        if (l < minX) minX = l;
        if (r > maxX) maxX = r;
        if (t < minY) minY = t;
        if (b > maxY) maxY = b;
      };

      for (let i = 0; i < textLines.length; i++) {
        const lineChars = textLines[i];
        const lineH = typeof obj.getHeightOfLine === "function" ? obj.getHeightOfLine(i) : (obj.fontSize || 20) * 1.13 * lhMult;
        const actualH = lineH / lhMult;
        const lineLeftOff = typeof obj._getLineLeftOffset === "function" ? obj._getLineLeftOffset(i) : 0;
        const lineX = leftOff + lineLeftOff;
        const lineTop = topOff + yAcc;
        if (clipBottom !== null && lineTop + actualH * 0.25 > clipBottom) {
          break;
        }
        const baselineY = lineTop + actualH * (1 - frac);
        const hasStyles = typeof obj.isEmptyStyles === "function" && !obj.isEmptyStyles(i);

        const useCharBounds = !!(
          obj.__charBounds &&
          obj.__charBounds[i] &&
          Array.isArray(lineChars) &&
          (isJustify || hasCharSpacing || hasStyles || obj.path || obj.splitByGrapheme || obj.type === "textbox")
        );
        if (!useCharBounds) {
          const lineStr = Array.isArray(lineChars) ? lineChars.join("") : String(lineChars || "");
          if (lineStr.trim().length > 0) {
            ctx.font = baseFont;
            expandMetrics(ctx.measureText(lineStr), lineX, baselineY);
          }
        } else {
          const cb = obj.__charBounds[i];
          for (let c = 0; c < lineChars.length; c++) {
            const ch = lineChars[c];
            const b = cb[c];
            if (!ch || !b || /^\s+$/.test(ch)) continue;
            if (hasStyles && typeof obj.getCompleteStyleDeclaration === "function" && typeof obj._getFontDeclaration === "function") {
              ctx.font = obj._getFontDeclaration(obj.getCompleteStyleDeclaration(i, c));
            } else {
              ctx.font = baseFont;
            }
            expandMetrics(ctx.measureText(ch), lineX + b.left, baselineY);
          }
        }
        yAcc += lineH;
      }
    } finally {
      ctx.restore();
    }

    if (minX === Infinity || minY === Infinity) return null;

    if (obj.stroke && obj.strokeWidth > 0) {
      const halfSw = obj.strokeWidth / 2;
      minX -= halfSw;
      maxX += halfSw;
      minY -= halfSw;
      maxY += halfSw;
    }
    if (clipBottom !== null) {
      const clipTop = obj.isTableCellText ? -(obj.height || 0) / 2 : topOff;
      minY = Math.max(minY, clipTop);
      maxY = Math.min(maxY, clipBottom);
    }

    return {
      left: minX,
      top: minY,
      width: Math.max(0, maxX - minX),
      height: Math.max(0, maxY - minY),
    };
  }

  fabric.util.getTextTightInkBounds = getTextTightInkBounds;

  fabric.util.getTextBgRect = function (obj, ctxOverride) {
    if (!obj || !obj.backgroundColor || obj.backgroundColor === "transparent") return null;
    const pt = Math.max(0, Number(obj.bgPadTop) || 0);
    const pr = Math.max(0, Number(obj.bgPadRight) || 0);
    const pb = Math.max(0, Number(obj.bgPadBottom) || 0);
    const pl = Math.max(0, Number(obj.bgPadLeft) || 0);

    if (isTightInvertedTextBg(obj)) {
      const tight = getTextTightInkBounds(obj, ctxOverride);
      if (tight) {
        return {
          left: tight.left - pl,
          top: tight.top - pt,
          width: tight.width + pl + pr,
          height: tight.height + pt + pb,
        };
      }
    }
    const dim = obj._getNonTransformedDimensions();
    return {
      left: -dim.x / 2 - pl,
      top: -dim.y / 2 - pt,
      width: dim.x + pl + pr,
      height: dim.y + pt + pb,
    };
  };

  const origShouldCache = fabric.Object.prototype.shouldCache;
  if (typeof origShouldCache === "function") {
    fabric.Object.prototype.shouldCache = function () {
      if (isTightInvertedTextBg(this)) {
        this.ownCaching = false;
        return false;
      }
      const targetCanvas = this.canvas || (this.group && this.group.canvas);
      if (targetCanvas && targetCanvas._isExporting) {
        this.ownCaching = !!(this.needsItsOwnCache() || (this.type === "group" && this.opacity < 1));
        return this.ownCaching;
      }
      return origShouldCache.call(this);
    };
  }

  // Prevent Fabric's `noScaleCache` from skipping initial sizing/transform of a freshly created
  // (or previously cleared) `_cacheCanvas` during an active scale gesture. Otherwise the new
  // `<canvas>` stays at HTML's default 300x150 with an identity context while `drawCacheOnCanvas`
  // renders it with stale `zoomX`/`cacheTranslationX`, collapsing objects to a clipped corner fragment.
  const origUpdateCacheCanvas = fabric.Object.prototype._updateCacheCanvas;
  if (typeof origUpdateCacheCanvas === "function") {
    fabric.Object.prototype._updateCacheCanvas = function () {
      if (this.noScaleCache && (!this.cacheWidth || !this.cacheHeight)) {
        const prevNoScaleCache = this.noScaleCache;
        this.noScaleCache = false;
        try {
          return origUpdateCacheCanvas.call(this);
        } finally {
          this.noScaleCache = prevNoScaleCache;
        }
      }
      return origUpdateCacheCanvas.call(this);
    };
  }

  if (fabric.Text && fabric.Text.prototype) {
    const padProps = ["textInverted", "bgPadTop", "bgPadRight", "bgPadBottom", "bgPadLeft"];
    if (Array.isArray(fabric.Text.prototype.cacheProperties)) {
      padProps.forEach((k) => {
        if (fabric.Text.prototype.cacheProperties.indexOf(k) === -1) {
          fabric.Text.prototype.cacheProperties.push(k);
        }
      });
    }
    const origTextRenderBg = fabric.Text.prototype._renderBackground;
    fabric.Text.prototype._renderBackground = function (ctx) {
      if (!this.backgroundColor || this.backgroundColor === "transparent") return;
      if (!isTightInvertedTextBg(this)) {
        return origTextRenderBg.call(this, ctx);
      }
      const bgRect = fabric.util.getTextBgRect(this, ctx);
      if (!bgRect || bgRect.width <= 0 || bgRect.height <= 0) return;
      ctx.fillStyle = this.backgroundColor;
      ctx.fillRect(bgRect.left, bgRect.top, bgRect.width, bgRect.height);
      this._removeShadow(ctx);
    };
  }

  // Fix Fabric.js bounding-box expansion:
  // 1. Stroke-less objects (e.g. Text, Textbox, Image, QRCode Path, table cell Textbox) still
  //    inherit Fabric's default `strokeWidth: 1` even when `stroke` is null/transparent, which
  //    inflates selection borders and group bounds (causing a visible gap on table right/bottom).
  // 2. Butt-capped 1D lines with `strokeUniform: true` should not expand along their zero axis.
  function hasVisibleStroke(obj) {
    return !!(obj && obj.strokeWidth > 0 && isPaintable(obj.stroke));
  }

  function isButtLineZeroAxis(obj, axis) {
    if (!obj || (obj.strokeLineCap && obj.strokeLineCap !== "butt")) return false;
    const isLineLike =
      obj.type === "line" ||
      (obj.customType === "shape" &&
        obj.shapeConfig &&
        obj.shapeConfig.generator === "arrowLine" &&
        (!obj.shapeConfig.params ||
          ((obj.shapeConfig.params.startHead || "none") === "none" &&
            (obj.shapeConfig.params.endHead || "none") === "none")));
    if (!isLineLike) return false;
    return axis === "x" ? Math.abs(obj.height || 0) < 1e-3 : Math.abs(obj.width || 0) < 1e-3;
  }

  const origObjGetNonTransformed = fabric.Object.prototype._getNonTransformedDimensions;
  fabric.Object.prototype._getNonTransformedDimensions = function () {
    const dim = origObjGetNonTransformed.call(this);
    if (this.strokeWidth && !hasVisibleStroke(this)) {
      dim.x = Math.max(0, dim.x - this.strokeWidth);
      dim.y = Math.max(0, dim.y - this.strokeWidth);
    }
    return dim;
  };

  const origPathGetNonTransformed = fabric.Path.prototype._getNonTransformedDimensions;
  fabric.Path.prototype._getNonTransformedDimensions = function () {
    const dim = origPathGetNonTransformed.call(this);
    if (hasVisibleStroke(this)) {
      if (isButtLineZeroAxis(this, "x")) dim.x = Math.max(0, dim.x - this.strokeWidth);
      if (isButtLineZeroAxis(this, "y")) dim.y = Math.max(0, dim.y - this.strokeWidth);
    }
    return dim;
  };

  const origObjFinalizeDimensions = fabric.Object.prototype._finalizeDimensions;
  fabric.Object.prototype._finalizeDimensions = function (x, y) {
    const dim = origObjFinalizeDimensions.call(this, x, y);
    if (this.strokeUniform && this.strokeWidth) {
      if (!hasVisibleStroke(this)) {
        dim.x = Math.max(0, dim.x - this.strokeWidth);
        dim.y = Math.max(0, dim.y - this.strokeWidth);
      } else {
        if (isButtLineZeroAxis(this, "x")) dim.x = Math.max(0, dim.x - this.strokeWidth);
        if (isButtLineZeroAxis(this, "y")) dim.y = Math.max(0, dim.y - this.strokeWidth);
      }
    }
    return dim;
  };

  // PS/AI-style paragraph text frame: all 8 handles resize the text box without distorting glyphs
  const MIN_TEXTBOX_HEIGHT = 12;
  const cu = fabric.controlsUtils;

  ["boxHeight", "cellWidth", "cellHeight", "isTableCellText"].forEach((prop) => {
    if (fabric.Textbox.prototype._dimensionAffectingProps.indexOf(prop) === -1) {
      fabric.Textbox.prototype._dimensionAffectingProps =
        fabric.Textbox.prototype._dimensionAffectingProps.concat(prop);
    }
    if (Array.isArray(fabric.Textbox.prototype.cacheProperties) && fabric.Textbox.prototype.cacheProperties.indexOf(prop) === -1) {
      fabric.Textbox.prototype.cacheProperties = fabric.Textbox.prototype.cacheProperties.concat(prop);
    }
  });

  // ---- 两端对齐 / 分散对齐（支持中文） ----
  // fabric 原生 justify 只拉伸空格，中文没有空格时完全不起作用。这里改为：
  //   含中日韩字符或没有空格的行 → 把多余宽度平均分到每个字符间隙；纯西文且有空格的行 → 仍按空格拉伸。
  // 语义沿用 fabric：textAlign = "justify-left" 为两端对齐（段落末行左对齐），"justify" 为分散对齐（末行也撑满）。
  const CJK_RE = /[\u2E80-\u9FFF\u3000-\u303F\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/;
  fabric.Text.prototype.enlargeSpaces = function () {
    this.__justifyAllChars = {};
    const lines = this._textLines || [];
    const n = lines.length;
    for (let s = 0; s < n; s++) {
      if (!(this.textAlign === "justify" || (s !== n - 1 && !this.isEndOfWrapping(s)))) continue;
      const line = lines[s];
      if (!line) continue;
      const lineWidth = this.getLineWidth(s); // 同时会生成 __charBounds[s]
      const bounds = this.__charBounds && this.__charBounds[s];
      if (!bounds) continue;
      if (!(lineWidth < this.width - 0.01)) continue;
      const lineStr = line.join("");
      const spaces = lineStr.match(this._reSpacesAndTabs);
      if (spaces && !CJK_RE.test(lineStr)) {
        // 西文：按空格拉伸（与 fabric 原逻辑相同）
        const per = (this.width - lineWidth) / spaces.length;
        let shift = 0;
        for (let h = 0; h <= line.length; h++) {
          const b = bounds[h];
          if (!b) continue;
          if (this._reSpaceAndTab.test(line[h])) {
            b.width += per;
            b.kernedWidth += per;
            b.left += shift;
            shift += per;
          } else {
            b.left += shift;
          }
        }
        continue;
      }
      // 中文 / 无空格：按字符间隙平均分配（忽略行尾空白）
      let last = line.length - 1;
      while (last >= 0 && /\s/.test(line[last])) last--;
      if (last < 1) continue;
      const trailingW = (() => {
        let w = 0;
        for (let h = last + 1; h < line.length; h++) w += bounds[h] ? bounds[h].kernedWidth : 0;
        return w;
      })();
      const per = (this.width - lineWidth + trailingW) / last;
      let shift = 0;
      for (let h = 0; h <= line.length; h++) {
        const b = bounds[h];
        if (!b) continue;
        b.left += shift;
        if (h < last) {
          b.width += per;
          b.kernedWidth += per;
          shift += per;
        }
      }
      this.__justifyAllChars[s] = true;
    }
  };
  // 绘制 / 导出 SVG 时，fabric 只在空格处断开逐段绘制；对按字符拉伸的行改为逐字绘制
  const wrapPerCharLine = (name, lineArgIndex) => {
    const orig = fabric.Text.prototype[name];
    if (typeof orig !== "function") return;
    fabric.Text.prototype[name] = function () {
      const lineIndex = arguments[lineArgIndex];
      if (this.__justifyAllChars && this.__justifyAllChars[lineIndex] && String(this.textAlign || "").indexOf("justify") !== -1) {
        const had = Object.prototype.hasOwnProperty.call(this, "_reSpaceAndTab");
        const prev = this._reSpaceAndTab;
        this._reSpaceAndTab = /[\s\S]/;
        try {
          return orig.apply(this, arguments);
        } finally {
          if (had) this._reSpaceAndTab = prev;
          else delete this._reSpaceAndTab;
        }
      }
      return orig.apply(this, arguments);
    };
  };
  wrapPerCharLine("_renderChars", 5);
  wrapPerCharLine("_setSVGTextLineText", 1);

  const origTextboxInitDimensions = fabric.Textbox.prototype.initDimensions;
  fabric.Textbox.prototype.initDimensions = function () {
    if (this.isTableCellText && typeof this.cellWidth === "number" && isFinite(this.cellWidth) && this.cellWidth > 0) {
      this.width = this.cellWidth;
    }
    origTextboxInitDimensions.call(this);
    if (this.__skipDimension) return;
    this._naturalTextHeight = this.height;
    if (
      this.isTableCellText &&
      typeof this.cellWidth === "number" &&
      isFinite(this.cellWidth) &&
      this.cellWidth > 0 &&
      typeof this.cellHeight === "number" &&
      isFinite(this.cellHeight) &&
      this.cellHeight > 0
    ) {
      const hasText = String(this.text || "").length > 0;
      let maxLineW = 0;
      const lineCount = Array.isArray(this._textLines) ? this._textLines.length : 0;
      for (let i = 0; i < lineCount; i++) {
        const lw = this.getLineWidth(i);
        if (lw > maxLineW) maxLineW = lw;
      }
      this._naturalTextWidth = maxLineW;
      const overflowX = hasText && maxLineW > this.cellWidth + 0.5;
      const overflowY = hasText && this._naturalTextHeight > this.cellHeight + 0.5;
      this._isCellTextOverflow = overflowX || overflowY;
      this.width = this.cellWidth;
      this.height = this.cellHeight;
      return;
    }
    if (typeof this.boxHeight === "number" && isFinite(this.boxHeight) && this.boxHeight > 0) {
      this.height = this.boxHeight;
    }
    const isOverset =
      typeof this.boxHeight === "number" &&
      isFinite(this.boxHeight) &&
      this.boxHeight > 0 &&
      typeof this._naturalTextHeight === "number" &&
      this._naturalTextHeight > this.boxHeight + 0.5;
    this.borderColor = isOverset ? "#ef4444" : "#2563eb";
  };

  const origTextboxGetTopOffset = fabric.Textbox.prototype._getTopOffset;
  fabric.Textbox.prototype._getTopOffset = function () {
    if (this.isTableCellText && typeof this._naturalTextHeight === "number") {
      if (this._naturalTextHeight <= this.height) {
        return -this._naturalTextHeight / 2;
      }
      return -this.height / 2;
    }
    return origTextboxGetTopOffset.call(this);
  };

  const origTextboxToObject = fabric.Textbox.prototype.toObject;
  fabric.Textbox.prototype.toObject = function (propertiesToInclude) {
    return origTextboxToObject.call(this, ["boxHeight", "cellWidth", "cellHeight", "isTableCellText"].concat(propertiesToInclude || []));
  };

  const origTextboxRender = fabric.Textbox.prototype._render;
  fabric.Textbox.prototype._render = function (ctx) {
    const hasBoxHeight = typeof this.boxHeight === "number" && isFinite(this.boxHeight) && this.boxHeight > 0;
    const naturalH = typeof this._naturalTextHeight === "number" ? this._naturalTextHeight : this.calcTextHeight();
    const needClip =
      (this.isTableCellText && this._isCellTextOverflow) ||
      (hasBoxHeight && this.boxHeight < naturalH - 0.5);
    if (needClip) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(-this.width / 2, -this.height / 2, this.width, this.height);
      ctx.clip();
      origTextboxRender.call(this, ctx);
      ctx.restore();
    } else {
      origTextboxRender.call(this, ctx);
    }
  };

  function getLocalBoxSpan(localVal, origin, isCentered) {
    if (isCentered) return Math.abs(localVal) * 2;
    if (origin === "right" || origin === "bottom") return -localVal;
    return localVal;
  }

  const changeTextboxWidth = cu.wrapWithFireEvent(
    "resizing",
    cu.wrapWithFixedAnchor(function (eventData, transform, x, y) {
      const target = transform.target;
      const localPoint = cu.getLocalPoint(transform, transform.originX, transform.originY, x, y);
      const effSw = hasVisibleStroke(target) ? target.strokeWidth : 0;
      const strokePadX = effSw / (target.strokeUniform ? target.scaleX : 1);
      const rawW = getLocalBoxSpan(localPoint.x, transform.originX, transform.originX === "center");
      const minW = Math.max(target.minWidth || 20, target.dynamicMinWidth || 0);
      const oldW = target.width;
      const scaleChanged = Math.abs((target.scaleX || 1) - 1) > 1e-4 || Math.abs((target.scaleY || 1) - 1) > 1e-4;
      if (scaleChanged) {
        const nextW = Math.max(minW, rawW - strokePadX);
        const visH = Math.max(MIN_TEXTBOX_HEIGHT, target.height * (target.scaleY || 1));
        const nextProps = { scaleX: 1, scaleY: 1, width: nextW };
        if (typeof target.boxHeight === "number" && target.boxHeight > 0) {
          nextProps.boxHeight = visH;
        }
        target.set(nextProps);
      } else {
        target.set("width", Math.max(minW, rawW - strokePadX));
      }
      return Math.abs(oldW - target.width) > 1e-4 || scaleChanged;
    }),
  );

  const changeTextboxHeight = cu.wrapWithFireEvent(
    "resizing",
    cu.wrapWithFixedAnchor(function (eventData, transform, x, y) {
      const target = transform.target;
      const localPoint = cu.getLocalPoint(transform, transform.originX, transform.originY, x, y);
      const effSw = hasVisibleStroke(target) ? target.strokeWidth : 0;
      const strokePadY = effSw / (target.strokeUniform ? target.scaleY : 1);
      const rawH = getLocalBoxSpan(localPoint.y, transform.originY, transform.originY === "center");
      const oldH = target.height;
      const scaleChanged = Math.abs((target.scaleX || 1) - 1) > 1e-4 || Math.abs((target.scaleY || 1) - 1) > 1e-4;
      const nextH = Math.max(MIN_TEXTBOX_HEIGHT, rawH - strokePadY);
      if (scaleChanged) {
        const minW = Math.max(target.minWidth || 20, target.dynamicMinWidth || 0);
        const visW = Math.max(minW, target.width * (target.scaleX || 1));
        target.set({ scaleX: 1, scaleY: 1, width: visW, boxHeight: nextH });
      } else {
        target.set("boxHeight", nextH);
      }
      return Math.abs(oldH - target.height) > 1e-4 || scaleChanged;
    }),
  );

  const changeTextboxSize = cu.wrapWithFireEvent(
    "resizing",
    cu.wrapWithFixedAnchor(function (eventData, transform, x, y) {
      const target = transform.target;
      const localPoint = cu.getLocalPoint(transform, transform.originX, transform.originY, x, y);
      const effSw = hasVisibleStroke(target) ? target.strokeWidth : 0;
      const strokePadX = effSw / (target.strokeUniform ? target.scaleX : 1);
      const strokePadY = effSw / (target.strokeUniform ? target.scaleY : 1);
      const rawW = getLocalBoxSpan(localPoint.x, transform.originX, transform.originX === "center");
      const rawH = getLocalBoxSpan(localPoint.y, transform.originY, transform.originY === "center");
      const minW = Math.max(target.minWidth || 20, target.dynamicMinWidth || 0);
      const nextW = Math.max(minW, rawW - strokePadX);
      const nextH = Math.max(MIN_TEXTBOX_HEIGHT, rawH - strokePadY);
      const oldW = target.width;
      const oldH = target.height;
      const scaleChanged = Math.abs((target.scaleX || 1) - 1) > 1e-4 || Math.abs((target.scaleY || 1) - 1) > 1e-4;
      target.set({
        scaleX: 1,
        scaleY: 1,
        width: nextW,
        boxHeight: nextH,
      });
      return Math.abs(oldW - target.width) > 1e-4 || Math.abs(oldH - target.height) > 1e-4 || scaleChanged;
    }),
  );

  const tbControls = (fabric.Textbox.prototype.controls = {
    ml: new fabric.Control({
      x: -0.5,
      y: 0,
      actionHandler: changeTextboxWidth,
      cursorStyleHandler: cu.scaleCursorStyleHandler,
      actionName: "resizing",
    }),
    mr: new fabric.Control({
      x: 0.5,
      y: 0,
      actionHandler: changeTextboxWidth,
      cursorStyleHandler: cu.scaleCursorStyleHandler,
      actionName: "resizing",
    }),
    mt: new fabric.Control({
      x: 0,
      y: -0.5,
      actionHandler: changeTextboxHeight,
      cursorStyleHandler: cu.scaleCursorStyleHandler,
      actionName: "resizing",
    }),
    mb: new fabric.Control({
      x: 0,
      y: 0.5,
      actionHandler: changeTextboxHeight,
      cursorStyleHandler: cu.scaleCursorStyleHandler,
      actionName: "resizing",
    }),
    tl: new fabric.Control({
      x: -0.5,
      y: -0.5,
      actionHandler: changeTextboxSize,
      cursorStyleHandler: cu.scaleCursorStyleHandler,
      actionName: "resizing",
    }),
    tr: new fabric.Control({
      x: 0.5,
      y: -0.5,
      actionHandler: changeTextboxSize,
      cursorStyleHandler: cu.scaleCursorStyleHandler,
      actionName: "resizing",
    }),
    bl: new fabric.Control({
      x: -0.5,
      y: 0.5,
      actionHandler: changeTextboxSize,
      cursorStyleHandler: cu.scaleCursorStyleHandler,
      actionName: "resizing",
    }),
    br: new fabric.Control({
      x: 0.5,
      y: 0.5,
      actionHandler: changeTextboxSize,
      cursorStyleHandler: cu.scaleCursorStyleHandler,
      actionName: "resizing",
    }),
  });
  applyCustomRotationControls(tbControls);
  fabric.Textbox.prototype.setControlsVisibility({
    mt: true,
    mb: true,
    ml: true,
    mr: true,
    tl: true,
    tr: true,
    bl: true,
    br: true,
  });
  function applyLineControls() {
    function makeLineControl(isStart) {
      return new fabric.Control({
        x: isStart ? -0.5 : 0.5,
        y: 0,
        cursorStyle: "crosshair",
        actionName: "modifyLine",
        actionHandler: function (eventData, transform, x, y) {
          const target = transform.target;
          let px = x;
          let py = y;
          const ed = typeof window !== "undefined" ? window.editor : null;
          if (ed && ed.snap && typeof ed.snap.snapPoint === "function") {
            const snapped = ed.snap.snapPoint(px, py, eventData, target);
            px = snapped.x;
            py = snapped.y;
          }
          const mousePoint = new fabric.Point(px, py);

          const fixedOriginX = isStart ? "right" : "left";
          const fixedPoint = target.getPointByOrigin(fixedOriginX, "center");

          const dx = mousePoint.x - fixedPoint.x;
          const dy = mousePoint.y - fixedPoint.y;
          const distance = Math.max(1, Math.sqrt(dx * dx + dy * dy));
          let angle = (Math.atan2(dy, dx) * 180) / Math.PI;

          if (isStart) angle += 180;

          if (eventData.shiftKey) {
            const snapAngle = 15;
            angle = Math.round(angle / snapAngle) * snapAngle;
          }
          const oldOriginX = target.originX;
          const oldOriginY = target.originY;

          // Guard pure vertical fabric.Line (width === 0) from huge scaleX explosion
          const baseLen = Math.max(1, target.width || 0);
          if ((target.width || 0) < 1e-3 && (target.height || 0) > 0) {
            const len = target.height;
            target.set({ x1: 0, y1: 0, x2: len, y2: 0, width: len, height: 0, scaleY: 1 });
          }
          const safeBaseW = Math.max(1, target.width || baseLen);

          target.set({
            originX: fixedOriginX,
            originY: "center",
            scaleX: distance / safeBaseW,
            angle: angle,
          });
          target.setPositionByOrigin(fixedPoint, fixedOriginX, "center");
          target.setCoords();

          const newCenter = target.getCenterPoint();
          target.set({ originX: oldOriginX, originY: oldOriginY });
          target.setPositionByOrigin(newCenter, "center", "center");
          target.setCoords();

          return true;
        },
        render: function (ctx, left, top, styleOverride, fabricObject) {
          const size = 10;
          ctx.save();
          ctx.translate(left, top);
          ctx.beginPath();
          ctx.arc(0, 0, size / 2, 0, 2 * Math.PI);
          ctx.fillStyle = "#ffffff";
          ctx.fill();
          ctx.strokeStyle = "#2563eb";
          ctx.lineWidth = 1.5;
          ctx.stroke();
          ctx.restore();
        },
      });
    }

    fabric.Line.prototype.controls = {
      ml: makeLineControl(true),
      mr: makeLineControl(false),
    };
  }
  applyLineControls();
}

export class Modal {
  constructor(id) {
    this.el = document.getElementById(id);
  }
  open() {
    this.el && this.el.classList.remove("hidden");
  }
  close() {
    this.el && this.el.classList.add("hidden");
  }
  toggle() {
    this.el && this.el.classList.toggle("hidden");
  }
}
