import { clipStarts, totalDuration } from "./timeline";
import type { CameraTake, Clip, LibraryItem, SlotState } from "./types";

/**
 * Camera videos on the timeline.
 *
 * A clip may carry a `cameraTake`: a library video with its crop and trim. The video starts with that clip and, when
 * it is longer than the clip, runs on into the following clips until it ends or until a clip that has a take of its own
 * starts. More videos may follow it back to back (`cameraThen`): each starts where the one before it ends, which may
 * be in the middle of a clip. Nothing is stored for the clips the videos run through: the runs are worked out from
 * the clips, so moving, deleting or stretching clips needs no bookkeeping. Pure functions, no UI: shared by the
 * preview, the timeline and the export.
 */

/** A take that is playing on the timeline from `tlStart` for `length` seconds. */
export interface CameraRun {
  ownerClipId: string;
  ownerIndex: number;
  /** 0 = the owner's `cameraTake`, 1.. = the videos that follow it. */
  part: number;
  take: CameraTake;
  item: LibraryItem;
  /** Timeline time the video starts at. */
  tlStart: number;
  /** Seconds of video that play on the timeline (the trim, cut by the next take and by the end of the timeline). */
  length: number;
  /** The last video of its chain: after it the slot is empty (or fades out, see `fadeOut`). */
  last: boolean;
  /** The owner asked for the slot to fade out when the chain ends. */
  fadeOut: boolean;
}

/** What one clip shows of a run: where in the source video it starts and how long it plays inside the clip. */
export interface ClipCamera {
  run: CameraRun;
  srcStart: number;
  length: number;
  /** Seconds after the clip's start where this video begins (0 unless an earlier video of the chain ends inside the clip). */
  offset: number;
}

/** Seconds of source video a take plays: the trim, within the video's own length (0 = not measured yet = unlimited). */
export function takeLength(take: CameraTake, item: LibraryItem): number {
  const total = item.durationSec > 0 ? item.durationSec : Infinity;
  const out = take.outSec > 0 ? Math.min(take.outSec, total) : total;
  return Math.max(0, out - Math.max(0, take.inSec));
}

const itemOf = (library: LibraryItem[], take: CameraTake | null | undefined) =>
  take ? library.find((i) => i.id === take.itemId && i.kind === "camera") : undefined;

const playable = (library: LibraryItem[], take: CameraTake | null | undefined): take is CameraTake => {
  const item = itemOf(library, take);
  return !!take && !!item && takeLength(take, item) > 0;
};

/** The videos a clip starts, in order (its own take and the ones that follow it). Empty when it has no usable take of its own. */
export function chainOf(clip: Clip, library: LibraryItem[]): CameraTake[] {
  if (!playable(library, clip.cameraTake)) return [];
  return [clip.cameraTake, ...(clip.cameraThen ?? []).filter((t) => playable(library, t))];
}

/** `clip` without the videos that come from library item `itemId` (the next video of the chain takes the place of a removed first one). */
export function withoutItem(clip: Clip, itemId: string): Clip {
  const all = [clip.cameraTake, ...(clip.cameraThen ?? [])];
  if (!all.some((t) => t?.itemId === itemId)) return clip;
  const rest = all.filter((t): t is CameraTake => !!t && t.itemId !== itemId);
  return { ...clip, cameraTake: rest[0] ?? null, cameraThen: rest.length > 1 ? rest.slice(1) : undefined, cameraFade: rest[0] ? clip.cameraFade : undefined };
}

/** Seconds a chain plays at most (the sum of its trims; Infinity when a video's length is not known yet). */
export function chainLength(takes: CameraTake[], library: LibraryItem[]): number {
  let sum = 0;
  for (const t of takes) {
    const item = itemOf(library, t);
    if (item) sum += takeLength(t, item);
  }
  return sum;
}

