import { beforeEach, describe, expect, it, vi } from "vitest";
import { clamp01, seg, stagger } from "../src/ease";

type MotionApi = typeof import("../src/index").Motion;

async function load(config: Record<string, unknown> = {}): Promise<MotionApi> {
  vi.resetModules();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  (window as any).__motion = undefined;
  (window as any).__MOTION_CONFIG__ = { width: 1920, height: 1080, camera: true, ...config };
  const mod = await import("../src/index");
  return mod.Motion;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("easing helpers", () => {
  it("clamps", () => {
    expect(clamp01(-1)).toBe(0);
    expect(clamp01(2)).toBe(1);
  });
  it("seg is 0 before the window, 1 after, eased inside", () => {
    expect(seg(0.1, 0.2, 0.6, "linear")).toBe(0);
    expect(seg(0.8, 0.2, 0.6, "linear")).toBe(1);
    expect(seg(0.4, 0.2, 0.6, "linear")).toBeCloseTo(0.5);
  });
  it("stagger reveals items one after another", () => {
    const early = stagger(0.2, 0, 4, 0, "linear");
    const lateItem = stagger(0.2, 3, 4, 0, "linear");
    expect(early).toBeGreaterThan(0);
    expect(lateItem).toBe(0);
    expect(stagger(1, 3, 4, 0, "linear")).toBe(1);
  });
});

describe("scene runtime", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("renders the same DOM for the same time, in any order (pure function of time)", async () => {
    const Motion = await load();
    Motion.scene({
      duration: 4,
      props: { label: "hi" },
      setup: (ctx) => ({ v: Motion.visual.text(ctx.root, { x: 10, y: 10, w: 800, text: ctx.props.label }) }),
      render: (ctx, s) => s.v.update(ctx.seg(0.25, 0.75)),
    });
    await tick();
    const m = window.__motion!;
    expect(m.ready).toBe(true);
    m.seek(1);
    const a = document.getElementById("mo-root")!.innerHTML;
    m.seek(3.5);
    m.seek(0);
    m.seek(1);
    expect(document.getElementById("mo-root")!.innerHTML).toBe(a);
  });

  it("stretches with the duration override: same progress, different time", async () => {
    const Motion = await load({ duration: 10 });
    const seen: number[] = [];
    Motion.scene({ duration: 5, props: {}, render: (ctx) => void seen.push(ctx.p) });
    await tick();
    expect(window.__motion!.duration).toBe(10);
    window.__motion!.seek(5);
    expect(seen.at(-1)).toBeCloseTo(0.5);
    window.__motion!.setDuration(20);
    window.__motion!.seek(5);
    expect(seen.at(-1)).toBeCloseTo(0.25);
  });

  it("host props override the defaults and setProps rebuilds the DOM", async () => {
    const Motion = await load({ props: { label: "from host" } });
    Motion.scene({
      duration: 2,
      props: { label: "default", extra: 1 },
      setup: (ctx) => Motion.visual.text(ctx.root, { x: 0, y: 0, text: ctx.props.label }),
      render: (ctx, v) => v.update(1),
    });
    await tick();
    expect(document.getElementById("mo-root")!.textContent).toContain("from host");
    window.__motion!.setProps({ label: "edited" });
    expect(document.getElementById("mo-root")!.textContent).toContain("edited");
    expect((window.__motion!.props as any).extra).toBe(1);
  });

  it("interpolates and clamps camera keyframes, and honours camera off", async () => {
    const keys = [
      { p: 0, x: 0, y: 0, w: 100, h: 100 },
      { p: 1, x: 200, y: 0, w: 100, h: 100 },
    ];
    const Motion = await load();
    expect(Motion.cameraAt(keys, 0)!.x).toBe(0);
    expect(Motion.cameraAt(keys, 1)!.x).toBe(200);
    expect(Motion.cameraAt(keys, 0.5)!.x).toBeCloseTo(100);
    expect(Motion.cameraAt(keys, -3)!.x).toBe(0);

    Motion.scene({ duration: 4, props: {}, camera: keys, render: () => {} });
    await tick();
    expect(window.__motion!.cameraAt(2)!.x).toBeCloseTo(100);
    expect(document.querySelector(".mo-camera")).not.toBeNull();

    const off = await load({ camera: false });
    off.scene({ duration: 4, props: {}, camera: keys, render: () => {} });
    await tick();
    expect(window.__motion!.cameraAt(2)).toBeNull();
    expect(document.querySelector(".mo-camera")).toBeNull();
  });

  describe("camera slot as a component", () => {
    const keys = [
      { p: 0, x: 100, y: 100, w: 400, h: 300 },
      { p: 1, x: 300, y: 100, w: 400, h: 300 },
    ];
    const run = async (config: Record<string, unknown> = {}) => {
      const Motion = await load(config);
      Motion.scene({ duration: 4, props: (config.props as any) ?? {}, camera: keys, render: () => {} });
      await tick();
      return window.__motion!;
    };
    const camEl = () => document.querySelector(".mo-camera") as HTMLElement;
    const nudge = async (patch: Record<string, unknown>) => {
      window.postMessage({ target: "motion", type: "nudge", id: "camera", ...patch }, "*");
      await tick();
    };

    it("fades out from the time the host gives (config or message) and is whole before it", async () => {
      const m = await run({ cameraFade: { from: 1, dur: 2 } });
      m.seek(0.5);
      expect(Number(getComputedStyle(camEl()).opacity)).toBe(1);
      m.seek(2);
      expect(Number(getComputedStyle(camEl()).opacity)).toBeCloseTo(0.5);
      m.seek(3.5);
      expect(Number(getComputedStyle(camEl()).opacity)).toBe(0);
      // the host can change or clear it while the clip is open
      window.postMessage({ target: "motion", type: "cameraFade", fade: null }, "*");
      await tick();
      expect(Number(getComputedStyle(camEl()).opacity)).toBe(1);
      window.postMessage({ target: "motion", type: "cameraFade", fade: { from: 0, dur: 4 } }, "*");
      await tick();
      expect(Number(getComputedStyle(camEl()).opacity)).toBeCloseTo(0.1, 0);
    });

    it("fades in from `inAt` and multiplies with the fade-out", async () => {
      const m = await run({ cameraFade: { inAt: 0, inDur: 1, from: 3, dur: 1 } });
      const op = () => Number(getComputedStyle(camEl()).opacity);
      m.seek(0);
      expect(op()).toBe(0);
      m.seek(0.5);
      expect(op()).toBeCloseTo(0.5);
      m.seek(2);
      expect(op()).toBe(1);
      m.seek(3.5);
      expect(op()).toBeCloseTo(0.5);
    });

    it("is the first component, with the look fields and no layer", async () => {
      const m = await run();
      const cam = m.components()[0];
      expect([cam.id, cam.type, cam.movable]).toEqual(["camera", "camera", true]);
      expect(cam.caps).toEqual(["radius", "borderColor", "borderWidth", "opacity"]);
      expect(camEl().getAttribute("data-mo-c")).toBe("camera");
      expect(camEl().style.zIndex).toBe("");
      const off = await load({ camera: false });
      off.scene({ duration: 4, props: {}, camera: keys, render: () => {} });
      await tick();
      expect(window.__motion!.components().some((c) => c.type === "camera")).toBe(false);
    });

    it("takes its look from the style template, with the old look as the fallback", async () => {
      const base = { id: "t", name: "T", global: { palette: {}, radius: {}, font: { heading: "Rubik", body: "Poppins" } } };
      await run({ style: { ...base, camera: { radius: 40, borderColor: "#112233", borderWidth: 7 } } });
      const root = document.getElementById("mo-root")!;
      expect(root.style.getPropertyValue("--cam-radius")).toBe("40px");
      expect(root.style.getPropertyValue("--cam-border-width")).toBe("7px");
      expect(root.style.getPropertyValue("--cam-border-color")).toBe("#112233");
      await run({ style: base });
      const plain = document.getElementById("mo-root")!;
      expect(plain.style.getPropertyValue("--cam-radius")).toBe("var(--r-xl)");
      expect(plain.style.getPropertyValue("--cam-border-width")).toBe("var(--stroke)");
      expect(plain.style.getPropertyValue("--cam-border-color")).toBe("var(--accent)");
      // junk in the template is ignored
      await run({ style: { ...base, camera: { radius: "x", borderColor: "url(javascript:1)", borderWidth: -3 } } });
      const bad = document.getElementById("mo-root")!;
      expect(bad.style.getPropertyValue("--cam-radius")).toBe("var(--r-xl)");
      expect(bad.style.getPropertyValue("--cam-border-color")).toBe("var(--accent)");
      expect(bad.style.getPropertyValue("--cam-border-width")).toBe("0px");
    });

    it("moves and resizes with nudge, and cameraAt reports the placed box", async () => {
      const m = await run();
      expect(m.cameraAt(0)).toEqual({ x: 100, y: 100, w: 400, h: 300 });
      await nudge({ dx: 50, dy: -20 });
      expect(m.cameraAt(0)).toEqual({ x: 150, y: 80, w: 400, h: 300 });
      expect(camEl().style.left).toBe("150px");
      expect(camEl().style.top).toBe("80px");
      // follows the keyframes, offset kept
      expect(m.cameraAt(4)).toEqual({ x: 350, y: 80, w: 400, h: 300 });
      await nudge({ scale: 2 });
      const r = m.cameraAt(0)!;
      expect([r.w, r.h]).toEqual([800, 600]);
      expect(r.x + r.w / 2).toBeCloseTo(150 + 200);
      expect(window.__motion!.components()[0].scale).toBe(2);
    });

    it("keeps the margin from the canvas edges", async () => {
      const m = await run();
      await nudge({ dx: -500, dy: -500, margin: 40 });
      expect(m.cameraAt(0)).toEqual({ x: 40, y: 40, w: 400, h: 300 });
      await nudge({ dx: 5000, dy: 5000 });
      const r = m.cameraAt(0)!;
      expect(r.x + r.w).toBe(1920 - 40);
      expect(r.y + r.h).toBe(1080 - 40);
    });

    it("applies the stored layout and the user's look overrides", async () => {
      const m = await run({ props: { _layout: { camera: { dx: 10, dy: 20 } }, _style: { camera: { radius: 90, borderWidth: 9, borderColor: "#ff0000", opacity: 0.5 } } } });
      expect(m.cameraAt(0)).toEqual({ x: 110, y: 120, w: 400, h: 300 });
      expect(camEl().style.borderRadius).toBe("90px");
      expect(camEl().style.borderWidth).toBe("9px");
      expect(camEl().style.borderColor).toBe("rgb(255, 0, 0)");
      expect(camEl().style.opacity).toBe("0.5");
      expect(m.components()[0].style).toMatchObject({ radius: 90, borderWidth: 9 });
    });

    it("cannot be put in a group", async () => {
      const m = await run({ props: { _groups: { g: { name: "G", members: ["camera", "camera"] } } } });
      expect(m.components().some((c) => c.type === "group")).toBe(false);
    });

    it("the frame and nudged messages carry the placed box", async () => {
      const seen: any[] = [];
      const on = (e: MessageEvent) => e.data?.source === "motion" && seen.push(e.data);
      window.addEventListener("message", on);
      const m = await run();
      await nudge({ dx: 30 });
      window.postMessage({ target: "motion", type: "seek", t: 0 }, "*");
      await tick();
      await tick(); // the frame the seek posts arrives one message later
      window.removeEventListener("message", on);
      void m;
      // (earlier tests' scenes still listen on this window, so look for the message instead of taking the last)
      const nudged = seen.find((x) => x.type === "nudged" && x.camera?.x === 130);
      expect(nudged).toBeTruthy();
      expect(nudged.cameraLook).toHaveProperty("radius");
      expect(seen.some((x) => x.type === "frame" && x.camera?.x === 130 && x.cameraLook)).toBe(true);
    });
  });

  it("reports errors thrown by render instead of crashing the host", async () => {
    const Motion = await load();
    Motion.scene({ duration: 1, props: {}, render: () => { throw new Error("boom"); } });
    await tick();
    expect(window.__motion!.ready).toBe(false);
    expect(window.__motion!.errors.join()).toContain("boom");
  });
});

