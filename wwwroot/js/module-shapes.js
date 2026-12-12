import { editor } from "./editor-instance.js";

// ============================================================================
// Two.js Parametric 2D Shape Engine
// All shapes are generated via local Two.js primitives / Two.Path anchors and
// serialized to clean SVG M/L/C/Z path commands for Fabric.js, SVG/PDF export,
// and native Windows GDI vector printing.
// ============================================================================

const KAPPA = 0.5522847498307936;
const DEG2RAD = Math.PI / 180;

function getTwo() {
  const T = typeof window !== "undefined" ? window.Two : globalThis.Two;
  if (!T) throw new Error("Two.js library is not loaded.");
  return T;
}

function clamp(v, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function r3(v) {
  return Math.round(v * 1000) / 1000;
}

function makePolyPath(pts, closed = true) {
  const Two = getTwo();
  const anchors = pts.map(([x, y], i) => {
    const cmd = i === 0 ? Two.Commands.move : Two.Commands.line;
    return new Two.Anchor(x, y, 0, 0, 0, 0, cmd);
  });
  const path = new Two.Path(anchors, closed, false, true);
  path._update();
  return path;
}

function makeRoundedPolyPath(pts, radiusPx) {
  const Two = getTwo();
  const n = pts.length;
  if (n < 3 || radiusPx <= 0.1) return makePolyPath(pts, true);

  const anchors = [];
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];

    const v1x = prev[0] - curr[0];
    const v1y = prev[1] - curr[1];
    const len1 = Math.hypot(v1x, v1y);

    const v2x = next[0] - curr[0];
    const v2y = next[1] - curr[1];
    const len2 = Math.hypot(v2x, v2y);

    if (len1 < 1e-4 || len2 < 1e-4) {
      anchors.push(new Two.Anchor(curr[0], curr[1], 0, 0, 0, 0, anchors.length === 0 ? Two.Commands.move : Two.Commands.line));
      continue;
    }

    const r = Math.min(radiusPx, len1 * 0.45, len2 * 0.45);
    const p1x = curr[0] + (v1x / len1) * r;
    const p1y = curr[1] + (v1y / len1) * r;
    const p2x = curr[0] + (v2x / len2) * r;
    const p2y = curr[1] + (v2y / len2) * r;

    // Quadratic-to-cubic control point conversion (2/3 toward vertex)
    const c1x = ((curr[0] - p1x) * 2) / 3;
    const c1y = ((curr[1] - p1y) * 2) / 3;
    const c2x = ((curr[0] - p2x) * 2) / 3;
    const c2y = ((curr[1] - p2y) * 2) / 3;

    anchors.push(new Two.Anchor(p1x, p1y, 0, 0, c1x, c1y, anchors.length === 0 ? Two.Commands.move : Two.Commands.line));
    anchors.push(new Two.Anchor(p2x, p2y, c2x, c2y, 0, 0, Two.Commands.curve));
  }
  const path = new Two.Path(anchors, true, false, true);
  path._update();
  return path;
}

function transformTwoAnchors(shape, { scaleX = 1, scaleY = 1, rotateDeg = 0, tx = 0, ty = 0 } = {}) {
  shape._update();
  const rad = rotateDeg * DEG2RAD;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hasRot = Math.abs(rotateDeg) > 1e-6;

  for (let i = 0; i < shape.vertices.length; i++) {
    const a = shape.vertices[i];
    let x = a.x;
    let y = a.y;
    let lx = a.controls.left.x;
    let ly = a.controls.left.y;
    let rx = a.controls.right.x;
    let ry = a.controls.right.y;

    if (hasRot) {
      const nx = x * cos - y * sin;
      const ny = x * sin + y * cos;
      x = nx;
      y = ny;
      const nlx = lx * cos - ly * sin;
      const nly = lx * sin + ly * cos;
      lx = nlx;
      ly = nly;
      const nrx = rx * cos - ry * sin;
      const nry = rx * sin + ry * cos;
      rx = nrx;
      ry = nry;
    }

    a.x = x * scaleX + tx;
    a.y = y * scaleY + ty;
    a.controls.left.x = lx * scaleX;
    a.controls.left.y = ly * scaleY;
    a.controls.right.x = rx * scaleX;
    a.controls.right.y = ry * scaleY;
  }
  return shape;
}

function twoToSvgD(shapeOrShapes) {
  const Two = getTwo();
  const list = Array.isArray(shapeOrShapes) ? shapeOrShapes : [shapeOrShapes];
  const parts = [];
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    if (!s || !s.vertices || s.vertices.length === 0) continue;
    const d = Two.SVGRenderer.Utils.toString(s.vertices, s.closed).trim();
    if (d) parts.push(d);
  }
  return parts.join(" ");
}

function makeArcAnchors(cx, cy, rx, ry, startDeg, sweepDeg, reverse = false) {
  const Two = getTwo();
  const totalRad = sweepDeg * DEG2RAD;
  const segCount = Math.max(1, Math.ceil(Math.abs(sweepDeg) / 90));
  const step = totalRad / segCount;
  const startRad = startDeg * DEG2RAD;
  const kappa = (4 / 3) * Math.tan(step / 4);

  const pts = [];
  for (let i = 0; i <= segCount; i++) {
    const a = startRad + i * step;
    const cosA = Math.cos(a);
    const sinA = Math.sin(a);
    const px = cx + rx * cosA;
    const py = cy + ry * sinA;
    const tx = -rx * sinA * kappa;
    const ty = ry * cosA * kappa;
    pts.push({ px, py, tx, ty });
  }

  if (reverse) {
    pts.reverse();
    return pts.map((p, i) =>
      new Two.Anchor(
        p.px,
        p.py,
        i === 0 ? 0 : p.tx,
        i === 0 ? 0 : p.ty,
        i === pts.length - 1 ? 0 : -p.tx,
        i === pts.length - 1 ? 0 : -p.ty,
        i === 0 ? Two.Commands.move : Two.Commands.curve,
      ),
    );
  }

  return pts.map((p, i) =>
    new Two.Anchor(
      p.px,
      p.py,
      i === 0 ? 0 : -p.tx,
      i === 0 ? 0 : -p.ty,
      i === pts.length - 1 ? 0 : p.tx,
      i === pts.length - 1 ? 0 : p.ty,
      i === 0 ? Two.Commands.move : Two.Commands.curve,
    ),
  );
}

// ============================================================================
// Parametric Shape Generators (Schema-Driven)
// ============================================================================

