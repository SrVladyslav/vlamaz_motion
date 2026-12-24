//! Small explainer widgets: `stat`, `callout`, `timeline`, `flow`, `pie`. Same rules as every visual:
//! the look comes from the style template (theme tokens + `visuals.<name>.<key>`), the content from props,
//! and `update(k)` is a pure function of k.

import { clamp01, lerp, resolveEase, stagger } from "./ease";
import { radius, series, sv } from "./theme";
import { box, div, fade, fillRuns, LINE, parseHighlight, sv_, svgRoot, type Box, type Visual } from "./visuals";

/** A series index (0..) or any CSS color. */
export const colorOf = (c: number | string | undefined, fallback: number): string => (typeof c === "string" ? c : series(c ?? fallback));

// ---------------------------------------------------------------- shared arrow

/** A line that grows from `a` to `b` with an arrow head at its tip. `update(e)` takes 0..1. */
export function makeArrow(svg: SVGElement, a: { x: number; y: number }, b: { x: number; y: number }, color: string, width: number, head = 22): { update(e: number): void } {
  const ln = sv_("line", { x1: a.x, y1: a.y, x2: a.x, y2: a.y, stroke: color, "stroke-width": width, "stroke-linecap": "round" }, svg);
  const tip = sv_("polygon", { points: "0,0 0,0 0,0", fill: color, opacity: 0 }, svg);
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  return {
    update(e) {
      const x = lerp(a.x, b.x, e);
      const y = lerp(a.y, b.y, e);
      ln.setAttribute("x2", String(x));
      ln.setAttribute("y2", String(y));
      // a zero-length round-capped line would still paint a dot
      ln.setAttribute("opacity", e > 0.001 ? "1" : "0");
      tip.setAttribute("points", `${x},${y} ${x - head * Math.cos(ang - 0.4)},${y - head * Math.sin(ang - 0.4)} ${x - head * Math.cos(ang + 0.4)},${y - head * Math.sin(ang + 0.4)}`);
      tip.setAttribute("opacity", e > 0.02 ? "1" : "0");
    },
  };
}

// ---------------------------------------------------------------- stat

export interface StatOpts extends Box {
  w: number;
  h?: number;
  value: number;
  label: string;
  prefix?: string;
  suffix?: string;
  decimals?: number;
  /** A short change like "+12%" or "-3 pts": green when it starts with "+", coral otherwise. */
  delta?: string;
  color?: number | string;
  size?: number;
}

export function formatNumber(v: number, decimals = 0): string {
  const [i, f] = v.toFixed(decimals).split(".");
  return i.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (f ? `.${f}` : "");
}

/** A big number that counts up, with a label (and an optional change chip). */
export function stat(parent: HTMLElement, o: StatOpts): Visual {
  const size = o.size ?? sv("stat", "size", 110);
  const h = o.h ?? Math.round(size * 2.1);
  const color = colorOf(o.color, 0);
  const el = div(
    parent,
    `${box({ ...o, h })}border:var(--stroke-thin) solid ${LINE};border-radius:${sv("stat", "radius", radius("xl") + 8)}px;background:var(--surface);padding:0 ${Math.round(size * 0.4)}px;display:flex;flex-direction:column;justify-content:center;`,
  );
  const num = div(el, `font-family:var(--font-heading);font-weight:800;font-size:${size}px;line-height:1.05;color:${color};white-space:nowrap;`);
  const row = div(el, `display:flex;align-items:center;gap:${Math.round(size * 0.22)}px;margin-top:${Math.round(size * 0.12)}px;`);
  const lab = div(row, `font-size:${Math.round(size * 0.34)}px;color:var(--muted);`);
  lab.textContent = o.label;
  let chip: HTMLElement | null = null;
  if (o.delta) {
    const up = o.delta.trim().startsWith("+");
    const c = up ? series(4) : series(2);
    chip = div(row, `font-size:${Math.round(size * 0.3)}px;font-weight:700;color:${c};background:color-mix(in srgb, ${c} 16%, transparent);border-radius:${radius("pill")}px;padding:2px ${Math.round(size * 0.18)}px;`);
    chip.textContent = o.delta;
  }
  const d = o.decimals ?? 0;
  return {
    el,
    update(k) {
      const e = resolveEase("out")(clamp01(k / 0.85));
      num.textContent = `${o.prefix ?? ""}${formatNumber(o.value * e, d)}${o.suffix ?? ""}`;
      fade(el, clamp01(k / 0.2), 16);
      if (chip) chip.style.opacity = String(clamp01((k - 0.7) / 0.3));
    },
  };
}

