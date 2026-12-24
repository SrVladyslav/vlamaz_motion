import { clamp01, ease, lerp, resolveEase, seg, stagger, type EaseFn, type EaseName } from "./ease";
import { applyTheme, getStyle, type StyleTemplate } from "./theme";
import { BASE_CSS } from "./css";
import { cameraLook, cameraPlaced, finalizeComponents, placeCameraRect, reapplyLayout, registerCamera, setCameraBase, focusRects, getFocus, listComponents, nudge, pickAt, resetComponents, setFocus, currentLayout } from "./components";
import { glideAt, glideProgress, lerpRect, toGlide, type CameraGlide, type SlotEdges, type SlotState } from "./glide";

export interface CameraKey {
  /** Progress 0..1 through the clip (so the keyframes stretch with the duration). */
  p: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CameraRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Injected by the host before the SDK loads. */
export interface MotionConfig {
  width: number;
  height: number;
  /** Seconds. Overrides the scene's own duration (this is how stretching works). */
  duration?: number;
  /** Full props, overriding the scene's defaults. */
  props?: Record<string, unknown>;
  style?: StyleTemplate;
  /** False = the clip has no camera slot. */
  camera: boolean;
  /** The camera slot fades in and out at these times in the clip; the host may change it with a `cameraFade` message. */
  cameraFade?: CameraFade | null;
  /** Smooth transition: the slot starts this clip where the previous clip left it and glides into its own place. The host may change it with a `cameraGlide` message. */
  cameraGlide?: CameraGlide | null;
}

/**
 * When the camera slot fades, in seconds from the clip's start. Out: from `from`, taking `dur` seconds (`from` may be
 * negative: the fade began in an earlier clip). In: from `inAt`, taking `inDur` seconds. Either half may be left out.
 */
export interface CameraFade {
  from?: number;
  dur?: number;
  inAt?: number;
  inDur?: number;
}

const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

const toFade = (v: unknown): CameraFade | null => {
  const o = v as CameraFade | null;
  if (!o || typeof o !== "object") return null;
  const out: CameraFade = {};
  if (fin(o.from) && fin(o.dur)) {
    out.from = o.from;
    out.dur = Math.max(0.01, o.dur);
  }
  if (fin(o.inAt) && fin(o.inDur)) {
    out.inAt = o.inAt;
    out.inDur = Math.max(0.01, o.inDur);
  }
  return out.dur !== undefined || out.inDur !== undefined ? out : null;
};

/** The slot's fade factor at `t` (0 = gone, 1 = whole): the in and the out multiply. */
export function fadeFactor(f: CameraFade | null, t: number): number {
  if (!f) return 1;
  let k = 1;
  if (f.dur !== undefined) k *= clamp01(1 - (t - f.from!) / f.dur);
  if (f.inDur !== undefined) k *= clamp01((t - f.inAt!) / f.inDur);
  return k;
}

export interface Ctx<P = any> {
  root: HTMLElement;
  /** Canvas size in px. The root is exactly this large. */
  W: number;
  H: number;
  /** Time in seconds and progress 0..1. */
  t: number;
  p: number;
  duration: number;
  props: P;
  /** True when this clip has a camera slot. */
  hasCamera: boolean;
  /** Eased progress of the window [a,b] inside p. */
  seg(a: number, b: number, e?: EaseName | EaseFn): number;
  /** Staggered progress of item i of n inside reveal k. */
  stagger(k: number, i: number, n: number, overlap?: number, e?: EaseName | EaseFn): number;
  /** The camera rectangle now (null when there is no camera slot). */
  camera: CameraRect | null;
}

export interface SceneDef<P = any, S = any> {
  /** Default duration in seconds. The host may override it. */
  duration: number;
  /** All editable content: text, numbers, data, sizes, colors. */
  props: P;
  /** Camera slot keyframes. Ignored when the clip has no camera. */
  camera?: CameraKey[];
  /** Build the DOM once. Whatever it returns is passed to render as `state`. */
  setup?(ctx: Ctx<P>): S;
  /** Draw the state for ctx.t / ctx.p. Must be a pure function of time. */
  render(ctx: Ctx<P>, state: S): void;
}

declare global {
  interface Window {
    __MOTION_CONFIG__?: MotionConfig;
    __motion?: MotionHandle;
  }
}

export interface MotionHandle {
  ready: boolean;
  duration: number;
  props: unknown;
  errors: string[];
  seek(t: number): void;
  cameraAt(t: number): CameraRect | null;
  setProps(props: Record<string, unknown>): void;
  setDuration(d: number): void;
  components(): ReturnType<typeof listComponents>;
}

/** What the host draws around the selection: one box per focused item (`focus` is the first, kept for older hosts). */
const focusInfo = () => {
  const focuses = focusRects();
  return { focus: focuses[0] ?? null, focuses };
};
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

function post(msg: Record<string, unknown>) {
  try {
    window.parent?.postMessage({ source: "motion", ...msg }, "*");
  } catch {
    /* no parent */
  }
}

export function cameraAt(keys: CameraKey[] | undefined, p: number): CameraRect | null {
  if (!keys || keys.length === 0) return null;
  const sorted = [...keys].sort((a, b) => a.p - b.p);
  if (p <= sorted[0].p) return { x: sorted[0].x, y: sorted[0].y, w: sorted[0].w, h: sorted[0].h };
  const last = sorted[sorted.length - 1];
  if (p >= last.p) return { x: last.x, y: last.y, w: last.w, h: last.h };
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (p >= a.p && p <= b.p) {
      const k = ease.inOut(clamp01((p - a.p) / Math.max(1e-9, b.p - a.p)));
      return { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), w: lerp(a.w, b.w, k), h: lerp(a.h, b.h, k) };
    }
  }
  return null;
}

