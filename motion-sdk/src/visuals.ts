import katex from "katex";
import { clamp01, lerp, resolveEase, stagger } from "./ease";
import { radius, series, sv } from "./theme";

/** Every visual returns this: call update(k) with reveal progress 0..1. */
export interface Visual {
  el: HTMLElement;
  update(k: number): void;
}

export interface Box {
  /** Short unique human name shown in the app's component tree, e.g. "loss chart". */
  name?: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
}

export const SVG_NS = "http://www.w3.org/2000/svg";
export const LINE = "rgba(255,255,255,.14)";

export function div(parent: HTMLElement, css: string, cls?: string): HTMLElement {
  const d = document.createElement("div");
  d.style.cssText = css;
  if (cls) d.className = cls;
  parent.appendChild(d);
  return d;
}

export function box(o: Box): string {
  return `position:absolute;left:${o.x}px;top:${o.y}px;${o.w != null ? `width:${o.w}px;` : ""}${
    o.h != null ? `height:${o.h}px;` : ""
  }`;
}

export function sv_(tag: string, attrs: Record<string, string | number> = {}, parent?: Element): SVGElement {
  const e = document.createElementNS(SVG_NS, tag) as SVGElement;
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent?.appendChild(e);
  return e;
}

export function svgRoot(parent: HTMLElement, o: Box & { w: number; h: number }): SVGSVGElement {
  const s = document.createElementNS(SVG_NS, "svg") as SVGSVGElement;
  s.setAttribute("width", String(o.w));
  s.setAttribute("height", String(o.h));
  s.setAttribute("viewBox", `0 0 ${o.w} ${o.h}`);
  s.style.cssText = box(o) + "overflow:visible;";
  parent.appendChild(s);
  return s;
}

/** Splits "plain *highlighted* plain" into runs. */
export function parseHighlight(s: string): { text: string; hl: boolean }[] {
  const out: { text: string; hl: boolean }[] = [];
  s.split("*").forEach((part, i) => {
    if (part) out.push({ text: part, hl: i % 2 === 1 });
  });
  return out;
}

export function fillRuns(el: HTMLElement, runs: { text: string; hl: boolean }[], visible = Infinity) {
  el.textContent = "";
  let left = visible;
  for (const r of runs) {
    if (left <= 0) break;
    const t = r.text.slice(0, left);
    left -= t.length;
    if (r.hl) {
      const sp = document.createElement("span");
      sp.className = "mo-hl";
      sp.textContent = t;
      el.appendChild(sp);
    } else {
      el.appendChild(document.createTextNode(t));
    }
  }
}

export const fade = (el: HTMLElement, k: number, dy = 14) => {
  el.style.opacity = String(clamp01(k));
  el.style.transform = `translateY(${(1 - clamp01(k)) * dy}px)`;
};

// ---------------------------------------------------------------- text / title

export interface TextOpts extends Box {
  text: string;
  size?: number;
  color?: string;
  weight?: number;
  align?: "left" | "center" | "right";
  heading?: boolean;
  /** Typewriter instead of fade. */
  type?: boolean;
}

/** Text. Wrap words in *stars* to highlight them in the accent color. */
export function text(parent: HTMLElement, o: TextOpts): Visual {
  const el = div(
    parent,
    `${box(o)}font-size:${o.size ?? 44}px;color:${o.color ?? "var(--text)"};font-weight:${
      o.weight ?? (o.heading ? 800 : 500)
    };text-align:${o.align ?? "left"};line-height:1.25;white-space:pre-wrap;`,
    o.heading ? "mo-heading" : "",
  );
  const runs = parseHighlight(o.text);
  const total = runs.reduce((n, r) => n + r.text.length, 0);
  fillRuns(el, runs);
  return {
    el,
    update(k) {
      if (o.type) {
        el.style.opacity = k > 0 ? "1" : "0";
        fillRuns(el, runs, Math.floor(clamp01(k) * total));
      } else fade(el, resolveEase("out")(clamp01(k)));
    },
  };
}

export interface TitleOpts extends Box {
  text: string;
  sub?: string;
  size?: number;
  color?: string;
  align?: "left" | "center" | "right";
}