describe("visuals", () => {
  it("bar chart grows bars to their data height", async () => {
    const Motion = await load();
    const root = document.createElement("div");
    document.body.appendChild(root);
    const v = Motion.visual.bar(root, { x: 0, y: 0, w: 800, h: 500, labels: ["a", "b"], values: [10, 5], yMax: 10 });
    v.update(0);
    const rects = root.querySelectorAll("rect");
    expect(rects[0].getAttribute("height")).toBe("0");
    v.update(1);
    const h0 = Number(rects[0].getAttribute("height"));
    const h1 = Number(rects[1].getAttribute("height"));
    expect(h0).toBeGreaterThan(0);
    expect(h1).toBeCloseTo(h0 / 2, 3);
  });

  it("table reveals every row", async () => {
    const Motion = await load();
    const root = document.createElement("div");
    document.body.appendChild(root);
    const v = Motion.visual.table(root, { x: 0, y: 0, w: 600, columns: ["A", "B"], rows: [[1, 2], [3, 4]] });
    v.update(1);
    const rows = Array.from(v.el.children) as HTMLElement[];
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.style.opacity === "1")).toBe(true);
  });

  it("link draws an arrow between two blocks, ending at the target edge", async () => {
    const Motion = await load();
    const root = document.createElement("div");
    document.body.appendChild(root);
    const a = Motion.visual.block(root, { x: 100, y: 100, w: 200, h: 100, text: "A" });
    const b = Motion.visual.block(root, { x: 700, y: 100, w: 200, h: 100, text: "B" });
    const l = Motion.visual.link(root, { W: 1920, H: 1080, from: a, to: b });
    l.update(1);
    const line = root.querySelector("line")!;
    expect(Number(line.getAttribute("x1"))).toBeGreaterThan(300 - 1);
    expect(Number(line.getAttribute("x2"))).toBeLessThan(700 + 1);
    expect(root.querySelector("polygon")!.getAttribute("opacity")).toBe("1");
  });

  it("math renders KaTeX markup offline", async () => {
    const Motion = await load();
    const root = document.createElement("div");
    document.body.appendChild(root);
    const v = Motion.visual.math(root, { x: 0, y: 0, latex: "E = mc^2" });
    expect(v.el.innerHTML).toContain("katex");
  });

  it("highlights *starred* words in text", async () => {
    const Motion = await load();
    const root = document.createElement("div");
    document.body.appendChild(root);
    const v = Motion.visual.text(root, { x: 0, y: 0, text: "plain *bold* plain" });
    expect(v.el.querySelector(".mo-hl")!.textContent).toBe("bold");
  });
});

