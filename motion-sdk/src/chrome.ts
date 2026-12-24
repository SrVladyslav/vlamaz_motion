//! The macOS-style window every "window" visual (code, diff, terminal, browser) is drawn in.
//! This is the single definition of the look: the numbers below are the spec in docs/visuals.md, and each one
//! can be overridden by the style template under `visuals.window.<key>`. Clips never style a window, they only
//! pass content, so the red / yellow / green dots, radius and bars are identical in every clip.

import { radius, sv } from "./theme";
import { box, div, type Box } from "./visuals";

/** The macOS traffic-light colors (fixed on purpose: they are the OS, not the brand). */
export const TRAFFIC = { red: "#FF5F57", yellow: "#FEBC2E", green: "#28C840" } as const;

export interface WindowSpec {
  radius: number;
  barH: number;
  dot: number;
  dotGap: number;
  dotInset: number;
  padX: number;
  padY: number;
  barBg: string;
  bodyBg: string;
  shadow: string;
  border: string;
  red: string;
  yellow: string;
  green: string;
}

/** The window spec after the style template's `visuals.window` overrides. */
export function windowSpec(): WindowSpec {
  return {
    radius: sv("window", "radius", radius("xl") + 4),
    barH: sv("window", "barHeight", 56),
    dot: sv("window", "dot", 18),
    dotGap: sv("window", "dotGap", 10),
    dotInset: sv("window", "dotInset", 22),
    padX: sv("window", "padX", 28),
    padY: sv("window", "padY", 24),
    barBg: sv("window", "barBg", "color-mix(in srgb, var(--surface) 88%, white)"),
    bodyBg: sv("window", "bodyBg", "color-mix(in srgb, var(--surface) 70%, var(--black))"),
    shadow: sv("window", "shadow", "0 24px 60px rgba(0,0,0,.45)"),
    border: sv("window", "border", "1px solid rgba(255,255,255,.14)"),
    red: sv("window", "dotRed", TRAFFIC.red),
    yellow: sv("window", "dotYellow", TRAFFIC.yellow),
    green: sv("window", "dotGreen", TRAFFIC.green),
  };
}

export interface WindowOpts extends Box {
  w: number;
  h: number;
  /** Centered in the title bar (a file name, a shell title). */
  title?: string;
  /** Font size the title scales from. */
  size?: number;
  /** Extra row under the title bar (the browser's address bar), its height in px. */
  toolbarH?: number;
}

export interface WindowFrame {
  /** The outer element: place, fade and register this one. */
  el: HTMLElement;
  bar: HTMLElement;
  /** The content area, below the bars. Absolutely positioned children are relative to it. */
  body: HTMLElement;
  /** Extra row under the title bar (only when `toolbarH` was given). */
  toolbar: HTMLElement | null;
  /** Body box in the window's own coordinates and in canvas px, so a clip can place another visual inside. */
  content: { x: number; y: number; w: number; h: number };
  spec: WindowSpec;
}

/** Height a window needs for `lines` lines of code at `size` px (the visuals use it when `h` is left out). */
export function windowHeight(lines: number, size: number, lineHeight: number, toolbarH = 0): number {
  const s = windowSpec();
  return Math.round(s.barH + toolbarH + s.padY * 2 + lines * size * lineHeight);
}

export function windowFrame(parent: HTMLElement, o: WindowOpts): WindowFrame {
  const s = windowSpec();
  const tb = o.toolbarH ?? 0;
  const el = div(
    parent,
    `${box(o)}border-radius:${s.radius}px;border:${s.border};box-shadow:${s.shadow};background:${s.bodyBg};overflow:hidden;`,
  );
  el.setAttribute("data-mo-window", "");
  const bar = div(el, `position:absolute;left:0;top:0;width:100%;height:${s.barH}px;background:${s.barBg};border-bottom:1px solid rgba(255,255,255,.08);`);
  bar.setAttribute("data-mo-part", "");
  [s.red, s.yellow, s.green].forEach((c, i) => {
    const d = div(
      bar,
      `position:absolute;left:${s.dotInset + i * (s.dot + s.dotGap)}px;top:${(s.barH - s.dot) / 2}px;width:${s.dot}px;height:${s.dot}px;border-radius:9999px;background:${c};`,
    );
    d.setAttribute("data-mo-dot", ["red", "yellow", "green"][i]);
  });
  if (o.title) {
    const t = div(
      bar,
      `position:absolute;left:${s.dotInset * 2 + 3 * s.dot + 2 * s.dotGap}px;right:${s.dotInset * 2 + 3 * s.dot + 2 * s.dotGap}px;top:0;height:${s.barH}px;display:flex;align-items:center;justify-content:center;font-family:var(--font-body);font-size:${Math.round((o.size ?? 30) * 0.58)}px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`,
    );
    t.textContent = o.title;
  }
  let toolbar: HTMLElement | null = null;
  if (tb > 0) {
    toolbar = div(el, `position:absolute;left:0;top:${s.barH}px;width:100%;height:${tb}px;background:${s.barBg};border-bottom:1px solid rgba(255,255,255,.08);`);
    toolbar.setAttribute("data-mo-part", "");
  }
  const top = s.barH + tb;
  const body = div(el, `position:absolute;left:0;top:${top}px;width:100%;height:${Math.max(0, o.h - top - 2)}px;overflow:hidden;`);
  const content = { x: o.x, y: o.y + top, w: o.w, h: Math.max(0, o.h - top) };
  return { el, bar, body, toolbar, content, spec: s };
}