export function title(parent: HTMLElement, o: TitleOpts): Visual {
  const size = o.size ?? 96;
  const wrap = div(parent, box(o) + `text-align:${o.align ?? "left"};`);
  const h = text(wrap, { x: 0, y: 0, w: o.w, text: o.text, size, color: o.color, heading: true, align: o.align });
  h.el.style.position = "relative";
  h.el.style.left = h.el.style.top = "0";
  let s: Visual | null = null;
  if (o.sub) {
    s = text(wrap, { x: 0, y: 0, w: o.w, text: o.sub, size: Math.round(size * 0.38), color: "var(--muted)", align: o.align });
    s.el.style.position = "relative";
    s.el.style.left = s.el.style.top = "0";
    s.el.style.marginTop = `${Math.round(size * 0.2)}px`;
  }
  return {
    el: wrap,
    update(k) {
      h.update(stagger(k, 0, s ? 2 : 1, 0.4));
      s?.update(stagger(k, 1, 2, 0.4));
    },
  };
}

// ---------------------------------------------------------------- bullets

export interface BulletsOpts extends Box {
  items: string[];
  size?: number;
  gap?: number;
  color?: string;
}

export function bullets(parent: HTMLElement, o: BulletsOpts): Visual {
  const size = o.size ?? 40;
  const wrap = div(parent, box(o) + `display:flex;flex-direction:column;gap:${o.gap ?? Math.round(size * 0.6)}px;`);
  const rows = o.items.map((item, i) => {
    const row = div(wrap, `display:flex;align-items:flex-start;gap:${Math.round(size * 0.5)}px;font-size:${size}px;line-height:1.3;`);
    div(
      row,
      `flex:none;margin-top:${Math.round(size * 0.4)}px;width:${Math.round(size * 0.3)}px;height:${Math.round(size * 0.3)}px;border-radius:${radius("pill")}px;background:${o.color ?? series(0)};`,
    );
    const t = div(row, "flex:1;");
    fillRuns(t, parseHighlight(item));
    return row;
  });
  return {
    el: wrap,
    update(k) {
      rows.forEach((r, i) => {
        const e = stagger(k, i, rows.length, 0.35, "out");
        r.style.opacity = String(e);
        r.style.transform = `translateX(${(1 - e) * -28}px)`;
      });
    },
  };
}

// ---------------------------------------------------------------- table

export interface TableOpts extends Box {
  columns: string[];
  rows: (string | number)[][];
  size?: number;
  rowH?: number;
  /** Column widths as relative weights. */
  widths?: number[];
}

export function table(parent: HTMLElement, o: TableOpts): Visual {
  const size = o.size ?? 32;
  const rowH = o.rowH ?? Math.round(size * 1.9);
  const r = sv("table", "radius", radius("lg"));
  const widths = o.widths ?? o.columns.map(() => 1);
  const tpl = widths.map((w) => `${w}fr`).join(" ");
  const wrap = div(
    parent,
    box(o) + `border:var(--stroke-thin) solid ${LINE};border-radius:${r}px;overflow:hidden;background:var(--surface);font-size:${size}px;`,
  );
  const mk = (cells: (string | number)[], header: boolean) => {
    const row = div(
      wrap,
      `display:grid;grid-template-columns:${tpl};height:${rowH}px;align-items:center;padding:0 ${Math.round(size * 0.6)}px;` +
        (header
          ? `background:${sv("table", "headerFill", "color-mix(in srgb, var(--accent) 14%, transparent)")};font-weight:700;color:var(--accent);font-family:var(--font-heading);`
          : `border-top:1px solid ${LINE};`),
    );
    cells.forEach((c) => {
      const cell = div(row, "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;");
      cell.textContent = String(c);
    });
    return row;
  };
  const all = [mk(o.columns, true), ...o.rows.map((rw) => mk(rw, false))];
  return {
    el: wrap,
    update(k) {
      all.forEach((row, i) => {
        const e = stagger(k, i, all.length, 0.5, "out");
        row.style.opacity = String(e);
        row.style.transform = `translateY(${(1 - e) * 10}px)`;
      });
    },
  };
}

// ---------------------------------------------------------------- bar / histogram

export interface BarOpts extends Box {
  w: number;
  h: number;
  labels: string[];
  values: number[];
  /** Touching bars, like a histogram. */
  histogram?: boolean;
  yMax?: number;
  /** One color per bar: a CSS color or a series index (0..). Default: the first series color. */
  colors?: (string | number)[];
  title?: string;
  size?: number;
  showValues?: boolean;
}

