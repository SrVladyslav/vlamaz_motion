import { CANVAS, type Aspect, type CameraFormat, type CameraFormatSettings, type StyleTemplate } from "./types";

/**
 * The look and size of the camera slot, per canvas format.
 *
 * A style template says it (`camera.16_9`, `camera.square`, `camera.9_16`), the user may overwrite any field in
 * Settings > Camera (kept in `CameraOverrides`), and the result is what the clip, the preview, the export and the
 * prompts use. Pure functions, no UI.
 *
 * Size: `width` x `height` is the default size of the slot on the canvas and its proportion (`width / height`) is the
 * one thing every size of the slot keeps: a clip may make the slot smaller or bigger, never another shape.
 */

export const CAMERA_FORMATS: CameraFormat[] = ["16_9", "square", "9_16"];

export const FORMAT_OF_ASPECT: Record<Aspect, CameraFormat> = { "16:9": "16_9", "1:1": "square", "9:16": "9_16" };
export const ASPECT_OF_FORMAT: Record<CameraFormat, Aspect> = { "16_9": "16:9", square: "1:1", "9_16": "9:16" };

/** The fields the user can overwrite. The proportion is never stored: it is the shape of `width` x `height`. */
export type CameraField = "radius" | "borderColor" | "borderWidth" | "width" | "height";
export type CameraOverride = Partial<Pick<CameraFormatSettings, CameraField>>;
export type CameraOverrides = Partial<Record<CameraFormat, CameraOverride>>;

/** What a clip may do with the slot: its default size, and how far it may scale it (always keeping the proportion). */
export const SIZE_RANGE = { min: 0.5, max: 1.5 };

/** Default size and shape when a template says nothing: a square for the wide format, a portrait frame for the tall one. */
const DEFAULT_SIZE: Record<CameraFormat, { width: number; height: number }> = {
  "16_9": { width: 360, height: 360 },
  square: { width: 360, height: 360 },
  "9_16": { width: 420, height: 560 },
};

