export type Aspect = "16:9" | "1:1" | "9:16";

export const CANVAS: Record<Aspect, { w: number; h: number; label: string }> = {
  "16:9": { w: 1920, h: 1080, label: "Horizontal 16:9 (YouTube)" },
  "1:1": { w: 1080, h: 1080, label: "Square 1:1 (Instagram)" },
  "9:16": { w: 1080, h: 1920, label: "Vertical 9:16 (Reels / TikTok)" },
};

/** declarative: a request is turned into an animation script first; auto: the presenter's speech; manual: an exact figure. */
export type PromptMode = "declarative" | "auto" | "manual";

export const MODE_LABEL: Record<PromptMode, string> = {
  declarative: "Declarative",
  auto: "Auto (speech)",
  manual: "Manual (figure)",
};

/** One visual in a clip, as reported by the Motion SDK (see motion-sdk/src/components.ts). */
export interface ComponentInfo {
  id: string;
  type: string;
  name: string;
  text: string;
  from?: string;
  to?: string;
  rect: { x: number; y: number; w: number; h: number } | null;
  dx: number;
  dy: number;
  /** Size multiplier (1 = as authored) and minimum distance from the canvas edges in px. */
  scale: number;
  margin: number;
  movable: boolean;
  /** Groups (`type: "group"`) and figures (`custom` elements with parts): ids of the members / parts. */
  members?: string[];
  /** Members and parts: id of the group or figure they belong to. */
  group?: string;
  /** A custom element nobody named in the clip's code (found automatically). */
  auto?: boolean;
  /** Parts only: the scale of the figure they sit in. Their offsets are local to it, so a drag is divided by this. */
  parentScale?: number;
  /** Parts only: no edge margin, offsets local to the figure. */
  local?: boolean;
}

export type LayoutOffsets = Record<string, { dx: number; dy: number; scale?: number; margin?: number }>;

export type ClipStatus = "idle" | "queued" | "running" | "validating" | "retrying" | "ready" | "failed" | "cancelled";

export interface VersionRef {
  id: string;
  /** Folder under history/, e.g. "0003-20261223-1955". */
  batch: string;
  createdAt: number;
  note: string;
}

export interface Clip {
  id: string;
  name: string;
  promptMode: PromptMode;
  /** What the user typed: speech (auto) or a figure description (manual). */
  prompt: string;
  /** Visual idea suggested by the Plan (auto), or the animation script written by the director (declarative). */
  idea?: string;
  durationSec: number;
  autoDuration: boolean;
  /** Per-clip camera switch. Only meaningful while the project camera is on. */
  cameraOn: boolean;
  /** Camera state the current version was generated for (to offer a re-layout). */
  layoutCamera: boolean;
  versions: VersionRef[];
  /** Index into versions; -1 = nothing generated yet. */
  current: number;
  /** Editable content of the current version, possibly edited by the user. */
  props: Record<string, unknown> | null;
  // Transient (never persisted):
  status: ClipStatus;
  error?: string;
  jobId?: string;
}

export interface Project {
  id: string;
  name: string;
  aspect: Aspect;
  fps: 30 | 60;
  styleId: string;
  cameraEnabled: boolean;
  /** Relative path inside the project, e.g. "assets/camera.mp4". */
  cameraVideo: string | null;
  connectorId: string | null;
  model: string | null;
  nextBatch: number;
  clips: Clip[];
}

export interface StyleTemplate {
  id: string;
  name: string;
  global: {
    palette: Record<string, string>;
    series?: string[];
    radius: Record<string, number>;
    font: { heading: string; body: string; mono?: string };
    stroke?: { thin: number; normal: number; thick: number };
  };
  visuals?: Record<string, Record<string, string | number | boolean>>;
}

export interface ConnectorInfo {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  homepage: string | null;
  license: string | null;
  env: string[];
  dir: string;
  entry: string;
  hash: string;
  status: "enabled" | "new" | "changed" | "invalid";
  error: string | null;
}

export interface ModelInfo {
  id: string;
  label: string;
}

export interface AppSettings {
  maxParallel: number;
  dailyBudget: number | null;
  envNames: string[];
  /** Folder exported videos go to; null = each project's own renders folder. */
  exportDir: string | null;
  paths: { connectors: string; projects: string };
  version: string;
  dev: boolean;
}

/** Protocol events forwarded from the Rust backend. */
export type ConnectorEvent =
  | { type: "progress"; id: string; stage: string; message: string; fraction?: number }
  | { type: "delta"; id: string; text: string }
  | { type: "usage"; id: string; input_tokens: number; output_tokens: number }
  | { type: "result"; id: string; text: string }
  | { type: "error"; id: string; kind: "rate_limited" | "auth" | "invalid_request" | "cancelled" | "internal"; message: string; retry_after_sec?: number | null };

export type JobEnvelope =
  | { kind: "started" }
  | { kind: "event"; event: ConnectorEvent }
  | { kind: "log"; id: string; text: string };

export type JobKind = "generate" | "revise" | "plan";
export type JobStatus = "queued" | "running" | "validating" | "retrying" | "done" | "failed" | "cancelled" | "paused";

export interface Job {
  id: string;
  kind: JobKind;
  clipId?: string;
  title: string;
  connectorId: string;
  model: string | null;
  status: JobStatus;
  message: string;
  attempt: number;
  startedAt: number | null;
  endedAt: number | null;
  createdAt: number;
  log: string;
  error?: string;
}
