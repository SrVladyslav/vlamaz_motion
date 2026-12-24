import { describe, expect, it } from "vitest";
import { checkReady } from "../src/lib/clip";
import { clipSystemPrompt, directorUserPrompt } from "../src/lib/prompts";
import {
  cleanOverrides,
  formatProportion,
  hasProportion,
  parseProportion,
  patchOverrides,
  resolveCamera,
  slotRule,
  templateCamera,
  withCameraSettings,
} from "../src/lib/cameraStyle";
import type { StyleTemplate } from "../src/lib/types";

const base = { id: "t", name: "T", global: { palette: { accent: "#FCA702", background: "#111" }, radius: { xl: 12 }, font: { heading: "Rubik", body: "Poppins" }, stroke: { thin: 2, normal: 4, thick: 6 } } } as StyleTemplate;
const withCam = (camera: StyleTemplate["camera"]): StyleTemplate => ({ ...base, camera });

describe("proportions", () => {
  it("reads w:h, w/h and plain numbers; refuses nonsense", () => {
    expect(parseProportion("4:3")).toBeCloseTo(4 / 3);
    expect(parseProportion("1/1")).toBe(1);
    expect(parseProportion("1.5")).toBe(1.5);
    expect(parseProportion(0.75)).toBe(0.75);
    for (const bad of ["", "a:b", "0:1", "1:0", "-1", null, undefined, {}]) expect(parseProportion(bad)).toBeNull();
  });
  it("names a shape as a reduced ratio when that stays readable", () => {
    expect(formatProportion(360, 360)).toBe("1:1");
    expect(formatProportion(420, 560)).toBe("3:4");
    expect(formatProportion(1920, 1080)).toBe("16:9");
    expect(formatProportion(357, 360)).toBe("0.99:1");
  });
  it("checks a size against a proportion with a little room", () => {
    expect(hasProportion(300, 300, 1)).toBe(true);
    expect(hasProportion(303, 300, 1)).toBe(true);
    expect(hasProportion(330, 300, 1)).toBe(false);
  });
});

describe("the style template's camera section", () => {
  it("per-format sections give each format its own look and size", () => {
    const s = withCam({
      "16_9": { radius: 40, borderColor: "#FCA702", borderWidth: 4, width: 300, height: 300, proportion: "1:1" },
      "9_16": { radius: 20, borderWidth: 2, width: 450, proportion: "3:4" },
    });
    expect(templateCamera(s, "16_9")).toMatchObject({ radius: 40, borderWidth: 4, width: 300, height: 300, proportion: "1:1" });
    // the height comes from the width and the proportion
    expect(templateCamera(s, "9_16")).toMatchObject({ radius: 20, borderWidth: 2, width: 450, height: 600, proportion: "3:4", borderColor: "#FCA702" });
  });
  it("an older flat section applies to every format", () => {
    const s = withCam({ radius: 30, borderColor: "#00ff00", borderWidth: 6 });
    for (const f of ["16_9", "square", "9_16"] as const) expect(templateCamera(s, f)).toMatchObject({ radius: 30, borderColor: "#00ff00", borderWidth: 6 });
  });
  it("without any camera section: radius.xl, the accent, the normal stroke and a default size in the format's shape", () => {
    expect(templateCamera(base, "16_9")).toMatchObject({ radius: 12, borderWidth: 4, borderColor: "#FCA702", width: 360, height: 360, proportion: "1:1" });
    expect(templateCamera(base, "9_16")).toMatchObject({ width: 420, height: 560, proportion: "3:4" });
    expect(templateCamera(undefined, "square")).toMatchObject({ radius: 12, width: 360, height: 360 });
  });
  it("never lets a template ask for a size that does not fit the canvas, or an unsafe color", () => {
    const s = withCam({ square: { width: 5000, height: 5000, borderColor: "red; background:url(x)" } });
    const c = templateCamera(s, "square");
    expect(c.width).toBeLessThanOrEqual(1080);
    expect(c.height).toBeLessThanOrEqual(1080);
    expect(c.borderColor).toBe("#FCA702");
  });
});

