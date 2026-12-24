import { clipStarts, totalDuration } from "./timeline";
import type { CameraTake, Clip, LibraryItem } from "./types";

/**
 * Camera videos on the timeline.
 *
 * A clip may carry a `cameraTake`: a library video with its crop and trim. The video starts with that clip and, when
 * it is longer than the clip, runs on into the following clips until it ends or until a clip that has a take of its own
 * starts. Nothing is stored for the clips it runs through: the runs are worked out from the clips, so moving, deleting
 * or stretching clips needs no bookkeeping. Pure functions, no UI: shared by the preview, the timeline and the export.
 */

/** A take that is playing on the timeline from `tlStart` for `length` seconds. */
export interface CameraRun {
  ownerClipId: string;
  ownerIndex: number;
  take: CameraTake;
  item: LibraryItem;
  /** Timeline time the video starts at. */
  tlStart: number;
  /** Seconds of video that play on the timeline (the trim, cut by the next take and by the end of the timeline). */
  length: number;
}

/** What one clip shows of a run: where in the source video it starts and how long it plays inside the clip. */
export interface ClipCamera {
  run: CameraRun;
  srcStart: number;
  length: number;
}

/** Seconds of source video a take plays: the trim, within the video's own length (0 = not measured yet = unlimited). */
export function takeLength(take: CameraTake, item: LibraryItem): number {
  const total = item.durationSec > 0 ? item.durationSec : Infinity;
  const out = take.outSec > 0 ? Math.min(take.outSec, total) : total;
  return Math.max(0, out - Math.max(0, take.inSec));
}

const itemOf = (library: LibraryItem[], take: CameraTake | null | undefined) =>
  take ? library.find((i) => i.id === take.itemId && i.kind === "camera") : undefined;

export function cameraRuns(clips: Clip[], library: LibraryItem[]): CameraRun[] {
  const starts = clipStarts(clips);
  const total = totalDuration(clips);
  const owners: number[] = [];
  clips.forEach((c, i) => {
    const item = itemOf(library, c.cameraTake);
    if (item && takeLength(c.cameraTake!, item) > 0) owners.push(i);
  });
  return owners.map((i, k) => {
    const take = clips[i].cameraTake!;
    const item = itemOf(library, take)!;
    const stop = k + 1 < owners.length ? starts[owners[k + 1]] : total;
    return {
      ownerClipId: clips[i].id,
      ownerIndex: i,
      take,
      item,
      tlStart: starts[i],
      length: Math.max(0, Math.min(takeLength(take, item), stop - starts[i])),
    };
  });
}

/** The run playing at timeline time `t` (the start counts, the end does not). */
export function runAt(runs: CameraRun[], t: number): CameraRun | null {
  return runs.find((r) => t >= r.tlStart - 1e-6 && t < r.tlStart + r.length - 1e-6) ?? null;
}

/** What each clip shows of the runs (null = no video in that clip). */
export function clipCameras(clips: Clip[], runs: CameraRun[]): (ClipCamera | null)[] {
  const starts = clipStarts(clips);
  return clips.map((c, i) => {
    const a = starts[i];
    const b = a + c.durationSec;
    for (const run of runs) {
      const from = Math.max(a, run.tlStart);
      const to = Math.min(b, run.tlStart + run.length);
      if (to - from > 0.01) return { run, srcStart: run.take.inSec + (from - run.tlStart), length: to - from };
    }
    return null;
  });
}

/**
 * Clips after `index` that have a take of their own and start before a new take there would end: placing the new
 * video would cut them off, so the user is asked first.
 */
export function takesInTheWay(clips: Clip[], library: LibraryItem[], index: number, take: CameraTake): Clip[] {
  const item = itemOf(library, take);
  if (!item) return [];
  const starts = clipStarts(clips);
  const end = starts[index] + takeLength(take, item);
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

/** The camera video of one clip, as the export wants it (the backend draws it into the slot with the same crop maths). */
export interface ExportCameraArg {
  video: string;
  src_start: number;
  length: number;
  zoom: number;
  cx: number;
  cy: number;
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
export function exportCamera(clips: Clip[], library: LibraryItem[], exported: Clip[]): { perClip: (ExportCameraArg | null)[]; audio: ExportAudioArg[] } {
  const runs = cameraRuns(clips, library);
  const cams = clipCameras(clips, runs);
  const perClip = exported.map((c) => {
    const cam = cams[clips.findIndex((x) => x.id === c.id)];
    if (!cam) return null;
    const { zoom, cx, cy } = cam.run.take;
    return { video: cam.run.item.file, src_start: cam.srcStart, length: cam.length, zoom, cx, cy };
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
  return { perClip, audio };
}