// ---------------------------------------------------------------- callout

export interface CalloutOpts extends Box {
  w: number;
  text: string;
  kind?: "note" | "tip" | "warning";
  title?: string;
  size?: number;
}

export function callout(parent: HTMLElement, o: CalloutOpts): Visual {
  const size = o.size ?? sv("callout", "size", 34);
  const c = o.kind === "tip" ? series(4) : o.kind === "warning" ? "var(--accent)" : series(1);
  const el = div(
    parent,
    `${box(o)}border-radius:${sv("callout", "radius", radius("lg"))}px;background:color-mix(in srgb, ${c} 10%, var(--surface));border-left:10px solid ${c};padding:${Math.round(size * 0.6)}px ${Math.round(size * 0.8)}px;font-size:${size}px;line-height:1.35;`,
  );
  if (o.title) {
    const t = div(el, `font-family:var(--font-heading);font-weight:800;color:${c};margin-bottom:${Math.round(size * 0.25)}px;`);
    t.textContent = o.title;
  }
  const body = div(el, "white-space:pre-wrap;");
  fillRuns(body, parseHighlight(o.text));
  return { el, update: (k) => fade(el, resolveEase("out")(clamp01(k)), 12) };
}

// ---------------------------------------------------------------- timeline

export interface TimelineOpts extends Box {
  w: number;
  steps: (string | { label: string; sub?: string })[];
  size?: number;
}

/** Steps along a horizontal line that lights up from left to right. */
export function timeline(parent: HTMLElement, o: TimelineOpts): Visual {
  const size = o.size ?? sv("timeline", "size", 30);
  const n = o.steps.length;
  const nodeD = Math.round(size * 0.9);
  const colW = o.w / Math.max(1, n);
  const h = Math.round(size * 4.6);
  const wrap = div(parent, box({ ...o, h }));
  const lineY = nodeD / 2;
  const centers = o.steps.map((_, i) => (i + 0.5) * colW);
  const span = centers[n - 1] - centers[0];
  const base = div(wrap, `position:absolute;left:${centers[0]}px;top:${lineY - 2}px;width:${span}px;height:4px;border-radius:2px;background:${LINE};`);
  void base;
  const fill = div(wrap, `position:absolute;left:${centers[0]}px;top:${lineY - 2}px;width:0;height:4px;border-radius:2px;background:var(--accent);`);
  const items = o.steps.map((s, i) => {
    const st = typeof s === "string" ? { label: s, sub: undefined as string | undefined } : s;
    const node = div(wrap, `position:absolute;left:${centers[i] - nodeD / 2}px;top:0;width:${nodeD}px;height:${nodeD}px;border-radius:9999px;border:var(--stroke) solid var(--accent);background:var(--surface);`);
    const text = div(wrap, `position:absolute;left:${centers[i] - colW / 2 + 8}px;width:${colW - 16}px;top:${nodeD + Math.round(size * 0.5)}px;text-align:center;`);
    const lab = div(text, `font-family:var(--font-heading);font-weight:700;font-size:${size}px;line-height:1.2;`);
    lab.textContent = st.label;
    if (st.sub) {
      const sub = div(text, `font-size:${Math.round(size * 0.72)}px;color:var(--muted);margin-top:${Math.round(size * 0.2)}px;line-height:1.3;`);
      sub.textContent = st.sub;
    }
    return { node, text };
  });
  return {
    el: wrap,
    update(k) {
      // the light runs 24px past the last node so it is fully lit at the end
      const lit = resolveEase("inOut")(clamp01(k / 0.9)) * (span + 24);
      fill.style.width = `${Math.min(span, lit)}px`;
      items.forEach((it, i) => {
        const e = clamp01((lit - (centers[i] - centers[0])) / 24);
        it.node.style.background = e > 0.5 ? "var(--accent)" : "var(--surface)";
        it.node.style.transform = `scale(${lerp(0.8, 1, e)})`;
        it.text.style.opacity = String(e);
        it.text.style.transform = `translateY(${(1 - e) * 10}px)`;
      });
    },
  };
}

// ---------------------------------------------------------------- flow

export interface FlowOpts extends Box {
  w: number;
  h: number;
  nodes: (string | { label: string; color?: number | string })[];
  direction?: "row" | "column";
  /** Draw an arrow from the last node back to the first (a cycle). */
  loop?: boolean;
  size?: number;
}