const GENERATORS = {
  box: {
    name: "方框",
    schema: [
      {
        key: "cornerStyle",
        label: "边角样式",
        type: "select",
        default: "sharp",
        options: [
          { value: "sharp", label: "直角" },
          { value: "round", label: "圆角" },
          { value: "chamfer", label: "切角" },
          { value: "plaque", label: "内凹角" },
        ],
      },
      {
        key: "cornerRadius",
        label: "边角大小",
        type: "range",
        min: 0,
        max: 50,
        step: 1,
        unit: "%",
        default: 18,
        showIf: (p) => p.cornerStyle !== "sharp",
      },
    ],
    build(w, h, p) {
      const Two = getTwo();
      const style = p.cornerStyle || "sharp";
      const minDim = Math.min(w, h);
      const r = style === "sharp" ? 0 : (clamp(p.cornerRadius, 0, 50) / 100) * minDim;

      if (style === "sharp" || r <= 0.1) {
        const rect = new Two.Rectangle(w / 2, h / 2, w, h);
        rect._update();
        return { d: twoToSvgD(rect) };
      }
      if (style === "round") {
        const rr = new Two.RoundedRectangle(w / 2, h / 2, w, h, Math.min(r, minDim / 2));
        rr._update();
        return { d: twoToSvgD(rr) };
      }
      if (style === "chamfer") {
        const c = Math.min(r, minDim / 2 - 0.1);
        const poly = makePolyPath(
          [
            [c, 0],
            [w - c, 0],
            [w, c],
            [w, h - c],
            [w - c, h],
            [c, h],
            [0, h - c],
            [0, c],
          ],
          true,
        );
        return { d: twoToSvgD(poly) };
      }
      // Plaque (inward quarter-circle corners)
      const c = Math.min(r, minDim / 2 - 0.1);
      const k = c * KAPPA;
      const anchors = [
        new Two.Anchor(c, 0, 0, 0, 0, 0, Two.Commands.move),
        new Two.Anchor(w - c, 0, 0, 0, 0, k, Two.Commands.line),
        new Two.Anchor(w, c, -k, 0, 0, 0, Two.Commands.curve),
        new Two.Anchor(w, h - c, 0, 0, -k, 0, Two.Commands.line),
        new Two.Anchor(w - c, h, 0, -k, 0, 0, Two.Commands.curve),
        new Two.Anchor(c, h, 0, 0, 0, -k, Two.Commands.line),
        new Two.Anchor(0, h - c, k, 0, 0, 0, Two.Commands.curve),
        new Two.Anchor(0, c, 0, 0, k, 0, Two.Commands.line),
        new Two.Anchor(c, 0, 0, k, 0, 0, Two.Commands.curve),
      ];
      const path = new Two.Path(anchors, true, false, true);
      path._update();
      return { d: twoToSvgD(path) };
    },
  },

  ellipse: {
    name: "椭圆 / 圆形",
    schema: [],
    build(w, h) {
      const Two = getTwo();
      const el = Math.abs(w - h) < 0.01 ? new Two.Circle(w / 2, h / 2, w / 2) : new Two.Ellipse(w / 2, h / 2, w / 2, h / 2);
      el._update();
      return { d: twoToSvgD(el) };
    },
  },

  ring: {
    name: "圆环",
    schema: [
      { key: "thickness", label: "环宽比例", type: "range", min: 5, max: 48, step: 1, unit: "%", default: 25 },
    ],
    build(w, h, p) {
      const Two = getTwo();
      const t = clamp(p.thickness, 5, 48) / 100;
      const rx = w / 2;
      const ry = h / 2;
      const irx = Math.max(1, rx * (1 - t * 2));
      const iry = Math.max(1, ry * (1 - t * 2));
      const outer = new Two.Ellipse(rx, ry, rx, ry);
      const inner = new Two.Ellipse(rx, ry, irx, iry);
      outer._update();
      inner._update();
      return { d: twoToSvgD([outer, inner]), fillRule: "evenodd" };
    },
  },

  frame: {
    name: "方框相框",
    schema: [
      { key: "thickness", label: "边框比例", type: "range", min: 5, max: 45, step: 1, unit: "%", default: 20 },
      { key: "cornerRadius", label: "圆角大小", type: "range", min: 0, max: 40, step: 1, unit: "%", default: 0 },
    ],
    build(w, h, p) {
      const Two = getTwo();
      const minDim = Math.min(w, h);
      const pad = (clamp(p.thickness, 5, 45) / 100) * minDim;
      const r = (clamp(p.cornerRadius, 0, 40) / 100) * minDim;
      const iw = Math.max(2, w - pad * 2);
      const ih = Math.max(2, h - pad * 2);
      const outer = r > 0.1 ? new Two.RoundedRectangle(w / 2, h / 2, w, h, r) : new Two.Rectangle(w / 2, h / 2, w, h);
      const ir = Math.max(0, r - pad * 0.6);
      const inner = ir > 0.1 ? new Two.RoundedRectangle(w / 2, h / 2, iw, ih, ir) : new Two.Rectangle(w / 2, h / 2, iw, ih);
      outer._update();
      inner._update();
      return { d: twoToSvgD([outer, inner]), fillRule: "evenodd" };
    },
  },

  triangle: {
    name: "三角形",
    schema: [
      { key: "apex", label: "顶点位置", type: "range", min: 0, max: 100, step: 1, unit: "%", default: 50 },
      { key: "flipV", label: "垂直倒置", type: "toggle", default: false },
    ],
    build(w, h, p) {
      const ax = (clamp(p.apex, 0, 100) / 100) * w;
      const pts = p.flipV
        ? [
            [0, 0],
            [w, 0],
            [ax, h],
          ]
        : [
            [ax, 0],
            [w, h],
            [0, h],
          ];
      return { d: twoToSvgD(makePolyPath(pts, true)) };
    },
  },

  trapezoid: {
    name: "梯形",
    schema: [
      { key: "topRatio", label: "顶边宽度", type: "range", min: 0, max: 100, step: 1, unit: "%", default: 60 },
      { key: "flipV", label: "垂直倒置", type: "toggle", default: false },
    ],
    build(w, h, p) {
      const inset = ((100 - clamp(p.topRatio, 0, 100)) / 200) * w;
      const pts = p.flipV
        ? [
            [0, 0],
            [w, 0],
            [w - inset, h],
            [inset, h],
          ]
        : [
            [inset, 0],
            [w - inset, 0],
            [w, h],
            [0, h],
          ];
      return { d: twoToSvgD(makePolyPath(pts, true)) };
    },
  },

  parallelogram: {
    name: "平行四边形",
    schema: [
      { key: "skew", label: "倾斜偏移", type: "range", min: -45, max: 45, step: 1, unit: "%", default: 22 },
    ],
    build(w, h, p) {
      const s = (clamp(p.skew, -45, 45) / 100) * w;
      const pts =
        s >= 0
          ? [
              [s, 0],
              [w, 0],
              [w - s, h],
              [0, h],
            ]
          : [
              [0, 0],
              [w + s, 0],
              [w, h],
              [-s, h],
            ];
      return { d: twoToSvgD(makePolyPath(pts, true)) };
    },
  },

  cross: {
    name: "十字形",
    schema: [
      { key: "armRatio", label: "臂宽比例", type: "range", min: 10, max: 88, step: 1, unit: "%", default: 34 },
    ],
    build(w, h, p) {
      const arm = clamp(p.armRatio, 10, 88) / 100;
      const minDim = Math.min(w, h);
      const aw = arm * minDim;
      const x1 = (w - aw) / 2;
      const x2 = (w + aw) / 2;
      const y1 = (h - aw) / 2;
      const y2 = (h + aw) / 2;
      const pts = [
        [x1, 0],
        [x2, 0],
        [x2, y1],
        [w, y1],
        [w, y2],
        [x2, y2],
        [x2, h],
        [x1, h],
        [x1, y2],
        [0, y2],
        [0, y1],
        [x1, y1],
      ];
      return { d: twoToSvgD(makePolyPath(pts, true)) };
    },
  },

  moon: {
    name: "新月",
    schema: [
      { key: "depth", label: "月牙饱满度", type: "range", min: 15, max: 85, step: 1, unit: "%", default: 46 },
      { key: "flipH", label: "水平翻转", type: "toggle", default: false },
    ],
    build(w, h, p) {
      const Two = getTwo();
      const dRatio = clamp(p.depth, 15, 85) / 100;
      const rx = w / 2;
      const ry = h / 2;
      // Outer left-facing C-arc from top (w, 0) -> (0, h/2) -> (w, h)
      const innerX = w * dRatio;
      const kY = ry * KAPPA;
      const kOuterX = w * 0.62;
      const kInnerX = (w - innerX) * 0.62;

      let anchors;
      if (!p.flipH) {
        anchors = [
          new Two.Anchor(w, 0, 0, 0, -kOuterX, 0, Two.Commands.move),
          new Two.Anchor(0, ry, 0, -kY, 0, kY, Two.Commands.curve),
          new Two.Anchor(w, h, -kOuterX, 0, -kInnerX, 0, Two.Commands.curve),
          new Two.Anchor(innerX, ry, 0, kY, 0, -kY, Two.Commands.curve),
          new Two.Anchor(w, 0, -kInnerX, 0, 0, 0, Two.Commands.curve),
        ];
      } else {
        const ix = w - innerX;
        anchors = [
          new Two.Anchor(0, 0, 0, 0, kOuterX, 0, Two.Commands.move),
          new Two.Anchor(w, ry, 0, -kY, 0, kY, Two.Commands.curve),
          new Two.Anchor(0, h, kOuterX, 0, kInnerX, 0, Two.Commands.curve),
          new Two.Anchor(ix, ry, 0, kY, 0, -kY, Two.Commands.curve),
          new Two.Anchor(0, 0, kInnerX, 0, 0, 0, Two.Commands.curve),
        ];
      }
      const path = new Two.Path(anchors, true, false, true);
      path._update();
      return { d: twoToSvgD(path) };
    },
  },

  prohibition: {
    name: "禁止符号",
    schema: [
      { key: "thickness", label: "圆环粗细", type: "range", min: 8, max: 32, step: 1, unit: "%", default: 16 },
      { key: "barAngle", label: "斜杠角度", type: "range", min: -180, max: 180, step: 5, unit: "°", default: 45 },
    ],
    build(w, h, p) {
      const Two = getTwo();
      const t = clamp(p.thickness, 8, 32) / 100;
      const angleDeg = clamp(p.barAngle, -180, 180);
      const R = 100;
      const rIn = R * (1 - t * 2);
      const halfBar = R * t * 0.9;

      // Outer circle + two chord D-cutouts on either side of the diagonal bar
      const outer = new Two.Circle(0, 0, R);
      outer._update();

      const shapes = [outer];
      if (rIn > halfBar + 2) {
        const theta = Math.asin(clamp(halfBar / rIn, 0.01, 0.98)) / DEG2RAD;
        const sweep = 180 - 2 * theta;
        const makeCutout = (baseDeg) => {
          const arcPts = makeArcAnchors(0, 0, rIn, rIn, baseDeg + theta, sweep, false);
          const cut = new Two.Path(arcPts, true, false, true);
          cut._update();
          return cut;
        };
        shapes.push(makeCutout(angleDeg));
        shapes.push(makeCutout(angleDeg + 180));
      }

      shapes.forEach((s) =>
        transformTwoAnchors(s, {
          scaleX: w / (2 * R),
          scaleY: h / (2 * R),
          tx: w / 2,
          ty: h / 2,
        }),
      );
      return { d: twoToSvgD(shapes), fillRule: "evenodd" };
    },
  },

  heart: {
    name: "心形",
    schema: [
      { key: "indent", label: "顶部凹陷", type: "range", min: 10, max: 42, step: 1, unit: "%", default: 25 },
    ],
    build(w, h, p) {
      const Two = getTwo();
      const dip = (clamp(p.indent, 10, 42) / 100) * h;
      const cx = w / 2;
      const anchors = [
        new Two.Anchor(cx, h, -w * 0.06, -h * 0.14, w * 0.06, -h * 0.14, Two.Commands.move),
        new Two.Anchor(w, h * 0.34, 0, h * 0.28, 0, -h * 0.28, Two.Commands.curve),
        new Two.Anchor(w * 0.75, 0, w * 0.16, 0, -w * 0.14, 0, Two.Commands.curve),
        new Two.Anchor(cx, dip, w * 0.06, -dip * 0.55, -w * 0.06, -dip * 0.55, Two.Commands.curve),
        new Two.Anchor(w * 0.25, 0, w * 0.14, 0, -w * 0.16, 0, Two.Commands.curve),
        new Two.Anchor(0, h * 0.34, 0, -h * 0.28, 0, h * 0.28, Two.Commands.curve),
        new Two.Anchor(cx, h, -w * 0.06, -h * 0.14, 0, 0, Two.Commands.curve),
      ];
      const path = new Two.Path(anchors, true, false, true);
      path._update();
      return { d: twoToSvgD(path) };
    },
  },

  teardrop: {
    name: "水滴 / 单尖圆",
    schema: [
      {
        key: "tipCorner",
        label: "尖角方向",
        type: "select",
        default: "topRight",
        options: [
          { value: "topRight", label: "右上" },
          { value: "topLeft", label: "左上" },
          { value: "bottomRight", label: "右下" },
          { value: "bottomLeft", label: "左下" },
        ],
      },
    ],
    build(w, h, p) {
      const Two = getTwo();
      const rx = w / 2;
      const ry = h / 2;
      const kx = rx * KAPPA;
      const ky = ry * KAPPA;
      // Default tip at top-right (w, 0)
      const base = new Two.Path(
        [
          new Two.Anchor(rx, 0, -kx, 0, 0, 0, Two.Commands.move),
          new Two.Anchor(w, 0, 0, 0, 0, 0, Two.Commands.line),
          new Two.Anchor(w, ry, 0, 0, 0, ky, Two.Commands.line),
          new Two.Anchor(rx, h, kx, 0, -kx, 0, Two.Commands.curve),
          new Two.Anchor(0, ry, 0, ky, 0, -ky, Two.Commands.curve),
          new Two.Anchor(rx, 0, -kx, 0, 0, 0, Two.Commands.curve),
        ],
        true,
        false,
        true,
      );
      const tip = p.tipCorner || "topRight";
      const flipX = tip === "topLeft" || tip === "bottomLeft" ? -1 : 1;
      const flipY = tip === "bottomRight" || tip === "bottomLeft" ? -1 : 1;
      if (flipX < 0 || flipY < 0) {
        transformTwoAnchors(base, {
          scaleX: flipX,
          scaleY: flipY,
          tx: flipX < 0 ? w : 0,
          ty: flipY < 0 ? h : 0,
        });
      } else {
        base._update();
      }
      return { d: twoToSvgD(base) };
    },
  },

  lShape: {
    name: "L 形",
    schema: [
      { key: "thicknessX", label: "竖臂宽度", type: "range", min: 10, max: 85, step: 1, unit: "%", default: 32 },
      { key: "thicknessY", label: "横臂高度", type: "range", min: 10, max: 85, step: 1, unit: "%", default: 32 },
    ],
    build(w, h, p) {
      const tx = (clamp(p.thicknessX, 10, 85) / 100) * w;
      const ty = (clamp(p.thicknessY, 10, 85) / 100) * h;
      const pts = [
        [0, 0],
        [tx, 0],
        [tx, h - ty],
        [w, h - ty],
        [w, h],
        [0, h],
      ];
      return { d: twoToSvgD(makePolyPath(pts, true)) };
    },
  },

  tShape: {
    name: "T 形",
    schema: [
      { key: "stemRatio", label: "竖杆宽度", type: "range", min: 10, max: 85, step: 1, unit: "%", default: 34 },
      { key: "barRatio", label: "顶横高度", type: "range", min: 10, max: 85, step: 1, unit: "%", default: 30 },
    ],
    build(w, h, p) {
      const sw = (clamp(p.stemRatio, 10, 85) / 100) * w;
      const bh = (clamp(p.barRatio, 10, 85) / 100) * h;
      const x1 = (w - sw) / 2;
      const x2 = (w + sw) / 2;
      const pts = [
        [0, 0],
        [w, 0],
        [w, bh],
        [x2, bh],
        [x2, h],
        [x1, h],
        [x1, bh],
        [0, bh],
      ];
      return { d: twoToSvgD(makePolyPath(pts, true)) };
    },
  },

  uShape: {
    name: "U 形",
    schema: [
      { key: "thickness", label: "臂厚比例", type: "range", min: 10, max: 45, step: 1, unit: "%", default: 28 },
    ],
    build(w, h, p) {
      const t = (clamp(p.thickness, 10, 45) / 100) * Math.min(w, h);
      const pts = [
        [0, 0],
        [t, 0],
        [t, h - t],
        [w - t, h - t],
        [w - t, 0],
        [w, 0],
        [w, h],
        [0, h],
      ];
      return { d: twoToSvgD(makePolyPath(pts, true)) };
    },
  },

  brackets: {
    name: "括号 / 取景框",
    schema: [
      {
        key: "variant",
        label: "样式",
        type: "select",
        default: "side",
        options: [
          { value: "side", label: "左右方括号 [ ]" },
          { value: "corners", label: "四角取景框" },
        ],
      },
      { key: "armRatio", label: "折角长度", type: "range", min: 8, max: 45, step: 1, unit: "%", default: 22 },
    ],
    build(w, h, p) {
      const arm = (clamp(p.armRatio, 8, 45) / 100) * Math.min(w, h);
      if (p.variant === "corners") {
        const tl = makePolyPath(
          [
            [0, arm],
            [0, 0],
            [arm, 0],
          ],
          false,
        );
        const tr = makePolyPath(
          [
            [w - arm, 0],
            [w, 0],
            [w, arm],
          ],
          false,
        );
        const br = makePolyPath(
          [
            [w, h - arm],
            [w, h],
            [w - arm, h],
          ],
          false,
        );
        const bl = makePolyPath(
          [
            [arm, h],
            [0, h],
            [0, h - arm],
          ],
          false,
        );
        return { d: twoToSvgD([tl, tr, br, bl]), isOpen: true };
      }
      const left = makePolyPath(
        [
          [arm, 0],
          [0, 0],
          [0, h],
          [arm, h],
        ],
        false,
      );
      const right = makePolyPath(
        [
          [w - arm, 0],
          [w, 0],
          [w, h],
          [w - arm, h],
        ],
        false,
      );
      return { d: twoToSvgD([left, right]), isOpen: true };
    },
  },

  arrowLine: {
    name: "线条 / 箭头线",
    schema: [
      {
        key: "startHead",
        label: "起点样式",
        type: "select",
        default: "none",
        options: [
          { value: "none", label: "无" },
          { value: "open", label: "开放箭头" },
          { value: "triangle", label: "三角箭头" },
          { value: "stealth", label: "燕尾箭头" },
          { value: "circle", label: "圆点" },
          { value: "diamond", label: "菱形" },
        ],
      },
      {
        key: "endHead",
        label: "终点样式",
        type: "select",
        default: "none",
        options: [
          { value: "none", label: "无" },
          { value: "open", label: "开放箭头" },
          { value: "triangle", label: "三角箭头" },
          { value: "stealth", label: "燕尾箭头" },
          { value: "circle", label: "圆点" },
          { value: "diamond", label: "菱形" },
        ],
      },
      {
        key: "headSize",
        label: "端点大小",
        type: "range",
        min: 6,
        max: 36,
        step: 1,
        unit: "px",
        default: 12,
        showIf: (p) => p.startHead !== "none" || p.endHead !== "none",
      },
    ],
    build(w, h, p) {
      const Two = getTwo();
      const sHead = p.startHead || "none";
      const eHead = p.endHead || "none";
      const hasHead = sHead !== "none" || eHead !== "none";
      const hs = clamp(p.headSize, 6, 36);
      const cy = hasHead ? Math.max(hs * 0.65, h / 2) : 0;

      if (!hasHead) {
        const line = new Two.Line(0, 0, Math.max(8, w), 0);
        line._update();
        return { d: twoToSvgD(line), isOpen: true, isPureLine: true };
      }

      const len = Math.max(hs * 2.2, w);
      const shapes = [];
      const addHead = (kind, atEnd) => {
        if (kind === "none") return 0;
        const dir = atEnd ? 1 : -1;
        const tipX = atEnd ? len : 0;
        const hw = hs * 0.52;
        if (kind === "open") {
          shapes.push(
            makePolyPath(
              [
                [tipX - dir * hs, cy - hw],
                [tipX, cy],
                [tipX - dir * hs, cy + hw],
              ],
              false,
            ),
          );
          return 0;
        }
        if (kind === "triangle") {
          shapes.push(
            makePolyPath(
              [
                [tipX, cy],
                [tipX - dir * hs, cy - hw],
                [tipX - dir * hs, cy + hw],
              ],
              true,
            ),
          );
          return hs;
        }
        if (kind === "stealth") {
          shapes.push(
            makePolyPath(
              [
                [tipX, cy],
                [tipX - dir * hs, cy - hw],
                [tipX - dir * hs * 0.72, cy],
                [tipX - dir * hs, cy + hw],
              ],
              true,
            ),
          );
          return hs * 0.72;
        }
        if (kind === "circle") {
          const r = hs * 0.4;
          const c = new Two.Circle(0, 0, r);
          transformTwoAnchors(c, { tx: tipX - dir * r, ty: cy });
          shapes.push(c);
          return r * 2;
        }
        if (kind === "diamond") {
          const r = hs * 0.5;
          shapes.push(
            makePolyPath(
              [
                [tipX, cy],
                [tipX - dir * r, cy - r * 0.72],
                [tipX - dir * r * 2, cy],
                [tipX - dir * r, cy + r * 0.72],
              ],
              true,
            ),
          );
          return r * 2;
        }
        return 0;
      };

      const trimStart = addHead(sHead, false);
      const trimEnd = addHead(eHead, true);
      const x1 = Math.min(len / 2, trimStart);
      const x2 = Math.max(len / 2, len - trimEnd);
      const shaft = new Two.Line(x1, cy, x2, cy);
      shaft._update();
      shapes.unshift(shaft);

      const hasClosedHead =
        (sHead !== "none" && sHead !== "open") || (eHead !== "none" && eHead !== "open");
      return { d: twoToSvgD(shapes), isOpen: !hasClosedHead, isPureLine: false };
    },
  },

  blockArrow: {
    name: "箭头",
    schema: [
      {
        key: "variant",
        label: "箭头类型",
        type: "select",
        default: "single",
        options: [
          { value: "single", label: "单向箭头" },
          { value: "double", label: "双向箭头" },
          { value: "notched", label: "燕尾箭头" },
          { value: "pentagon", label: "五边形箭头" },
          { value: "chevron", label: "V形箭头" },
        ],
      },
      {
        key: "direction",
        label: "箭头方向",
        type: "select",
        default: "right",
        options: [
          { value: "right", label: "向右" },
          { value: "left", label: "向左" },
          { value: "up", label: "向上" },
          { value: "down", label: "向下" },
        ],
      },
      { key: "headLength", label: "头部长度", type: "range", min: 15, max: 80, step: 1, unit: "%", default: 38 },
      {
        key: "shaftWidth",
        label: "箭身粗细",
        type: "range",
        min: 15,
        max: 90,
        step: 1,
        unit: "%",
        default: 48,
        showIf: (p) => p.variant !== "pentagon" && p.variant !== "chevron",
      },
      {
        key: "notchDepth",
        label: "尾部凹陷",
        type: "range",
        min: 5,
        max: 45,
        step: 1,
        unit: "%",
        default: 22,
        showIf: (p) => p.variant === "notched" || p.variant === "chevron",
      },
    ],
    build(w, h, p) {
      const dir = p.direction || "right";
      const isVert = dir === "up" || dir === "down";
      const L = isVert ? h : w;
      const T = isVert ? w : h;

      const hl = (clamp(p.headLength, 15, 80) / 100) * L;
      const sw = (clamp(p.shaftWidth, 15, 90) / 100) * T;
      const nd = (clamp(p.notchDepth, 5, 45) / 100) * L;
      const sy1 = (T - sw) / 2;
      const sy2 = (T + sw) / 2;
      const variant = p.variant || "single";

      let pts;
      if (variant === "double") {
        const hl2 = Math.min(hl, L * 0.48);
        pts = [
          [0, T / 2],
          [hl2, 0],
          [hl2, sy1],
          [L - hl2, sy1],
          [L - hl2, 0],
          [L, T / 2],
          [L - hl2, T],
          [L - hl2, sy2],
          [hl2, sy2],
          [hl2, T],
        ];
      } else if (variant === "notched") {
        const tail = Math.min(nd, Math.max(0, L - hl - 2));
        pts = [
          [0, sy1],
          [L - hl, sy1],
          [L - hl, 0],
          [L, T / 2],
          [L - hl, T],
          [L - hl, sy2],
          [0, sy2],
          [tail, T / 2],
        ];
      } else if (variant === "pentagon") {
        pts = [
          [0, 0],
          [L - hl, 0],
          [L, T / 2],
          [L - hl, T],
          [0, T],
        ];
      } else if (variant === "chevron") {
        const tail = Math.min(nd, L * 0.6);
        const head = Math.min(hl, L - tail * 0.2);
        pts = [
          [0, 0],
          [L - head, 0],
          [L, T / 2],
          [L - head, T],
          [0, T],
          [tail, T / 2],
        ];
      } else {
        // single right arrow
        pts = [
          [0, sy1],
          [L - hl, sy1],
          [L - hl, 0],
          [L, T / 2],
          [L - hl, T],
          [L - hl, sy2],
          [0, sy2],
        ];
      }

      // Map canonical right-pointing (x in [0..L], y in [0..T]) to target direction in [0..w, 0..h]
      const mapped = pts.map(([x, y]) => {
        if (dir === "left") return [L - x, y];
        if (dir === "down") return [y, x];
        if (dir === "up") return [y, L - x];
        return [x, y];
      });
      return { d: twoToSvgD(makePolyPath(mapped, true)) };
    },
  },

  arc: {
    name: "圆弧 / 扇形",
    schema: [
      {
        key: "mode",
        label: "圆弧形态",
        type: "select",
        default: "stroke",
        options: [
          { value: "stroke", label: "线条弧" },
          { value: "pie", label: "实心扇形" },
          { value: "block", label: "空心圆弧" },
        ],
      },
      { key: "startAngle", label: "起始角度", type: "range", min: -180, max: 360, step: 5, unit: "°", default: -90 },
      { key: "sweepAngle", label: "扫过角度", type: "range", min: 10, max: 355, step: 5, unit: "°", default: 90 },
      {
        key: "innerRatio",
        label: "内径比例",
        type: "range",
        min: 10,
        max: 90,
        step: 1,
        unit: "%",
        default: 55,
        showIf: (p) => p.mode === "block",
      },
    ],
    build(w, h, p) {
      const Two = getTwo();
      const mode = p.mode || "stroke";
      const startDeg = clamp(p.startAngle, -180, 360);
      const sweepDeg = clamp(p.sweepAngle, 10, 355);
      const rx = w / 2;
      const ry = h / 2;
      const cx = rx;
      const cy = ry;

      if (mode === "stroke") {
        const anchors = makeArcAnchors(cx, cy, rx, ry, startDeg, sweepDeg, false);
        const path = new Two.Path(anchors, false, false, true);
        path._update();
        return { d: twoToSvgD(path), isOpen: true };
      }

      if (mode === "pie") {
        const arcPts = makeArcAnchors(cx, cy, rx, ry, startDeg, sweepDeg, false);
        arcPts.push(new Two.Anchor(cx, cy, 0, 0, 0, 0, Two.Commands.line));
        const path = new Two.Path(arcPts, true, false, true);
        path._update();
        return { d: twoToSvgD(path) };
      }

      // block arc (annular sector) using Two.ArcSegment scaled to w x h
      const innerR = clamp(p.innerRatio, 10, 90) / 100;
      const outerArc = makeArcAnchors(cx, cy, rx, ry, startDeg, sweepDeg, false);
      const innerArc = makeArcAnchors(cx, cy, rx * innerR, ry * innerR, startDeg, sweepDeg, true);
      if (innerArc.length > 0) innerArc[0].command = Two.Commands.line;
      const path = new Two.Path(outerArc.concat(innerArc), true, false, true);
      path._update();
      return { d: twoToSvgD(path) };
    },
  },

  polygon: {
    name: "正多边形",
    schema: [
      { key: "sides", label: "边数", type: "range", min: 3, max: 24, step: 1, unit: "边", default: 5 },
      { key: "cornerRadius", label: "顶点圆角", type: "range", min: 0, max: 40, step: 1, unit: "%", default: 0 },
      { key: "phaseAngle", label: "初始角度", type: "range", min: 0, max: 360, step: 5, unit: "°", default: 0 },
    ],
    build(w, h, p) {
      const Two = getTwo();
      const sides = Math.round(clamp(p.sides, 3, 24));
      const phase = clamp(p.phaseAngle, 0, 360);
      const poly = new Two.Polygon(0, 0, 100, sides);
      poly._update();
      transformTwoAnchors(poly, { rotateDeg: phase });

      // Extract unique polygon vertices (Two.Polygon repeats closing vertex)
      let rawPts = poly.vertices.map((v) => [v.x, v.y]);
      if (rawPts.length > sides) rawPts = rawPts.slice(0, sides);

      // Fit cleanly into [0..w, 0..h] preserving aspect stretch of bounding box
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const [x, y] of rawPts) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      const spanX = Math.max(1e-4, maxX - minX);
      const spanY = Math.max(1e-4, maxY - minY);
      const fitted = rawPts.map(([x, y]) => [((x - minX) / spanX) * w, ((y - minY) / spanY) * h]);

      const rPx = (clamp(p.cornerRadius, 0, 40) / 100) * Math.min(w, h) * 0.5;
      const path = rPx > 0.2 ? makeRoundedPolyPath(fitted, rPx) : makePolyPath(fitted, true);
      return { d: twoToSvgD(path) };
    },
  },

  star: {
    name: "星形 / 徽章",
    schema: [
      { key: "points", label: "星角数量", type: "range", min: 3, max: 36, step: 1, unit: "角", default: 5 },
      { key: "innerRatio", label: "内径比例", type: "range", min: 10, max: 90, step: 1, unit: "%", default: 40 },
      { key: "phaseAngle", label: "初始角度", type: "range", min: 0, max: 360, step: 5, unit: "°", default: 0 },
    ],
    build(w, h, p) {
      const Two = getTwo();
      const pts = Math.round(clamp(p.points, 3, 36));
      const innerRatio = clamp(p.innerRatio, 10, 90) / 100;
      const phase = clamp(p.phaseAngle, 0, 360);

      // Two.Star uses diameters (r*2); outer apex starts at top (-100)
      const star = new Two.Star(0, 0, 200 * innerRatio, 200, pts);
      star._update();
      transformTwoAnchors(star, { rotateDeg: phase });

      let rawPts = star.vertices.map((v) => [v.x, v.y]);
      if (rawPts.length > pts * 2) rawPts = rawPts.slice(0, pts * 2);

      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const [x, y] of rawPts) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      const spanX = Math.max(1e-4, maxX - minX);
      const spanY = Math.max(1e-4, maxY - minY);
      const fitted = rawPts.map(([x, y]) => [((x - minX) / spanX) * w, ((y - minY) / spanY) * h]);
      return { d: twoToSvgD(makePolyPath(fitted, true)) };
    },
  },

  wave: {
    name: "波浪 / 旗帜",
    schema: [
      { key: "cycles", label: "波浪周期", type: "range", min: 1, max: 4, step: 1, unit: "个", default: 1 },
      { key: "amplitude", label: "波浪幅度", type: "range", min: 0, max: 35, step: 1, unit: "%", default: 16 },
    ],
    build(w, h, p) {
      const Two = getTwo();
      const cycles = Math.round(clamp(p.cycles, 1, 4));
      const amp = (clamp(p.amplitude, 0, 35) / 100) * h;
      const topY = amp;
      const botY = h - amp;
      const segW = w / cycles;

      const anchors = [new Two.Anchor(0, topY, 0, 0, 0, 0, Two.Commands.move)];
      // Top wave left -> right
      for (let i = 0; i < cycles; i++) {
        const x0 = i * segW;
        const xMid = x0 + segW / 2;
        const x1 = x0 + segW;
        const cp = segW / 6;
        anchors[anchors.length - 1].controls.right.set(cp, -amp * 1.4);
        anchors.push(new Two.Anchor(xMid, topY, -cp, -amp * 1.4, cp, amp * 1.4, Two.Commands.curve));
        anchors.push(new Two.Anchor(x1, topY, -cp, amp * 1.4, 0, 0, Two.Commands.curve));
      }
      // Right edge down
      anchors.push(new Two.Anchor(w, botY, 0, 0, 0, 0, Two.Commands.line));
      // Bottom wave right -> left
      for (let i = cycles - 1; i >= 0; i--) {
        const x0 = i * segW;
        const xMid = x0 + segW / 2;
        const cp = segW / 6;
        anchors[anchors.length - 1].controls.right.set(-cp, amp * 1.4);
        anchors.push(new Two.Anchor(xMid, botY, cp, amp * 1.4, -cp, -amp * 1.4, Two.Commands.curve));
        anchors.push(new Two.Anchor(x0, botY, cp, -amp * 1.4, 0, 0, Two.Commands.curve));
      }

      const path = new Two.Path(anchors, true, false, true);
      path._update();
      return { d: twoToSvgD(path) };
    },
  },
};

