import { clamp01, ease, lerp } from "./ease";

/**
 * The camera glide: where the slot ends the previous clip, and how it moves from there into this clip's own slot
 * (a smooth transition across the cut). Pure functions: the runtime applies them, the host stores the edges.
 */

export interface SlotRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SlotLook {
  radius: number;
  borderWidth: number;
  borderColor: string;
  opacity: number;
}

/** The slot at one moment: its placed box (the user's move and size included) and its resolved look. */
export interface SlotState {
  rect: SlotRect;
  look: SlotLook;
}

/** The slot at the start and at the end of a clip, as the clip reports it. */
export interface SlotEdges {
  start: SlotState;
  end: SlotState;
}

/** The slot starts this clip at `from` (the previous clip's last state) and reaches its own state after `dur` seconds. */
export interface CameraGlide {
  from: SlotState;
  dur: number;
}

const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

const toRect = (v: unknown): SlotRect | null => {
  const o = v as SlotRect | null;
  return o && fin(o.x) && fin(o.y) && fin(o.w) && fin(o.h) && o.w > 0 && o.h > 0 ? { x: o.x, y: o.y, w: o.w, h: o.h } : null;
};

const toLook = (v: unknown): SlotLook | null => {
  const o = v as SlotLook | null;
  return o && fin(o.radius) && fin(o.borderWidth) && typeof o.borderColor === "string" && fin(o.opacity)
    ? { radius: o.radius, borderWidth: o.borderWidth, borderColor: o.borderColor, opacity: o.opacity }
    : null;
};

/** A slot state from untrusted data (a host message or a saved project); null when anything is missing. */
export function toSlotState(v: unknown): SlotState | null {
  const o = v as SlotState | null;
  if (!o || typeof o !== "object") return null;
  const rect = toRect(o.rect);
  const look = toLook(o.look);
  return rect && look ? { rect, look } : null;
}

export function toGlide(v: unknown): CameraGlide | null {
  const o = v as CameraGlide | null;
  if (!o || typeof o !== "object" || !fin(o.dur) || o.dur <= 0) return null;
  const from = toSlotState(o.from);
  return from ? { from, dur: o.dur } : null;
}

/** How far the glide has gone at `t` seconds into the clip (0 = still at the previous clip's state, 1 = arrived), eased. */
export function glideProgress(g: CameraGlide | null, t: number): number {
  if (!g) return 1;
  return ease.inOut(clamp01(t / g.dur));
}

type Rgba = [number, number, number, number];

/** "#rgb", "#rrggbb", "rgb(…)" or "rgba(…)" (what `getComputedStyle` returns); null for anything else. */
export function parseColor(c: string): Rgba | null {
  const s = c.trim();
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].replace(/./g, (d) => d + d) : hex[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
  }
  const m = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i);
  if (!m) return null;
  const a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  return [Number(m[1]), Number(m[2]), Number(m[3]), a];
}

/** A colour between two colours (a straight mix of the channels); the nearer one when either cannot be read. */
export function lerpColor(a: string, b: string, k: number): string {
  // at the ends the colour is exactly the given one, so the glide's first and last frames match the clips' own
  if (k <= 0) return a;
  if (k >= 1) return b;
  const x = parseColor(a);
  const y = parseColor(b);
  if (!x || !y) return k < 0.5 ? a : b;
  const c = x.map((v, i) => lerp(v, y[i], k)) as Rgba;
  const r = (n: number) => Math.round(n);
  return `rgba(${r(c[0])}, ${r(c[1])}, ${r(c[2])}, ${Math.round(c[3] * 1000) / 1000})`;
}

export function lerpRect(a: SlotRect, b: SlotRect, k: number): SlotRect {
  return { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), w: lerp(a.w, b.w, k), h: lerp(a.h, b.h, k) };
}

export function lerpLook(a: SlotLook, b: SlotLook, k: number): SlotLook {
  return {
    radius: lerp(a.radius, b.radius, k),
    borderWidth: lerp(a.borderWidth, b.borderWidth, k),
    borderColor: lerpColor(a.borderColor, b.borderColor, k),
    opacity: lerp(a.opacity, b.opacity, k),
  };
}

/** A state between two states, `k` = 0..1 (already eased). */
export function lerpSlot(a: SlotState, b: SlotState, k: number): SlotState {
  return { rect: lerpRect(a.rect, b.rect, k), look: lerpLook(a.look, b.look, k) };
}

/** The slot at `t` seconds into a clip: its own state `to`, or the glide between the previous clip's state and it. */
export function glideAt(g: CameraGlide | null, to: SlotState, t: number): SlotState {
  if (!g || t >= g.dur) return to;
  return lerpSlot(g.from, to, glideProgress(g, t));
}
