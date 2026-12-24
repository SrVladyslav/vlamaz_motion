//! Everything about turning an LLM reply into a safe, valid clip document.

import type { SlotState, StyleTemplate } from "./types";

/** The HTML of the first fenced ```html block, or a bare document, or null. */
export function extractHtml(reply: string): string | null {
  const fenced = /```html\s*\n([\s\S]*?)```/i.exec(reply);
  if (fenced) return fenced[1].trim();
  const anyFence = /```\s*\n(\s*<!doctype[\s\S]*?)```/i.exec(reply);
  if (anyFence) return anyFence[1].trim();
  const start = reply.search(/<!doctype html|<html[\s>]/i);
  if (start >= 0) {
    const end = reply.toLowerCase().lastIndexOf("</html>");
    return (end > start ? reply.slice(start, end + 7) : reply.slice(start)).trim();
  }
  return null;
}

/** First fenced ```json block, or the outermost {...}. Returns parsed value or null. */
export function extractJson<T = unknown>(reply: string): T | null {
  const fenced = /```json\s*\n([\s\S]*?)```/i.exec(reply);
  const candidates = [fenced?.[1], reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1)];
  for (const c of candidates) {
    if (!c) continue;
    try {
      return JSON.parse(c) as T;
    } catch {
      /* try next */
    }
  }
  return null;
}

