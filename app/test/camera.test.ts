import { describe, expect, it } from "vitest";
import { FADE_SECONDS, cameraEditTarget, cameraFades, cameraRuns, cameraVoids, chainOf, clampCenter, clipCameraParts, clipCameras, cropBox, exportCamera, newTake, runAt, takeLength, takesInTheWay, withoutItem } from "../src/lib/camera";
import { hydrateProject } from "../src/lib/persist";
import type { CameraTake, Clip, LibraryItem } from "../src/lib/types";

const item = (id: string, durationSec: number, kind: LibraryItem["kind"] = "camera"): LibraryItem => ({ id, kind, name: id, file: `assets/library/${kind}/${id}.mp4`, durationSec });
const take = (itemId: string, patch: Partial<CameraTake> = {}): CameraTake => ({ itemId, inSec: 0, outSec: 0, zoom: 1, cx: 0.5, cy: 0.5, ...patch });
const clip = (id: string, durationSec: number, cameraTake: CameraTake | null = null, extra: Partial<Clip> = {}): Clip =>
  ({ id, name: id, promptMode: "auto", prompt: "", durationSec, autoDuration: false, cameraOn: true, layoutCamera: true, versions: [], current: -1, props: null, status: "idle", cameraTake, ...extra }) as Clip;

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
    expect(perClip[0]).toEqual([{ video: "assets/library/camera/a.mp4", src_start: 0, length: 8, zoom: 1.5, cx: 0.3, cy: 0.5, offset: 0 }]);
    expect(perClip[1][0]).toMatchObject({ src_start: 8, length: 6 }); // still named: the sound goes on
    expect(perClip[2][0]).toMatchObject({ video: "assets/library/camera/b.mp4", src_start: 0, length: 5 });
    expect(audio).toEqual([
      { video: "assets/library/camera/a.mp4", start: 0, src_start: 0, length: 14 },
      { video: "assets/library/camera/b.mp4", start: 14, src_start: 0, length: 5 },
    ]);
  });
  it("exporting one clip takes only its part of the sound", () => {
    const clips = [clip("c1", 8, take("a")), clip("c2", 6), clip("c3", 10)];
    const { perClip, audio } = exportCamera(clips, lib, [clips[1]]);
    expect(perClip[0][0]).toMatchObject({ src_start: 8, length: 6 });
    expect(audio).toEqual([{ video: "assets/library/camera/a.mp4", start: 8, src_start: 8, length: 6 }]);
  });
  it("a clip where one video ends and the next begins gets both, the second at its offset", () => {
    // b (5 s) then a (cut to 2..6) after it: c1 is 8 s long, so b ends at 5 and a starts 5 s into c1
    const clips = [clip("c1", 8, take("b"), { cameraThen: [take("a", { inSec: 2, outSec: 6 })] }), clip("c2", 6)];
    const { perClip, audio } = exportCamera(clips, lib, clips);
    expect(perClip[0]).toEqual([
      { video: "assets/library/camera/b.mp4", src_start: 0, length: 5, zoom: 1, cx: 0.5, cy: 0.5, offset: 0 },
      { video: "assets/library/camera/a.mp4", src_start: 2, length: 3, zoom: 1, cx: 0.5, cy: 0.5, offset: 5 },
    ]);
    // the rest of the second video plays on in c2, from where c1 left it
    expect(perClip[1]).toEqual([{ video: "assets/library/camera/a.mp4", src_start: 5, length: 1, zoom: 1, cx: 0.5, cy: 0.5, offset: 0 }]);
    expect(audio.map((a) => [a.video.split("/").pop(), a.start, a.src_start, a.length])).toEqual([
      ["b.mp4", 0, 0, 5],
      ["a.mp4", 5, 2, 4],
    ]);
  });
});

