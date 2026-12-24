import { beforeEach, describe, expect, it, vi } from "vitest";
import { contourSegments } from "../src/draw";
import { tokenize } from "../src/highlight";

type MotionApi = typeof import("../src/index").Motion;

async function load(config: Record<string, unknown> = {}): Promise<MotionApi> {
  vi.resetModules();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  (window as any).__motion = undefined;
  (window as any).__MOTION_CONFIG__ = { width: 1920, height: 1080, camera: false, ...config };
  const mod = await import("../src/index");
  return mod.Motion;
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const host = () => {
  const root = document.createElement("div");
  document.body.appendChild(root);
  return root;
};
/** The theme (and the style template's visuals section) is applied when a scene starts. */
const ready = async (Motion: MotionApi) => {
  Motion.scene({ duration: 1, props: {}, render: () => {} });
  await tick();
};
const style = (visuals: Record<string, Record<string, string | number | boolean>>) => ({
  id: "t",
  name: "T",
  global: { palette: {}, radius: {}, font: { heading: "Rubik", body: "Poppins" } },
  visuals,
});

const SAMPLE = `const total = items.map((x) => x.price).reduce((a, b) => a + b, 0); // sum\nconsole.log("done", 42);`;

describe("window chrome", () => {
  beforeEach(() => vi.restoreAllMocks());

  it.each([
    ["code", (M: MotionApi, r: HTMLElement) => M.visual.code(r, { x: 0, y: 0, w: 900, code: "a = 1", language: "python" })],
    ["diff", (M: MotionApi, r: HTMLElement) => M.visual.diff(r, { x: 0, y: 0, w: 900, lines: [{ op: "+", text: "x" }] })],
    ["terminal", (M: MotionApi, r: HTMLElement) => M.visual.terminal(r, { x: 0, y: 0, w: 900, lines: [{ type: "cmd", text: "ls" }] })],
    ["browser", (M: MotionApi, r: HTMLElement) => M.visual.browser(r, { x: 0, y: 0, w: 900, h: 600, url: "vlamaz.com" })],
  ])("%s is drawn in the same macOS window: red, yellow and green dots", async (_n, make) => {
    const Motion = await load();
    const v = make(Motion, host());
    const dots = Array.from(v.el.querySelectorAll("[data-mo-dot]")) as HTMLElement[];
    expect(dots.map((d) => d.getAttribute("data-mo-dot"))).toEqual(["red", "yellow", "green"]);
    expect(dots.map((d) => d.style.background.toLowerCase())).toEqual(["rgb(255, 95, 87)", "rgb(254, 188, 46)", "rgb(40, 200, 64)"]);
    expect(dots.every((d) => d.style.width === "18px" && d.style.borderRadius === "9999px")).toBe(true);
    expect(v.el.style.borderRadius).toBe("16px");
  });

  it("the style template tunes the chrome (radius, dot size) with no change in the clip", async () => {
    const Motion = await load({ style: style({ window: { radius: 30, dot: 24 } }) });
    await ready(Motion);
    const v = Motion.visual.code(host(), { x: 0, y: 0, w: 900, code: "x" });
    expect(v.el.style.borderRadius).toBe("30px");
    expect((v.el.querySelector("[data-mo-dot]") as HTMLElement).style.width).toBe("24px");
  });

  it("a window reports its content area so another visual can sit inside", async () => {
    const Motion = await load();
    const v = Motion.visual.browser(host(), { x: 100, y: 200, w: 900, h: 600, url: "u" });
    expect(v.content.x).toBe(100);
    expect(v.content.y).toBeGreaterThan(200 + 56);
    expect(v.content.w).toBe(900);
  });
});

describe("code window", () => {
  it("types the code out character by character and ends with all of it", async () => {
    const Motion = await load();
    const v = Motion.visual.code(host(), { x: 0, y: 0, w: 1400, code: SAMPLE, language: "js", filename: "sum.js" });
    const shown = (k: number) => {
      v.update(k);
      return Array.from(v.el.querySelectorAll("span:not([data-mo-caret])")).reduce((n, s) => n + (s.textContent?.length ?? 0), 0);
    };
    const counts = [0, 0.2, 0.4, 0.6, 0.8, 1].map(shown);
    for (let i = 1; i < counts.length; i++) expect(counts[i]).toBeGreaterThanOrEqual(counts[i - 1]);
    expect(counts[0]).toBe(0);
    expect(counts.at(-1)).toBe(SAMPLE.replace("\n", "").length);
    expect(v.el.textContent).toContain("console.log");
    expect(v.el.textContent).toContain("sum.js");
  });

  it("is a pure function of k: same k, same DOM, in any order", async () => {
    const Motion = await load();
    const v = Motion.visual.code(host(), { x: 0, y: 0, w: 1400, code: SAMPLE, language: "js" });
    v.update(0.55);
    const a = v.el.outerHTML;
    v.update(1);
    v.update(0.1);
    v.update(0.55);
    expect(v.el.outerHTML).toBe(a);
  });

  it("fits its height to the number of lines and dims the lines that are not highlighted", async () => {
    const Motion = await load();
    const v = Motion.visual.code(host(), { x: 0, y: 0, w: 900, code: "a\nb\nc", highlight: [2] });
    v.update(1);
    expect(parseInt(v.el.style.height)).toBeGreaterThan(56 + 3 * 30);
    const rows = (Array.from(v.el.querySelectorAll("div")) as HTMLElement[]).filter((d) => d.style.whiteSpace === "pre");
    const opac = rows.map((r) => r.style.opacity);
    expect(opac).toContain("0.35");
    expect(opac).toContain("1");
  });

  it("is a component whose code the user can edit, and which keeps the brand colors for tokens", async () => {
    const Motion = await load({ props: { _style: { snippet: { text: "print('hi')" } } } });
    Motion.scene({
      duration: 2,
      props: {},
      setup: (ctx) => ({ c: Motion.visual.code(ctx.root, { name: "snippet", x: 100, y: 100, w: 900, code: "let a = 1", language: "js" }) }),
      render: (_ctx, s) => s.c.update(1),
    });
    await tick();
    const info = window.__motion!.components().find((c) => c.id === "snippet")!;
    expect(info.type).toBe("code");
    expect(info.caps).toEqual(expect.arrayContaining(["text", "fontSize", "w", "h"]));
    expect(info.content).toBe("print('hi')");
    expect(document.querySelector('[data-mo-c="snippet"]')!.textContent).toContain("print");
  });
});

describe("highlighter", () => {
  const classes = (code: string, lang: string) => tokenize(code, lang).flat().filter((t) => t.cls !== "plain" && t.cls !== "punct").map((t) => `${t.cls}:${t.text}`);

  it("classifies JavaScript", () => {
    const c = classes(SAMPLE, "js");
    expect(c).toContain("kw:const");
    expect(c).toContain("fn:map");
    expect(c).toContain('str:"done"');
    expect(c).toContain("num:42");
    expect(c).toContain("com:// sum");
  });

  it("classifies Python, JSON keys, shell variables and SQL", () => {
    expect(classes("def f(x):\n    return x  # ok", "python")).toEqual(expect.arrayContaining(["kw:def", "fn:f", "kw:return", "com:# ok"]));
    expect(classes('{"a": 1, "b": true}', "json")).toEqual(expect.arrayContaining(['ty:"a"', "num:1", "kw:true"]));
    expect(classes("echo $HOME", "bash")).toEqual(expect.arrayContaining(["kw:echo", "ty:$HOME"]));
    expect(classes("SELECT id FROM t", "sql")).toEqual(expect.arrayContaining(["kw:SELECT", "kw:FROM"]));
  });

  it("splits tokens at line breaks and keeps unknown languages plain", () => {
    expect(tokenize("a\n/* x\ny */\nb", "js")).toHaveLength(4);
    expect(tokenize("whatever 1", "klingon").flat().every((t) => t.cls === "plain")).toBe(true);
  });
});

describe("terminal and diff", () => {
  it("types commands and shows their output after them", async () => {
    const Motion = await load();
    const v = Motion.visual.terminal(host(), {
      x: 0, y: 0, w: 1000,
      lines: [{ type: "cmd", text: "pnpm test" }, { type: "ok", text: "58 passed" }],
    });
    v.update(0.3);
    expect(v.el.textContent).not.toContain("58 passed");
    v.update(1);
    expect(v.el.textContent).toContain("pnpm test");
    expect(v.el.textContent).toContain("58 passed");
    expect(v.el.textContent).toContain("$");
  });

  it("marks added and removed lines", async () => {
    const Motion = await load();
    const v = Motion.visual.diff(host(), { x: 0, y: 0, w: 1000, lines: [{ op: "-", text: "a = 1" }, { op: "+", text: "a = 2" }, { op: " ", text: "b" }] });
    v.update(1);
    expect(v.el.innerHTML).toContain("color-mix");
    expect(v.el.textContent).toContain("+");
    expect(v.el.textContent).toContain("a = 2");
  });
});

describe("widgets", () => {
  it("stat counts up to its value with separators", async () => {
    const Motion = await load();
    const v = Motion.visual.stat(host(), { x: 0, y: 0, w: 600, value: 12345, label: "users", prefix: "$", delta: "+12%" });
    v.update(0);
    expect(v.el.textContent).toContain("$0");
    v.update(1);
    expect(v.el.textContent).toContain("$12,345");
    expect(v.el.textContent).toContain("+12%");
  });

  it("flow lays out nodes and arrows with no coordinates, timeline lights steps in order", async () => {
    const Motion = await load();
    const f = Motion.visual.flow(host(), { x: 0, y: 0, w: 1600, h: 300, nodes: ["Input", "Model", "Output"], loop: true });
    f.update(1);
    expect(f.el.querySelectorAll("line")).toHaveLength(2);
    expect(f.el.textContent).toContain("Model");
    const t = Motion.visual.timeline(host(), { x: 0, y: 0, w: 1600, steps: ["a", { label: "b", sub: "later" }, "c"] });
    t.update(0.05);
    const nodes = Array.from(t.el.children).filter((c) => (c as HTMLElement).style.borderRadius === "9999px") as HTMLElement[];
    expect(nodes[2].style.background).not.toBe("var(--accent)");
    t.update(1);
    expect(nodes.every((n) => n.style.background === "var(--accent)")).toBe(true);
  });

  it("pie sweeps its slices and lists percentages", async () => {
    const Motion = await load();
    const v = Motion.visual.pie(host(), { x: 0, y: 0, w: 1000, h: 600, labels: ["a", "b"], values: [1, 3], donut: true });
    v.update(0);
    expect(Array.from(v.el.querySelectorAll("path")).every((p) => p.getAttribute("opacity") === "0")).toBe(true);
    v.update(1);
    expect(Array.from(v.el.querySelectorAll("path")).every((p) => p.getAttribute("opacity") === "1")).toBe(true);
    expect(v.el.textContent).toContain("75%");
  });
});

describe("Motion.draw (themed figures)", () => {
  /** Gradient descent on f(x, y) = x^2 + 4 y^2, the example figure. */
  const f = (x: number, y: number) => x * x + 4 * y * y;
  const build = (Motion: MotionApi, root: HTMLElement) => {
    const fig = Motion.draw.figure(root, { name: "loss surface", x: 100, y: 100, w: 1000, h: 700 });
    fig.axes({ xRange: [-3, 3], yRange: [-2, 2], xLabel: "w1", yLabel: "w2" });
    const c = fig.contour(f, { levels: 6 });
    const steps: [number, number][] = [[-2.5, 1.5]];
    for (let i = 0; i < 12; i++) {
      const [x, y] = steps[i];
      steps.push([x - 0.1 * 2 * x, y - 0.1 * 8 * y]);
    }
    const p = fig.path(steps, { arrows: true });
    const e = fig.ellipse(0, 0, 2, 1, 0);
    const a = fig.arrow([0, 0], [2, 0], { label: "v1" });
    return { fig, handles: [c, p, e, a], steps };
  };

  it("contour of x^2 + 4y^2 gives nested closed level sets", () => {
    const n = 60;
    const vals: number[][] = [];
    for (let j = 0; j <= n; j++) {
      vals.push(Array.from({ length: n + 1 }, (_, i) => f(-3 + (6 * i) / n, 2 - (4 * j) / n)));
    }
    const segs = contourSegments(vals, 4);
    expect(segs.length).toBeGreaterThan(40);
    // every point of the level set is on x^2 + 4y^2 = 4 (within one grid cell)
    for (const [a, b] of segs) {
      const x = -3 + (6 * a) / n;
      const y = 2 - (4 * b) / n;
      expect(Math.abs(f(x, y) - 4)).toBeLessThan(0.5);
    }
    expect(contourSegments(vals, 1e9)).toHaveLength(0);
  });

  it("a figure is ONE component with one part per primitive", async () => {
    const Motion = await load();
    Motion.scene({ duration: 2, props: {}, setup: (ctx) => build(Motion, ctx.root), render: (_c, s) => s.handles.forEach((h) => h.update(1)) });
    await tick();
    const list = window.__motion!.components();
    const figure = list.find((c) => c.id === "loss surface")!;
    expect(figure.type).toBe("custom");
    expect(figure.members).toHaveLength(5); // axes, contour, path, ellipse, arrow
    expect(list.filter((c) => c.type === "part")).toHaveLength(5);
  });

  it("descent steps decrease the loss and the path is drawn on with k", async () => {
    const Motion = await load();
    const root = host();
    const { handles, steps } = build(Motion, root);
    const losses = steps.map(([x, y]) => f(x, y));
    for (let i = 1; i < losses.length; i++) expect(losses[i]).toBeLessThan(losses[i - 1]);
    handles[1].update(0);
    const path = root.querySelector("path[stroke-dasharray='1']") as SVGElement;
    expect(path).not.toBeNull();
  });

  it("uses only theme tokens: no hex colors, and the template restyles it", async () => {
    const Motion = await load();
    const root = host();
    const { handles } = build(Motion, root);
    handles.forEach((h) => h.update(1));
    // the only hex values are the template's own series colors, resolved at build time (never typed in the figure)
    const allowed = new Set(["#FCA702", "#21D6EF", "#F19586", "#A78BFA", "#7EE787", "#3B82F6"]);
    for (const hex of root.innerHTML.match(/#[0-9a-f]{3,8}\b/gi) ?? []) expect(allowed.has(hex.toUpperCase())).toBe(true);
    const before = (root.querySelector("path[stroke-dasharray='1']") as SVGElement).getAttribute("stroke-width");

    const Styled = await load({ style: style({ draw: { curveWidth: 11 } }) });
    await ready(Styled);
    const root2 = host();
    const out = build(Styled, root2);
    out.handles.forEach((h) => h.update(1));
    const after = (root2.querySelector("path[stroke-dasharray='1']") as SVGElement).getAttribute("stroke-width");
    expect(before).not.toBe(after);
    expect(after).toBe("11");
  });

  it("asks for axes first", async () => {
    const Motion = await load();
    const fig = Motion.draw.figure(host(), { x: 0, y: 0, w: 400, h: 300 });
    expect(() => fig.point(1, 1)).toThrow(/axes/);
  });
});