function niceMax(v: number): number {
  const pow = Math.pow(10, Math.floor(Math.log10(Math.max(v, 1e-9))));
  const n = v / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}

export function bar(parent: HTMLElement, o: BarOpts): Visual {
  const size = o.size ?? 26;
  const padL = size * 2.6;
  const padB = size * 2.2;
  const padT = o.title ? size * 2.4 : size;
  const svg = svgRoot(parent, o);
  const plotW = o.w - padL - size;
  const plotH = o.h - padB - padT;
  const yMax = o.yMax ?? niceMax(Math.max(...o.values, 1e-9));
  const n = o.values.length;
  const band = plotW / n;
  const gap = o.histogram ? 0.04 : 0.28;
  const bw = band * (1 - gap);
  const rad = sv("bar", "barRadius", 6);

  for (let i = 0; i <= 4; i++) {
    const y = padT + plotH - (plotH * i) / 4;
    sv_("line", { x1: padL, x2: padL + plotW, y1: y, y2: y, stroke: LINE, "stroke-width": 1 }, svg);
    const t = sv_("text", { x: padL - 12, y: y + size * 0.35, "text-anchor": "end", fill: "var(--muted)", "font-size": size * 0.8, "font-family": "var(--font-body)" }, svg);
    t.textContent = String(+((yMax * i) / 4).toPrecision(3));
  }
  if (o.title) {
    const t = sv_("text", { x: padL, y: size * 1.2, fill: "var(--text)", "font-size": size * 1.1, "font-weight": 700, "font-family": "var(--font-heading)" }, svg);
    t.textContent = o.title;
  }
  const bars: { rect: SVGElement; val: SVGElement; h: number; y: number }[] = [];
  o.values.forEach((v, i) => {
    const x = padL + i * band + (band - bw) / 2;
    const h = (Math.max(0, v) / yMax) * plotH;
    const y = padT + plotH - h;
    const given = o.colors?.[i];
    const color = typeof given === "number" ? series(given) : given ?? series(0);
    const rect = sv_("rect", { x, y: padT + plotH, width: bw, height: 0, rx: rad, fill: color }, svg);
    const lab = sv_("text", { x: x + bw / 2, y: padT + plotH + size * 1.3, "text-anchor": "middle", fill: "var(--muted)", "font-size": size * 0.8, "font-family": "var(--font-body)" }, svg);
    lab.textContent = o.labels[i] ?? "";
    const val = sv_("text", { x: x + bw / 2, y: y - 10, "text-anchor": "middle", fill: "var(--text)", "font-size": size * 0.85, "font-weight": 600, opacity: 0, "font-family": "var(--font-body)" }, svg);
    val.textContent = String(v);
    bars.push({ rect, val, h, y });
  });
  return {
    el: svg as unknown as HTMLElement,
    update(k) {
      bars.forEach((b, i) => {
        const e = stagger(k, i, n, 0.6, "out");
        const h = b.h * e;
        b.rect.setAttribute("y", String(padT + plotH - h));
        b.rect.setAttribute("height", String(h));
        b.val.setAttribute("y", String(padT + plotH - h - 10));
        b.val.setAttribute("opacity", o.showValues === false ? "0" : String(clamp01((e - 0.6) / 0.4)));
      });
    },
  };
}

// ---------------------------------------------------------------- line

export interface LineOpts extends Box {
  w: number;
  h: number;
  labels?: string[];
  series: { name: string; values: number[] }[];
  title?: string;
  size?: number;
}

