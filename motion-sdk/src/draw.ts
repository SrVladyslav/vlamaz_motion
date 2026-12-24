//! `Motion.draw`: the themed drawing kit for figures the SDK has no visual for (a loss surface, a vector field,
//! a unit circle...). The clip composes the figure, the SDK dresses it: every color, stroke, radius, font and
//! label size comes from the style template (theme tokens + `visuals.draw.<key>`), so an invented figure still
//! looks like the style and a different template restyles it with no clip change.
//!
//! `Motion.draw.figure(root, {x,y,w,h,name})` makes ONE svg wrapper registered as a component; each primitive
//! is one `<g>` inside it (one part). Every handle has `update(k)`, a pure function of k.

import { clamp01, lerp, resolveEase, stagger } from "./ease";
import { registerElement } from "./components";
import { series, sv } from "./theme";
import { sv_, svgRoot, type Box } from "./visuals";
import { colorOf, makeArrow } from "./widgets";

export type Color = number | string;
export interface Handle {
  update(k: number): void;
}

export interface FigureOpts extends Box {
  w: number;
  h: number;
  /** Base label size in px (default from the template, 26). */
  size?: number;
}

export interface AxesOpts {
  xRange: [number, number];
  yRange: [number, number];
  xLabel?: string;
  yLabel?: string;
  /** Gridlines (default true). */
  grid?: boolean;
  /** Approximate tick count per axis (default 5). */
  ticks?: number;
}

/** Data -> pixel mapping of the plot area, returned by `axes` and used by the other primitives. */
export interface PlotMap extends Handle {
  X(x: number): number;
  Y(y: number): number;
  xRange: [number, number];
  yRange: [number, number];
  plot: { x: number; y: number; w: number; h: number };
}

const niceStep = (span: number, n: number): number => {
  const raw = span / Math.max(1, n);
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / pow;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow;
};

const fmtTick = (v: number): string => String(+v.toPrecision(3));

/** Marching squares: line segments of the level set `f = level` on a sampled grid. */
export function contourSegments(vals: number[][], level: number): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  const rows = vals.length - 1;
  const cols = (vals[0]?.length ?? 1) - 1;
  const at = (v1: number, v2: number) => (v1 === v2 ? 0.5 : (level - v1) / (v2 - v1));
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = vals[j][i], b = vals[j][i + 1], c = vals[j + 1][i + 1], d = vals[j + 1][i];
      const idx = (a >= level ? 8 : 0) | (b >= level ? 4 : 0) | (c >= level ? 2 : 0) | (d >= level ? 1 : 0);
      if (idx === 0 || idx === 15) continue;
      // edge crossings in grid units
      const top: [number, number] = [i + at(a, b), j];
      const right: [number, number] = [i + 1, j + at(b, c)];
      const bottom: [number, number] = [i + at(d, c), j + 1];
      const left: [number, number] = [i, j + at(a, d)];
      const seg = (p: [number, number], q: [number, number]) => out.push([p[0], p[1], q[0], q[1]]);
      switch (idx) {
        case 1: case 14: seg(left, bottom); break;
        case 2: case 13: seg(bottom, right); break;
        case 3: case 12: seg(left, right); break;
        case 4: case 11: seg(top, right); break;
        case 6: case 9: seg(top, bottom); break;
        case 7: case 8: seg(top, left); break;
        case 5: seg(top, left); seg(bottom, right); break;
        case 10: seg(top, right); seg(left, bottom); break;
      }
    }
  }
  return out;
}