describe("a chain of videos", () => {
  // b lasts 5 s, a is cut to 4 s: a clip of 8 s, then one of 6 s
  const chain = () => [clip("c1", 8, take("b"), { cameraThen: [take("a", { outSec: 4 })] }), clip("c2", 6), clip("c3", 4)];
  it("each video starts where the one before it ends, even in the middle of a clip", () => {
    const runs = cameraRuns(chain(), lib);
    expect(runs.map((r) => [r.part, r.tlStart, r.length, r.last])).toEqual([
      [0, 0, 5, false],
      [1, 5, 4, true],
    ]);
    const parts = clipCameraParts(chain(), runs);
    expect(parts[0].map((p) => [p.run.part, p.offset, p.srcStart, p.length])).toEqual([
      [0, 0, 0, 5],
      [1, 5, 0, 3],
    ]);
    expect(parts[1].map((p) => [p.run.part, p.offset, p.srcStart, p.length])).toEqual([[1, 0, 3, 1]]);
    expect(parts[2]).toEqual([]);
    // the first-video view keeps working
    expect(clipCameras(chain(), runs)[1]?.srcStart).toBe(3);
  });
  it("a later clip's own take cuts the chain, and nothing after the cut plays", () => {
    const clips = [clip("c1", 8, take("b"), { cameraThen: [take("a", { outSec: 4 })] }), clip("c2", 6, take("b")), clip("c3", 4)];
    const runs = cameraRuns(clips, lib);
    expect(runs.map((r) => [r.ownerClipId, r.part, r.tlStart, r.length])).toEqual([
      ["c1", 0, 0, 5],
      ["c1", 1, 5, 3],
      ["c2", 0, 8, 5],
    ]);
    expect(runs.filter((r) => r.last).map((r) => r.ownerClipId + r.part)).toEqual(["c11", "c20"]);
    // a video that is cut before the chain's second one is reached drops the rest
    const cut = [clip("x1", 3, take("b"), { cameraThen: [take("a")] }), clip("x2", 6, take("b"))];
    expect(cameraRuns(cut, lib).filter((r) => r.ownerClipId === "x1").map((r) => [r.part, r.length])).toEqual([[0, 3]]);
  });
  it("ignores videos of the chain whose library item is gone", () => {
    const c = clip("c1", 8, take("b"), { cameraThen: [take("gone"), take("a")] });
    expect(chainOf(c, lib).map((t) => t.itemId)).toEqual(["b", "a"]);
    expect(chainOf(clip("c2", 8, take("gone"), { cameraThen: [take("a")] }), lib)).toEqual([]);
  });
  it("removing a library item takes it out of the chain and the next video moves up", () => {
    const c = clip("c1", 8, take("b"), { cameraThen: [take("a"), take("b", { inSec: 1 })], cameraFade: true });
    const out = withoutItem(c, "b");
    expect(out.cameraTake?.itemId).toBe("a");
    expect(out.cameraThen).toBeUndefined();
    expect(out.cameraFade).toBe(true);
    const none = withoutItem(clip("c3", 4, take("b"), { cameraFade: true }), "b");
    expect(none.cameraTake).toBeNull();
    expect(none.cameraFade).toBeUndefined();
    expect(withoutItem(c, "zzz")).toBe(c);
  });
  it("the whole chain counts when asking about the following videos it would cut off", () => {
    const clips = [clip("c1", 8), clip("c2", 6, take("b")), clip("c3", 10)];
    // b alone (5 s) ends before c2 starts at 8; b + a (5 + 20 s) runs into it
    expect(takesInTheWay(clips, lib, 0, [take("b")])).toEqual([]);
    expect(takesInTheWay(clips, lib, 0, [take("b"), take("a")]).map((c) => c.id)).toEqual(["c2"]);
  });
});