export function line(parent: HTMLElement, o: LineOpts): Visual {
  const size = o.size ?? 26;
  const padL = size * 2.6;
  const padB = size * 2.2;
  const padT = o.title ? size * 2.4 : size;
  const svg = svgRoot(parent, o);
  const plotW = o.w - padL - size;
  const plotH = o.h - padB - padT;
  const all = o.series.flatMap((s) => s.values);
  const lo = Math.min(0, ...all);
  const hi = niceMax(Math.max(...all, 1e-9));
  const n = Math.max(...o.series.map((s) => s.values.length));
  const X = (i: number) => padL + (n <= 1 ? plotW / 2 : (plotW * i) / (n - 1));
  const Y = (v: number) => padT + plotH - ((v - lo) / (hi - lo)) * plotH;

  for (let i = 0; i <= 4; i++) {
    const v = lo + ((hi - lo) * i) / 4;
    const y = Y(v);
    sv_("line", { x1: padL, x2: padL + plotW, y1: y, y2: y, stroke: LINE, "stroke-width": 1 }, svg);
    const t = sv_("text", { x: padL - 12, y: y + size * 0.35, "text-anchor": "end", fill: "var(--muted)", "font-size": size * 0.8, "font-family": "var(--font-body)" }, svg);
    t.textContent = String(+v.toPrecision(3));
  }
  o.labels?.forEach((l, i) => {
    const t = sv_("text", { x: X(i), y: padT + plotH + size * 1.4, "text-anchor": "middle", fill: "var(--muted)", "font-size": size * 0.8, "font-family": "var(--font-body)" }, svg);
    t.textContent = l;
  });
  if (o.title) {
    const t = sv_("text", { x: padL, y: size * 1.2, fill: "var(--text)", "font-size": size * 1.1, "font-weight": 700, "font-family": "var(--font-heading)" }, svg);
    t.textContent = o.title;
  }
  const paths = o.series.map((s, si) => {
    const d = s.values.map((v, i) => `${i ? "L" : "M"}${X(i)} ${Y(v)}`).join(" ");
    const path = sv_("path", { d, fill: "none", stroke: series(si), "stroke-width": sv("line", "width", 5), "stroke-linecap": "round", "stroke-linejoin": "round", pathLength: 1, "stroke-dasharray": 1, "stroke-dashoffset": 1 }, svg);
    const dots = s.values.map((v, i) => sv_("circle", { cx: X(i), cy: Y(v), r: 7, fill: series(si), opacity: 0 }, svg));
    return { path, dots, n: s.values.length };
  });
  return {
    el: svg as unknown as HTMLElement,
    update(k) {
      paths.forEach((p) => {
        p.path.setAttribute("stroke-dashoffset", String(1 - clamp01(k)));
        p.dots.forEach((d, i) => d.setAttribute("opacity", String(clamp01(k * (p.n - 1) - (i - 0.3)))));
      });
    },
  };
}

// ---------------------------------------------------------------- scatter

export interface ScatterOpts extends Box {
  w: number;
  h: number;
  points: { x: number; y: number; group?: number }[];
  xLabel?: string;
  yLabel?: string;
  size?: number;
}

export function scatter(parent: HTMLElement, o: ScatterOpts): Visual {
  const size = o.size ?? 26;
  const pad = size * 2.4;
  const svg = svgRoot(parent, o);
  const xs = o.points.map((p) => p.x);
  const ys = o.points.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const X = (v: number) => pad + ((v - x0) / (x1 - x0 || 1)) * (o.w - pad - size);
  const Y = (v: number) => o.h - pad - ((v - y0) / (y1 - y0 || 1)) * (o.h - pad - size);
  sv_("line", { x1: pad, x2: pad, y1: size, y2: o.h - pad, stroke: LINE, "stroke-width": 2 }, svg);
  sv_("line", { x1: pad, x2: o.w - size, y1: o.h - pad, y2: o.h - pad, stroke: LINE, "stroke-width": 2 }, svg);
  if (o.xLabel) {
    const t = sv_("text", { x: o.w / 2, y: o.h - size * 0.6, "text-anchor": "middle", fill: "var(--muted)", "font-size": size * 0.85, "font-family": "var(--font-body)" }, svg);
    t.textContent = o.xLabel;
  }
  if (o.yLabel) {
    const t = sv_("text", { x: size * 0.8, y: o.h / 2, "text-anchor": "middle", fill: "var(--muted)", "font-size": size * 0.85, transform: `rotate(-90 ${size * 0.8} ${o.h / 2})`, "font-family": "var(--font-body)" }, svg);
    t.textContent = o.yLabel;
  }
  const dots = o.points.map((p) => sv_("circle", { cx: X(p.x), cy: Y(p.y), r: 0, fill: series(p.group ?? 0), opacity: 0.9 }, svg));
  return {
    el: svg as unknown as HTMLElement,
    update(k) {
      dots.forEach((d, i) => d.setAttribute("r", String(stagger(k, i, dots.length, 0.8, "back") * (sv("scatter", "radius", 11)))));
    },
  };
}