const NON_DETERMINISTIC: [RegExp, string][] = [
  [/\bsetTimeout\s*\(/, "setTimeout"],
  [/\bsetInterval\s*\(/, "setInterval"],
  [/\brequestAnimationFrame\s*\(/, "requestAnimationFrame"],
  [/\bDate\.now\s*\(/, "Date.now"],
  [/\bnew\s+Date\s*\(/, "new Date"],
  [/\bMath\.random\s*\(/, "Math.random"],
  [/\bperformance\.now\s*\(/, "performance.now"],
];

/**
 * CSS animation or transition. Matches only things that are really CSS: `@keyframes`, a style
 * assignment, or `animation:` / `transition:` followed by a CSS value (a time or a keyword). A plain
 * `Animation: how it works` in a title or any other prose is not CSS and must not fail the clip.
 */
const CSS_MOTION =
  /@keyframes\b|\.style\.(?:animation|transition)\w*\s*=|setProperty\(\s*["'](?:animation|transition)|\b(?:animation(?:-name)?|transition)\s*:\s*["']?[^;\n"'}]*?(?:\d\s*m?s\b|\b(?:none|all|ease|ease-in|ease-out|ease-in-out|linear|infinite)\b)/;

const FORBIDDEN: [RegExp, string][] = [
  [CSS_MOTION, "CSS animation/transition (animate only through render)"],
  [/\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|\bimport\s*\(/, "network or dynamic import"],
  [/<link\b|@import\b|<iframe\b|<object\b|<embed\b/i, "external resource tag"],
  [/<script[^>]*\bsrc\s*=/i, "<script src> (the SDK is already loaded)"],
  [/(?:src|href)\s*=\s*["']\s*https?:/i, "external URL"],
  [/url\(\s*["']?\s*https?:/i, "external URL in CSS"],
  [/\beval\s*\(|new\s+Function\s*\(/, "eval / new Function"],
];

/**
 * The document without comments, so a comment that merely mentions `Math.random` or `fetch(` does
 * not fail the clip. A `//` only starts a comment at the start of a line or after whitespace or
 * `;{}`, which keeps `https://...` inside strings and attributes intact.
 */
function withoutComments(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[\s;{}])\/\/[^\n]*/g, "$1");
}

/** The macOS traffic-light colors: only the SDK's window visuals may draw them. */
const TRAFFIC_LIGHT = /#(?:ff5f57|febc2e|28c840)\b/i;

const HEX = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})\b/gi;
const norm = (h: string): string => {
  let x = h.toLowerCase();
  if (x.length === 4) x = "#" + x[1] + x[1] + x[2] + x[2] + x[3] + x[3];
  return x.length === 9 ? x.slice(0, 7) : x;
};

/**
 * Hex colors written in the clip that are not part of the style (palette and series). A hand-drawn figure must
 * use the style's tokens (`var(--accent)`, `Motion.series(i)`), so a different style template restyles it.
 */
export function offPaletteColors(html: string, style: Pick<StyleTemplate, "global">): string[] {
  const allowed = new Set([...Object.values(style.global.palette), ...(style.global.series ?? [])].filter((c) => typeof c === "string" && c.startsWith("#")).map(norm));
  const found = new Set<string>();
  for (const m of withoutComments(html).matchAll(HEX)) if (!allowed.has(norm(m[0]))) found.add(norm(m[0]));
  return [...found];
}

/** Static checks that need no browser. Returns human-readable problems (empty = fine). */
export function lintClip(html: string): string[] {
  const problems: string[] = [];
  const code = withoutComments(html);
  if (!/Motion\s*\.\s*scene\s*\(/.test(code)) problems.push("No Motion.scene({...}) call was found.");
  if (!/\bprops\s*:/.test(code)) problems.push("The scene has no `props: {...}`: all content must live in props.");
  if ((code.match(/Motion\s*\.\s*scene\s*\(/g) ?? []).length > 1) problems.push("Motion.scene must be called exactly once.");
  for (const [re, name] of NON_DETERMINISTIC) {
    if (re.test(code)) problems.push(`Uses ${name}, which is not allowed: render must be a pure function of time.`);
  }
  for (const [re, name] of FORBIDDEN) {
    if (re.test(code)) problems.push(`Forbidden: ${name}.`);
  }
  if (TRAFFIC_LIGHT.test(code)) {
    problems.push("Do not draw a macOS window (red/yellow/green dots) by hand. Use Motion.visual.code, terminal, diff or browser: they draw the window, you only pass the content.");
  }
  return problems;
}

/** Trivial fixes done locally, with no LLM call (saves credits). */
export function repairClip(html: string): { html: string; fixed: string[] } {
  const fixed: string[] = [];
  let out = html;
  const stripped = out.replace(/<script[^>]*\bsrc\s*=\s*["'][^"']*motion[^"']*["'][^>]*>\s*<\/script>/gi, "");
  if (stripped !== out) {
    out = stripped;
    fixed.push("removed a duplicate Motion SDK <script src>");
  }
  if (!/<!doctype/i.test(out)) {
    out = "<!doctype html>\n" + out;
    fixed.push("added <!doctype html>");
  }
  if (!/<meta[^>]+charset/i.test(out)) {
    out = out.replace(/<head([^>]*)>/i, '<head$1><meta charset="utf-8">');
    if (!/<meta[^>]+charset/i.test(out)) out = out.replace(/<html([^>]*)>/i, '<html$1><head><meta charset="utf-8"></head>');
    fixed.push("added the utf-8 charset");
  }
  return { html: out, fixed };
}

export interface ClipConfig {
  width: number;
  height: number;
  duration?: number;
  props?: Record<string, unknown>;
  style?: unknown;
  camera: boolean;
  /** When the camera slot fades in and out, in seconds into the clip (see lib/camera.ts `cameraFades`). */
  cameraFade?: { from?: number; dur?: number; inAt?: number; inDur?: number } | null;
  /** Smooth transition: the slot starts the clip where the previous clip left it and glides into its own place (see lib/camera.ts `cameraGlides`). */
  cameraGlide?: { from: SlotState; dur: number } | null;
}

const safeScript = (s: string) => s.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
const safeJson = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

/** Inserts the config and the SDK in front of the clip's own scripts. */
export function buildClipDocument(html: string, config: ClipConfig, sdkJs: string): string {
  const inject = `<script>window.__MOTION_CONFIG__=${safeJson(config)};</script><script>${safeScript(sdkJs)}</script>`;
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head([^>]*)>/i, (m) => `${m}${inject}`);
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html([^>]*)>/i, (m) => `${m}<head>${inject}</head>`);
  return `<!doctype html><html><head><meta charset="utf-8">${inject}</head><body>${html}</body></html>`;
}

export interface CameraKey {
  p: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Checks the values a clip reported once it was loaded in the sandbox. */
export function checkReady(
  info: { duration: number; props: unknown; camera: CameraKey[] | null; width: number; height: number },
  want: { camera: boolean; /** w / h every camera keyframe must have (the camera settings' proportion). */ ratio?: number },
): string[] {
  const errors: string[] = [];
  if (!(info.duration > 0.5 && info.duration <= 300)) errors.push(`duration ${info.duration} is out of range (0.5 to 300 seconds).`);
  if (!info.props || typeof info.props !== "object" || Array.isArray(info.props) || Object.keys(info.props as object).length === 0) {
    errors.push("`props` is empty: put every text, number, data array and color in props.");
  }
  if (want.camera) {
    if (!info.camera || info.camera.length === 0) {
      errors.push("CAMERA is ON but the scene has no `camera` keyframes.");
    } else {
      for (const k of info.camera) {
        if (!(k.w > 0 && k.h > 0) || k.x < 0 || k.y < 0 || k.x + k.w > info.width + 1 || k.y + k.h > info.height + 1) {
          errors.push(`camera keyframe at p=${k.p} lies outside the ${info.width}x${info.height} canvas.`);
          break;
        }
      }
      if (want.ratio && want.ratio > 0) {
        const bad = info.camera.find((k) => k.w > 0 && k.h > 0 && Math.abs(k.w / k.h - want.ratio!) > want.ratio! * 0.03);
        if (bad) {
          errors.push(`camera keyframe at p=${bad.p} is ${Math.round(bad.w)}x${Math.round(bad.h)}, but the camera slot must keep the proportion ${Math.round(want.ratio * 1000) / 1000}:1 (w / h) at every size: change its width or height so that w = h * ${Math.round(want.ratio * 1000) / 1000}.`);
        }
      }
    }
  }
  return errors;
}