/** FNV-1a. Used by the validator to check that the same time always renders the same DOM. */
function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

let installed = false;

function install() {
  if (installed) return;
  installed = true;
  window.addEventListener("error", (e) => {
    const msg = `${e.message} (${e.filename?.split("/").pop() ?? "clip"}:${e.lineno})`;
    window.__motion?.errors.push(msg);
    post({ type: "error", message: msg });
  });
  window.addEventListener("unhandledrejection", (e) => {
    const msg = `unhandled rejection: ${String((e as PromiseRejectionEvent).reason)}`;
    window.__motion?.errors.push(msg);
    post({ type: "error", message: msg });
  });
}

/** Register the clip. Call exactly once. */
export function scene<P extends Record<string, unknown>, S>(def: SceneDef<P, S>): void {
  install();
  const cfg: MotionConfig = window.__MOTION_CONFIG__ ?? { width: 1920, height: 1080, camera: true };
  const W = cfg.width;
  const H = cfg.height;
  const hasCamera = cfg.camera && !!def.camera && def.camera.length > 0;

  document.documentElement.style.cssText = "margin:0;background:#000;";
  document.body.style.cssText = "margin:0;overflow:hidden;";
  if (!document.getElementById("mo-base-css")) {
    const css = document.createElement("style");
    css.id = "mo-base-css";
    css.textContent = BASE_CSS;
    document.head.appendChild(css);
  }

  let root = document.getElementById("mo-root") as HTMLElement | null;
  if (!root) {
    root = document.createElement("div");
    root.id = "mo-root";
    document.body.appendChild(root);
  }
  root.style.cssText = `position:relative;width:${W}px;height:${H}px;overflow:hidden;`;
  applyTheme(cfg.style, root);

  let duration = cfg.duration && cfg.duration > 0 ? cfg.duration : def.duration;
  let props = { ...def.props, ...(cfg.props ?? {}) } as P;
  let state: S | undefined;
  let lastT = 0;
  let cameraEl: HTMLElement | null = null;
  let camFade = toFade(cfg.cameraFade);
  let camGlide = toGlide(cfg.cameraGlide);
  /** The slot as the clip and the user place it at `lastT`, before any glide or fade (what the next clip glides from). */
  let restState: SlotState | null = null;
  /** The slot while it glides in (null once it has arrived, or when there is no glide). */
  let glided: SlotState | null = null;

  const r2 = (n: number) => Math.round(n * 100) / 100;

  /** After the layout: remembers the slot's own state and, during the glide, draws it between the previous clip's state and its own. */
  const applyCameraGlide = () => {
    glided = null;
    if (!cameraEl) return;
    const rect = cameraPlaced();
    const look = cameraLook();
    if (!rect || !look) return;
    restState = { rect, look };
    if (!camGlide || lastT >= camGlide.dur) return;
    const s = glideAt(camGlide, restState, lastT);
    glided = { rect: { x: r2(s.rect.x), y: r2(s.rect.y), w: r2(s.rect.w), h: r2(s.rect.h) }, look: s.look };
    const st = cameraEl.style;
    st.left = `${glided.rect.x}px`;
    st.top = `${glided.rect.y}px`;
    st.width = `${glided.rect.w}px`;
    st.height = `${glided.rect.h}px`;
    st.borderRadius = `${Math.round(s.look.radius * 100) / 100}px`;
    st.borderWidth = `${Math.round(s.look.borderWidth * 100) / 100}px`;
    st.borderColor = s.look.borderColor;
    st.opacity = String(Math.round(s.look.opacity * 1000) / 1000);
  };

  /** Where the slot is drawn now (the glide included). */
  const shownCamera = (): CameraRect | null => glided?.rect ?? cameraPlaced();

  /** After the layout: the slot fades in and out when the host said so (the video drawn over it copies the opacity). */
  const applyCameraFade = () => {
    if (!cameraEl || !camFade) return;
    const k = fadeFactor(camFade, lastT);
    if (k >= 1) return;
    cameraEl.style.opacity = String(Math.round((Number(getComputedStyle(cameraEl).opacity) || 0) * k * 1000) / 1000);
  };

  const makeCtx = (t: number): Ctx<P> => {
    const p = duration > 0 ? clamp01(t / duration) : 0;
    return {
      root: root!,
      W,
      H,
      t,
      p,
      duration,
      props,
      hasCamera,
      seg: (a, b, e) => seg(p, a, b, e),
      stagger: (k, i, n, o, e) => stagger(k, i, n, o, e),
      camera: hasCamera ? cameraAt(def.camera, p) : null,
    };
  };

  const build = () => {
    root!.innerHTML = "";
    cameraEl = null;
    resetComponents(root!, (props as Record<string, unknown>)._layout, W, H, (props as Record<string, unknown>)._groups, (props as Record<string, unknown>)._style, (props as Record<string, unknown>)._order);
    if (hasCamera) {
      cameraEl = document.createElement("div");
      cameraEl.className = "mo-camera";
      root!.appendChild(cameraEl);
      // the camera slot is the first component (id "camera"): the user can move, resize and restyle it
      registerCamera(cameraEl, cameraAt(def.camera, duration > 0 ? clamp01(lastT / duration) : 0)!);
    }
    state = def.setup ? def.setup(makeCtx(lastT)) : (undefined as S);
    finalizeComponents();
    setFocus(getFocus());
    post({ type: "components", list: listComponents() });
  };

  const seek = (t: number) => {
    lastT = Math.max(0, Math.min(t, duration));
    const ctx = makeCtx(lastT);
    if (cameraEl && ctx.camera) {
      // the authored box; `reapplyLayout` below moves it to where the user put it
      const r = ctx.camera;
      cameraEl.style.cssText = `position:absolute;left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;`;
      setCameraBase(r);
    }
    def.render(ctx, state as S);
    reapplyLayout();
    applyCameraGlide();
    applyCameraFade();
    post({ type: "frame", t: lastT, camera: cameraEl ? shownCamera() ?? ctx.camera : null, cameraLook: cameraEl ? cameraLook() : null, ...focusInfo() });
  };

  /** The slot's place at `t`: the glide included, unless `own` asks for the clip's own place (what a neighbour glides from). */
  const placedCamera = (t: number, own = false): CameraRect | null => {
    const r = cameraAt(def.camera, duration > 0 ? clamp01(t / duration) : 0);
    if (!r) return null;
    const placed = placeCameraRect(r);
    if (own || !camGlide || t >= camGlide.dur) return placed;
    return lerpRect(camGlide.from.rect, placed, glideProgress(camGlide, t));
  };

  /** The slot at the start and at the end of the clip, for the host to hand to the neighbours (their glide starts from the end). */
  const slotEdges = (): SlotEdges | null => {
    if (!hasCamera || !restState) return null;
    const a = placedCamera(0, true);
    const b = placedCamera(duration, true);
    if (!a || !b) return null;
    return { start: { rect: { x: r2(a.x), y: r2(a.y), w: r2(a.w), h: r2(a.h) }, look: restState.look }, end: { rect: { x: r2(b.x), y: r2(b.y), w: r2(b.w), h: r2(b.h) }, look: restState.look } };
  };
  const postEdges = () => {
    if (hasCamera) post({ type: "edges", edges: slotEdges() });
  };

  const handle: MotionHandle = {
    ready: false,
    duration,
    props,
    errors: window.__motion?.errors ?? [],
    seek,
    components: () => listComponents(),
    // where the camera slot is (the user's move and size included): the export draws the video there
    cameraAt: (t) => (hasCamera ? placedCamera(t) : null),
    setProps(next) {
      props = { ...def.props, ...next } as P;
      handle.props = props;
      build();
      seek(lastT);
      postEdges();
    },
    setDuration(d) {
      if (d > 0) {
        duration = d;
        handle.duration = d;
        seek(Math.min(lastT, d));
        postEdges();
      }
    },
  };
  window.__motion = handle;

  const start = () => {
    try {
      build();
      seek(0);
      handle.ready = true;
      post({
        type: "ready",
        duration,
        props,
        camera: hasCamera ? def.camera : null,
        width: W,
        height: H,
      });
      postEdges();
    } catch (e) {
      const msg = `setup failed: ${(e as Error)?.message ?? String(e)}`;
      handle.errors.push(msg);
      post({ type: "error", message: msg });
    }
  };

  window.addEventListener("message", (ev) => {
    const m = ev.data;
    if (!m || m.target !== "motion") return;
    try {
      if (m.type === "seek") seek(Number(m.t) || 0);
      else if (m.type === "props") handle.setProps(m.props ?? {});
      else if (m.type === "duration") handle.setDuration(Number(m.duration));
      else if (m.type === "cameraFade") {
        camFade = toFade(m.fade);
        seek(lastT);
      } else if (m.type === "cameraGlide") {
        camGlide = toGlide(m.glide);
        seek(lastT);
      }
      else if (m.type === "hash") post({ type: "hash", id: m.id, hash: fnv(root!.innerHTML) });
      else if (m.type === "focus") {
        setFocus(Array.isArray(m.ids) ? m.ids.filter((x: unknown): x is string => typeof x === "string") : typeof m.id === "string" ? m.id : null);
        post({ type: "frame", t: lastT, camera: hasCamera ? placedCamera(lastT) : null, cameraLook: cameraEl ? cameraLook() : null, ...focusInfo() });
      } else if (m.type === "components") post({ type: "components", list: listComponents() });
      else if (m.type === "pick") post({ type: "picked", reqId: m.reqId, id: pickAt(Number(m.x) || 0, Number(m.y) || 0) });
      else if (m.type === "nudge") {
        if (nudge(String(m.id), { dx: num(m.dx), dy: num(m.dy), scale: num(m.scale), margin: num(m.margin) })) {
          // while the slot glides in, draw it again (a full seek, so the glide does not pile on the new placement)
          if (camGlide && lastT < camGlide.dur) seek(lastT);
          else applyCameraGlide();
          // the slot may be what moved: the host draws the video from this box
          post({ type: "nudged", id: m.id, layout: currentLayout(), camera: cameraEl ? shownCamera() : null, cameraLook: cameraEl ? cameraLook() : null, ...focusInfo() });
          postEdges();
        }
      }
    } catch (e) {
      post({ type: "error", message: String((e as Error)?.message ?? e) });
    }
  });

  // Fonts are embedded, but wait for them so the first frame is correct.
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
  if (fonts?.ready) fonts.ready.then(start, start);
  else start();
}

export { resolveEase, getStyle };