export function cameraRuns(clips: Clip[], library: LibraryItem[]): CameraRun[] {
  const starts = clipStarts(clips);
  const total = totalDuration(clips);
  const owners: number[] = [];
  clips.forEach((c, i) => {
    if (playable(library, c.cameraTake)) owners.push(i);
  });
  const runs: CameraRun[] = [];
  owners.forEach((i, k) => {
    const stop = k + 1 < owners.length ? starts[owners[k + 1]] : total;
    const mine: CameraRun[] = [];
    let at = starts[i];
    for (const [part, take] of chainOf(clips[i], library).entries()) {
      const item = itemOf(library, take)!;
      const whole = takeLength(take, item);
      const length = Math.max(0, Math.min(whole, stop - at));
      if (part > 0 && length <= 1e-6) break;
      mine.push({ ownerClipId: clips[i].id, ownerIndex: i, part, take, item, tlStart: at, length, last: false, fadeOut: !!clips[i].cameraFade });
      at += length;
      // cut by the next take or by the end of the timeline: nothing after it can play
      if (length < whole - 1e-6) break;
    }
    if (mine.length) mine[mine.length - 1].last = true;
    runs.push(...mine);
  });
  return runs;
}

/** Whose chain the camera popup of a clip edits. */
export interface CameraEditTarget {
  /** The clip that owns the chain: the clip itself, or the earlier clip whose videos play in it. */
  ownerIndex: number;
  /** The clip has no take of its own and shows videos of an earlier clip's chain. */
  inherited: boolean;
  /** The first video of the owner's chain that plays in the clip. */
  firstPart: number;
  /** Parts of the owner's chain that started before the clip. */
  earlierParts: Set<number>;
}

/**
 * What the camera popup of clip `index` edits. A clip that has no take of its own but shows videos that started in an
 * earlier clip edits that clip's chain (`takeOver` = the clip starts a video of its own instead, cutting the inherited one).
 */
export function cameraEditTarget(clips: Clip[], library: LibraryItem[], index: number, takeOver = false): CameraEditTarget {
  const clip = clips[index];
  const runs = cameraRuns(clips, library);
  const parts = clipCameraParts(clips, runs)[index] ?? [];
  const inherited = !takeOver && !!clip && chainOf(clip, library).length === 0 && parts.length > 0;
  if (!inherited) return { ownerIndex: index, inherited: false, firstPart: 0, earlierParts: new Set() };
  const ownerIndex = parts[0].run.ownerIndex;
  const start = clipStarts(clips)[index];
  const earlierParts = new Set(runs.filter((r) => r.ownerIndex === ownerIndex && r.tlStart < start - 0.01).map((r) => r.part));
  return { ownerIndex, inherited: true, firstPart: parts[0].run.part, earlierParts };
}

/** The run playing at timeline time `t` (the start counts, the end does not). */
export function runAt(runs: CameraRun[], t: number): CameraRun | null {
  return runs.find((r) => t >= r.tlStart - 1e-6 && t < r.tlStart + r.length - 1e-6) ?? null;
}

/** Every video each clip shows, in order (empty = no video in that clip). */
export function clipCameraParts(clips: Clip[], runs: CameraRun[]): ClipCamera[][] {
  const starts = clipStarts(clips);
  return clips.map((c, i) => {
    const a = starts[i];
    const b = a + c.durationSec;
    const parts: ClipCamera[] = [];
    for (const run of runs) {
      const from = Math.max(a, run.tlStart);
      const to = Math.min(b, run.tlStart + run.length);
      if (to - from > 0.01) parts.push({ run, srcStart: run.take.inSec + (from - run.tlStart), length: to - from, offset: from - a });
    }
    return parts;
  });
}

/** What each clip shows of the runs, first video only (null = no video in that clip). */
export function clipCameras(clips: Clip[], runs: CameraRun[]): (ClipCamera | null)[] {
  return clipCameraParts(clips, runs).map((p) => p[0] ?? null);
}

/** Seconds the slot takes to fade out when the user asked for it to fade after a video ends. */
export const FADE_SECONDS = 0.5;