// ---------------------------------------------------------------- matrix / heatmap

export interface MatrixOpts extends Box {
  w: number;
  h: number;
  values: number[][];
  rowLabels?: string[];
  colLabels?: string[];
  size?: number;
  decimals?: number;
}

export function matrix(parent: HTMLElement, o: MatrixOpts): Visual {
  const size = o.size ?? 26;
  const rows = o.values.length;
  const cols = o.values[0]?.length ?? 0;
  const padL = o.rowLabels ? size * 4 : 0;
  const padT = o.colLabels ? size * 2 : 0;
  const cw = (o.w - padL) / cols;
  const ch = (o.h - padT) / rows;
  const flat = o.values.flat();
  const lo = Math.min(...flat);
  const hi = Math.max(...flat);
  const wrap = div(parent, box(o));
  const cells: HTMLElement[] = [];
  const r = sv("matrix", "radius", radius("sm"));
  o.colLabels?.forEach((l, j) => {
    const c = div(wrap, `position:absolute;left:${padL + j * cw}px;top:0;width:${cw}px;height:${padT}px;display:flex;align-items:center;justify-content:center;font-size:${size * 0.8}px;color:var(--muted);`);
    c.textContent = l;
  });
  o.rowLabels?.forEach((l, i) => {
    const c = div(wrap, `position:absolute;left:0;top:${padT + i * ch}px;width:${padL - 10}px;height:${ch}px;display:flex;align-items:center;justify-content:flex-end;font-size:${size * 0.8}px;color:var(--muted);`);
    c.textContent = l;
  });
  o.values.forEach((row, i) =>
    row.forEach((v, j) => {
      const t = (v - lo) / (hi - lo || 1);
      const c = div(
        wrap,
        `position:absolute;left:${padL + j * cw + 2}px;top:${padT + i * ch + 2}px;width:${cw - 4}px;height:${ch - 4}px;border-radius:${r}px;display:flex;align-items:center;justify-content:center;font-size:${size}px;font-weight:600;background:color-mix(in srgb, var(--accent) ${((0.08 + t * 0.85) * 100).toFixed(1)}%, transparent);color:${t > 0.6 ? "var(--accent-text)" : "var(--text)"};`,
      );
      c.textContent = o.decimals != null ? v.toFixed(o.decimals) : String(v);
      cells.push(c);
    }),
  );
  return {
    el: wrap,
    update(k) {
      const n = rows + cols - 1;
      cells.forEach((c, idx) => {
        const i = Math.floor(idx / cols);
        const j = idx % cols;
        const e = stagger(k, i + j, n, 0.6, "out");
        c.style.opacity = String(e);
        c.style.transform = `scale(${lerp(0.7, 1, e)})`;
      });
    },
  };
}

// ---------------------------------------------------------------- neural network

export interface NeuralOpts extends Box {
  w: number;
  h: number;
  layers: number[];
  labels?: string[];
}

export function neural(parent: HTMLElement, o: NeuralOpts): Visual {
  const svg = svgRoot(parent, o);
  const L = o.layers.length;
  const padX = 60;
  const nodeR = Math.min(24, (o.h / Math.max(...o.layers)) * 0.32);
  const pos = o.layers.map((n, li) =>
    Array.from({ length: n }, (_, ni) => ({
      x: padX + (L === 1 ? 0 : ((o.w - padX * 2) * li) / (L - 1)),
      y: (o.h / (n + 1)) * (ni + 1),
    })),
  );
  const edges: SVGElement[][] = [];
  for (let l = 0; l < L - 1; l++) {
    const group: SVGElement[] = [];
    for (const a of pos[l]) for (const b of pos[l + 1]) group.push(sv_("line", { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: "rgba(255,255,255,.28)", "stroke-width": 1.5, opacity: 0 }, svg));
    edges.push(group);
  }
  const nodes = pos.map((layer, li) => layer.map((p) => sv_("circle", { cx: p.x, cy: p.y, r: nodeR, fill: "var(--surface)", stroke: series(li), "stroke-width": 4, opacity: 0 }, svg)));
  o.labels?.forEach((l, i) => {
    const t = sv_("text", { x: pos[i]?.[0]?.x ?? 0, y: o.h + 34, "text-anchor": "middle", fill: "var(--muted)", "font-size": 24, "font-family": "var(--font-body)" }, svg);
    t.textContent = l;
  });
  return {
    el: svg as unknown as HTMLElement,
    update(k) {
      const steps = L * 2 - 1;
      nodes.forEach((layer, li) => layer.forEach((n) => n.setAttribute("opacity", String(stagger(k, li * 2, steps, 0.2)))));
      edges.forEach((g, li) => g.forEach((e) => e.setAttribute("opacity", String(stagger(k, li * 2 + 1, steps, 0.2) * 0.9))));
    },
  };
}

