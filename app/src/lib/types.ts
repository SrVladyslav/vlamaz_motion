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
  /** The editable text as authored (`*stars*` kept) or the user's override; only when `caps` has "text". */
  content?: string;
  /** Which `_style` fields this component supports (empty for groups). Absent from older clips' reports. */
  caps?: StyleKey[];
  /** The user's current `_style` overrides for it. */
  style?: StyleOverride;
}

export type StyleKey = "text" | "color" | "bg" | "borderColor" | "borderWidth" | "radius" | "fontSize" | "weight" | "align" | "padX" | "padY" | "w" | "h" | "opacity" | "animate";

/** Per-component look overrides, stored in `props._style[componentId]`. Only the fields the user changed. */
export type StyleOverride = Partial<{
  text: string;
  color: string;
  bg: string;
  borderColor: string;
  borderWidth: number;
  radius: number;
  fontSize: number;
  weight: number;
  align: "left" | "center" | "right";
  padX: number;
  padY: number;
  w: number;
  h: number;
  opacity: number;
  /** false = no reveal animation. Absent = as the clip's script sets it. */
  animate: boolean;
}>;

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
  /** A camera video that starts at this clip. It runs on into the next clips until another take starts (see lib/camera.ts). */
  cameraTake?: CameraTake | null;
  /** More videos that follow `cameraTake` back to back (each starts where the one before it ends). Only used with a `cameraTake`. */
  cameraThen?: CameraTake[];
  /** The camera slot fades out when the last video of this clip's chain ends (instead of staying an empty frame). */
  cameraFade?: boolean;
  /**
   * Smooth transition: seconds the camera slot takes to glide into this clip from where the previous clip leaves it
   * (undefined = a plain cut). See lib/camera.ts `cameraGlides`.
   */
  cameraGlide?: number;
  /** Where the slot is at the start and at the end of the current version, as the clip reported it (what the next clip glides from). */
  cameraEdges?: CameraEdges;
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

/** The camera slot at one moment, in the clip's canvas pixels (the SDK's `SlotState`). */
export interface SlotState {
  rect: { x: number; y: number; w: number; h: number };
  look: { radius: number; borderWidth: number; borderColor: string; opacity: number };
}

/** The slot at the start and the end of one version of a clip. `versionId` ties it to the version it was measured from. */
export interface CameraEdges {
  versionId: string;
  start: SlotState;
  end: SlotState;
}

export type LibraryKind = "camera" | "effect" | "video";

/** One uploaded file of the project's "My elements" library. The file lives in the project folder. */
export interface LibraryItem {
  id: string;
  kind: LibraryKind;
  name: string;
  /** Relative path inside the project, e.g. "assets/library/camera/intro.mp4". */
  file: string;
  /** Seconds. 0 = not measured yet (an older project): treated as unlimited until it is read. */
  durationSec: number;
  /** Pixels, for videos only (0 = unknown). */
  width?: number;
  height?: number;
  /** Effects only: when to use the sound (so it can be added to animations automatically one day). */
  usage?: string;
  /** Effects only: what the sound does. */
  effect?: string;
}

/**
 * A library video placed on a clip's camera lane, framed and trimmed.
 * The crop is "Instagram style": the video fills the camera slot, `zoom` >= 1 enlarges it, and (`cx`, `cy`)
 * (0..1, in the video's own coordinates) is the point that stays at the centre of the slot where the zoom allows.
 */
export interface CameraTake {
  itemId: string;
  /** Seconds into the source video where it starts and ends (the trim). `outSec` 0 = until the video ends. */
  inSec: number;
  outSec: number;
  zoom: number;
  cx: number;
  cy: number;
}

export interface Project {
  id: string;
  name: string;
  aspect: Aspect;
  fps: 30 | 60;
  styleId: string;
  cameraEnabled: boolean;
  /** Older projects: the one camera video of the whole timeline. Moved into `library` and a take on the first clip when the project is opened. */
  cameraVideo?: string | null;
  library: LibraryItem[];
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
  /**
   * The camera slot (the presenter video's frame), per canvas format: `16_9`, `square` and `9_16`. A flat
   * `{ radius, borderColor, borderWidth }` (older templates) applies to every format. Anything left out falls back to
   * radius.xl, the accent color, the normal stroke and the app's default size for that format.
   */
  camera?: CameraSection;
}

/** The camera settings of one canvas format. `width` x `height` is the default size on the canvas, `proportion` ("w:h") is kept by every size. */
export interface CameraFormatSettings {
  radius: number;
  borderColor: string;
  borderWidth: number;
  width: number;
  height: number;
  proportion: string;
}

export type CameraFormat = "16_9" | "square" | "9_16";

/** What a style template may say about the camera: per format, or one flat look for all. */
export type CameraSection = Partial<CameraFormatSettings> & Partial<Record<CameraFormat, Partial<CameraFormatSettings>>>;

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
  paths: { connectors: string; projects: string; audioModels: string };
  /** The speech engine (whisper-cli) is available in this build, so dictation can work. */
  audioEngine: boolean;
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

/** One speech model of the dictation catalog, as the backend reports it. */
export interface AudioModel {
  id: string;
  label: string;
  file: string;
  sizeBytes: number;
  downloaded: boolean;
  selected: boolean;
  isDefault: boolean;
  /** False = English only. */
  multilingual: boolean;
}

export interface AudioStatus {
  engine: boolean;
  dir: string;
  models: AudioModel[];
  downloading: string[];
}

export interface AudioDownloadEvent {
  id: string;
  state: "progress" | "done" | "error" | "cancelled";
  done: number;
  total: number;
  error: string | null;
}
