import { describe, expect, it } from "vitest";
import { buildClipDocument, checkReady, extractHtml, extractJson, lintClip, offPaletteColors, repairClip } from "../src/lib/clip";

const GOOD = `<!doctype html><html><head><meta charset="utf-8"></head><body><script>
Motion.scene({ duration: 6, props: { title: "Hi" }, render(ctx){ } });
</script></body></html>`;

describe("extractHtml", () => {
  it("takes the fenced html block", () => {
    expect(extractHtml("Sure!\n```html\n<!doctype html><p>x</p>\n```\nbye")).toBe("<!doctype html><p>x</p>");
  });
  it("accepts a bare document", () => {
    expect(extractHtml("here: <!doctype html><html><body>a</body></html> thanks")).toContain("<body>a</body></html>");
  });
  it("returns null when there is no html", () => {
    expect(extractHtml("I cannot do that.")).toBeNull();
  });
});

describe("extractJson", () => {
  it("parses fenced json", () => {
    expect(extractJson('```json\n{"clips":[1]}\n```')).toEqual({ clips: [1] });
  });
  it("falls back to the outermost braces", () => {
    expect(extractJson('plan: {"a":1} ok')).toEqual({ a: 1 });
  });
  it("returns null for garbage", () => {
    expect(extractJson("no json here")).toBeNull();
  });
});

describe("lintClip", () => {
  it("accepts a valid clip", () => {
    expect(lintClip(GOOD)).toEqual([]);
  });
  it("requires Motion.scene and props", () => {
    expect(lintClip("<p>hi</p>").join(" ")).toMatch(/Motion\.scene/);
    expect(lintClip("<script>Motion.scene({duration:1})</script>").join(" ")).toMatch(/props/);
  });
  it.each([
    ["setTimeout(()=>1,10)", /setTimeout/],
    ["setInterval(f,1)", /setInterval/],
    ["requestAnimationFrame(f)", /requestAnimationFrame/],
    ["Date.now()", /Date\.now/],
    ["Math.random()", /Math\.random/],
    ["new Date()", /new Date/],
  ])("rejects non-deterministic %s", (code, re) => {
    expect(lintClip(GOOD.replace("render(ctx){ }", `render(ctx){ ${code} }`)).join(" ")).toMatch(re);
  });
  it.each([
    ["<style>@keyframes a{}</style>"],
    ["<style>.a{animation: x 1s}</style>"],
    ["<style>.a{transition: all 1s}</style>"],
    ["<script>fetch('/x')</script>"],
    ["<script>new WebSocket('ws://x')</script>"],
    ["<script src='https://cdn.x/y.js'></script>"],
    ["<img src='https://evil.example/p.png'>"],
    ["<link rel='stylesheet' href='a.css'>"],
    ["<iframe src='x'></iframe>"],
    ["<style>.a{background:url(https://x.y/z.png)}</style>"],
    ["<script>eval('1')</script>"],
    ["<script>new Function('return 1')</script>"],
  ])("rejects forbidden construct %s", (snippet) => {
    expect(lintClip(GOOD.replace("<body>", `<body>${snippet}`)).length).toBeGreaterThan(0);
  });
  it("does not reject the SVG namespace URL", () => {
    expect(lintClip(GOOD.replace("<body>", `<body><svg xmlns="http://www.w3.org/2000/svg"></svg>`))).toEqual([]);
  });
  it("rejects two scenes", () => {
    expect(lintClip(GOOD + GOOD).join(" ")).toMatch(/exactly once/);
  });
  it.each([
    ['title: "Animation: how it works"'],
    ['title: "Transition: from state A to state B"'],
    ['caption: "animation: smooth reveal"'],
  ])("does not mistake prose for CSS animation: %s", (prop) => {
    expect(lintClip(GOOD.replace('title: "Hi"', prop))).toEqual([]);
  });
  it.each([
    ["el.style.transition = 'opacity .3s'"],
    ["el.style.animation = 'spin 1s'"],
    ["Object.assign(d.style, { transition: 'all 0.3s ease' })"],
    ["const css = 'animation: spin 2s infinite'"],
  ])("still rejects CSS motion written in script: %s", (code) => {
    expect(lintClip(GOOD.replace("render(ctx){ }", `render(ctx){ ${code} }`)).join(" ")).toMatch(/CSS animation/);
  });
  it("ignores forbidden words that only appear in comments", () => {
    const code = "// no Math.random() or fetch(x) here\n/* Date.now() is not used */";
    expect(lintClip(GOOD.replace("render(ctx){ }", `render(ctx){\n${code}\n}`))).toEqual([]);
    expect(lintClip(GOOD.replace("<body>", "<body><!-- <iframe src='x'> -->"))).toEqual([]);
  });
  it("still sees a forbidden call after a // inside a string URL", () => {
    const code = "const u = 'https://example.com/a'; Math.random();";
    expect(lintClip(GOOD.replace("render(ctx){ }", `render(ctx){ ${code} }`)).join(" ")).toMatch(/Math\.random/);
  });
});