describe("what the user changes in Settings > Camera", () => {
  const s = withCam({ "16_9": { radius: 40, borderColor: "#FCA702", borderWidth: 4, width: 360, height: 360 } });
  it("overwrites the template's value for that format only", () => {
    const o = patchOverrides({}, "16_9", { radius: 10, width: 480 });
    expect(resolveCamera(s, o, "16_9")).toMatchObject({ radius: 10, width: 480, height: 360, borderWidth: 4, proportion: "4:3" });
    expect(resolveCamera(s, o, "square").radius).toBe(12);
  });
  it("a field set to undefined goes back to the template, and an empty format disappears", () => {
    let o = patchOverrides({}, "16_9", { radius: 10, borderColor: "#112233" });
    o = patchOverrides(o, "16_9", { radius: undefined });
    expect(o["16_9"]).toEqual({ borderColor: "#112233" });
    o = patchOverrides(o, "16_9", { borderColor: undefined });
    expect(o).toEqual({});
    expect(resolveCamera(s, o, "16_9").radius).toBe(40);
  });
  it("keeps values in range and throws away what is not valid", () => {
    expect(cleanOverrides({ "16_9": { radius: 9999, borderWidth: -3, width: 1, height: 99999, borderColor: "javascript:1" }, nope: { radius: 3 } })).toEqual({ "16_9": { radius: 400, borderWidth: 0, width: 40, height: 1080 } });
    expect(cleanOverrides(null)).toEqual({});
    expect(cleanOverrides("x")).toEqual({});
  });
  it("gives the clip a style whose camera section is the one resolved for its format", () => {
    const o = patchOverrides({}, "9_16", { width: 300 });
    const style = withCameraSettings(s, "9:16", o)!;
    expect(style.camera).toMatchObject({ width: 300, height: 560, radius: 12 }); // this template only styles 16_9
    expect(style.id).toBe("t");
  });
});

describe("what the model is told and held to", () => {
  const cam = resolveCamera(base, null, "16_9");
  const rule = slotRule(cam, "16:9");
  it("derives the sizes the slot may have from the default one, in the same shape", () => {
    expect(rule).toMatchObject({ width: 360, height: 360, proportion: "1:1", ratio: 1, minWidth: 180, maxWidth: 540 });
    // a tall frame on a wide canvas cannot grow past the canvas height
    const tall = slotRule({ ...cam, width: 600, height: 1000, proportion: "3:5" }, "16:9");
    expect(tall.maxWidth * (1000 / 600)).toBeLessThanOrEqual(1080);
  });
  it("the system prompt names the default size, the proportion and the range", () => {
    const text = clipSystemPrompt({ aspect: "16:9", camera: true, durationSec: 8, mode: "auto", style: base, cameraSlot: rule });
    expect(text).toContain("360x360");
    expect(text).toContain("proportion is 1:1");
    expect(text).toContain("from 180 to 540");
    // no slot rule without a camera
    expect(clipSystemPrompt({ aspect: "16:9", camera: false, durationSec: 8, mode: "auto", style: base, cameraSlot: rule })).not.toContain("SLOT SIZE");
  });
  it("the director is told the slot too", () => {
    expect(directorUserPrompt("explain", { aspect: "16:9", camera: true, cameraSlot: rule })).toContain("360x360");
  });
  it("a clip whose camera keyframes change shape is sent back, one that only changes size passes", () => {
    const info = (camera: { p: number; x: number; y: number; w: number; h: number }[]) => ({ duration: 8, props: { a: 1 }, camera, width: 1920, height: 1080 });
    const ok = [{ p: 0, x: 100, y: 100, w: 360, h: 360 }, { p: 1, x: 100, y: 100, w: 200, h: 200 }];
    expect(checkReady(info(ok), { camera: true, ratio: 1 })).toEqual([]);
    const bad = [{ p: 0, x: 100, y: 100, w: 360, h: 360 }, { p: 1, x: 100, y: 100, w: 400, h: 300 }];
    const errors = checkReady(info(bad), { camera: true, ratio: 1 });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("p=1");
    expect(errors[0]).toContain("proportion");
    // without a proportion to keep nothing is checked (older callers)
    expect(checkReady(info(bad), { camera: true })).toEqual([]);
  });
});