const MIN_SIDE = 40;
const SAFE_COLOR = /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\([\d\s.,%/-]+\)|[a-z]{3,24})$/i;

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** "4:3", "4/3" or "1.33" -> 1.333; null when it is not a positive ratio. */
export function parseProportion(p: unknown): number | null {
  if (finite(p)) return p > 0 ? p : null;
  if (typeof p !== "string") return null;
  const m = p.trim().match(/^(\d+(?:\.\d+)?)\s*(?:[:/])\s*(\d+(?:\.\d+)?)$/);
  if (m) {
    const r = Number(m[1]) / Number(m[2]);
    return Number.isFinite(r) && r > 0 ? r : null;
  }
  const n = Number(p);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** The shape of a size as "w:h": reduced when that stays readable ("4:3"), else a decimal ("1.37:1"). */
export function formatProportion(w: number, h: number): string {
  if (!(w > 0 && h > 0)) return "1:1";
  const a = Math.round(w);
  const b = Math.round(h);
  const g = gcd(a, b) || 1;
  if (a / g <= 32 && b / g <= 32) return `${a / g}:${b / g}`;
  return `${Math.round((w / h) * 100) / 100}:1`;
}

/** The shapes offered in the editor. */
export const PROPORTION_PRESETS = ["1:1", "4:3", "3:4", "16:9", "9:16"] as const;

/** `true` when `w` x `h` has the shape `ratio` (within `tol`, a fraction of the ratio). */
export function hasProportion(w: number, h: number, ratio: number, tol = 0.03): boolean {
  return w > 0 && h > 0 && Math.abs(w / h - ratio) <= ratio * tol;
}

/** Fits a size into a box, keeping its shape. */
export function fitInside(w: number, h: number, maxW: number, maxH: number): { w: number; h: number } {
  const k = Math.min(1, maxW / w, maxH / h);
  return { w: Math.round(w * k), h: Math.round(h * k) };
}

function cleanColor(v: unknown): string | undefined {
  return typeof v === "string" && SAFE_COLOR.test(v.trim()) ? v.trim() : undefined;
}

type Raw = Partial<CameraFormatSettings> | undefined;

/** One format of a template, with the flat (older) look and the app's defaults underneath. */
export function templateCamera(style: StyleTemplate | null | undefined, format: CameraFormat): CameraFormatSettings {
  const cam = style?.camera;
  const flat: Raw = cam;
  const own: Raw = cam?.[format];
  const pick = <K extends keyof CameraFormatSettings>(k: K): CameraFormatSettings[K] | undefined => (own?.[k] !== undefined ? own[k] : flat?.[k]);
  const g = style?.global;
  const canvas = CANVAS[ASPECT_OF_FORMAT[format]];
  const radius = pick("radius");
  const bw = pick("borderWidth");
  const color = cleanColor(pick("borderColor"));
  let width = pick("width");
  let height = pick("height");
  const ratio = parseProportion(pick("proportion"));
  const d = DEFAULT_SIZE[format];
  const okW = finite(width) && width > 0;
  const okH = finite(height) && height > 0;
  if (okW && ratio) height = Math.round((width as number) / ratio);
  else if (okH && ratio) width = Math.round((height as number) * ratio);
  else if (okW && !okH) height = Math.round(((width as number) * d.height) / d.width);
  else if (okH && !okW) width = Math.round(((height as number) * d.width) / d.height);
  else if (!okW && !okH) {
    width = d.width;
    height = d.height;
  }
  const size = fitInside(clamp(width as number, MIN_SIDE, canvas.w), clamp(height as number, MIN_SIDE, canvas.h), canvas.w, canvas.h);
  return {
    radius: finite(radius) ? clamp(radius, 0, 400) : g?.radius?.xl ?? 12,
    borderWidth: finite(bw) ? clamp(bw, 0, 40) : g?.stroke?.normal ?? 4,
    borderColor: color ?? g?.palette?.accent ?? "#FCA702",
    width: size.w,
    height: size.h,
    proportion: formatProportion(size.w, size.h),
  };
}

/** Keeps only valid, in-range fields. */
export function cleanOverride(o: unknown, format: CameraFormat): CameraOverride {
  if (!o || typeof o !== "object") return {};
  const r = o as Record<string, unknown>;
  const canvas = CANVAS[ASPECT_OF_FORMAT[format]];
  const out: CameraOverride = {};
  if (finite(r.radius)) out.radius = clamp(Math.round(r.radius), 0, 400);
  if (finite(r.borderWidth)) out.borderWidth = clamp(Math.round(r.borderWidth), 0, 40);
  const color = cleanColor(r.borderColor);
  if (color) out.borderColor = color;
  if (finite(r.width)) out.width = clamp(Math.round(r.width), MIN_SIDE, canvas.w);
  if (finite(r.height)) out.height = clamp(Math.round(r.height), MIN_SIDE, canvas.h);
  return out;
}

export function cleanOverrides(raw: unknown): CameraOverrides {
  const out: CameraOverrides = {};
  if (!raw || typeof raw !== "object") return out;
  for (const f of CAMERA_FORMATS) {
    const o = cleanOverride((raw as Record<string, unknown>)[f], f);
    if (Object.keys(o).length) out[f] = o;
  }
  return out;
}

/** The camera settings in force for a format: the template, overwritten by what the user changed. */
export function resolveCamera(style: StyleTemplate | null | undefined, overrides: CameraOverrides | null | undefined, format: CameraFormat): CameraFormatSettings {
  const base = templateCamera(style, format);
  const o = cleanOverride(overrides?.[format], format);
  const width = o.width ?? base.width;
  const height = o.height ?? base.height;
  return { ...base, ...o, width, height, proportion: formatProportion(width, height) };
}

/** The style a clip is built with: the camera section reduced to the one format of the project, overrides applied. */
export function withCameraSettings(style: StyleTemplate, aspect: Aspect, overrides: CameraOverrides | null | undefined): StyleTemplate;
export function withCameraSettings(style: StyleTemplate | undefined, aspect: Aspect, overrides: CameraOverrides | null | undefined): StyleTemplate | undefined;
export function withCameraSettings(style: StyleTemplate | undefined, aspect: Aspect, overrides: CameraOverrides | null | undefined): StyleTemplate | undefined {
  if (!style) return style;
  return { ...style, camera: resolveCamera(style, overrides, FORMAT_OF_ASPECT[aspect]) };
}

/** A short text that changes when the camera settings of a format do (to rebuild what was drawn with the old ones). */
export function cameraSignature(s: CameraFormatSettings): string {
  return `${s.radius}/${s.borderWidth}/${s.borderColor}/${s.width}x${s.height}`;
}

/** What the model is told about the slot: its default size, the shape every size keeps and the sizes it may use. */
export interface SlotRule {
  width: number;
  height: number;
  proportion: string;
  ratio: number;
  minWidth: number;
  maxWidth: number;
}

export function slotRule(s: CameraFormatSettings, aspect: Aspect): SlotRule {
  const canvas = CANVAS[aspect];
  const ratio = s.width / s.height;
  // never wider or taller than the canvas allows
  const maxWidth = Math.min(Math.round(s.width * SIZE_RANGE.max), canvas.w, Math.round(canvas.h * ratio));
  return { width: s.width, height: s.height, proportion: s.proportion, ratio, minWidth: Math.round(s.width * SIZE_RANGE.min), maxWidth };
}

// ---------------------------------------------------------------- what the user changed (kept on this computer)

const STORAGE_KEY = "vlamaz.cameraOverrides";

export function loadCameraOverrides(): CameraOverrides {
  try {
    return cleanOverrides(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null"));
  } catch {
    return {};
  }
}

export function saveCameraOverrides(o: CameraOverrides): void {
  try {
    if (Object.keys(o).length) localStorage.setItem(STORAGE_KEY, JSON.stringify(o));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable: the settings last for this session */
  }
}

/** `overrides` with `patch` applied to one format. A field set to `undefined` goes back to the template's value. */
export function patchOverrides(overrides: CameraOverrides, format: CameraFormat, patch: Partial<Record<CameraField, CameraOverride[CameraField] | undefined>>): CameraOverrides {
  const next: Record<string, unknown> = { ...(overrides[format] ?? {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete next[k];
    else next[k] = v;
  }
  const clean = cleanOverride(next, format);
  const out = { ...overrides };
  if (Object.keys(clean).length) out[format] = clean;
  else delete out[format];
  return out;
}