/** Seconds the camera slot takes to fade in when it appears and to fade out when it goes away. */
export const CAMERA_FADE_SEC = 0.4;

/**
 * When the slot of a clip fades, in seconds from the clip's start (the SDK's `CameraFade`, which draws it, so the
 * preview and the export agree). Out: from `from` for `dur` (`from` may be negative: it began in an earlier clip).
 * In: from `inAt` for `inDur`.
 */
export interface CameraFade {
  from?: number;
  dur?: number;
  inAt?: number;
  inDur?: number;
}

/** A stretch of the timeline where the camera slot is shown. */
export interface CameraSpan {
  from: number;
  to: number;
}

/**
 * Where the slot is shown: the clips with the camera on, where a video plays. Stretches that touch are one (a video
 * running on into the next clip, or a take starting right after another, keeps the slot up: no fade there).
 */
export function cameraSpans(clips: Clip[], runs: CameraRun[]): CameraSpan[] {
  const starts = clipStarts(clips);
  const found: CameraSpan[] = [];
  clips.forEach((c, i) => {
    if (!c.cameraOn) return;
    const a = starts[i];
    const b = a + c.durationSec;
    for (const run of runs) {
      const from = Math.max(a, run.tlStart);
      const to = Math.min(b, run.tlStart + run.length);
      if (to - from > 1e-6) found.push({ from, to });
    }
  });
  found.sort((x, y) => x.from - y.from);
  const merged: CameraSpan[] = [];
  for (const s of found) {
    const last = merged[merged.length - 1];
    if (last && s.from <= last.to + 1e-6) last.to = Math.max(last.to, s.to);
    else merged.push({ ...s });
  }
  return merged;
}

/**
 * Per clip: how the camera slot fades. It fades in where it appears (the start of the timeline, or after a clip with
 * the camera off or without a video) and out where it goes away (the end of the video or of the timeline, or a clip
 * with the camera off after it). Where the user asked for a fade after the video ends, that fade-out is used instead.
 * Null = the slot stays as it is.
 */
export function cameraFades(clips: Clip[], runs: CameraRun[]): (CameraFade | null)[] {
  const starts = clipStarts(clips);
  const spans = cameraSpans(clips, runs);
  return clips.map((c, i) => {
    const a = starts[i];
    const b = a + c.durationSec;
    const fade: CameraFade = {};
    let gov: CameraRun | null = null;
    for (const r of runs) if (r.last && r.ownerIndex <= i) gov = r;
    if (gov && gov.fadeOut) {
      const end = gov.tlStart + gov.length;
      if (end <= b + 1e-6) {
        fade.from = Math.max(0, end - a);
        fade.dur = FADE_SECONDS;
      }
    }
    const span = spans.find((s) => s.from < b - 1e-6 && s.to > a + 1e-6);
    if (span) {
      if (span.from >= a - 1e-6) {
        fade.inAt = Math.max(0, span.from - a);
        fade.inDur = CAMERA_FADE_SEC;
      }
      if (fade.dur === undefined && span.to <= b + 1e-6) {
        fade.from = span.to - a - CAMERA_FADE_SEC;
        fade.dur = CAMERA_FADE_SEC;
      }
    }
    return fade.dur !== undefined || fade.inDur !== undefined ? fade : null;
  });
}

/** Seconds the slot takes to glide into a clip when the user adds a smooth transition, and the lengths the timeline offers. */
export const GLIDE_SECONDS = 0.6;
export const GLIDE_CHOICES = [0.3, 0.6, 1];

/** The slot starts a clip at `from` (where the previous clip leaves it) and reaches its own place after `dur` seconds (the SDK's `CameraGlide`). */
export interface CameraGlide {
  from: SlotState;
  dur: number;
}

const hasSlot = (c: Clip | undefined, cameraEnabled: boolean): c is Clip => !!c && cameraEnabled && c.cameraOn && c.current >= 0;

