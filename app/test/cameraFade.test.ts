import { describe, expect, it } from "vitest";
import { CAMERA_FADE_SEC, cameraFades, cameraRuns, cameraSpans } from "../src/lib/camera";
import type { CameraTake, Clip, LibraryItem } from "../src/lib/types";

const item = (id: string, durationSec: number): LibraryItem => ({ id, kind: "camera", name: id, file: `assets/library/camera/${id}.mp4`, durationSec });
const take = (itemId: string): CameraTake => ({ itemId, inSec: 0, outSec: 0, zoom: 1, cx: 0.5, cy: 0.5 });
const clip = (id: string, durationSec: number, cameraTake: CameraTake | null = null, cameraOn = true): Clip =>
  ({ id, name: id, promptMode: "auto", prompt: "", durationSec, autoDuration: false, cameraOn, layoutCamera: true, versions: [], current: -1, props: null, status: "idle", cameraTake }) as Clip;

const lib = [item("a", 20), item("b", 5)];
const D = CAMERA_FADE_SEC;

describe("camera slot fades", () => {
  it("a video running through several clips is one span: fades only at its two ends", () => {
    const clips = [clip("c1", 8, take("a")), clip("c2", 6), clip("c3", 10)]; // video ends at 20, c3 ends at 24
    const runs = cameraRuns(clips, lib);
    expect(cameraSpans(clips, runs)).toEqual([{ from: 0, to: 20 }]);
    const f = cameraFades(clips, runs);
    expect(f[0]).toEqual({ inAt: 0, inDur: D });
    expect(f[1]).toBeNull();
    // the video ends 6 s into c3: it fades out just before
    expect(f[2]).toEqual({ from: 6 - D, dur: D });
  });

  it("a clip with the camera off splits the span: fade out before it, fade in after it", () => {
    const clips = [clip("c1", 8, take("a")), clip("c2", 6, null, false), clip("c3", 10)];
    const runs = cameraRuns(clips, lib);
    expect(cameraSpans(clips, runs)).toEqual([
      { from: 0, to: 8 },
      { from: 14, to: 20 },
    ]);
    const f = cameraFades(clips, runs);
    expect(f[0]).toEqual({ inAt: 0, inDur: D, from: 8 - D, dur: D });
    expect(f[1]).toBeNull();
    expect(f[2]).toEqual({ inAt: 0, inDur: D, from: 6 - D, dur: D });
  });

  it("a take starting right after another keeps the slot up", () => {
    const clips = [clip("c1", 5, take("b")), clip("c2", 5, take("b"))];
    const runs = cameraRuns(clips, lib);
    expect(cameraSpans(clips, runs)).toEqual([{ from: 0, to: 10 }]);
    const f = cameraFades(clips, runs);
    expect(f[0]).toEqual({ inAt: 0, inDur: D });
    expect(f[1]).toEqual({ from: 5 - D, dur: D });
  });

  it("a video that begins in the middle of the timeline fades in there", () => {
    const clips = [clip("c1", 4), clip("c2", 6, take("b"))];
    const f = cameraFades(clips, cameraRuns(clips, lib));
    expect(f[0]).toBeNull();
    expect(f[1]).toEqual({ inAt: 0, inDur: D, from: 5 - D, dur: D });
  });

  it("no video, no fade", () => {
    const clips = [clip("c1", 4), clip("c2", 6)];
    expect(cameraFades(clips, cameraRuns(clips, lib))).toEqual([null, null]);
  });
});
