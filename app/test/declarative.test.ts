import { describe, expect, it } from "vitest";
import { DIRECTOR_SYSTEM, clipSystemPrompt, directorUserPrompt, generateUserPrompt, normalizeDirector, renderScript, reviseUserPrompt } from "../src/lib/prompts";
import { PipelineError } from "../src/lib/pipeline";
import type { ComponentInfo, StyleTemplate } from "../src/lib/types";

const style = { id: "s", name: "S", global: { palette: {}, radius: {}, font: { heading: "Rubik", body: "Poppins" } } } as unknown as StyleTemplate;
const comp: ComponentInfo = { id: "loss chart", type: "line", name: "loss chart", text: "Loss over epochs", rect: { x: 10, y: 20, w: 300, h: 200 }, dx: 12, dy: -5, scale: 1.5, margin: 40, movable: true };

describe("director output", () => {
  const good = {
    clips: [
      {
        title: "Decoder block",
        brief: "Show how one decoder block processes tokens",
        durationSec: 12,
        script: [
          { at: 0.5, visual: "block", content: "Masked self-attention", note: "slides in" },
          { at: 0, visual: "title", content: "The *decoder* block" },
          { at: 0.9, visual: "weird", content: "Output logits" },
          { at: 0.2, visual: "text", content: "   " },
        ],
      },
      { title: "empty", script: [] },
      "junk",
    ],
  };

  it("keeps valid steps, sorts them by time, fixes unknown visuals and drops empty ones", () => {
    const out = normalizeDirector(good);
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe("Decoder block");
    expect(out[0].speech).toBe("Show how one decoder block processes tokens");
    expect(out[0].durationSec).toBe(12);
    const lines = out[0].idea.split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain("at 0%: title");
    expect(lines[1]).toContain("at 50%: block - Masked self-attention (slides in)");
    expect(lines[2]).toContain("text - Output logits");
  });

  it("keeps the code-family, widget and custom visuals instead of turning them into text", () => {
    const out = normalizeDirector({
      clips: [{ title: "t", script: ["code", "diff", "terminal", "browser", "stat", "callout", "timeline", "flow", "pie", "custom"].map((visual, i) => ({ at: i / 10, visual, content: "x" })) }],
    });
    const kinds = out[0].idea.split("\n").map((l) => /%: (\w+) -/.exec(l)![1]);
    expect(kinds).toEqual(["code", "diff", "terminal", "browser", "stat", "callout", "timeline", "flow", "pie", "custom"]);
  });

  it("the director is told to prefer the window visuals and to use custom only when nothing fits", () => {
    expect(DIRECTOR_SYSTEM).toMatch(/"code" \/ "terminal" \/ "diff" \/ "browser"/);
    expect(DIRECTOR_SYSTEM).toContain("custom");
  });

  it("rejects non-plans and clamps duration", () => {
    expect(normalizeDirector(null)).toEqual([]);
    expect(normalizeDirector({ clips: "x" })).toEqual([]);
    const out = normalizeDirector({ clips: [{ title: "t", durationSec: 9999, script: [{ at: 7, visual: "text", content: "x" }] }] });
    expect(out[0].durationSec).toBe(60);
    expect(out[0].idea).toContain("at 95%");
  });

  it("renders a readable script", () => {
    expect(renderScript([{ at: 0.25, visual: "bar", content: "scores", note: "" }])).toBe("1. at 25%: bar - scores");
  });
});