/** Whether the cut before clip `index` can have a smooth transition: both clips are generated and show the camera slot. */
export function glideAvailable(clips: Clip[], index: number, cameraEnabled: boolean): boolean {
  return index > 0 && hasSlot(clips[index], cameraEnabled) && hasSlot(clips[index - 1], cameraEnabled);
}

/** The slot's end state of a clip, when it was measured on the version that is current now (an older measure no longer says where the slot ends). */
export function slotEnd(clip: Clip): SlotState | null {
  const e = clip.cameraEdges;
  return e && e.versionId === clip.versions[clip.current]?.id ? e.end : null;
}

/**
 * Per clip: how its slot glides in from the previous clip's end state. Null = plain cut (the user did not ask for a
 * transition, a clip has no slot, or where the previous slot ends is not known yet). The glide never takes more than
 * half of the clip.
 */
export function cameraGlides(clips: Clip[], cameraEnabled: boolean): (CameraGlide | null)[] {
  return clips.map((c, i) => {
    if (!(c.cameraGlide && c.cameraGlide > 0) || !glideAvailable(clips, i, cameraEnabled)) return null;
    const from = slotEnd(clips[i - 1]);
    const dur = Math.min(c.cameraGlide, c.durationSec / 2);
    return from && dur > 0.01 ? { from, dur: Math.round(dur * 1000) / 1000 } : null;
  });
}

/** A short text that changes when a clip's glide does (to send it to the clip again). */
export function glideSignature(g: CameraGlide | null): string {
  if (!g) return "-";
  const { rect: r, look: l } = g.from;
  return [g.dur, r.x, r.y, r.w, r.h, l.radius, l.borderWidth, l.borderColor, l.opacity].join("/");
}

/** The empty stretch at the end of a clip after the last video of a chain finished inside it. */
export interface CameraVoid {
  ownerClipId: string;
  /** Seconds after the clip's start where the video ended. */
  from: number;
  /** Seconds left in the clip after that. */
  length: number;
  /** The timeline time the video ended. */
  end: number;
  fadeOut: boolean;
}

export function cameraVoids(clips: Clip[], runs: CameraRun[]): (CameraVoid | null)[] {
  const starts = clipStarts(clips);
  return clips.map((c, i) => {
    const a = starts[i];
    for (const r of runs) {
      if (!r.last) continue;
      const end = r.tlStart + r.length;
      if (end > a + 0.05 && end < a + c.durationSec - 0.05) return { ownerClipId: r.ownerClipId, from: end - a, length: a + c.durationSec - end, end, fadeOut: r.fadeOut };
    }
    return null;
  });
}

/**
 * Clips after `index` that have a take of their own and start before the new videos would end: placing them would cut
 * those off, so the user is asked first.
 */
export function takesInTheWay(clips: Clip[], library: LibraryItem[], index: number, takes: CameraTake | CameraTake[]): Clip[] {
  const list = (Array.isArray(takes) ? takes : [takes]).filter((t) => !!itemOf(library, t));
  if (list.length === 0) return [];
  const starts = clipStarts(clips);
  const end = starts[index] + chainLength(list, library);
  return clips.filter((c, j) => j > index && starts[j] < end - 1e-6 && !!itemOf(library, c.cameraTake));
}

/** Where a video is drawn inside a frame (the camera slot): the box of the whole video, in the frame's own pixels. */
export interface CropBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const MAX_ZOOM = 4;

/**
 * The video covers the frame (like `object-fit: cover`), is enlarged by `zoom`, and is placed so that (cx, cy)
 * is at the centre of the frame as far as the edges allow: the frame is never left with an empty strip.
 * The export has a copy of this arithmetic in `CAM_HELPER` (src-tauri/src/export.rs): change both together.
 */
export function cropBox(fw: number, fh: number, vw: number, vh: number, crop: Pick<CameraTake, "zoom" | "cx" | "cy">): CropBox {
  if (!(fw > 0 && fh > 0 && vw > 0 && vh > 0)) return { left: 0, top: 0, width: fw, height: fh };
  const z = Math.min(MAX_ZOOM, Math.max(1, crop.zoom || 1));
  const s = Math.max(fw / vw, fh / vh) * z;
  const width = vw * s;
  const height = vh * s;
  const left = Math.min(0, Math.max(fw - width, fw / 2 - crop.cx * width));
  const top = Math.min(0, Math.max(fh - height, fh / 2 - crop.cy * height));
  return { left, top, width, height };
}

