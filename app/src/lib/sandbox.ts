//! Loads a clip in an isolated iframe served over the sandboxed `clip://` protocol and talks to
//! the Motion SDK inside it through postMessage.

import { buildClipDocument, checkReady, type CameraKey, type ClipConfig } from "./clip";
import type { ValidationOutcome } from "./pipeline";
import { api, clipUrl } from "./tauri";
import type { SlotState } from "./types";

export interface SdkMessage {
  source: "motion";
  type: "ready" | "frame" | "error" | "hash" | "components" | "picked" | "nudged" | "edges";
  [k: string]: unknown;
}

export interface ClipFrameHandle {
  iframe: HTMLIFrameElement;
  post(msg: Record<string, unknown>): void;
  on(cb: (m: SdkMessage) => void): () => void;
  dispose(): void;
}

/** Creates the sandboxed iframe (attribute `sandbox="allow-scripts"`, no same-origin). */
export function createClipFrame(url: string, W: number, H: number, css: string): ClipFrameHandle {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", "allow-scripts");
  iframe.setAttribute("referrerpolicy", "no-referrer");
  iframe.setAttribute("allow", "");
  iframe.style.cssText = `width:${W}px;height:${H}px;border:0;${css}`;
  const listeners = new Set<(m: SdkMessage) => void>();
  const handler = (ev: MessageEvent) => {
    if (ev.source !== iframe.contentWindow) return;
    const d = ev.data as SdkMessage;
    if (d && d.source === "motion") listeners.forEach((l) => l(d));
  };
  window.addEventListener("message", handler);
  iframe.src = url;
  return {
    iframe,
    post: (msg) => iframe.contentWindow?.postMessage({ target: "motion", ...msg }, "*"),
    on(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    dispose() {
      window.removeEventListener("message", handler);
      listeners.clear();
      iframe.remove();
    },
  };
}

export async function registerDocument(html: string, config: ClipConfig, sdk: string): Promise<string> {
  const id = await api.clipRegister(buildClipDocument(html, config, sdk));
  return clipUrl(id);
}

/**
 * Loads a clip in a hidden sandbox just to ask where its camera slot is at its start and at its end (the user's move
 * and size included): what the next clip's smooth transition glides from. Null when it never says (no slot, an error).
 */
export async function measureEdges(
  html: string,
  opts: { sdk: string; style: unknown; W: number; H: number; duration: number; props?: Record<string, unknown> },
): Promise<{ start: SlotState; end: SlotState } | null> {
  const config: ClipConfig = { width: opts.W, height: opts.H, camera: true, style: opts.style, duration: opts.duration, props: opts.props };
  const url = await registerDocument(html, config, opts.sdk);
  const frame = createClipFrame(url, opts.W, opts.H, "position:fixed;left:-30000px;top:0;visibility:hidden;pointer-events:none;");
  try {
    return await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 10_000);
      frame.on((m) => {
        if (m.type === "error") {
          clearTimeout(timer);
          resolve(null);
        } else if (m.type === "edges") {
          clearTimeout(timer);
          resolve((m.edges as { start: SlotState; end: SlotState } | null) ?? null);
        }
      });
      document.body.appendChild(frame.iframe);
    });
  } finally {
    frame.dispose();
  }
}

interface ReadyInfo {
  duration: number;
  props: Record<string, unknown>;
  camera: CameraKey[] | null;
  width: number;
  height: number;
}

/**
 * Runs the clip in a hidden sandbox and checks it: it loads, reports a duration, props and (if
 * needed) camera keyframes, renders frames across its duration without errors, and renders the
 * same DOM for the same time (determinism).
 */
export async function validateInSandbox(
  html: string,
  opts: { sdk: string; style: unknown; W: number; H: number; camera: boolean; /** w / h the camera slot must keep. */ cameraRatio?: number; duration: number | null },
): Promise<ValidationOutcome> {
  const config: ClipConfig = { width: opts.W, height: opts.H, camera: opts.camera, style: opts.style };
  if (opts.duration != null) config.duration = opts.duration;
  const url = await registerDocument(html, config, opts.sdk);
  const frame = createClipFrame(url, opts.W, opts.H, "position:fixed;left:-30000px;top:0;visibility:hidden;pointer-events:none;");
  const errors: string[] = [];
  const inbox: SdkMessage[] = [];
  let wake: (() => void) | null = null;
  frame.on((m) => {
    if (m.type === "error") {
      const msg = String(m.message);
      if (!errors.includes(msg)) errors.push(`Runtime error: ${msg}`);
    }
    inbox.push(m);
    wake?.();
  });
  document.body.appendChild(frame.iframe);

  const next = async (pred: (m: SdkMessage) => boolean, ms: number): Promise<SdkMessage | null> => {
    const deadline = Date.now() + ms;
    for (;;) {
      const i = inbox.findIndex(pred);
      if (i >= 0) return inbox.splice(i, 1)[0];
      const left = deadline - Date.now();
      if (left <= 0) return null;
      await new Promise<void>((res) => {
        const t = setTimeout(res, left);
        wake = () => {
          clearTimeout(t);
          res();
        };
      });
      wake = null;
    }
  };

  try {
    // A setup failure posts `error` and never `ready`, so an early error ends validation now.
    const ready = await next((m) => m.type === "ready" || m.type === "error", 10_000);
    if (!ready || ready.type === "error") {
      if (errors.length === 0) errors.push("The clip never finished loading (no `ready` within 10 s). Check for exceptions in setup/render.");
      return { errors };
    }
    const info = ready as unknown as ReadyInfo & SdkMessage;
    errors.push(...checkReady(info, { camera: opts.camera, ratio: opts.cameraRatio }));
    if (errors.length) return { errors };

    const d = info.duration;
    for (const f of [0, 0.25, 0.5, 0.75, 1]) {
      const t = d * f;
      frame.post({ type: "seek", t });
      const got = await next((m) => m.type === "frame" && Math.abs(Number(m.t) - t) < 1e-6, 3_000);
      if (!got) {
        if (errors.length === 0) errors.push(`No frame was produced when seeking to ${t.toFixed(2)} s.`);
        return { errors };
      }
    }
    if (errors.length) return { errors };

    const hashAt = async (t: number, id: number): Promise<string | null> => {
      frame.post({ type: "seek", t });
      await next((m) => m.type === "frame" && Math.abs(Number(m.t) - t) < 1e-6, 3_000);
      frame.post({ type: "hash", id });
      const h = await next((m) => m.type === "hash" && m.id === id, 3_000);
      return h ? String(h.hash) : null;
    };
    const a = await hashAt(d * 0.5, 1);
    await hashAt(d * 0.1, 2);
    const b = await hashAt(d * 0.5, 3);
    if (a && b && a !== b) {
      errors.push("Rendering the same time twice gave different results: render must be a pure function of ctx (no randomness, no accumulated state).");
      return { errors };
    }
    return { errors, info: { duration: info.duration, props: info.props, camera: info.camera } };
  } finally {
    frame.dispose();
  }
}
