import { describe, expect, it } from "vitest";
import { cameraRuns, clampCenter, clipCameras, cropBox, exportCamera, newTake, runAt, takeLength, takesInTheWay } from "../src/lib/camera";
import { hydrateProject } from "../src/lib/persist";
import type { CameraTake, Clip, LibraryItem } from "../src/lib/types";

const item = (id: string, durationSec: number, kind: LibraryItem["kind"] = "camera"): LibraryItem => ({ id, kind, name: id, file: `assets/library/${kind}/${id}.mp4`, durationSec });
const take = (itemId: string, patch: Partial<CameraTake> = {}): CameraTake => ({ itemId, inSec: 0, outSec: 0, zoom: 1, cx: 0.5, cy: 0.5, ...patch });
const clip = (id: string, durationSec: number, cameraTake: CameraTake | null = null): Clip =>
  ({ id, name: id, promptMode: "auto", prompt: "", durationSec, autoDuration: false, cameraOn: true, layoutCamera: true, versions: [], current: -1, props: null, status: "idle", cameraTake }) as Clip;

// three clips: 0-8, 8-14, 14-24
const lib = [item("a", 20), item("b", 5), item("fx", 2, "effect")];

describe("camera runs", () => {
  it("a video longer than its clip runs on through the next clips", () => {
    const clips = [clip("c1", 8, take("a")), clip("c2", 6), clip("c3", 10)];
    const runs = cameraRuns(clips, lib);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ ownerClipId: "c1", tlStart: 0, length: 20 });
    const cams = clipCameras(clips, runs);
    // each clip picks up the source where the previous one left off
    expect(cams.map((c) => c && [c.srcStart, c.length])).toEqual([
      [0, 8],
      [8, 6],
      [14, 6], // the video ends after 20 s: the last 4 s of c3 have no video
    ]);
  });

  it("starts at the trim and stops at its end", () => {
    const clips = [clip("c1", 8, take("a", { inSec: 3, outSec: 9 })), clip("c2", 6)];
    const [run] = cameraRuns(clips, lib);
    expect(run.length).toBe(6);
    const cams = clipCameras(clips, [run]);
    expect(cams[0]).toMatchObject({ srcStart: 3, length: 6 });
    expect(cams[1]).toBeNull();
  });

  it("a take in a later clip stops the earlier video there", () => {
    const clips = [clip("c1", 8, take("a")), clip("c2", 6, take("b")), clip("c3", 10)];
    const runs = cameraRuns(clips, lib);
    expect(runs.map((r) => [r.ownerClipId, r.tlStart, r.length])).toEqual([
      ["c1", 0, 8],
      ["c2", 8, 5],
    ]);
    expect(clipCameras(clips, runs)[2]).toBeNull();
  });

  it("is derived from the clips, so stretching a clip moves the following video along", () => {
    const clips = [clip("c1", 8, take("a")), clip("c2", 6)];
    const before = clipCameras(clips, cameraRuns(clips, lib))[1];
    expect(before!.srcStart).toBe(8);
    clips[0] = { ...clips[0], durationSec: 12 };
    const after = clipCameras(clips, cameraRuns(clips, lib))[1];
    expect(after!.srcStart).toBe(12);
  });

  it("ignores takes of removed items and of non-camera items; unmeasured videos are unlimited", () => {
    const clips = [clip("c1", 8, take("gone")), clip("c2", 6, take("fx")), clip("c3", 5, take("n"))];
    const runs = cameraRuns(clips, [...lib, item("n", 0)]);
    expect(runs).toHaveLength(1);
    expect(runs[0].length).toBe(5); // cut by the end of the timeline
  });

  it("finds the run at a time (start counts, end does not)", () => {
    const clips = [clip("c1", 8, take("b")), clip("c2", 6)];
    const runs = cameraRuns(clips, lib);
    expect(runAt(runs, 0)).toBeTruthy();
    expect(runAt(runs, 4.9)).toBeTruthy();
    expect(runAt(runs, 5)).toBeNull();
  });

  it("takeLength clamps the trim to the video", () => {
    expect(takeLength(take("a", { inSec: 2, outSec: 50 }), lib[0])).toBe(18);
    expect(takeLength(take("a", { inSec: 25 }), lib[0])).toBe(0);
    expect(takeLength(newTake(lib[0]), lib[0])).toBe(20);
  });
});

describe("taking over following videos", () => {
  const clips = [clip("c1", 8), clip("c2", 6, take("b")), clip("c3", 10, take("b")), clip("c4", 4)];
  it("lists the following clips with a video of their own that the new one runs into", () => {
    expect(takesInTheWay(clips, lib, 0, take("a")).map((c) => c.id)).toEqual(["c2", "c3"]);
    // a video that ends before the next take starts is not in the way
    expect(takesInTheWay(clips, lib, 0, take("b")).map((c) => c.id)).toEqual([]);
    expect(takesInTheWay(clips, lib, 0, take("a", { outSec: 10 })).map((c) => c.id)).toEqual(["c2"]);
  });
  it("nothing in the way after the last take", () => {
    expect(takesInTheWay(clips, lib, 3, take("a"))).toEqual([]);
  });
});