/** A chain of boxes joined by arrows, laid out automatically: no coordinates needed. */
export function flow(parent: HTMLElement, o: FlowOpts): Visual {
  const size = o.size ?? sv("flow", "size", 32);
  const n = o.nodes.length;
  const col = o.direction === "column";
  const loopPad = o.loop ? Math.round(size * 1.8) : 0;
  const wrap = div(parent, box(o));
  const svg = svgRoot(wrap, { x: 0, y: 0, w: o.w, h: o.h });
  svg.style.pointerEvents = "none";
  const gap = col ? Math.max(56, Math.round((o.h - loopPad) * 0.08)) : Math.max(70, Math.round((o.w - loopPad) * 0.07));
  const availW = col ? o.w - loopPad : o.w;
  const availH = col ? o.h : o.h - loopPad;
  const nw = col ? Math.min(availW, size * 14) : (availW - gap * (n - 1)) / n;
  const nh = col ? Math.min(size * 3, (availH - gap * (n - 1)) / n) : Math.min(availH, size * 3.6);
  const x0 = col ? (availW - nw) / 2 : 0;
  const y0 = col ? 0 : (availH - nh) / 2;
  const rects = o.nodes.map((_, i) => ({ x: x0 + (col ? 0 : i * (nw + gap)), y: y0 + (col ? i * (nh + gap) : 0), w: nw, h: nh }));
  const stroke = sv("flow", "arrowWidth", sv("link", "width", 5));
  const nodes = o.nodes.map((nd, i) => {
    const spec = typeof nd === "string" ? { label: nd, color: undefined } : nd;
    const r = rects[i];
    const el = div(
      wrap,
      `position:absolute;left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;border:var(--stroke) solid ${colorOf(spec.color, i)};border-radius:${sv("block", "radius", radius("xl"))}px;background:var(--surface);display:flex;align-items:center;justify-content:center;text-align:center;padding:0 ${Math.round(size * 0.4)}px;font-size:${size}px;font-weight:600;line-height:1.2;font-family:var(--font-heading);`,
    );
    fillRuns(el, parseHighlight(spec.label));
    return el;
  });
  const arrows: { update(e: number): void }[] = [];
  for (let i = 0; i < n - 1; i++) {
    const a = rects[i];
    const b = rects[i + 1];
    const from = col ? { x: a.x + a.w / 2, y: a.y + a.h + 8 } : { x: a.x + a.w + 8, y: a.y + a.h / 2 };
    const to = col ? { x: b.x + b.w / 2, y: b.y - 10 } : { x: b.x - 10, y: b.y + b.h / 2 };
    arrows.push(makeArrow(svg, from, to, "var(--accent)", stroke));
  }
  let loopPath: SVGElement | null = null;
  let loopHead: SVGElement | null = null;
  if (o.loop && n > 1) {
    const a = rects[n - 1];
    const b = rects[0];
    let d: string;
    let tip: { x: number; y: number; dir: number };
    if (col) {
      const out = a.x + a.w + loopPad * 0.8;
      d = `M${a.x + a.w + 8} ${a.y + a.h / 2} C${out} ${a.y + a.h / 2} ${out} ${b.y + b.h / 2} ${b.x + b.w + 12} ${b.y + b.h / 2}`;
      tip = { x: b.x + b.w + 12, y: b.y + b.h / 2, dir: Math.PI };
    } else {
      const down = a.y + a.h + loopPad * 0.8;
      d = `M${a.x + a.w / 2} ${a.y + a.h + 8} C${a.x + a.w / 2} ${down} ${b.x + b.w / 2} ${down} ${b.x + b.w / 2} ${b.y + b.h + 12}`;
      tip = { x: b.x + b.w / 2, y: b.y + b.h + 12, dir: -Math.PI / 2 };
    }
    loopPath = sv_("path", { d, fill: "none", stroke: "var(--accent)", "stroke-width": stroke, "stroke-linecap": "round", "stroke-dasharray": "14 12", opacity: 0 }, svg);
    const hs = 22;
    const p = (da: number) => `${tip.x - hs * Math.cos(tip.dir + da)},${tip.y - hs * Math.sin(tip.dir + da)}`;
    loopHead = sv_("polygon", { points: `${tip.x},${tip.y} ${p(-0.4)} ${p(0.4)}`, fill: "var(--accent)", opacity: 0 }, svg);
  }
  const steps = n + (n - 1) + (loopPath ? 1 : 0);
  return {
    el: wrap,
    update(k) {
      nodes.forEach((el, i) => {
        const e = stagger(k, i * 2, steps, 0.2, "back");
        el.style.opacity = String(clamp01(e * 2));
        el.style.transform = `scale(${lerp(0.85, 1, e)})`;
      });
      arrows.forEach((a, i) => a.update(stagger(k, i * 2 + 1, steps, 0.2, "inOut")));
      if (loopPath && loopHead) {
        const e = stagger(k, steps - 1, steps, 0.2, "out");
        loopPath.setAttribute("opacity", String(e * 0.9));
        loopHead.setAttribute("opacity", String(e > 0.6 ? 1 : 0));
      }
    },
  };
}