// ============================================================================
// Categorized Shape Presets (PPT / Word / BarTender Style)
// ============================================================================

const CATEGORIES = [
  {
    id: "boxes",
    label: "方框",
    presets: [
      { id: "rect", name: "矩形", generator: "box", w: 100, h: 66, params: { cornerStyle: "sharp", cornerRadius: 0 } },
      { id: "solidRect", name: "实心矩形", generator: "box", w: 100, h: 66, defaultFill: "#000000", noStroke: true, params: { cornerStyle: "sharp", cornerRadius: 0 } },
      { id: "roundRect", name: "圆角矩形", generator: "box", w: 100, h: 66, params: { cornerStyle: "round", cornerRadius: 18 } },
      { id: "chamferRect", name: "切角矩形", generator: "box", w: 100, h: 66, params: { cornerStyle: "chamfer", cornerRadius: 20 } },
      { id: "plaqueRect", name: "内凹角矩形", generator: "box", w: 100, h: 66, params: { cornerStyle: "plaque", cornerRadius: 20 } },
      { id: "square", name: "正方形", generator: "box", w: 72, h: 72, params: { cornerStyle: "sharp", cornerRadius: 0 } },
    ],
  },
  {
    id: "basic",
    label: "基本形状",
    presets: [
      { id: "circle", name: "圆形", generator: "ellipse", w: 76, h: 76, params: {} },
      { id: "ellipse", name: "椭圆", generator: "ellipse", w: 104, h: 66, params: {} },
      { id: "ring", name: "圆环", generator: "ring", w: 76, h: 76, params: { thickness: 24 } },
      { id: "frame", name: "相框", generator: "frame", w: 88, h: 68, params: { thickness: 20, cornerRadius: 0 } },
      { id: "triangle", name: "等腰三角形", generator: "triangle", w: 80, h: 70, params: { apex: 50, flipV: false } },
      { id: "rightTriangleL", name: "左直角三角形", generator: "triangle", w: 80, h: 70, params: { apex: 0, flipV: false } },
      { id: "rightTriangleR", name: "右直角三角形", generator: "triangle", w: 80, h: 70, params: { apex: 100, flipV: false } },
      { id: "rightTriangleTL", name: "倒左直角三角形", generator: "triangle", w: 80, h: 70, params: { apex: 100, flipV: true } },
      { id: "rightTriangleTR", name: "倒右直角三角形", generator: "triangle", w: 80, h: 70, params: { apex: 0, flipV: true } },
      { id: "trapezoid", name: "梯形", generator: "trapezoid", w: 96, h: 62, params: { topRatio: 58, flipV: false } },
      { id: "parallelogram", name: "平行四边形", generator: "parallelogram", w: 96, h: 62, params: { skew: 22 } },
      { id: "cross", name: "十字形", generator: "cross", w: 76, h: 76, params: { armRatio: 34 } },
      { id: "moon", name: "新月", generator: "moon", w: 62, h: 76, params: { depth: 46, flipH: false } },
      { id: "prohibition", name: "禁止符号", generator: "prohibition", w: 76, h: 76, params: { thickness: 15, barAngle: 45 } },
      { id: "heart", name: "心形", generator: "heart", w: 78, h: 72, params: { indent: 26 } },
      { id: "teardrop", name: "水滴形", generator: "teardrop", w: 72, h: 72, params: { tipCorner: "topRight" } },
      { id: "lShape", name: "L 形", generator: "lShape", w: 76, h: 76, params: { thicknessX: 32, thicknessY: 32 } },
      { id: "tShape", name: "T 形", generator: "tShape", w: 80, h: 76, params: { stemRatio: 34, barRatio: 30 } },
      { id: "uShape", name: "U 形", generator: "uShape", w: 76, h: 76, params: { thickness: 28 } },
      { id: "bracketsSide", name: "左右方括号", generator: "brackets", w: 88, h: 64, params: { variant: "side", armRatio: 20 } },
      { id: "bracketsCorners", name: "四角取景框", generator: "brackets", w: 88, h: 64, params: { variant: "corners", armRatio: 26 } },
    ],
  },
  {
    id: "lines",
    label: "线条与箭头",
    presets: [
      { id: "line", name: "直线", generator: "arrowLine", w: 110, h: 1, params: { startHead: "none", endHead: "none", headSize: 12 } },
      { id: "lineArrowR", name: "单向箭头线", generator: "arrowLine", w: 110, h: 16, params: { startHead: "none", endHead: "open", headSize: 12 } },
      { id: "lineArrowDouble", name: "双向箭头线", generator: "arrowLine", w: 110, h: 16, params: { startHead: "open", endHead: "open", headSize: 12 } },
      { id: "lineStealthR", name: "实心箭头线", generator: "arrowLine", w: 110, h: 16, defaultFill: "#000000", params: { startHead: "none", endHead: "stealth", headSize: 12 } },
      { id: "lineStealthDouble", name: "双向实心箭头", generator: "arrowLine", w: 110, h: 16, defaultFill: "#000000", params: { startHead: "stealth", endHead: "stealth", headSize: 12 } },
      { id: "lineDotArrow", name: "圆点箭头线", generator: "arrowLine", w: 110, h: 16, defaultFill: "#000000", params: { startHead: "circle", endHead: "triangle", headSize: 12 } },
    ],
  },
  {
    id: "arrows",
    label: "箭头总汇",
    presets: [
      { id: "arrowLeft", name: "左箭头", generator: "blockArrow", w: 96, h: 56, params: { variant: "single", direction: "left", headLength: 38, shaftWidth: 48, notchDepth: 22 } },
      { id: "arrowRight", name: "右箭头", generator: "blockArrow", w: 96, h: 56, params: { variant: "single", direction: "right", headLength: 38, shaftWidth: 48, notchDepth: 22 } },
      { id: "arrowUp", name: "上箭头", generator: "blockArrow", w: 56, h: 96, params: { variant: "single", direction: "up", headLength: 38, shaftWidth: 48, notchDepth: 22 } },
      { id: "arrowDown", name: "下箭头", generator: "blockArrow", w: 56, h: 96, params: { variant: "single", direction: "down", headLength: 38, shaftWidth: 48, notchDepth: 22 } },
      { id: "arrowLeftRight", name: "左右双箭头", generator: "blockArrow", w: 104, h: 52, params: { variant: "double", direction: "right", headLength: 28, shaftWidth: 44, notchDepth: 22 } },
      { id: "arrowUpDown", name: "上下双箭头", generator: "blockArrow", w: 52, h: 104, params: { variant: "double", direction: "down", headLength: 28, shaftWidth: 44, notchDepth: 22 } },
      { id: "arrowNotched", name: "燕尾右箭头", generator: "blockArrow", w: 96, h: 56, params: { variant: "notched", direction: "right", headLength: 36, shaftWidth: 50, notchDepth: 22 } },
      { id: "arrowPentagon", name: "五边形箭头", generator: "blockArrow", w: 96, h: 56, params: { variant: "pentagon", direction: "right", headLength: 32, shaftWidth: 50, notchDepth: 22 } },
      { id: "arrowChevron", name: "V形箭头", generator: "blockArrow", w: 96, h: 56, params: { variant: "chevron", direction: "right", headLength: 32, shaftWidth: 50, notchDepth: 28 } },
    ],
  },
  {
    id: "arcs",
    label: "圆弧与扇形",
    presets: [
      { id: "arcQuarter", name: "1/4 圆弧", generator: "arc", w: 72, h: 72, params: { mode: "stroke", startAngle: -90, sweepAngle: 90, innerRatio: 55 } },
      { id: "arcHalf", name: "半圆弧", generator: "arc", w: 84, h: 84, params: { mode: "stroke", startAngle: 180, sweepAngle: 180, innerRatio: 55 } },
      { id: "blockArcQuarter", name: "1/4 空心圆弧", generator: "arc", w: 76, h: 76, params: { mode: "block", startAngle: -90, sweepAngle: 90, innerRatio: 55 } },
      { id: "blockArcHalf", name: "半圆空心弧", generator: "arc", w: 84, h: 84, params: { mode: "block", startAngle: 180, sweepAngle: 180, innerRatio: 55 } },
      { id: "pieQuarter", name: "1/4 扇形", generator: "arc", w: 76, h: 76, params: { mode: "pie", startAngle: -90, sweepAngle: 90, innerRatio: 55 } },
      { id: "pieHalf", name: "半圆", generator: "arc", w: 84, h: 84, params: { mode: "pie", startAngle: 180, sweepAngle: 180, innerRatio: 55 } },
    ],
  },
  {
    id: "polygons",
    label: "正多边形",
    presets: [
      { id: "poly3", name: "正三角形", generator: "polygon", w: 76, h: 70, params: { sides: 3, cornerRadius: 0, phaseAngle: 0 } },
      { id: "poly4", name: "菱形", generator: "polygon", w: 76, h: 76, params: { sides: 4, cornerRadius: 0, phaseAngle: 45 } },
      { id: "poly5", name: "正五边形", generator: "polygon", w: 76, h: 74, params: { sides: 5, cornerRadius: 0, phaseAngle: 0 } },
      { id: "poly6", name: "正六边形", generator: "polygon", w: 80, h: 72, params: { sides: 6, cornerRadius: 0, phaseAngle: 30 } },
      { id: "poly8", name: "正八边形", generator: "polygon", w: 76, h: 76, params: { sides: 8, cornerRadius: 0, phaseAngle: 22.5 } },
    ],
  },
  {
    id: "stars",
    label: "星与旗帜",
    presets: [
      { id: "star4", name: "四角星", generator: "star", w: 76, h: 76, params: { points: 4, innerRatio: 34, phaseAngle: 0 } },
      { id: "star5", name: "五角星", generator: "star", w: 78, h: 74, params: { points: 5, innerRatio: 40, phaseAngle: 0 } },
      { id: "star6", name: "六角星", generator: "star", w: 76, h: 76, params: { points: 6, innerRatio: 55, phaseAngle: 0 } },
      { id: "star8", name: "八角星", generator: "star", w: 76, h: 76, params: { points: 8, innerRatio: 52, phaseAngle: 0 } },
      { id: "star10", name: "十角星", generator: "star", w: 76, h: 76, params: { points: 10, innerRatio: 58, phaseAngle: 0 } },
      { id: "star12", name: "十二角星", generator: "star", w: 76, h: 76, params: { points: 12, innerRatio: 64, phaseAngle: 0 } },
      { id: "star24", name: "二十四角徽章", generator: "star", w: 78, h: 78, params: { points: 24, innerRatio: 84, phaseAngle: 0 } },
      { id: "wave1", name: "单波浪旗帜", generator: "wave", w: 96, h: 62, params: { cycles: 1, amplitude: 16 } },
      { id: "wave2", name: "双波浪旗帜", generator: "wave", w: 96, h: 62, params: { cycles: 2, amplitude: 14 } },
    ],
  },
];