describe("crop box", () => {
  it("covers the frame like object-fit: cover at zoom 1", () => {
    // 16:9 video in a square frame: height fills, the sides are cut
    const b = cropBox(100, 100, 1600, 900, { zoom: 1, cx: 0.5, cy: 0.5 });
    expect(b.height).toBeCloseTo(100);
    expect(b.width).toBeCloseTo(177.78, 1);
    expect(b.left).toBeCloseTo(-38.89, 1);
    expect(b.top).toBeCloseTo(0);
  });
  it("zooms and never leaves an empty strip", () => {
    const b = cropBox(100, 100, 1600, 900, { zoom: 2, cx: 0, cy: 0 });
    expect(b.left).toBe(0);
    expect(b.top).toBe(0);
    const far = cropBox(100, 100, 1600, 900, { zoom: 2, cx: 5, cy: 5 });
    expect(far.left + far.width).toBeCloseTo(100);
    expect(far.top + far.height).toBeCloseTo(100);
  });
  it("clampCenter keeps the centre where the frame stays covered", () => {
    const c = clampCenter(100, 100, 1600, 900, { zoom: 1, cx: 0.9, cy: 0.9 });
    expect(c.cy).toBeCloseTo(0.5); // no room to move vertically at zoom 1
    expect(c.cx).toBeLessThan(0.9);
    expect(c.cx).toBeCloseTo(1 - 50 / 177.78, 2);
  });
  it("survives unknown video sizes", () => {
    expect(cropBox(100, 80, 0, 0, { zoom: 1, cx: 0.5, cy: 0.5 })).toEqual({ left: 0, top: 0, width: 100, height: 80 });
  });
});

describe("export arguments", () => {
  it("cuts the video per clip and places the sound on the timeline, also under camera-off clips", () => {
    const clips = [clip("c1", 8, take("a", { zoom: 1.5, cx: 0.3 })), { ...clip("c2", 6), cameraOn: false }, clip("c3", 10, take("b"))];
    const { perClip, audio } = exportCamera(clips, lib, clips);
    expect(perClip[0]).toMatchObject({ video: "assets/library/camera/a.mp4", src_start: 0, length: 8, zoom: 1.5, cx: 0.3 });
    expect(perClip[1]).toMatchObject({ src_start: 8, length: 6 }); // still named: the sound goes on
    expect(perClip[2]).toMatchObject({ video: "assets/library/camera/b.mp4", src_start: 0, length: 5 });
    expect(audio).toEqual([
      { video: "assets/library/camera/a.mp4", start: 0, src_start: 0, length: 14 },
      { video: "assets/library/camera/b.mp4", start: 14, src_start: 0, length: 5 },
    ]);
  });
  it("exporting one clip takes only its part of the sound", () => {
    const clips = [clip("c1", 8, take("a")), clip("c2", 6), clip("c3", 10)];
    const { perClip, audio } = exportCamera(clips, lib, [clips[1]]);
    expect(perClip[0]).toMatchObject({ src_start: 8, length: 6 });
    expect(audio).toEqual([{ video: "assets/library/camera/a.mp4", start: 8, src_start: 8, length: 6 }]);
  });
});

describe("older projects", () => {
  const legacy = (extra: object = {}) =>
    JSON.stringify({ id: "p", name: "P", aspect: "16:9", fps: 30, styleId: "vlamaz", cameraEnabled: true, cameraVideo: "assets/camera.mp4", connectorId: null, model: null, nextBatch: 1, clips: [{ id: "c1", durationSec: 8, current: -1 }, { id: "c2", durationSec: 6, current: -1 }], ...extra });
  it("turns the one camera video into a library item and a take on the first clip", () => {
    const p = hydrateProject(legacy());
    expect(p.library).toHaveLength(1);
    expect(p.library[0]).toMatchObject({ kind: "camera", file: "assets/camera.mp4", durationSec: 0 });
    expect(p.clips[0].cameraTake).toMatchObject({ itemId: p.library[0].id, inSec: 0, outSec: 0, zoom: 1 });
    expect(p.clips[1].cameraTake).toBeUndefined();
    expect(p.cameraVideo).toBeNull();
    // and it plays through every clip, as before
    const cams = clipCameras(p.clips, cameraRuns(p.clips, p.library));
    expect(cams.map((c) => c?.length)).toEqual([8, 6]);
  });
  it("does not migrate twice or touch projects without a camera video", () => {
    const again = hydrateProject(JSON.stringify(hydrateProject(legacy())));
    expect(again.library).toHaveLength(1);
    expect(hydrateProject(legacy({ cameraVideo: null })).library).toEqual([]);
  });
});