// ---------------------------------------------------------------- pie

export interface PieOpts extends Box {
  w: number;
  h: number;
  labels: string[];
  values: number[];
  donut?: boolean;
  title?: string;
  colors?: (string | number)[];
  size?: number;
}

export function pie(parent: HTMLElement, o: PieOpts): Visual {
  const size = o.size ?? sv("pie", "size", 28);
  const svg = svgRoot(parent, o);
  const padT = o.title ? size * 2.4 : size * 0.4;
  const D = Math.max(40, Math.min(o.h - padT - size * 0.4, o.w * 0.55));
  const R = D / 2;
  const cx = R + 4;
  const cy = padT + R;
  const inner = o.donut ? R * sv("pie", "donutHole", 0.58) : 0;
  const sum = o.values.reduce((a, b) => a + Math.max(0, b), 0) || 1;
  if (o.title) {
    const t = sv_("text", { x: 4, y: size * 1.3, fill: "var(--text)", "font-size": size * 1.15, "font-weight": 700, "font-family": "var(--font-heading)" }, svg);
    t.textContent = o.title;
  }
  let acc = 0;
  const slices = o.values.map((v, i) => {
    const a0 = (acc / sum) * Math.PI * 2 - Math.PI / 2;
    acc += Math.max(0, v);
    const a1 = (acc / sum) * Math.PI * 2 - Math.PI / 2;
    const given = o.colors?.[i];
    const color = typeof given === "number" ? series(given) : given ?? series(i);
    const path = sv_("path", { d: "", fill: color, stroke: "var(--bg)", "stroke-width": sv("pie", "gap", 4), "stroke-linejoin": "round", opacity: 0 }, svg);
    return { path, a0, a1, color };
  });
  const arc = (a0: number, a1: number): string => {
    const end = Math.min(a1, a0 + Math.PI * 2 - 1e-4);
    const big = end - a0 > Math.PI ? 1 : 0;
    const p = (r: number, a: number) => `${cx + r * Math.cos(a)} ${cy + r * Math.sin(a)}`;
    return inner > 0
      ? `M${p(R, a0)} A${R} ${R} 0 ${big} 1 ${p(R, end)} L${p(inner, end)} A${inner} ${inner} 0 ${big} 0 ${p(inner, a0)} Z`
      : `M${cx} ${cy} L${p(R, a0)} A${R} ${R} 0 ${big} 1 ${p(R, end)} Z`;
  };
  const legendX = cx + R + size * 1.6;
  const rowH = size * 1.7;
  const top = cy - (o.labels.length * rowH) / 2;
  const legend = o.labels.map((label, i) => {
    const g = sv_("g", { opacity: 0 }, svg);
    sv_("circle", { cx: legendX + size * 0.4, cy: top + i * rowH + rowH / 2, r: size * 0.4, fill: slices[i]?.color ?? series(i) }, g);
    const t = sv_("text", { x: legendX + size * 1.2, y: top + i * rowH + rowH / 2 + size * 0.35, fill: "var(--text)", "font-size": size, "font-family": "var(--font-body)" }, g);
    t.textContent = `${label}  ${Math.round((Math.max(0, o.values[i] ?? 0) / sum) * 100)}%`;
    return g;
  });
  return {
    el: svg as unknown as HTMLElement,
    update(k) {
      const sweep = resolveEase("inOut")(clamp01(k / 0.8)) * Math.PI * 2 - Math.PI / 2;
      slices.forEach((s) => {
        const end = Math.min(s.a1, Math.max(s.a0, sweep));
        const vis = end - s.a0 > 1e-4;
        s.path.setAttribute("opacity", vis ? "1" : "0");
        if (vis) s.path.setAttribute("d", arc(s.a0, end));
      });
      legend.forEach((g, i) => g.setAttribute("opacity", String(stagger(clamp01((k - 0.4) / 0.6), i, legend.length, 0.5, "out"))));
    },
  };
}
