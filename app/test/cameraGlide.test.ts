import { describe, expect, it } from "vitest";
import { CAMERA_FADE_SEC, cameraFades, cameraGlides, cameraRuns, cameraSpans, exportCamera, glideAvailable, glideSignature, slotEnd } from "../src/lib/camera";
import { glideRevisionRequest } from "../src/lib/prompts";
import type { CameraEdges, CameraTake, Clip, LibraryItem, SlotState } from "../src/lib/types";

const item = (id: string, durationSec: number): LibraryItem => ({ id, kind: "camera", name: id, file: `assets/library/camera/${id}.mp4`, durationSec });
const take = (itemId: string): CameraTake => ({ itemId, inSec: 0, outSec: 0, zoom: 1, cx: 0.5, cy: 0.5 });
const slot = (x: number): SlotState => ({ rect: { x, y: 100, w: 360, h: 360 }, look: { radius: 40, borderWidth: 4, borderColor: "rgb(252, 167, 2)", opacity: 1 } });
const edges = (versionId: string, endX: number): CameraEdges => ({ versionId, start: slot(0), end: slot(endX) });

function clip(id: string, durationSec: number, extra: Partial<Clip> = {}): Clip {
  return {
    id,
    name: id,
    promptMode: "auto",
    prompt: "",
    durationSec,
    autoDuration: false,
    cameraOn: true,
    layoutCamera: true,
    versions: [{ id: `${id}-v1`, batch: "b", createdAt: 0, note: "" }],
    current: 0,
    props: null,
    status: "ready",
    ...extra,
  } as Clip;
}

const lib = [item("a", 30)];

describe("camera transitions (smooth glide between clips)", () => {
  it("is available only between two generated clips that both show the slot, and never for the first clip", () => {
    const clips = [clip("c1", 5), clip("c2", 5), clip("c3", 5, { cameraOn: false }), clip("c4", 5, { current: -1, versions: [] })];
    expect(glideAvailable(clips, 0, true)).toBe(false);
    expect(glideAvailable(clips, 1, true)).toBe(true);
    expect(glideAvailable(clips, 1, false)).toBe(false);
    expect(glideAvailable(clips, 2, true)).toBe(false); // its own slot is off
    expect(glideAvailable(clips, 3, true)).toBe(false); // not generated
  });

  it("glides from where the previous clip ends, for as long as the user asked", () => {
    const clips = [clip("c1", 5, { cameraEdges: edges("c1-v1", 700) }), clip("c2", 5, { cameraGlide: 0.6 })];
    const g = cameraGlides(clips, true);
    expect(g[0]).toBeNull();
    expect(g[1]).toEqual({ from: slot(700), dur: 0.6 });
  });

  it("is a plain cut without the user's choice, and with the camera off", () => {
    const clips = [clip("c1", 5, { cameraEdges: edges("c1-v1", 700) }), clip("c2", 5)];
    expect(cameraGlides(clips, true)).toEqual([null, null]);
    const asked = [clips[0], { ...clips[1], cameraGlide: 0.6 }];
    expect(cameraGlides(asked, false)).toEqual([null, null]);
  });

  it("ignores an end state measured on an older version of the previous clip", () => {
    const stale = clip("c1", 5, { cameraEdges: edges("c1-old", 700) });
    expect(slotEnd(stale)).toBeNull();
    expect(cameraGlides([stale, clip("c2", 5, { cameraGlide: 0.6 })], true)[1]).toBeNull();
    expect(slotEnd(clip("c1", 5))).toBeNull();
  });

  it("never takes more than half of a short clip", () => {
    const clips = [clip("c1", 5, { cameraEdges: edges("c1-v1", 700) }), clip("c2", 1, { cameraGlide: 1 })];
    expect(cameraGlides(clips, true)[1]!.dur).toBe(0.5);
  });

  it("has a signature that changes with the glide (so the clip is told again)", () => {
    const a = cameraGlides([clip("c1", 5, { cameraEdges: edges("c1-v1", 700) }), clip("c2", 5, { cameraGlide: 0.6 })], true)[1];
    const b = cameraGlides([clip("c1", 5, { cameraEdges: edges("c1-v1", 800) }), clip("c2", 5, { cameraGlide: 0.6 })], true)[1];
    expect(glideSignature(null)).toBe("-");
    expect(glideSignature(a)).not.toBe(glideSignature(b));
    expect(glideSignature(a)).toBe(glideSignature(a));
  });

  it("adds no fade at the joint: a video running through both clips keeps the slot up", () => {
    const clips = [clip("c1", 8, { cameraTake: take("a"), cameraEdges: edges("c1-v1", 700) }), clip("c2", 6, { cameraGlide: 0.6 })];
    const runs = cameraRuns(clips, lib);
    expect(cameraSpans(clips, runs)).toEqual([{ from: 0, to: 14 }]);
    const f = cameraFades(clips, runs);
    expect(f[0]).toEqual({ inAt: 0, inDur: CAMERA_FADE_SEC });
    expect(f[1]).toEqual({ from: 6 - CAMERA_FADE_SEC, dur: CAMERA_FADE_SEC });
  });

  describe("export", () => {
    const clips = [clip("c1", 5, { cameraEdges: edges("c1-v1", 700) }), clip("c2", 5, { cameraGlide: 0.6 }), clip("c3", 5)];

    it("gives each exported clip its glide when the clip before it is in the video too", () => {
      const all = exportCamera(clips, lib, clips, true);
      expect(all.glides).toEqual([null, { from: slot(700), dur: 0.6 }, null]);
    });

    it("exporting one clip alone starts with a plain cut", () => {
      expect(exportCamera(clips, lib, [clips[1]], true).glides).toEqual([null]);
      expect(exportCamera(clips, lib, [clips[0], clips[1]], true).glides[1]).toEqual({ from: slot(700), dur: 0.6 });
    });

    it("sends no glide while the project camera is off", () => {
      expect(exportCamera(clips, lib, clips, false).glides).toEqual([null, null, null]);
    });
  });

  it("asks the LLM to keep content out of the slot's path, with the numbers it needs", () => {
    const text = glideRevisionRequest(slot(700), 0.6);
    expect(text).toContain("x=700");
    expect(text).toContain("360x360");
    expect(text).toContain("0.6 s");
    expect(text).toContain("proportion");
  });
});