// ---------------------------------------------------------------- tokens + attention

export interface TokensOpts extends Box {
  w: number;
  tokens: string[];
  /** attention[i][j] = weight from token i to token j (0..1). Draws arcs. */
  attention?: number[][];
  size?: number;
}

export function tokens(parent: HTMLElement, o: TokensOpts): Visual {
  const size = o.size ?? 34;
  const pad = size * 0.6;
  const widths = o.tokens.map((t) => t.length * size * 0.62 + pad * 2);
  const gap = size * 0.4;
  const total = widths.reduce((a, b) => a + b, 0) + gap * (o.tokens.length - 1);
  const scale = Math.min(1, o.w / total);
  const h = size * 2;
  const arcH = o.attention ? size * 5 : 0;
  const wrap = div(parent, box({ x: o.x, y: o.y, w: o.w, h: arcH + h }));
  const chips: HTMLElement[] = [];
  const centers: number[] = [];
  let x = 0;
  o.tokens.forEach((tok, i) => {
    const w = widths[i] * scale;
    const c = div(
      wrap,
      `position:absolute;left:${x}px;top:${arcH}px;width:${w}px;height:${h}px;border:var(--stroke-thin) solid ${series(i)};border-radius:${radius("lg")}px;background:var(--surface);display:flex;align-items:center;justify-content:center;font-family:var(--font-mono);font-size:${size * scale}px;`,
    );
    c.textContent = tok;
    chips.push(c);
    centers.push(x + w / 2);
    x += w + gap * scale;
  });
  const arcs: SVGElement[] = [];
  if (o.attention) {
    const svg = svgRoot(wrap, { x: 0, y: 0, w: o.w, h: arcH });
    o.attention.forEach((row, i) =>
      row.forEach((wgt, j) => {
        if (i === j || wgt < 0.05) return;
        const a = centers[i], b = centers[j];
        const lift = Math.min(arcH - 8, Math.abs(a - b) * 0.55 + 20);
        const p = sv_("path", { d: `M${a} ${arcH} Q${(a + b) / 2} ${arcH - lift * 2} ${b} ${arcH}`, fill: "none", stroke: "var(--accent)", "stroke-width": 1 + wgt * 7, opacity: 0, "stroke-linecap": "round" }, svg);
        (p as unknown as { _w: number })._w = wgt;
        arcs.push(p);
      }),
    );
  }
  return {
    el: wrap,
    update(k) {
      chips.forEach((c, i) => {
        const e = stagger(Math.min(1, k * 1.6), i, chips.length, 0.5, "out");
        c.style.opacity = String(e);
        c.style.transform = `translateY(${(1 - e) * 12}px)`;
      });
      const ka = clamp01((k - 0.5) / 0.5);
      arcs.forEach((a, i) => a.setAttribute("opacity", String(stagger(ka, i, arcs.length, 0.7) * 0.85)));
    },
  };
}

// ---------------------------------------------------------------- blocks + links (mind maps)

export interface BlockOpts {
  name?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  /** A series index (0..) or any CSS color. */
  color?: number | string;
  size?: number;
}

export interface BlockVisual extends Visual {
  rect: { x: number; y: number; w: number; h: number };
}

export function block(parent: HTMLElement, o: BlockOpts): BlockVisual {
  const color = typeof o.color === "string" ? o.color : series(o.color ?? 0);
  const el = div(
    parent,
    `${box(o)}border:var(--stroke) solid ${color};border-radius:${sv("block", "radius", radius("xl"))}px;background:var(--surface);display:flex;align-items:center;justify-content:center;text-align:center;padding:0 ${(o.size ?? 34) * 0.5}px;font-size:${o.size ?? 34}px;font-weight:600;line-height:1.2;font-family:var(--font-heading);`,
  );
  fillRuns(el, parseHighlight(o.text));
  return {
    el,
    rect: { x: o.x, y: o.y, w: o.w, h: o.h },
    update(k) {
      const e = resolveEase("back")(clamp01(k));
      el.style.opacity = String(clamp01(k * 2));
      el.style.transform = `scale(${lerp(0.85, 1, e)})`;
    },
  };
}