/** The centre that keeps the frame covered, for the given zoom: where a drag or a zoom change may leave it. */
export function clampCenter(fw: number, fh: number, vw: number, vh: number, crop: Pick<CameraTake, "zoom" | "cx" | "cy">): { cx: number; cy: number } {
  const box = cropBox(fw, fh, vw, vh, crop);
  if (!(box.width > 0 && box.height > 0)) return { cx: 0.5, cy: 0.5 };
  // the frame centre sits at (fw/2 - left) inside the box: that is the visible centre in the video's coordinates
  return { cx: (fw / 2 - box.left) / box.width, cy: (fh / 2 - box.top) / box.height };
}

/** A fresh take for a library video: the whole video, centred, no zoom. */
export function newTake(item: LibraryItem): CameraTake {
  return { itemId: item.id, inSec: 0, outSec: item.durationSec > 0 ? item.durationSec : 0, zoom: 1, cx: 0.5, cy: 0.5 };
}

/** The camera videos of one clip, as the export wants them (the backend draws it into the slot with the same crop maths). */
export interface ExportCameraArg {
  video: string;
  src_start: number;
  length: number;
  zoom: number;
  cx: number;
  cy: number;
  /** Seconds after the clip's start where this video begins. */
  offset: number;
}

/** One stretch of camera sound on the timeline. */
export interface ExportAudioArg {
  video: string;
  start: number;
  src_start: number;
  length: number;
}

/**
 * What the export needs of the camera videos for `exported` (all the clips, or just one of them): per clip the
 * video it shows, and the sound stretches. Sound runs through clips whose camera slot is off, like in the preview.
 */
export function exportCamera(
  clips: Clip[],
  library: LibraryItem[],
  exported: Clip[],
  cameraEnabled = true,
): { perClip: ExportCameraArg[][]; fades: (CameraFade | null)[]; glides: (CameraGlide | null)[]; audio: ExportAudioArg[] } {
  const runs = cameraRuns(clips, library);
  const parts = clipCameraParts(clips, runs);
  const allFades = cameraFades(clips, runs);
  const perClip = exported.map((c) =>
    (parts[clips.findIndex((x) => x.id === c.id)] ?? []).map((cam) => {
      const { zoom, cx, cy } = cam.run.take;
      return { video: cam.run.item.file, src_start: cam.srcStart, length: cam.length, zoom, cx, cy, offset: cam.offset };
    }),
  );
  const fades = exported.map((c) => allFades[clips.findIndex((x) => x.id === c.id)] ?? null);
  // a smooth transition needs the clip before it in the video: exporting one clip alone starts with a plain cut
  const allGlides = cameraGlides(clips, cameraEnabled);
  const glides = exported.map((c, k) => {
    const i = clips.findIndex((x) => x.id === c.id);
    return k > 0 && i > 0 && exported[k - 1].id === clips[i - 1].id ? allGlides[i] ?? null : null;
  });
  const starts = clipStarts(clips);
  const first = clips.findIndex((x) => x.id === exported[0]?.id);
  const last = clips.findIndex((x) => x.id === exported[exported.length - 1]?.id);
  const audio: ExportAudioArg[] = [];
  if (first >= 0 && last >= first) {
    const from = starts[first];
    const to = starts[last] + clips[last].durationSec;
    for (const run of runs) {
      const a = Math.max(run.tlStart, from);
      const b = Math.min(run.tlStart + run.length, to);
      if (b - a > 0.01) audio.push({ video: run.item.file, start: a, src_start: run.take.inSec + (a - run.tlStart), length: b - a });
    }
  }
  return { perClip, fades, glides, audio };
}