describe("what the camera popup of a clip edits", () => {
  // a runs 0-10 s, b follows 10-15 s: c1 0-8, c2 8-14 (a until 10, then b), c3 14-24 (b until 15), c4 24-30
  const clips = () => [clip("c1", 8, take("a", { outSec: 10 }), { cameraThen: [take("b")] }), clip("c2", 6), clip("c3", 10), clip("c4", 6)];
  it("a clip that shows videos of an earlier clip edits that clip's chain, opening on the first one it shows", () => {
    const t = cameraEditTarget(clips(), lib, 1);
    expect(t).toMatchObject({ ownerIndex: 0, inherited: true, firstPart: 0 });
    // the first video started before the clip, the second starts inside it
    expect([...t.earlierParts]).toEqual([0]);
  });
  it("later clips open on the video still playing in them", () => {
    const t = cameraEditTarget(clips(), lib, 2);
    expect(t).toMatchObject({ ownerIndex: 0, inherited: true, firstPart: 1 });
    expect([...t.earlierParts].sort()).toEqual([0, 1]);
  });
  it("the owner edits itself, and so does a clip where no video plays", () => {
    expect(cameraEditTarget(clips(), lib, 0)).toMatchObject({ ownerIndex: 0, inherited: false, firstPart: 0 });
    expect(cameraEditTarget(clips(), lib, 3)).toMatchObject({ ownerIndex: 3, inherited: false });
  });
  it("starting a video of its own leaves the inherited chain alone", () => {
    expect(cameraEditTarget(clips(), lib, 1, true)).toMatchObject({ ownerIndex: 1, inherited: false });
  });
});

describe("what happens after the last video", () => {
  it("finds the empty stretch of the clip where a video ends, only when it is a real gap", () => {
    const clips = [clip("c1", 8, take("b")), clip("c2", 6), clip("c3", 4)]; // b ends at 5, inside c1
    const voids = cameraVoids(clips, cameraRuns(clips, lib));
    expect(voids[0]).toMatchObject({ ownerClipId: "c1", from: 5, length: 3, end: 5, fadeOut: false });
    expect(voids[1]).toBeNull();
    // a video that ends on the clip's edge leaves nothing to decide in that clip
    const edge = [clip("e1", 5, take("b")), clip("e2", 6)];
    expect(cameraVoids(edge, cameraRuns(edge, lib))).toEqual([null, null]);
    // a longer video than the clips has no gap either
    const long = [clip("l1", 8, take("a")), clip("l2", 6)];
    expect(cameraVoids(long, cameraRuns(long, lib))).toEqual([null, null]);
  });
  it("the gap is where the chain ends, not where its first video does", () => {
    const clips = [clip("c1", 8, take("b"), { cameraThen: [take("a", { outSec: 2 })] })];
    expect(cameraVoids(clips, cameraRuns(clips, lib))[0]).toMatchObject({ from: 7, length: 1 });
  });
  it("the \"Fade out\" choice fades the slot from the end of the chain, and it stays gone until another take starts", () => {
    const clips = [clip("c1", 8, take("b"), { cameraFade: true }), clip("c2", 6), clip("c3", 4, take("b")), clip("c4", 9)];
    const fades = cameraFades(clips, cameraRuns(clips, lib));
    expect(fades[0]).toMatchObject({ from: 5, dur: FADE_SECONDS }); // b ends 5 s into c1
    expect(fades[1]).toEqual({ from: 0, dur: FADE_SECONDS }); // hidden from its first frame
    expect(fades[2]?.from).toBeUndefined(); // c3 has a video of its own, without that choice: no fade-out in it
  });
  it("nothing fades after the video ends unless asked for, and not while a video is still playing", () => {
    // a lasts 20 s: it is still on in c2 and ends 6 s into c3
    const clips = [clip("c1", 8, take("a"), { cameraFade: true }), clip("c2", 6), clip("c3", 10)];
    const f = cameraFades(clips, cameraRuns(clips, lib));
    expect(f[0]?.from).toBeUndefined();
    expect(f[1]).toBeNull();
    expect(f[2]).toEqual({ from: 6, dur: FADE_SECONDS });
    const plain = [clip("p1", 8, take("b")), clip("p2", 6)];
    expect(cameraFades(plain, cameraRuns(plain, lib))[1]).toBeNull();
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