export function figure(parent: HTMLElement, o: FigureOpts) {
  const svg = svgRoot(parent, o);
  registerElement(svg as unknown as HTMLElement, { name: o.name });
  const size = o.size ?? sv("draw", "labelSize", 26);
  let map: PlotMap | null = null;

  const T = () => ({
    axisColor: sv("draw", "axisColor", "rgba(255,255,255,.35)"),
    gridColor: sv("draw", "gridColor", "rgba(255,255,255,.12)"),
    axisWidth: sv("draw", "axisWidth", 2),
    curveWidth: sv("draw", "curveWidth", sv("line", "width", 5)),
    contourWidth: sv("draw", "contourWidth", 3),
    pointRadius: sv("draw", "pointRadius", 9),
    arrowHead: sv("draw", "arrowHead", 22),
    labelColor: sv("draw", "labelColor", "var(--muted)"),
    contourFrom: sv("draw", "contourFrom", "var(--cyan)"),
    contourTo: sv("draw", "contourTo", "var(--accent)"),
  });
  const group = () => sv_("g", { opacity: 0 }, svg);
  const need = (): PlotMap => {
    if (!map) throw new Error("Motion.draw: call fig.axes({...}) before drawing data");
    return map;
  };
  const text = (parent: Element, x: number, y: number, s: string, extra: Record<string, string | number> = {}) => {
    const t = sv_("text", { x, y, fill: T().labelColor, "font-size": size * 0.8, "font-family": "var(--font-body)", ...extra }, parent);
    t.textContent = s;
    return t;
  };

  const fig = {
    el: svg as unknown as HTMLElement,
    /** Pixel size of the figure. */
    w: o.w,
    h: o.h,
    get map(): PlotMap | null {
      return map;
    },

    /** Axes, gridlines and tick labels. Returns the data -> pixel mapping the other primitives use. */
    axes(a: AxesOpts): PlotMap {
      const t = T();
      const padL = size * (a.yLabel ? 3.6 : 2.6);
      const padB = size * (a.xLabel ? 3.2 : 2.2);
      const padT = size * 0.8;
      const padR = size * 1.0;
      const plot = { x: padL, y: padT, w: o.w - padL - padR, h: o.h - padT - padB };
      const [x0, x1] = a.xRange;
      const [y0, y1] = a.yRange;
      const X = (x: number) => plot.x + ((x - x0) / (x1 - x0 || 1)) * plot.w;
      const Y = (y: number) => plot.y + plot.h - ((y - y0) / (y1 - y0 || 1)) * plot.h;
      const g = group();
      const n = a.ticks ?? 5;
      const sx = niceStep(x1 - x0, n);
      const sy = niceStep(y1 - y0, n);
      for (let v = Math.ceil(x0 / sx) * sx; v <= x1 + 1e-9; v += sx) {
        if (a.grid !== false) sv_("line", { x1: X(v), x2: X(v), y1: plot.y, y2: plot.y + plot.h, stroke: t.gridColor, "stroke-width": 1 }, g);
        text(g, X(v), plot.y + plot.h + size * 1.2, fmtTick(v), { "text-anchor": "middle" });
      }
      for (let v = Math.ceil(y0 / sy) * sy; v <= y1 + 1e-9; v += sy) {
        if (a.grid !== false) sv_("line", { x1: plot.x, x2: plot.x + plot.w, y1: Y(v), y2: Y(v), stroke: t.gridColor, "stroke-width": 1 }, g);
        text(g, plot.x - size * 0.5, Y(v) + size * 0.28, fmtTick(v), { "text-anchor": "end" });
      }
      // the axes themselves cross at 0 when 0 is in range, else sit on the edge
      const ax = Math.min(Math.max(0, y0), y1);
      const ay = Math.min(Math.max(0, x0), x1);
      sv_("line", { x1: plot.x, x2: plot.x + plot.w, y1: Y(ax), y2: Y(ax), stroke: t.axisColor, "stroke-width": t.axisWidth }, g);
      sv_("line", { x1: X(ay), x2: X(ay), y1: plot.y, y2: plot.y + plot.h, stroke: t.axisColor, "stroke-width": t.axisWidth }, g);
      if (a.xLabel) text(g, plot.x + plot.w / 2, o.h - size * 0.4, a.xLabel, { "text-anchor": "middle", "font-size": size * 0.9 });
      if (a.yLabel) text(g, size * 0.9, plot.y + plot.h / 2, a.yLabel, { "text-anchor": "middle", "font-size": size * 0.9, transform: `rotate(-90 ${size * 0.9} ${plot.y + plot.h / 2})` });
      map = {
        X, Y, plot, xRange: a.xRange, yRange: a.yRange,
        update: (k) => g.setAttribute("opacity", String(clamp01(k * 3))),
      };
      return map;
    },

    /** Level sets of f(x, y): loss surfaces, quadratic bowls, any scalar field. Colors ramp between the template's two contour colors. */
    contour(f: (x: number, y: number) => number, c: { levels?: number | number[]; resolution?: number; color?: Color } = {}): Handle {
      const m = need();
      const t = T();
      const res = Math.max(10, Math.min(160, c.resolution ?? 80));
      const vals: number[][] = [];
      let lo = Infinity, hi = -Infinity;
      for (let j = 0; j <= res; j++) {
        const row: number[] = [];
        for (let i = 0; i <= res; i++) {
          const v = f(lerp(m.xRange[0], m.xRange[1], i / res), lerp(m.yRange[1], m.yRange[0], j / res));
          row.push(v);
          if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
        }
        vals.push(row);
      }
      const count = typeof c.levels === "number" ? c.levels : 8;
      const levels = Array.isArray(c.levels) ? c.levels : Array.from({ length: count }, (_, j) => lo + (hi - lo) * Math.pow((j + 1) / (count + 1), 2));
      const g = group();
      const px = (gx: number) => m.plot.x + (gx / res) * m.plot.w;
      const py = (gy: number) => m.plot.y + (gy / res) * m.plot.h;
      const paths = levels.map((lv, j) => {
        const d = contourSegments(vals, lv).map(([a, b, cc, dd]) => `M${px(a).toFixed(1)} ${py(b).toFixed(1)}L${px(cc).toFixed(1)} ${py(dd).toFixed(1)}`).join("");
        const tt = levels.length > 1 ? j / (levels.length - 1) : 1;
        const stroke = c.color !== undefined ? colorOf(c.color, 0) : `color-mix(in srgb, ${t.contourTo} ${Math.round((1 - tt) * 100)}%, ${t.contourFrom})`;
        return sv_("path", { d, fill: "none", stroke, "stroke-width": t.contourWidth, "stroke-linecap": "round", opacity: 0 }, g);
      });
      const n = paths.length;
      return {
        update(k) {
          g.setAttribute("opacity", "1");
          // outer level first, the minimum last
          paths.forEach((p, j) => p.setAttribute("opacity", String(stagger(k, n - 1 - j, n, 0.6, "out") * 0.9)));
        },
      };
    },

    /** A vector field v(x, y) = [vx, vy] drawn as a grid of arrows (all the same length). */
    field(f: (x: number, y: number) => [number, number], c: { density?: number; color?: Color } = {}): Handle {
      const m = need();
      const t = T();
      const dens = Math.max(3, Math.min(30, c.density ?? 12));
      const g = group();
      const color = c.color !== undefined ? colorOf(c.color, 1) : series(1);
      const len = Math.min(m.plot.w, m.plot.h) / dens * 0.62;
      const heads: { poly: SVGElement; ln: SVGElement; order: number }[] = [];
      for (let j = 0; j < dens; j++) {
        for (let i = 0; i < dens; i++) {
          const x = lerp(m.xRange[0], m.xRange[1], (i + 0.5) / dens);
          const y = lerp(m.yRange[0], m.yRange[1], (j + 0.5) / dens);
          const [vx, vy] = f(x, y);
          const eps = 1e-3 * (m.xRange[1] - m.xRange[0]);
          const dx = m.X(x + vx * eps) - m.X(x);
          const dy = m.Y(y + vy * eps) - m.Y(y);
          const L = Math.hypot(dx, dy);
          if (!Number.isFinite(L) || L === 0) continue;
          const ux = dx / L, uy = dy / L;
          const cx = m.X(x), cy = m.Y(y);
          const ax = cx - (ux * len) / 2, ay = cy - (uy * len) / 2;
          const bx = cx + (ux * len) / 2, by = cy + (uy * len) / 2;
          const ln = sv_("line", { x1: ax, y1: ay, x2: bx, y2: by, stroke: color, "stroke-width": Math.max(2, t.axisWidth), "stroke-linecap": "round", opacity: 0 }, g);
          const hs = Math.min(t.arrowHead * 0.6, len * 0.45);
          const ang = Math.atan2(uy, ux);
          const poly = sv_("polygon", { points: `${bx},${by} ${bx - hs * Math.cos(ang - 0.45)},${by - hs * Math.sin(ang - 0.45)} ${bx - hs * Math.cos(ang + 0.45)},${by - hs * Math.sin(ang + 0.45)}`, fill: color, opacity: 0 }, g);
          heads.push({ poly, ln, order: i + j });
        }
      }
      return {
        update(k) {
          g.setAttribute("opacity", "1");
          heads.forEach((h) => {
            const e = stagger(k, h.order, dens * 2 - 1, 0.7, "out");
            h.ln.setAttribute("opacity", String(e * 0.85));
            h.poly.setAttribute("opacity", String(e * 0.85));
          });
        },
      };
    },

    /** A function y = f(x) or a list of [x, y] points, drawn on from left to right. */
    curve(src: ((x: number) => number) | [number, number][], c: { color?: Color; samples?: number } = {}): Handle {
      const m = need();
      const t = T();
      const pts: [number, number][] = Array.isArray(src)
        ? src
        : Array.from({ length: c.samples ?? 200 }, (_, i) => {
            const x = lerp(m.xRange[0], m.xRange[1], i / ((c.samples ?? 200) - 1));
            return [x, src(x)] as [number, number];
          });
      const g = group();
      const d = pts.filter(([, y]) => Number.isFinite(y)).map(([x, y], i) => `${i ? "L" : "M"}${m.X(x).toFixed(1)} ${m.Y(y).toFixed(1)}`).join("");
      const p = sv_("path", { d, fill: "none", stroke: colorOf(c.color, 0), "stroke-width": t.curveWidth, "stroke-linecap": "round", "stroke-linejoin": "round", pathLength: 1, "stroke-dasharray": 1, "stroke-dashoffset": 1 }, g);
      return {
        update(k) {
          g.setAttribute("opacity", k > 0 ? "1" : "0");
          p.setAttribute("stroke-dashoffset", String(1 - resolveEase("inOut")(clamp01(k))));
        },
      };
    },

    /** A trajectory through data points with a dot on each (gradient-descent steps, a random walk...). */
    path(points: [number, number][], c: { color?: Color; arrows?: boolean; dots?: boolean } = {}): Handle {
      const m = need();
      const t = T();
      const color = colorOf(c.color, 0);
      const px = points.map(([x, y]) => ({ x: m.X(x), y: m.Y(y) }));
      const cum = [0];
      for (let i = 1; i < px.length; i++) cum.push(cum[i - 1] + Math.hypot(px[i].x - px[i - 1].x, px[i].y - px[i - 1].y));
      const total = cum[cum.length - 1] || 1;
      const g = group();
      const p = sv_("path", { d: px.map((q, i) => `${i ? "L" : "M"}${q.x.toFixed(1)} ${q.y.toFixed(1)}`).join(""), fill: "none", stroke: color, "stroke-width": t.curveWidth, "stroke-linecap": "round", "stroke-linejoin": "round", pathLength: 1, "stroke-dasharray": 1, "stroke-dashoffset": 1 }, g);
      const heads: SVGElement[] = [];
      if (c.arrows) {
        for (let i = 1; i < px.length; i++) {
          const a = px[i - 1], b = px[i];
          const ang = Math.atan2(b.y - a.y, b.x - a.x);
          const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
          const hs = Math.min(t.arrowHead * 0.8, Math.hypot(b.x - a.x, b.y - a.y) * 0.5);
          heads.push(sv_("polygon", { points: `${mx + hs * Math.cos(ang)},${my + hs * Math.sin(ang)} ${mx - hs * Math.cos(ang - 0.5)},${my - hs * Math.sin(ang - 0.5)} ${mx - hs * Math.cos(ang + 0.5)},${my - hs * Math.sin(ang + 0.5)}`, fill: color, opacity: 0 }, g));
        }
      }
      const dots = c.dots === false ? [] : px.map((q) => sv_("circle", { cx: q.x, cy: q.y, r: t.pointRadius * 0.8, fill: color, stroke: "var(--bg)", "stroke-width": 2, opacity: 0 }, g));
      return {
        update(k) {
          const e = clamp01(k);
          g.setAttribute("opacity", e > 0 ? "1" : "0");
          p.setAttribute("stroke-dashoffset", String(1 - e));
          const reached = (i: number) => clamp01((e - cum[i] / total) / 0.02 + 0.5);
          dots.forEach((d, i) => d.setAttribute("opacity", String(reached(i))));
          heads.forEach((h, i) => h.setAttribute("opacity", String(reached(i + 1))));
        },
      };
    },

    /** A marker at data point (x, y) with an optional label. */
    point(x: number, y: number, c: { color?: Color; label?: string; r?: number; anchor?: "start" | "middle" | "end" } = {}): Handle {
      const m = need();
      const t = T();
      const g = group();
      const color = colorOf(c.color, 2);
      const r = c.r ?? t.pointRadius;
      const dot = sv_("circle", { cx: m.X(x), cy: m.Y(y), r: 0, fill: color, stroke: "var(--bg)", "stroke-width": 2 }, g);
      let lab: SVGElement | null = null;
      if (c.label) lab = text(g, m.X(x) + r + 8, m.Y(y) - r - 4, c.label, { "text-anchor": c.anchor ?? "start", fill: "var(--text)", "font-size": size * 0.85 });
      return {
        update(k) {
          g.setAttribute("opacity", k > 0 ? "1" : "0");
          dot.setAttribute("r", String(resolveEase("back")(clamp01(k * 1.5)) * r));
          lab?.setAttribute("opacity", String(clamp01((k - 0.5) / 0.5)));
        },
      };
    },

    /** An arrow between two data points (eigenvectors, gradients, annotations). */
    arrow(from: [number, number], to: [number, number], c: { color?: Color; label?: string; width?: number } = {}): Handle {
      const m = need();
      const t = T();
      const g = group();
      const color = colorOf(c.color, 1);
      const a = { x: m.X(from[0]), y: m.Y(from[1]) };
      const b = { x: m.X(to[0]), y: m.Y(to[1]) };
      const ar = makeArrow(g, a, b, color, c.width ?? t.curveWidth, t.arrowHead);
      let lab: SVGElement | null = null;
      if (c.label) {
        // beyond the tip, on the side the arrow points to, so the text never sits on the shaft
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const horizontal = Math.abs(dx) >= Math.abs(dy);
        const lx = horizontal ? b.x + Math.sign(dx || 1) * 16 : b.x;
        const ly = horizontal ? b.y + size * 0.3 : dy < 0 ? b.y - 16 : b.y + size + 8;
        lab = text(g, lx, ly, c.label, { fill: color, "font-size": size * 0.9, "font-weight": 600, "text-anchor": horizontal ? (dx >= 0 ? "start" : "end") : "middle" });
      }
      return {
        update(k) {
          g.setAttribute("opacity", k > 0 ? "1" : "0");
          ar.update(resolveEase("inOut")(clamp01(k / 0.8)));
          lab?.setAttribute("opacity", String(clamp01((k - 0.7) / 0.3)));
        },
      };
    },

    /** Text at data point (x, y). `*stars*` are not parsed here: plain text. */
    label(x: number, y: number, s: string, c: { color?: Color; anchor?: "start" | "middle" | "end"; size?: number } = {}): Handle {
      const m = need();
      const g = group();
      text(g, m.X(x), m.Y(y), s, { fill: c.color !== undefined ? colorOf(c.color, 0) : "var(--text)", "text-anchor": c.anchor ?? "start", "font-size": c.size ?? size });
      return { update: (k) => g.setAttribute("opacity", String(clamp01(k * 2))) };
    },

    /** An ellipse around (cx, cy) with semi-axes rx, ry (data units), rotated by `angleDeg` in data space (Hessian level curves, covariances). */
    ellipse(cx: number, cy: number, rx: number, ry: number, angleDeg = 0, c: { color?: Color; fill?: boolean } = {}): Handle {
      const m = need();
      const t = T();
      const g = group();
      const ang = (angleDeg * Math.PI) / 180;
      const N = 120;
      let d = "";
      for (let i = 0; i <= N; i++) {
        const th = (i / N) * Math.PI * 2;
        const ux = rx * Math.cos(th), uy = ry * Math.sin(th);
        const x = cx + ux * Math.cos(ang) - uy * Math.sin(ang);
        const y = cy + ux * Math.sin(ang) + uy * Math.cos(ang);
        d += `${i ? "L" : "M"}${m.X(x).toFixed(1)} ${m.Y(y).toFixed(1)}`;
      }
      const color = colorOf(c.color, 3);
      const p = sv_("path", { d: d + "Z", fill: c.fill ? `color-mix(in srgb, ${color} 16%, transparent)` : "none", stroke: color, "stroke-width": t.curveWidth * 0.8, "stroke-linejoin": "round", pathLength: 1, "stroke-dasharray": 1, "stroke-dashoffset": 1 }, g);
      return {
        update(k) {
          g.setAttribute("opacity", k > 0 ? "1" : "0");
          p.setAttribute("stroke-dashoffset", String(1 - resolveEase("inOut")(clamp01(k))));
        },
      };
    },

    /** A small legend at pixel position (x, y) of the figure. */
    legend(items: { label: string; color?: Color }[], c: { x?: number; y?: number } = {}): Handle {
      const g = group();
      const x = c.x ?? o.w - size * 12;
      const y = c.y ?? size * 1.2;
      items.forEach((it, i) => {
        sv_("circle", { cx: x + size * 0.4, cy: y + i * size * 1.5, r: size * 0.32, fill: colorOf(it.color, i) }, g);
        text(g, x + size * 1.1, y + i * size * 1.5 + size * 0.3, it.label, { fill: "var(--text)", "font-size": size * 0.85 });
      });
      return { update: (k) => g.setAttribute("opacity", String(clamp01(k * 2))) };
    },
  };
  return fig;
}

export type Figure = ReturnType<typeof figure>;