const PRESET_MAP = new Map();
CATEGORIES.forEach((cat) => {
  cat.presets.forEach((preset) => PRESET_MAP.set(preset.id, preset));
});

function resolveParams(generatorId, rawParams) {
  const gen = GENERATORS[generatorId];
  const merged = {};
  if (gen && Array.isArray(gen.schema)) {
    gen.schema.forEach((field) => {
      merged[field.key] = field.default;
    });
  }
  return Object.assign(merged, rawParams || {});
}

// ============================================================================
// Exported Module (Attached to editor.shapes)
// ============================================================================

export const shapesModule = {
  shapes: {
    GENERATORS,
    CATEGORIES,
    _pickerOpen: false,
    _pickerBound: false,
    _svgCache: new Map(),

    getPreset: function (presetId) {
      return PRESET_MAP.get(presetId) || null;
    },

    getGenerator: function (genId) {
      return GENERATORS[genId] || null;
    },

    isPureLine: function (obj) {
      if (!obj) return false;
      if (obj.type === "line") return true;
      if (obj.customType === "shape" && obj.shapeConfig) {
        const cfg = obj.shapeConfig;
        if (cfg.generator === "arrowLine") {
          const p = resolveParams("arrowLine", cfg.params);
          return p.startHead === "none" && p.endHead === "none";
        }
      }
      return false;
    },

    isOpenShape: function (obj) {
      if (!obj) return false;
      if (obj.type === "line") return true;
      if (obj.customType === "shape" && obj.shapeConfig) {
        const res = this.generate(obj.shapeConfig);
        return !!res.isOpen;
      }
      return false;
    },

    generate: function (shapeConfig) {
      const cfg = shapeConfig || {};
      const genId = GENERATORS[cfg.generator] ? cfg.generator : "box";
      const gen = GENERATORS[genId];
      const w = Math.max(4, Number(cfg.width) || 80);
      const h = Math.max(1, Number(cfg.height) || 60);
      const params = resolveParams(genId, cfg.params);
      const res = gen.build(w, h, params) || { d: "M 0 0 L 80 0 L 80 60 L 0 60 Z" };
      return {
        d: res.d,
        fillRule: res.fillRule || "nonzero",
        isOpen: !!res.isOpen,
        isPureLine: !!res.isPureLine,
      };
    },

    renderPresetSvg: function (preset) {
      if (!preset) return "";
      if (this._svgCache.has(preset.id)) return this._svgCache.get(preset.id);

      const previewParams = Object.assign({}, preset.params);
      let genW = preset.w;
      let genH = preset.h;
      if (preset.generator === "arrowLine") {
        genW = 48;
        genH = preset.params.startHead === "none" && preset.params.endHead === "none" ? 1 : 22;
        previewParams.headSize = 13;
      }

      const res = this.generate({
        generator: preset.generator,
        width: genW,
        height: genH,
        params: previewParams,
      });

      // Compute tight coordinate bounds directly from M/L/C path numbers so arcs/pies/lines fill the tile cleanly
      const nums = (res.d.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) || []).map(Number);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let i = 0; i + 1 < nums.length; i += 2) {
        const x = nums[i];
        const y = nums[i + 1];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      if (!Number.isFinite(minX)) {
        minX = 0; maxX = genW; minY = 0; maxY = genH;
      }
      const spanX = Math.max(1, maxX - minX);
      const spanY = Math.max(1, maxY - minY);
      const maxSpan = Math.max(spanX, spanY);
      const pad = maxSpan * 0.16;
      const box = maxSpan + pad * 2;
      const vbX = (minX + maxX) / 2 - box / 2;
      const vbY = (minY + maxY) / 2 - box / 2;
      const strokeW = r3(box * 0.068);
      const fillAttr = preset.defaultFill ? "currentColor" : "none";
      const svg = `<svg viewBox="${r3(vbX)} ${r3(vbY)} ${r3(box)} ${r3(box)}" class="w-[22px] h-[22px] block overflow-visible" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="${res.d}" fill="${fillAttr}" fill-rule="${res.fillRule}" stroke="currentColor" stroke-width="${strokeW}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      this._svgCache.set(preset.id, svg);
      return svg;
    },

    _applyLineControls: function (obj, isPureLine) {
      if (!obj || typeof obj.setControlsVisibility !== "function") return;
      obj.set({
        lockScalingY: !!isPureLine,
        padding: 0,
        strokeLineCap: isPureLine ? "butt" : "round",
      });
      obj.setControlsVisibility({
        mt: !isPureLine,
        mb: !isPureLine,
        tl: !isPureLine,
        tr: !isPureLine,
        bl: !isPureLine,
        br: !isPureLine,
      });
    },

    addPreset: function (presetId) {
      const preset = this.getPreset(presetId) || this.getPreset("rect");
      if (!preset || !editor.canvas) return null;

      const labelW = editor.utils.mmToPx(editor.state.widthMm || 90);
      const labelH = editor.utils.mmToPx(editor.state.heightMm || 60);
      // Fit default size gracefully inside small labels while staying crisp on large labels
      const fitScale = Math.min(1, (labelW * 0.6) / Math.max(1, preset.w), (labelH * 0.6) / Math.max(1, preset.h));
      const w = Math.max(16, Math.round(preset.w * fitScale * 10) / 10);
      const h = preset.generator === "arrowLine" && preset.params.startHead === "none" && preset.params.endHead === "none"
        ? 1
        : Math.max(12, Math.round(preset.h * fitScale * 10) / 10);

      const shapeConfig = {
        presetId: preset.id,
        generator: preset.generator,
        width: w,
        height: h,
        params: resolveParams(preset.generator, preset.params),
      };
      const res = this.generate(shapeConfig);
      const defaultFill = res.isOpen ? "transparent" : (preset.defaultFill || "transparent");

      const pathObj = new fabric.Path(res.d, {
        fill: defaultFill,
        fillRule: res.fillRule,
        stroke: preset.noStroke ? "transparent" : "#000000",
        strokeWidth: preset.noStroke ? 0 : 1.5,
        strokeUniform: true,
        strokeLineCap: res.isPureLine ? "butt" : "round",
        strokeLineJoin: "round",
        customType: "shape",
        shapeConfig: shapeConfig,
      });

      this._applyLineControls(pathObj, res.isPureLine);
      pathObj.setPositionByOrigin(new fabric.Point(labelW / 2, labelH / 2), "center", "center");
      pathObj.setCoords();

      editor.canvas.add(pathObj);
      editor.canvas.setActiveObject(pathObj);
      editor.canvas.requestRenderAll();
      if (editor.ui && editor.ui.togglePropsPanel) {
        editor.ui.togglePropsPanel(true);
        editor.ui.renderElementProps(pathObj);
      }
      if (editor.history && !editor.history.isProcessing) editor.history.saveState();
      this.closePicker();
      return pathObj;
    },

    rebuildObject: function (obj, opts = {}) {
      if (!obj || obj.customType !== "shape" || !obj.shapeConfig) return;
      const cfg = obj.shapeConfig;
      const res = this.generate(cfg);

      const anchorPt = opts.preserveTopLeft
        ? obj.getPointByOrigin("left", "top")
        : obj.getCenterPoint();
      const tmp = new fabric.Path(res.d);
      const prevFill = obj.fill;
      const nextFill = res.isOpen ? "transparent" : prevFill;

      obj.set({
        path: tmp.path,
        pathOffset: tmp.pathOffset,
        width: tmp.width,
        height: tmp.height,
        scaleX: opts.resetScale ? 1 : obj.scaleX,
        scaleY: opts.resetScale ? 1 : obj.scaleY,
        fillRule: res.fillRule,
        fill: nextFill,
        dirty: true,
      });
      this._applyLineControls(obj, res.isPureLine);
      if (opts.preserveTopLeft) {
        obj.setPositionByOrigin(anchorPt, "left", "top");
      } else {
        obj.setPositionByOrigin(anchorPt, "center", "center");
      }
      obj.setCoords();
      if (editor.canvas) editor.canvas.requestRenderAll();
    },

    bakeScale: function (obj) {
      if (!obj || obj.customType !== "shape" || !obj.shapeConfig) return false;
      const sx = Math.abs(obj.scaleX || 1);
      const sy = Math.abs(obj.scaleY || 1);
      if (Math.abs(sx - 1) < 1e-3 && Math.abs(sy - 1) < 1e-3) return false;

      const isPure = this.isPureLine(obj);
      const baseW = obj.shapeConfig.width || obj.width || 60;
      const baseH = obj.shapeConfig.height || obj.height || 40;
      obj.shapeConfig.width = Math.max(4, Math.round(baseW * sx * 100) / 100);
      obj.shapeConfig.height = isPure ? 1 : Math.max(4, Math.round(baseH * sy * 100) / 100);
      this.rebuildObject(obj, { resetScale: true });
      return true;
    },

    setDimensions: function (obj, widthPx, heightPx) {
      if (!obj || obj.customType !== "shape" || !obj.shapeConfig) return;
      const isPure = this.isPureLine(obj);
      const hasStroke = !!(obj.stroke && obj.stroke !== "transparent" && obj.stroke !== "none" && obj.strokeWidth > 0);
      const sw = hasStroke ? Number(obj.strokeWidth) || 0 : 0;
      const curPathW = Math.max(1, (obj.width || obj.shapeConfig.width || 60) * Math.abs(obj.scaleX || 1));
      const curPathH = Math.max(1, (obj.height || obj.shapeConfig.height || 40) * Math.abs(obj.scaleY || 1));
      if (typeof widthPx === "number" && Number.isFinite(widthPx) && widthPx > 0) {
        const strokePadX = isPure && (!obj.strokeLineCap || obj.strokeLineCap === "butt") ? 0 : sw;
        const targetPathW = Math.max(4, widthPx - strokePadX);
        const baseW = obj.shapeConfig.width || curPathW;
        obj.shapeConfig.width = Math.max(4, Math.round(baseW * (targetPathW / curPathW) * 100) / 100);
      }
      if (!isPure && typeof heightPx === "number" && Number.isFinite(heightPx) && heightPx > 0) {
        const targetPathH = Math.max(4, heightPx - sw);
        const baseH = obj.shapeConfig.height || curPathH;
        obj.shapeConfig.height = Math.max(4, Math.round(baseH * (targetPathH / curPathH) * 100) / 100);
      }
      this.rebuildObject(obj, { resetScale: true, preserveTopLeft: true });
    },

    updateParam: function (obj, key, value, saveHist = false) {
      if (!obj || obj.customType !== "shape" || !obj.shapeConfig) return;
      if (!obj.shapeConfig.params) obj.shapeConfig.params = {};
      const prevOpen = this.isOpenShape(obj);
      obj.shapeConfig.params[key] = value;
      // Ensure non-zero height when adding arrowheads to a pure horizontal line
      if (obj.shapeConfig.generator === "arrowLine" && !this.isPureLine(obj) && (obj.shapeConfig.height || 0) < 12) {
        obj.shapeConfig.height = Math.max(16, (obj.shapeConfig.params.headSize || 12) * 1.4);
      }
      this.rebuildObject(obj, { resetScale: false });
      const nextOpen = this.isOpenShape(obj);
      if (prevOpen !== nextOpen && editor.ui && editor.ui.renderElementProps) {
        editor.ui.renderElementProps(obj);
      } else {
        this.syncPropPanel(obj);
      }
      if (editor.ui && editor.ui.syncTransformProps) editor.ui.syncTransformProps(obj);
      if (saveHist && editor.history && !editor.history.isProcessing) {
        editor.history.saveState();
      }
    },

    switchPreset: function (obj, presetId) {
      if (!obj || obj.customType !== "shape" || !obj.shapeConfig) return;
      const preset = this.getPreset(presetId);
      if (!preset) return;
      const curW = Math.max(8, (obj.width || obj.shapeConfig.width || preset.w) * Math.abs(obj.scaleX || 1));
      const curH = this.isPureLine(obj)
        ? Math.max(24, Math.round(curW * (preset.h / Math.max(1, preset.w))))
        : Math.max(8, (obj.height || obj.shapeConfig.height || preset.h) * Math.abs(obj.scaleY || 1));

      obj.shapeConfig = {
        presetId: preset.id,
        generator: preset.generator,
        width: Math.round(curW * 100) / 100,
        height:
          preset.generator === "arrowLine" && preset.params.startHead === "none" && preset.params.endHead === "none"
            ? 1
            : Math.round(curH * 100) / 100,
        params: resolveParams(preset.generator, preset.params),
      };
      if (preset.defaultFill && (!obj.fill || obj.fill === "transparent")) {
        obj.set("fill", preset.defaultFill);
      }
      this.rebuildObject(obj, { resetScale: true });
      if (editor.ui && editor.ui.renderElementProps) editor.ui.renderElementProps(obj);
      if (editor.history && !editor.history.isProcessing) editor.history.saveState();
    },

    // ========================================================================
    // Dynamic Right-Panel Property Renderer (Auto-bound to Generator Schema)
    // ========================================================================

    syncPropPanel: function (obj) {
      const group = document.getElementById("shape-props-group");
      const body = document.getElementById("shape-props-body");
      if (!group || !body) return;

      if (!obj || obj.customType !== "shape" || !obj.shapeConfig) {
        group.classList.add("hidden");
        return;
      }

      const cfg = obj.shapeConfig;
      const gen = this.getGenerator(cfg.generator);
      const params = resolveParams(cfg.generator, cfg.params);

      // Build schema controls dynamically
      const schema = (gen && Array.isArray(gen.schema) ? gen.schema : []).filter(
        (f) => typeof f.showIf !== "function" || f.showIf(params),
      );

      if (schema.length === 0) {
        group.classList.add("hidden");
        body.dataset.schemaSig = "";
        body.innerHTML = "";
        return;
      }

      group.classList.remove("hidden");

      // Avoid rebuilding DOM while dragging a range slider of the same generator/schema signature
      const sig = `${cfg.generator}:${schema.map((f) => f.key).join(",")}`;
      if (body.dataset.schemaSig === sig) {
        schema.forEach((field) => {
          const val = params[field.key];
          const input = body.querySelector(`[data-shape-key="${field.key}"]`);
          const readout = body.querySelector(`[data-shape-val="${field.key}"]`);
          if (input && document.activeElement !== input) {
            if (field.type === "toggle") input.checked = !!val;
            else input.value = String(val);
          }
          if (readout) readout.textContent = `${val}${field.unit || ""}`;
        });
        return;
      }

      body.dataset.schemaSig = sig;
      body.innerHTML = "";

      schema.forEach((field) => {
        const val = params[field.key];
        const row = document.createElement("div");

        if (field.type === "range") {
          row.className = "flex flex-col gap-1";
          const head = document.createElement("div");
          head.className = "flex items-center justify-between text-xs";
          const lbl = document.createElement("label");
          lbl.className = "text-slate-500 font-medium";
          lbl.textContent = field.label;
          const valSpan = document.createElement("span");
          valSpan.className = "text-[11px] text-slate-500 tabular-nums font-medium";
          valSpan.dataset.shapeVal = field.key;
          valSpan.textContent = `${val}${field.unit || ""}`;
          head.appendChild(lbl);
          head.appendChild(valSpan);

          const slider = document.createElement("input");
          slider.type = "range";
          slider.min = String(field.min);
          slider.max = String(field.max);
          slider.step = String(field.step || 1);
          slider.value = String(val);
          slider.dataset.shapeKey = field.key;
          slider.className = "w-full h-1.5 accent-blue-600 cursor-pointer";
          slider.addEventListener("input", (e) => {
            const active = editor.canvas && editor.canvas.getActiveObject();
            const num = parseFloat(e.target.value);
            valSpan.textContent = `${num}${field.unit || ""}`;
            if (active) this.updateParam(active, field.key, num, false);
          });
          slider.addEventListener("change", () => {
            if (editor.history && !editor.history.isProcessing) editor.history.saveState();
          });

          row.appendChild(head);
          row.appendChild(slider);
        } else if (field.type === "select") {
          row.className = "flex flex-col gap-1.5";
          const lbl = document.createElement("label");
          lbl.className = "text-xs text-slate-500 font-medium";
          lbl.textContent = field.label;
          const sel = document.createElement("select");
          sel.dataset.shapeKey = field.key;
          sel.className =
            "w-full border border-slate-200 rounded-md px-2 py-1.5 text-xs bg-slate-50 outline-none focus:border-blue-500 focus:bg-white transition-all text-slate-700 cursor-pointer";
          (field.options || []).forEach((optDef) => {
            const opt = document.createElement("option");
            opt.value = optDef.value;
            opt.textContent = optDef.label;
            sel.appendChild(opt);
          });
          sel.value = String(val);
          sel.addEventListener("change", (e) => {
            const active = editor.canvas && editor.canvas.getActiveObject();
            if (active) this.updateParam(active, field.key, e.target.value, true);
          });
          row.appendChild(lbl);
          row.appendChild(sel);
        } else if (field.type === "toggle") {
          row.className = "flex items-center justify-between pt-0.5";
          const lbl = document.createElement("label");
          lbl.className = "text-xs text-slate-500 font-medium cursor-pointer";
          lbl.textContent = field.label;
          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.checked = !!val;
          cb.dataset.shapeKey = field.key;
          cb.className = "w-3.5 h-3.5 accent-blue-600 cursor-pointer";
          lbl.addEventListener("click", () => cb.click());
          cb.addEventListener("change", (e) => {
            const active = editor.canvas && editor.canvas.getActiveObject();
            if (active) this.updateParam(active, field.key, !!e.target.checked, true);
          });
          row.appendChild(lbl);
          row.appendChild(cb);
        }

        body.appendChild(row);
      });
    },

    // ========================================================================
    // Left-Sidebar Expandable Shape Picker Popover
    // ========================================================================

    _ensurePickerBuilt: function () {
      const pop = document.getElementById("shape-picker-popover");
      const content = document.getElementById("shape-picker-content");
      if (!pop || !content) return null;

      if (!content.dataset.built) {
        content.dataset.built = "1";
        content.innerHTML = "";

        CATEGORIES.forEach((cat) => {
          const sec = document.createElement("div");
          sec.className = "mb-2.5 last:mb-0";

          const title = document.createElement("div");
          title.className =
            "text-[11px] font-semibold text-slate-400 px-1.5 py-1 mb-1 tracking-wide";
          title.textContent = cat.label;
          sec.appendChild(title);

          const grid = document.createElement("div");
          grid.className = "grid grid-cols-7 gap-1 px-0.5";

          cat.presets.forEach((preset) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.title = preset.name;
            btn.setAttribute("aria-label", preset.name);
            btn.className =
              "w-8 h-8 flex items-center justify-center rounded-md text-slate-600 hover:bg-blue-50 hover:text-blue-600 border border-transparent hover:border-blue-200/80 transition-colors cursor-pointer";
            btn.innerHTML = this.renderPresetSvg(preset);
            btn.addEventListener("click", (e) => {
              e.stopPropagation();
              this.addPreset(preset.id);
            });
            grid.appendChild(btn);
          });

          sec.appendChild(grid);
          content.appendChild(sec);
        });
      }

      if (!this._pickerBound) {
        this._pickerBound = true;
        document.addEventListener("mousedown", (e) => {
          if (!this._pickerOpen) return;
          const popover = document.getElementById("shape-picker-popover");
          const trigger = document.getElementById("btn-sidebar-shapes");
          if (popover && popover.contains(e.target)) return;
          if (trigger && trigger.contains(e.target)) return;
          this.closePicker();
        });
        document.addEventListener("keydown", (e) => {
          if (e.key === "Escape" && this._pickerOpen) {
            this.closePicker();
          }
        });
      }
      return pop;
    },

    togglePicker: function (anchorEl) {
      if (this._pickerOpen) {
        this.closePicker();
        return;
      }
      const pop = this._ensurePickerBuilt();
      if (!pop) return;

      const trigger = anchorEl || document.getElementById("btn-sidebar-shapes");
      const sidebar = document.getElementById("left-sidebar");
      const sidebarRect = sidebar ? sidebar.getBoundingClientRect() : null;
      const leftPx = sidebarRect ? Math.round(sidebarRect.right + 8) : 130;
      const minTop = sidebarRect ? Math.round(sidebarRect.top + 8) : 96;
      const maxHeight = Math.max(220, window.innerHeight - minTop - 12);

      pop.style.left = `${leftPx}px`;
      pop.style.maxHeight = `${maxHeight}px`;
      pop.style.top = `${minTop}px`;
      pop.classList.remove("hidden");

      const popRect = pop.getBoundingClientRect();
      const trigRect = trigger ? trigger.getBoundingClientRect() : { top: minTop };
      const maxTop = Math.max(minTop, window.innerHeight - popRect.height - 12);
      const topPx = Math.max(minTop, Math.min(Math.round(trigRect.top - 12), maxTop));
      pop.style.top = `${topPx}px`;
      pop.scrollTop = 0;

      this._pickerOpen = true;
      if (trigger) trigger.classList.add("text-blue-600");
    },

    closePicker: function () {
      const pop = document.getElementById("shape-picker-popover");
      const trigger = document.getElementById("btn-sidebar-shapes");
      if (pop) pop.classList.add("hidden");
      if (trigger) trigger.classList.remove("text-blue-600");
      this._pickerOpen = false;
    },

    // Re-apply line controls & shape metadata after loading saved .lblt JSON
    restoreLoadedShapes: function (canvas) {
      const cvs = canvas || editor.canvas;
      if (!cvs) return;
      cvs.getObjects().forEach((obj) => {
        if (obj && obj.customType === "shape" && obj.shapeConfig) {
          this._applyLineControls(obj, this.isPureLine(obj));
        }
      });
    },
  },
};
