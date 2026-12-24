import { beforeEach, describe, expect, it, vi } from "vitest";
import { glideAt, glideProgress, lerpColor, lerpSlot, parseColor, toGlide, toSlotState, type SlotState } from "../src/glide";

const look = { radius: 10, borderWidth: 4, borderColor: "rgb(0, 0, 0)", opacity: 1 };
const a: SlotState = { rect: { x: 0, y: 0, w: 200, h: 100 }, look };
const b: SlotState = { rect: { x: 100, y: 50, w: 400, h: 200 }, look: { radius: 30, borderWidth: 8, borderColor: "rgb(255, 255, 255)", opacity: 0.5 } };

describe("glide helpers", () => {
  it("reads hex and rgb colours, and gives up on anything else", () => {
    expect(parseColor("#fca702")).toEqual([252, 167, 2, 1]);
    expect(parseColor("#fff")).toEqual([255, 255, 255, 1]);
    expect(parseColor("rgb(1, 2, 3)")).toEqual([1, 2, 3, 1]);
    expect(parseColor("rgba(1, 2, 3, 0.5)")).toEqual([1, 2, 3, 0.5]);
    expect(parseColor("var(--accent)")).toBeNull();
  });

  it("mixes colours channel by channel and snaps to the nearer one when it cannot read them", () => {
    expect(lerpColor("rgb(0, 0, 0)", "rgb(255, 255, 255)", 0.5)).toBe("rgba(128, 128, 128, 1)");
    expect(lerpColor("var(--a)", "red", 0.2)).toBe("var(--a)");
    expect(lerpColor("var(--a)", "red", 0.8)).toBe("red");
  });

  it("lerps the box and the look together", () => {
    const mid = lerpSlot(a, b, 0.5);
    expect(mid.rect).toEqual({ x: 50, y: 25, w: 300, h: 150 });
    expect(mid.look.radius).toBe(20);
    expect(mid.look.borderWidth).toBe(6);
    expect(mid.look.opacity).toBe(0.75);
    expect(lerpSlot(a, b, 0)).toEqual(a);
    expect(lerpSlot(a, b, 1)).toEqual(b);
  });

  it("starts at the previous clip's state, ends at its own, and stays there after", () => {
    const g = { from: a, dur: 2 };
    expect(glideAt(g, b, 0)).toEqual(a);
    expect(glideAt(g, b, 2)).toEqual(b);
    expect(glideAt(g, b, 9)).toBe(b);
    expect(glideAt(null, b, 0)).toBe(b);
    // eased: slower than linear at the start, symmetric in the middle
    expect(glideProgress(g, 0.5)).toBeLessThan(0.25);
    expect(glideProgress(g, 1)).toBeCloseTo(0.5);
    expect(glideProgress(null, 0)).toBe(1);
  });

  it("accepts a glide only when it is whole", () => {
    expect(toGlide({ from: a, dur: 0.6 })).toEqual({ from: a, dur: 0.6 });
    expect(toGlide({ from: a, dur: 0 })).toBeNull();
    expect(toGlide({ from: a })).toBeNull();
    expect(toGlide({ from: { rect: { x: 0, y: 0, w: 0, h: 10 }, look }, dur: 1 })).toBeNull();
    expect(toGlide({ from: { rect: a.rect }, dur: 1 })).toBeNull();
    expect(toGlide(null)).toBeNull();
    expect(toSlotState("nope")).toBeNull();
  });
});

describe("glide in the scene runtime", () => {
  const keys = [
    { p: 0, x: 100, y: 100, w: 400, h: 300 },
    { p: 1, x: 300, y: 100, w: 400, h: 300 },
  ];
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const camEl = () => document.querySelector(".mo-camera") as HTMLElement;
  const from: SlotState = { rect: { x: 1000, y: 500, w: 200, h: 150 }, look: { radius: 40, borderWidth: 12, borderColor: "rgb(255, 0, 0)", opacity: 1 } };

  async function run(config: Record<string, unknown> = {}) {
    vi.resetModules();
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    (window as any).__motion = undefined;
    (window as any).__MOTION_CONFIG__ = { width: 1920, height: 1080, camera: true, ...config };
    const { Motion } = await import("../src/index");
    Motion.scene({ duration: 4, props: {}, camera: keys, render: () => {} });
    await tick();
    return window.__motion!;
  }

  beforeEach(() => vi.restoreAllMocks());

  it("draws the slot where the previous clip left it, then glides into its own place", async () => {
    const m = await run({ cameraGlide: { from, dur: 1 } });
    m.seek(0);
    expect(camEl().style.left).toBe("1000px");
    expect(camEl().style.width).toBe("200px");
    expect(camEl().style.borderRadius).toBe("40px");
    expect(m.cameraAt(0)).toMatchObject({ x: 1000, y: 500, w: 200, h: 150 });
    m.seek(0.5);
    const x = parseFloat(camEl().style.left);
    expect(x).toBeGreaterThan(100);
    expect(x).toBeLessThan(1000);
    expect(m.cameraAt(0.5)!.x).toBeCloseTo(x, 1);
    m.seek(1);
    // arrived: the clip's own keyframe at p = 0.25 (the keyframes are eased: 100 + 200 * 0.0625), no glide styles left
    expect(camEl().style.left).toBe(`${m.cameraAt(1)!.x}px`);
    expect(m.cameraAt(1)!.x).toBeCloseTo(112.5, 1);
    expect(camEl().style.borderRadius).not.toBe("40px");
    m.seek(3);
    expect(m.cameraAt(3)!.x).toBeCloseTo(287.5, 1);
  });

  it("does not change where the clip's own slot is when the host sends no glide, and the host can set or clear it", async () => {
    const m = await run();
    m.seek(0);
    expect(m.cameraAt(0)).toMatchObject({ x: 100, y: 100 });
    window.postMessage({ target: "motion", type: "cameraGlide", glide: { from, dur: 1 } }, "*");
    await tick();
    expect(camEl().style.left).toBe("1000px");
    window.postMessage({ target: "motion", type: "cameraGlide", glide: null }, "*");
    await tick();
    expect(camEl().style.left).toBe("100px");
  });

  it("reports the clip's own start and end, not the glide, for the next clip to glide from", async () => {
    const posted: any[] = [];
    window.addEventListener("message", (e) => e.data?.source === "motion" && posted.push(e.data));
    const m = await run({ cameraGlide: { from, dur: 1 } });
    await tick();
    const msg = posted.filter((p) => p.type === "edges").at(-1);
    expect(msg.edges.start.rect).toEqual({ x: 100, y: 100, w: 400, h: 300 });
    expect(msg.edges.end.rect).toEqual({ x: 300, y: 100, w: 400, h: 300 });
    m.seek(0);
    expect(m.cameraAt(0)!.x).toBe(1000);
  });
});