describe("components", () => {
  const scene = (Motion: MotionApi) =>
    Motion.scene({
      duration: 4,
      props: { t: "Hello", a: "A", b: "B" },
      setup: (ctx) => {
        const V = Motion.visual;
        const title = V.title(ctx.root, { name: "intro", x: 100, y: 50, w: 800, text: ctx.props.t });
        const a = V.block(ctx.root, { name: "left", x: 100, y: 300, w: 200, h: 100, text: ctx.props.a });
        const b = V.block(ctx.root, { x: 700, y: 300, w: 200, h: 100, text: ctx.props.b });
        const l = V.link(ctx.root, { W: ctx.W, H: ctx.H, from: a, to: b });
        return { title, a, b, l };
      },
      render: (ctx, s) => {
        s.title.update(1);
        s.a.update(1);
        s.b.update(1);
        s.l.update(1);
      },
    });

  it("lists every visual with a stable id, type, name and link ends", async () => {
    const Motion = await load();
    scene(Motion);
    await tick();
    const list = window.__motion!.components();
    expect(list.map((c) => c.id)).toEqual(["intro", "left", "block-2", "link-1"]);
    expect(list[0]).toMatchObject({ type: "title", name: "intro", movable: true });
    expect(list[0].text).toContain("Hello");
    expect(list[3]).toMatchObject({ type: "link", from: "left", to: "block-2", movable: false });
    expect(document.querySelector('[data-mo-c="left"]')).not.toBeNull();
  });

  it("applies saved _layout offsets and shifts block rects so links follow", async () => {
    const plain = await load();
    scene(plain);
    await tick();
    const x1 = Number(document.querySelector("line")!.getAttribute("x1"));

    const Motion = await load({ props: { _layout: { left: { dx: 0, dy: 200 }, bogus: { dx: "x" } } } });
    scene(Motion);
    await tick();
    const el = document.querySelector('[data-mo-c="left"]') as HTMLElement;
    expect(el.style.translate).toBe("0px 200px");
    const line = document.querySelector("line")!;
    expect(Number(line.getAttribute("y1"))).toBeGreaterThan(300);
    expect(Number(line.getAttribute("x1"))).not.toBeNaN();
    void x1;
    expect(window.__motion!.components().find((c) => c.id === "left")).toMatchObject({ dx: 0, dy: 200 });
  });

  it("ignores absurd offsets", async () => {
    const Motion = await load({ props: { _layout: { intro: { dx: 1e12, dy: -1e12 } } } });
    scene(Motion);
    await tick();
    const c = window.__motion!.components().find((x) => x.id === "intro")!;
    expect(Math.abs(c.dx)).toBeLessThanOrEqual(4000);
    expect(Math.abs(c.dy)).toBeLessThanOrEqual(4000);
  });

  it("focus dims the others without changing what a plain render produces", async () => {
    const Motion = await load();
    scene(Motion);
    await tick();
    const root = document.getElementById("mo-root")!;
    window.postMessage({ target: "motion", type: "focus", id: "left" }, "*");
    await tick();
    expect(root.classList.contains("mo-dim")).toBe(true);
    expect(document.querySelector('[data-mo-c="left"]')!.classList.contains("mo-focus")).toBe(true);
    window.postMessage({ target: "motion", type: "focus", id: null }, "*");
    await tick();
    expect(root.classList.contains("mo-dim")).toBe(false);
  });

  it("nudge moves a component live and reports the layout to store", async () => {
    const Motion = await load();
    scene(Motion);
    await tick();
    const seen: any[] = [];
    window.addEventListener("message", (e) => e.data?.source === "motion" && e.data.type === "nudged" && seen.push(e.data));
    window.postMessage({ target: "motion", type: "nudge", id: "intro", dx: 30, dy: -10 }, "*");
    await tick();
    await tick();
    expect((document.querySelector('[data-mo-c="intro"]') as HTMLElement).style.translate).toBe("30px -10px");
    window.postMessage({ target: "motion", type: "nudge", id: "link-1", dx: 5, dy: 5 }, "*");
    await tick();
    expect((document.querySelector('[data-mo-c="link-1"]') as unknown as HTMLElement).style.translate).toBe("");
  });

  it("size multiplier scales a component around its centre and links follow", async () => {
    const Motion = await load({ props: { _layout: { left: { dx: 0, dy: 0, scale: 2 } } } });
    scene(Motion);
    await tick();
    const el = document.querySelector('[data-mo-c="left"]') as HTMLElement;
    expect(el.style.scale).toBe("2");
    const c = window.__motion!.components().find((x) => x.id === "left")!;
    expect(c).toMatchObject({ scale: 2, margin: 0 });
    // block "left" was x=100..300; doubled around its centre (200) it spans 0..400, so the arrow starts further right.
    expect(Number(document.querySelector("line")!.getAttribute("x1"))).toBeGreaterThan(400);
  });

  it("margin keeps a component away from the canvas edges (moves it, then shrinks it if needed)", async () => {
    const Motion = await load({ props: { _layout: { left: { dx: 0, dy: 0, margin: 150 } } } });
    scene(Motion);
    await tick();
    // authored at x=100: pushed right so its left edge is 150 px from the border
    expect((document.querySelector('[data-mo-c="left"]') as HTMLElement).style.translate).toBe("50px");

    const big = await load({ props: { _layout: { left: { dx: 0, dy: 0, scale: 4, margin: 400 } } } });
    scene(big);
    await tick();
    const rect = (document.querySelector('[data-mo-c="left"]') as HTMLElement).style;
    expect(Number(rect.scale)).toBeLessThan(4);
  });

  it("clamps absurd scale and margin", async () => {
    const Motion = await load({ props: { _layout: { intro: { dx: 0, dy: 0, scale: 99, margin: 1e9 } } } });
    scene(Motion);
    await tick();
    const c = window.__motion!.components().find((x) => x.id === "intro")!;
    expect(c.scale).toBe(4);
    expect(c.margin).toBe(400);
  });

  describe("style overrides and layer order", () => {
    const el = (id: string) => document.querySelector(`[data-mo-c="${id}"]`) as HTMLElement;
    const info = (id: string) => window.__motion!.components().find((c) => c.id === id)!;

    it("changes a block's text and size through the visual so the link follows", async () => {
      const Motion = await load({ props: { _style: { left: { text: "Edited *word*", w: 400, h: 120 } } } });
      scene(Motion);
      await tick();
      expect(el("left").textContent).toBe("Edited word");
      expect(el("left").querySelector(".mo-hl")?.textContent).toBe("word");
      // 100 + 400 wide: the arrow now starts further right than with the authored 200 px
      expect(Number(document.querySelector("line")!.getAttribute("x1"))).toBeGreaterThan(500);
    });

    it("applies colors, border, radius, padding and keeps them after a render rewrites the style", async () => {
      const Motion = await load({ props: { _style: { left: { bg: "#112233", borderColor: "#ff0000", borderWidth: 6, radius: 30, padX: 20, padY: 10, color: "#00ff00" } } } });
      scene(Motion);
      await tick();
      const e = el("left");
      expect(e.style.background).toContain("rgb(17, 34, 51)");
      expect(e.style.borderTopColor || e.style.borderColor).toContain("rgb(255, 0, 0)");
      expect(e.style.borderWidth).toBe("6px");
      expect(e.style.borderRadius).toBe("30px");
      expect(e.style.paddingLeft).toBe("20px");
      expect(e.style.paddingTop).toBe("10px");
      expect(e.style.color).toContain("rgb(0, 255, 0)");
      e.style.cssText = "position:absolute;left:100px;top:300px;";
      window.__motion!.seek(1);
      expect(e.style.borderRadius).toBe("30px");
    });

    it("opacity multiplies what the clip animates instead of freezing it", async () => {
      const Motion = await load({ props: { _style: { intro: { opacity: 0.5 } } } });
      Motion.scene({
        duration: 4,
        props: {},
        setup: (ctx) => Motion.visual.text(ctx.root, { name: "intro", x: 0, y: 0, text: "Hi" }),
        render: (ctx, v) => v.update(ctx.p),
      });
      await tick();
      window.__motion!.seek(4);
      expect(Number(el("intro").style.opacity)).toBeCloseTo(0.5, 2);
      window.__motion!.seek(0);
      expect(Number(el("intro").style.opacity)).toBe(0);
      window.__motion!.seek(2);
      const mid = Number(el("intro").style.opacity);
      expect(mid).toBeGreaterThan(0);
      expect(mid).toBeLessThan(0.5);
    });

    it("animate off: hidden before its start, whole from the moment it starts", async () => {
      const mk = async (animate: boolean | undefined) => {
        const Motion = await load({ props: { _style: { intro: animate === undefined ? {} : { animate } } } });
        Motion.scene({
          duration: 4,
          props: {},
          setup: (ctx) => Motion.visual.text(ctx.root, { name: "intro", x: 0, y: 0, text: "Hi" }),
          render: (ctx, v) => v.update(ctx.seg(0.25, 0.75)),
        });
        await tick();
        const at = (t: number) => {
          window.__motion!.seek(t);
          return Number(el("intro").style.opacity);
        };
        return { before: at(0.5), mid: at(2), after: at(3.5) };
      };
      const scripted = await mk(undefined);
      expect(scripted.mid).toBeGreaterThan(0);
      expect(scripted.mid).toBeLessThan(1);
      const off = await mk(false);
      expect(off).toEqual({ before: 0, mid: 1, after: 1 });
      // `true` is not stored: "as the script sets it" is the absence of the override
      const on = await mk(true);
      expect(on.mid).toBeLessThan(1);
      const Motion = await load({ props: { _style: { "link-1": { animate: false } } } });
      scene(Motion);
      await tick();
      expect(info("link-1").caps).not.toContain("animate");
    });

    it("ignores unknown fields, bad colors, absurd numbers and fields a type does not support", async () => {
      const Motion = await load({ props: { _style: { left: { bg: "url(x)", borderColor: "red;x", radius: 1e9, opacity: 9, evil: 1 }, link: 1, "link-1": { bg: "#fff", color: "#abcdef" } } } });
      scene(Motion);
      await tick();
      expect(el("left").style.background).not.toContain("url");
      expect(info("left").style).toMatchObject({ radius: 400, opacity: 1 });
      expect(info("left").style).not.toHaveProperty("evil");
      expect(info("left").style).not.toHaveProperty("bg");
      // links only take color and opacity
      expect((el("link-1") as unknown as HTMLElement).style.background).toBe("");
      expect(info("link-1").caps).toEqual(["color", "opacity"]);
    });

    it("reports what each component supports", async () => {
      const Motion = await load();
      scene(Motion);
      await tick();
      expect(info("left").caps).toEqual(expect.arrayContaining(["text", "color", "bg", "borderColor", "padX", "w", "h"]));
      expect(info("intro").caps).toEqual(expect.arrayContaining(["text", "fontSize", "align"]));
      expect(info("intro").caps).not.toContain("h");
      // the authored text, with its highlight marks, is what the editor shows
      expect(info("left").content).toBe("A");
      expect(info("link-1").content).toBeUndefined();
    });

    it("_order sets z-order, and picking follows it", async () => {
      const Motion = await load({ props: { _order: ["block-2", "left", "ghost"] } });
      scene(Motion);
      await tick();
      expect(Number(el("block-2").style.zIndex)).toBeLessThan(Number(el("left").style.zIndex));
      expect(el("intro").style.zIndex).toBe("");
      const back = await load({ props: { _order: ["left", "block-2"] } });
      scene(back);
      await tick();
      expect(Number(el("left").style.zIndex)).toBeLessThan(Number(el("block-2").style.zIndex));
    });

    it("a group's members share the group's slot", async () => {
      const Motion = await load({ props: { _groups: { g1: { name: "Pair", members: ["left", "block-2"] } }, _order: ["g1", "intro", "left", "block-2"] } });
      scene(Motion);
      await tick();
      // the group is at the back, `intro` in front of both members
      expect(Number(el("intro").style.zIndex)).toBeGreaterThan(Number(el("left").style.zIndex));
      expect(Number(el("intro").style.zIndex)).toBeGreaterThan(Number(el("block-2").style.zIndex));
      expect(Number(el("left").style.zIndex)).toBeLessThan(Number(el("block-2").style.zIndex));
    });

    it("a custom element takes box styles, and its text when it is a leaf", async () => {
      const Motion = await load({ props: { _style: { note: { text: "Changed", bg: "#101010", w: 300 } } } });
      Motion.scene({
        duration: 2,
        props: {},
        setup: (ctx) => {
          const d = document.createElement("div");
          d.style.cssText = "position:absolute;left:10px;top:10px;";
          d.textContent = "Original";
          ctx.root.appendChild(d);
          Motion.component(d, { name: "note" });
        },
        render: () => {},
      });
      await tick();
      expect(el("note").textContent).toBe("Changed");
      expect(el("note").style.width).toBe("300px");
      expect(info("note").caps).toContain("text");
    });
  });

  describe("groups", () => {
    const G = { g1: { name: "Pair", members: ["left", "block-2"] } };
    const el = (id: string) => document.querySelector(`[data-mo-c="${id}"]`) as HTMLElement;
    const info = (id: string) => window.__motion!.components().find((c) => c.id === id)!;

    it("lists the group as a parent of its members", async () => {
      const Motion = await load({ props: { _groups: G } });
      scene(Motion);
      await tick();
      expect(info("g1")).toMatchObject({ type: "group", name: "Pair", members: ["left", "block-2"], movable: true });
      expect(info("left").group).toBe("g1");
      expect(info("intro").group).toBeUndefined();
      // the group's box is the union of its members: 100..900 x 300..400
      expect(window.__motion!.components().map((c) => c.id)).toEqual(["intro", "left", "block-2", "link-1", "g1"]);
    });

    it("a group offset moves every member and links follow", async () => {
      const Motion = await load({ props: { _groups: G, _layout: { g1: { dx: 40, dy: 25 } } } });
      scene(Motion);
      await tick();
      expect(el("left").style.translate).toBe("40px 25px");
      expect(el("block-2").style.translate).toBe("40px 25px");
      expect(el("intro").style.translate).toBe("");
      expect(Number(document.querySelector("line")!.getAttribute("y1"))).toBeGreaterThan(300);
    });

    it("group scale works around the centre of the union and composes with a member's own scale", async () => {
      const Motion = await load({ props: { _groups: G, _layout: { g1: { dx: 0, dy: 0, scale: 2 }, left: { dx: 0, dy: 0, scale: 1.5 } } } });
      scene(Motion);
      await tick();
      // left grows to 50..350 around its own centre, so the union spans 50..900 (centre 475):
      // left (centre 200) moves by (2-1)*(200-475) = -275 and block-2 (centre 800) by +325
      expect(el("left").style.translate).toBe("-275px");
      expect(el("block-2").style.translate).toBe("325px");
      expect(Number(el("left").style.scale)).toBeCloseTo(3);
      expect(Number(el("block-2").style.scale)).toBeCloseTo(2);
    });

    it("group margin keeps the whole group away from the canvas edges", async () => {
      const Motion = await load({ props: { _groups: G, _layout: { g1: { dx: 0, dy: 0, margin: 150 } } } });
      scene(Motion);
      await tick();
      // the group starts at x=100, so it is pushed right by 50 to leave 150 px
      expect(el("left").style.translate).toBe("50px");
      expect(el("block-2").style.translate).toBe("50px");
    });

    it("nudging a group live changes all members and reports the group in the layout", async () => {
      const Motion = await load({ props: { _groups: G } });
      scene(Motion);
      await tick();
      const seen: any[] = [];
      window.addEventListener("message", (e) => e.data?.source === "motion" && e.data.type === "nudged" && seen.push(e.data));
      window.postMessage({ target: "motion", type: "nudge", id: "g1", dx: 10, dy: -5 }, "*");
      await tick();
      await tick();
      expect(el("left").style.translate).toBe("10px -5px");
      expect(seen.at(-1).layout).toMatchObject({ g1: { dx: 10, dy: -5 } });
    });

    it("focusing a group lights all its members, several ids can be focused at once", async () => {
      const Motion = await load({ props: { _groups: G } });
      scene(Motion);
      await tick();
      window.postMessage({ target: "motion", type: "focus", ids: ["g1"] }, "*");
      await tick();
      expect(el("left").classList.contains("mo-focus")).toBe(true);
      expect(el("block-2").classList.contains("mo-focus")).toBe(true);
      expect(el("intro").classList.contains("mo-focus")).toBe(false);
      window.postMessage({ target: "motion", type: "focus", ids: ["intro", "left", "nope"] }, "*");
      await tick();
      expect(el("intro").classList.contains("mo-focus")).toBe(true);
      expect(el("block-2").classList.contains("mo-focus")).toBe(false);
    });

    it("ignores bad groups: unknown members, a member in two groups, a single member, links, id clashes", async () => {
      const Motion = await load({
        props: {
          _groups: {
            a: { name: "A", members: ["intro", "left", "ghost"] },
            b: { name: "B", members: ["left", "block-2"] }, // left is taken by a -> only block-2 stays -> dropped
            c: { name: "C", members: ["block-2", "link-1"] }, // link is not a member -> single member -> dropped
            intro: { name: "clash", members: ["block-2", "left"] },
            d: "nope",
          },
        },
      });
      scene(Motion);
      await tick();
      const groups = window.__motion!.components().filter((c) => c.type === "group");
      expect(groups.map((g) => g.id)).toEqual(["a"]);
      expect(groups[0].members).toEqual(["intro", "left"]);
      expect(info("block-2").group).toBeUndefined();
    });
  });

  describe("custom elements", () => {
    const size = (el: HTMLElement, w: number, h: number) => {
      Object.defineProperty(el, "offsetWidth", { value: w, configurable: true });
      Object.defineProperty(el, "offsetHeight", { value: h, configurable: true });
    };
    const el = (id: string) => document.querySelector(`[data-mo-c="${id}"]`) as HTMLElement;
    const info = (id: string) => window.__motion!.components().find((c) => c.id === id)!;
    /** A scene that draws by hand: `build` gets the root and the Motion API. */
    const draw = (Motion: MotionApi, build: (root: HTMLElement) => void, render: () => void = () => {}) =>
      Motion.scene({ duration: 4, props: {}, setup: (ctx) => void build(ctx.root), render });
    const add = (root: HTMLElement, tag = "div", w = 200, h = 100) => {
      const d = document.createElement(tag);
      d.style.cssText = "position:absolute;left:10px;top:10px;";
      size(d, w, h);
      root.appendChild(d);
      return d;
    };

    it("lists loose elements and moves them with _layout and nudge", async () => {
      const Motion = await load({ props: { _layout: { "custom-1": { dx: 30, dy: 20 } } } });
      draw(Motion, (root) => {
        add(root);
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        root.appendChild(svg);
      });
      await tick();
      const list = window.__motion!.components();
      expect(list.map((c) => [c.id, c.type, c.auto])).toEqual([["custom-1", "custom", true], ["custom-2", "custom", true]]);
      expect(el("custom-1").style.translate).toBe("30px 20px");
      window.postMessage({ target: "motion", type: "nudge", id: "custom-2", dx: 5, dy: 6 }, "*");
      await tick();
      expect(el("custom-2").style.translate).toBe("5px 6px");
    });

    it("skips the camera slot, link labels, scripts, backdrops and scaffolds around a registered visual", async () => {
      const Motion = await load();
      draw(Motion, (root) => {
        const V = Motion.visual;
        const a = V.block(root, { x: 100, y: 300, w: 200, h: 100, text: "A" });
        const b = V.block(root, { x: 700, y: 300, w: 200, h: 100, text: "B" });
        V.link(root, { W: 1920, H: 1080, from: a, to: b, label: "goes to" });
        const bg = add(root, "div", 1920, 1080);
        bg.id = "bg";
        root.appendChild(document.createElement("script"));
        const wrap = add(root);
        V.text(wrap, { x: 0, y: 0, text: "inside" });
        add(root, "div", 50, 50).setAttribute("data-name", "dot");
      });
      await tick();
      const custom = window.__motion!.components().filter((c) => c.type === "custom");
      expect(custom.map((c) => c.name)).toEqual(["dot"]);
      expect(custom[0].auto).toBeUndefined(); // named in the code
    });

    it("a wrapper with children is a figure: the parent component and its parts, which move together", async () => {
      const Motion = await load({ props: { _layout: { "diagram.part-2": { dx: 10, dy: 0 }, diagram: { dx: 100, dy: 0, scale: 2 } } } });
      draw(Motion, (root) => {
        const w = Motion.component(add(root, "div", 400, 200), { name: "diagram" });
        for (const x of [0, 100, 200]) {
          const p = document.createElement("span");
          size(p, 50, 50);
          p.style.cssText = `position:absolute;left:${x}px;`;
          w.appendChild(p);
        }
        w.appendChild(document.createElement("style"));
      });
      await tick();
      expect(info("diagram")).toMatchObject({ type: "custom", name: "diagram", members: ["diagram.part-1", "diagram.part-2", "diagram.part-3"] });
      expect(info("diagram.part-2")).toMatchObject({ type: "part", group: "diagram", local: true, parentScale: 2, dx: 10 });
      // the figure carries the move and the size, the part only its own local offset
      expect(el("diagram").style.translate).toBe("100px");
      expect(el("diagram").style.scale).toBe("2");
      expect(el("diagram.part-1").style.translate).toBe("");
      expect(el("diagram.part-2").style.translate).toBe("10px");
      // a part can be nudged, never given a margin, and cannot join a user group
      window.postMessage({ target: "motion", type: "nudge", id: "diagram.part-1", dx: 4, dy: 4, margin: 300 }, "*");
      await tick();
      expect(el("diagram.part-1").style.translate).toBe("4px 4px");
      expect(info("diagram.part-1").margin).toBe(300);
      expect(el("diagram").style.translate).toBe("100px");
    });

    it("parts: false, one child, and too many children give a single component", async () => {
      const Motion = await load();
      draw(Motion, (root) => {
        const a = Motion.component(add(root), { name: "a", parts: false });
        a.append(document.createElement("i"), document.createElement("i"));
        add(root).append(document.createElement("i"));
        const many = add(root);
        for (let i = 0; i < 61; i++) many.appendChild(document.createElement("i"));
      });
      await tick();
      expect(window.__motion!.components().map((c) => c.type)).toEqual(["custom", "custom", "custom"]);
    });

    it("a figure can be put in a user group, parts cannot", async () => {
      const Motion = await load({ props: { _groups: { g1: { name: "G", members: ["fig", "fig.part-1", "block-1"] } }, _layout: { g1: { dx: 50, dy: 0 } } } });
      draw(Motion, (root) => {
        const w = Motion.component(add(root, "div", 100, 100), { name: "fig" });
        w.append(document.createElement("i"), document.createElement("i"));
        Motion.visual.block(root, { x: 500, y: 500, w: 100, h: 50, text: "b" });
      });
      await tick();
      expect(info("g1").members).toEqual(["fig", "block-1"]);
      expect(el("fig").style.translate).toBe("50px");
      expect(el("fig.part-1").style.translate).toBe("");
    });

    it("focus lights a figure's parts, and keeps the figure around a focused part from dimming it", async () => {
      const Motion = await load();
      draw(Motion, (root) => {
        const w = Motion.component(add(root), { name: "fig" });
        w.append(document.createElement("i"), document.createElement("i"));
      });
      await tick();
      window.postMessage({ target: "motion", type: "focus", ids: ["fig"] }, "*");
      await tick();
      expect(el("fig.part-1").classList.contains("mo-focus")).toBe(true);
      window.postMessage({ target: "motion", type: "focus", ids: ["fig.part-2"] }, "*");
      await tick();
      expect(el("fig").classList.contains("mo-anc")).toBe(true);
      expect(el("fig.part-1").classList.contains("mo-focus")).toBe(false);
      expect(el("fig.part-2").classList.contains("mo-focus")).toBe(true);
    });

    it("a render that rewrites the style keeps the user's offset and size", async () => {
      const Motion = await load({ props: { _layout: { "custom-1": { dx: 30, dy: 0, scale: 2 } } } });
      let node: HTMLElement;
      draw(
        Motion,
        (root) => void (node = add(root)),
        () => void (node.style.cssText = "position:absolute;left:10px;top:10px;"),
      );
      await tick();
      window.__motion!.seek(1);
      expect(node!.style.translate).toBe("30px");
      expect(node!.style.scale).toBe("2");
    });

    it("resizes around the centre even when the clip sets another transform-origin", async () => {
      const centre = async (origin: string) => {
        const Motion = await load({ props: { _layout: { "custom-1": { dx: 0, dy: 0, scale: 2 } } } });
        draw(Motion, (root) => {
          const d = add(root, "div", 200, 100);
          if (origin) d.style.setProperty("transform-origin", origin);
        });
        await tick();
        return el("custom-1").style.translate;
      };
      expect(await centre("")).toBe("");
      expect(await centre("50% 50%")).toBe("");
      // scale 2 around the top-left corner moves the centre by (100, 50); the compensation pulls it back
      expect(await centre("0 0")).toBe("-100px -50px");
      expect(await centre("left top")).toBe("-100px -50px");
      expect(await centre("top left")).toBe("-100px -50px");
    });

    it("an element with no size at setup is measured again once it has one, so the margin works", async () => {
      const Motion = await load({ props: { _layout: { "custom-1": { dx: 0, dy: 0, margin: 150 } } } });
      let node: HTMLElement;
      draw(Motion, (root) => void (node = add(root, "div", 0, 0)));
      await tick();
      expect(node!.style.translate).toBe("");
      size(node!, 200, 100);
      Object.defineProperty(node!, "offsetLeft", { value: 10, configurable: true });
      Object.defineProperty(node!, "offsetTop", { value: 10, configurable: true });
      window.__motion!.seek(1);
      expect(node!.style.translate).toBe("140px 140px");
    });

    it("rendering the same time twice gives the same DOM", async () => {
      const Motion = await load({ props: { _layout: { "custom-1": { dx: 30, dy: 5, scale: 1.5 } } } });
      draw(Motion, (root) => void add(root));
      await tick();
      const root = document.getElementById("mo-root")!;
      window.__motion!.seek(2);
      const a = root.innerHTML;
      window.__motion!.seek(1);
      window.__motion!.seek(2);
      expect(root.innerHTML).toBe(a);
    });
  });

  it("applies the brand palette as CSS variables, including the extra brand colors", async () => {
    const Motion = await load({ style: { id: "t", name: "T", global: { palette: { accent: "#112233", coral: "#F19586", greyLight: "#CFCDD1" }, radius: {}, font: { heading: "Rubik", body: "Poppins" } } } });
    Motion.scene({ duration: 1, props: {}, render: () => {} });
    await tick();
    const root = document.getElementById("mo-root")!;
    expect(root.style.getPropertyValue("--accent")).toBe("#112233");
    expect(root.style.getPropertyValue("--coral")).toBe("#F19586");
    expect(root.style.getPropertyValue("--grey-light")).toBe("#CFCDD1");
    expect(root.style.getPropertyValue("--graphite")).toBe("#39383A");
  });

  it("matrix and table header use the accent variable, not a hard-coded color", async () => {
    const Motion = await load();
    const root = document.createElement("div");
    document.body.appendChild(root);
    const m = Motion.visual.matrix(root, { x: 0, y: 0, w: 300, h: 200, values: [[1, 2], [3, 4]] });
    const t = Motion.visual.table(root, { x: 0, y: 300, w: 400, columns: ["A"], rows: [["1"]] });
    const html = m.el.outerHTML + t.el.outerHTML;
    expect(html).not.toContain("249");
    expect(html).not.toContain("rgba(252");
  });
});