describe("repairClip", () => {
  it("removes a duplicate SDK script tag and adds a doctype", () => {
    const r = repairClip(`<html><head><script src="motion-sdk.js"></script></head><body></body></html>`);
    expect(r.html).not.toMatch(/motion-sdk\.js/);
    expect(r.html.toLowerCase()).toContain("<!doctype html>");
    expect(r.fixed.length).toBeGreaterThan(0);
  });
  it("leaves a good clip untouched", () => {
    expect(repairClip(GOOD)).toEqual({ html: GOOD, fixed: [] });
  });
});

describe("buildClipDocument", () => {
  const cfg = { width: 1920, height: 1080, camera: true };
  it("injects config and SDK right after <head>, before the clip's own script", () => {
    const doc = buildClipDocument(GOOD, cfg, "window.Motion={};");
    const sdkAt = doc.indexOf("window.Motion={};");
    expect(doc.indexOf("__MOTION_CONFIG__")).toBeLessThan(sdkAt);
    expect(sdkAt).toBeLessThan(doc.indexOf("Motion.scene"));
  });
  it("cannot be broken out of by '</script>' in the SDK or in props", () => {
    const doc = buildClipDocument(GOOD, { ...cfg, props: { x: "</script><script>alert(1)</script>" } }, 'var s="</script><b>";');
    expect((doc.match(/<\/script>/g) ?? []).length).toBe(3); // config + sdk + clip's own
    expect(doc).not.toContain("</script><script>alert(1)");
  });
  it("wraps fragments without head", () => {
    const doc = buildClipDocument("<script>Motion.scene({})</script>", cfg, "x");
    expect(doc.startsWith("<!doctype html>")).toBe(true);
    expect(doc).toContain("__MOTION_CONFIG__");
  });
});

describe("checkReady", () => {
  const info = { duration: 8, props: { a: 1 }, camera: null, width: 1920, height: 1080 };
  it("passes a good clip", () => expect(checkReady(info, { camera: false })).toEqual([]));
  it("rejects empty props", () => expect(checkReady({ ...info, props: {} }, { camera: false }).join()).toMatch(/props/));
  it("rejects absurd durations", () => {
    expect(checkReady({ ...info, duration: 0.1 }, { camera: false }).length).toBe(1);
    expect(checkReady({ ...info, duration: 9999 }, { camera: false }).length).toBe(1);
  });
  it("requires camera keyframes when the camera is on, inside the canvas", () => {
    expect(checkReady(info, { camera: true }).join()).toMatch(/camera/);
    const ok = { ...info, camera: [{ p: 0, x: 100, y: 100, w: 500, h: 300 }] };
    expect(checkReady(ok, { camera: true })).toEqual([]);
    const out = { ...info, camera: [{ p: 0, x: 1800, y: 100, w: 500, h: 300 }] };
    expect(checkReady(out, { camera: true }).join()).toMatch(/outside/);
  });
});

describe("window chrome and style tokens", () => {
  it("rejects a hand-drawn macOS window, and points to the visuals", () => {
    const hand = GOOD.replace("<body>", '<body><div style="background:#FF5F57;border-radius:50%"></div>');
    expect(lintClip(hand).join(" ")).toMatch(/Motion\.visual\.code/);
    expect(lintClip(GOOD.replace("<body>", "<body><!-- #ff5f57 -->"))).toEqual([]);
  });

  it("lists hex colors that are not in the style (palette or series)", () => {
    const style = { global: { palette: { accent: "#FCA702", text: "#F7F7F7" }, series: ["#21D6EF"], radius: {}, font: { heading: "Rubik", body: "Poppins" } } };
    const html = GOOD.replace("<body>", '<body><i style="color:#fca702"></i><i style="color:#21d6ef"></i><i style="color:#f00"></i><i style="color:#123456"></i>');
    expect(offPaletteColors(html, style).sort()).toEqual(["#123456", "#ff0000"]);
    expect(offPaletteColors(GOOD, style)).toEqual([]);
  });
});