type Anchor = { x: number; y: number; w?: number; h?: number };

function edgePoint(r: { x: number; y: number; w: number; h: number }, toward: { x: number; y: number }, gap: number) {
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  const dx = toward.x - cx;
  const dy = toward.y - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const sx = dx === 0 ? Infinity : (r.w / 2 + gap) / Math.abs(dx);
  const sy = dy === 0 ? Infinity : (r.h / 2 + gap) / Math.abs(dy);
  const s = Math.min(sx, sy);
  return { x: cx + dx * s, y: cy + dy * s };
}

export interface LinkOpts {
  name?: string;
  /** Canvas size (ctx.W, ctx.H) for the overlay. */
  W: number;
  H: number;
  from: BlockVisual | Anchor;
  to: BlockVisual | Anchor;
  label?: string;
  color?: string;
}

const rectOf = (a: BlockVisual | Anchor) => ("rect" in a ? a.rect : { x: a.x, y: a.y, w: a.w ?? 0, h: a.h ?? 0 });

export function link(parent: HTMLElement, o: LinkOpts): Visual {
  const f = rectOf(o.from);
  const t = rectOf(o.to);
  const fc = { x: f.x + f.w / 2, y: f.y + f.h / 2 };
  const tc = { x: t.x + t.w / 2, y: t.y + t.h / 2 };
  const a = edgePoint(f, tc, 6);
  const b = edgePoint(t, fc, 10);
  const svg = svgRoot(parent, { x: 0, y: 0, w: o.W, h: o.H });
  svg.style.pointerEvents = "none";
  const color = o.color ?? "var(--accent)";
  const ln = sv_("line", { x1: a.x, y1: a.y, x2: a.x, y2: a.y, stroke: color, "stroke-width": sv("link", "width", 5), "stroke-linecap": "round" }, svg);
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const hs = 22;
  const head = sv_("polygon", { points: "0,0 0,0 0,0", fill: color, opacity: 0 }, svg);
  let lab: HTMLElement | null = null;
  if (o.label) {
    lab = div(parent, `position:absolute;left:${(a.x + b.x) / 2}px;top:${(a.y + b.y) / 2}px;transform:translate(-50%,-50%);font-size:26px;color:var(--muted);background:var(--bg);padding:2px 10px;border-radius:${radius("pill")}px;opacity:0;`);
    lab.setAttribute("data-mo-part", "");
    lab.textContent = o.label;
  }
  return {
    el: svg as unknown as HTMLElement,
    update(k) {
      const e = resolveEase("inOut")(clamp01(k / 0.8));
      const x = lerp(a.x, b.x, e);
      const y = lerp(a.y, b.y, e);
      ln.setAttribute("x2", String(x));
      ln.setAttribute("y2", String(y));
      const p1 = `${x},${y}`;
      const p2 = `${x - hs * Math.cos(ang - 0.4)},${y - hs * Math.sin(ang - 0.4)}`;
      const p3 = `${x - hs * Math.cos(ang + 0.4)},${y - hs * Math.sin(ang + 0.4)}`;
      head.setAttribute("points", `${p1} ${p2} ${p3}`);
      head.setAttribute("opacity", String(e > 0.02 ? 1 : 0));
      if (lab) lab.style.opacity = String(clamp01((k - 0.7) / 0.3));
    },
  };
}

// ---------------------------------------------------------------- math

export interface MathOpts extends Box {
  latex: string;
  size?: number;
  align?: "left" | "center" | "right";
}

/** Typeset equation (KaTeX). */
export function math(parent: HTMLElement, o: MathOpts): Visual {
  const el = div(parent, box(o) + `font-size:${o.size ?? 56}px;text-align:${o.align ?? "left"};`, "mo-math");
  try {
    el.innerHTML = katex.renderToString(o.latex, { throwOnError: false, displayMode: true, output: "html", strict: "ignore", trust: false });
  } catch {
    el.textContent = o.latex;
  }
  return { el, update: (k) => fade(el, resolveEase("out")(clamp01(k))) };
}