describe("prompts", () => {
  it("the director sees the canvas and camera, and must answer in json", () => {
    expect(DIRECTOR_SYSTEM).toContain("```json");
    const p = directorUserPrompt("explain attention", { aspect: "9:16", camera: true });
    expect(p).toContain("CANVAS: 1080x1920");
    expect(p).toContain("explain attention");
  });

  it("declarative generation receives the script and the original request", () => {
    const p = generateUserPrompt("declarative", "explain attention", "1. at 0%: title - Attention");
    expect(p).toContain("ANIMATION SCRIPT:\n1. at 0%: title - Attention");
    expect(p).toContain("explain attention");
    expect(clipSystemPrompt({ aspect: "16:9", camera: false, durationSec: 8, mode: "declarative", style })).toContain("MODE: DECLARATIVE");
  });

  it("a component revision names the component and forbids other changes", () => {
    const sys = clipSystemPrompt({ aspect: "16:9", camera: false, durationSec: 8, mode: "manual", style }, true, [comp]);
    expect(sys).toContain('ONE COMPONENT only: "loss chart"');
    expect(sys).toContain("_layout");
    const user = reviseUserPrompt("<html></html>", { a: 1 }, "make it bigger", [comp]);
    expect(user).toContain("COMPONENT TO CHANGE");
    expect(user).toContain("dx=12, dy=-5");
    expect(user).toContain("size multiplier 1.5");
    expect(user).toContain("40px");
    expect(user).toContain("make it bigger");
    expect(reviseUserPrompt("<html></html>", {}, "x")).not.toContain("COMPONENT TO CHANGE");
  });

  it("a group revision names the group and its members and protects _groups", () => {
    const a = { ...comp, id: "a", name: "cell a", group: "g-1" };
    const b = { ...comp, id: "b", name: "cell b", group: "g-1", dx: 0, dy: 0, scale: 1, margin: 0 };
    const g: ComponentInfo = { id: "g-1", type: "group", name: "Matrix", text: "cell a, cell b", rect: null, dx: 30, dy: 0, scale: 2, margin: 0, movable: true, members: ["a", "b"] };
    const sys = clipSystemPrompt({ aspect: "16:9", camera: false, durationSec: 8, mode: "manual", style }, true, [g, a, b]);
    expect(sys).toContain('ONE GROUP of components only: "Matrix"');
    expect(sys).toContain('"cell a", "cell b"');
    expect(sys).toContain("_groups");
    const user = reviseUserPrompt("<html></html>", {}, "spread them", [g, a, b]);
    expect(user).toContain("COMPONENTS TO CHANGE");
    expect(user).toContain("this is a GROUP");
    expect(user).toContain("dx=30");
    expect(user).toContain("group size multiplier 2");
  });

  it("a figure revision names the figure, not its pieces, and asks for Motion.component", () => {
    const f: ComponentInfo = { ...comp, id: "custom-1", type: "custom", name: "flow diagram", members: ["custom-1.part-1", "custom-1.part-2"], auto: true, dx: 0, dy: 0, scale: 1, margin: 0 };
    const p1: ComponentInfo = { ...comp, id: "custom-1.part-1", type: "part", name: "part 1", group: "custom-1", local: true, dx: 0, dy: 0, scale: 1, margin: 0 };
    const p2: ComponentInfo = { ...p1, id: "custom-1.part-2", name: "part 2" };
    const sys = clipSystemPrompt({ aspect: "16:9", camera: false, durationSec: 8, mode: "manual", style }, true, [f, p1, p2]);
    expect(sys).toContain('ONE FIGURE only: "flow diagram"');
    expect(sys).toContain("made of 2 parts");
    expect(sys).toContain('Motion.component(el, { name: "flow diagram" })');
    expect(sys).toContain("no name in the code yet");
    const user = reviseUserPrompt("<html></html>", {}, "bigger", [f, p1, p2]);
    expect(user).toContain("plain HTML/SVG, not a Motion.visual");
    expect(user).toContain("ONE PIECE of the figure");
    expect(user).toContain('register it with Motion.component(el, { name: "flow diagram" })');
  });

  it("a single piece of a figure is an element the clip draws itself", () => {
    const p: ComponentInfo = { ...comp, id: "custom-1.part-1", type: "part", name: "part 1", group: "custom-1", local: true };
    const sys = clipSystemPrompt({ aspect: "16:9", camera: false, durationSec: 8, mode: "manual", style }, true, [p]);
    expect(sys).toContain("one piece of a figure");
    expect(sys).toContain("Motion.component");
  });

  it("several loose components are named together", () => {
    const b = { ...comp, id: "b", name: "other" };
    const sys = clipSystemPrompt({ aspect: "16:9", camera: false, durationSec: 8, mode: "manual", style }, true, [comp, b]);
    expect(sys).toContain('THESE COMPONENTS only: "loss chart", "other"');
  });

  it("a failed pipeline carries the last reply for the job log", () => {
    const e = new PipelineError("bad", "content", null, "<html>last</html>");
    expect(e.detail).toBe("<html>last</html>");
  });
});
