import { describe, expect, it, vi } from "vitest";
import { MAX_RETRIES, PipelineError, replyFromTerminal, runClipPipeline, type PipelineDeps } from "../src/lib/pipeline";
import { normalizePlan } from "../src/lib/prompts";
import { clipStarts, estimateSpeechSeconds, locate, totalDuration } from "../src/lib/timeline";
import { batchName, slugify } from "../src/lib/persist";

const GOOD_HTML = `<!doctype html><html><head><meta charset="utf-8"></head><body><script>Motion.scene({ duration: 5, props: { t: "x" }, render(c){} });</script></body></html>`;
const fenced = (h: string) => "```html\n" + h + "\n```";
const OK = { errors: [], info: { duration: 5, props: { t: "x" }, camera: null } };

function deps(over: Partial<PipelineDeps>): PipelineDeps & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    call: vi.fn(async (req) => {
      calls.push(req.prompt);
      return fenced(GOOD_HTML);
    }),
    validate: vi.fn(async () => OK),
    onStatus: vi.fn(),
    ...over,
  };
}

describe("replyFromTerminal", () => {
  it("returns the text of a result, however large", () => {
    const big = "x".repeat(200_000);
    expect(replyFromTerminal({ kind: "event", event: { type: "result", id: "j", text: big } })).toBe(big);
  });
  it("turns an error event into a PipelineError that keeps its kind and retry hint", () => {
    const env = { kind: "event", event: { type: "error", id: "j", kind: "rate_limited", message: "limit", retry_after_sec: 60 } } as const;
    try {
      replyFromTerminal(env);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(PipelineError);
      expect((e as PipelineError).kind).toBe("rate_limited");
      expect((e as PipelineError).retryAfterSec).toBe(60);
    }
  });
  it("reports an internal error when no terminal envelope came back", () => {
    expect(() => replyFromTerminal(null)).toThrow(/finished without a result/);
    expect(() => replyFromTerminal({ kind: "started" })).toThrow(PipelineError);
  });
});

describe("runClipPipeline", () => {
  it("returns on the first good attempt with one model call", async () => {
    const d = deps({});
    const r = await runClipPipeline({ system: "s", prompt: "p" }, d);
    expect(r.attempts).toBe(1);
    expect(d.call).toHaveBeenCalledTimes(1);
    expect(r.duration).toBe(5);
  });

  it("retries with the error fed back, then succeeds", async () => {
    let n = 0;
    const d = deps({
      call: vi.fn(async (_req) => {
        n++;
        return n === 1 ? "no html here" : fenced(GOOD_HTML);
      }),
    });
    const r = await runClipPipeline({ system: "s", prompt: "p" }, d);
    expect(r.attempts).toBe(2);
    const second = (d.call as ReturnType<typeof vi.fn>).mock.calls[1][0].prompt as string;
    expect(second).toMatch(/failed validation/);
    expect(second).toMatch(/did not contain an HTML/);
  });

  it("never calls the model more than 1 + MAX_RETRIES times (credit cap)", async () => {
    expect(MAX_RETRIES).toBe(2);
    const d = deps({ call: vi.fn(async () => "still nothing") });
    await expect(runClipPipeline({ system: "s", prompt: "p" }, d)).rejects.toThrow(/Still invalid/);
    expect(d.call).toHaveBeenCalledTimes(3);
  });

  it("local lint failures retry without running the sandbox", async () => {
    const bad = GOOD_HTML.replace("render(c){}", "render(c){ Math.random(); }");
    let n = 0;
    const d = deps({ call: vi.fn(async () => (++n === 1 ? fenced(bad) : fenced(GOOD_HTML))) });
    await runClipPipeline({ system: "s", prompt: "p" }, d);
    expect(d.validate).toHaveBeenCalledTimes(1);
  });

  it("sandbox errors are fed back and retried", async () => {
    let v = 0;
    const d = deps({ validate: vi.fn(async () => (++v === 1 ? { errors: ["Runtime error: boom"] } : OK)) });
    const r = await runClipPipeline({ system: "s", prompt: "p" }, d);
    expect(r.attempts).toBe(2);
    expect(d.calls[1]).toMatch(/boom/);
  });

  it("does not retry on connector errors such as rate limits", async () => {
    const d = deps({
      call: vi.fn(async () => {
        throw new PipelineError("limit", "rate_limited", 60);
      }),
    });
    await expect(runClipPipeline({ system: "s", prompt: "p" }, d)).rejects.toMatchObject({ kind: "rate_limited", retryAfterSec: 60 });
    expect(d.call).toHaveBeenCalledTimes(1);
  });
});

describe("normalizePlan", () => {
  it("keeps good entries, drops empty ones, clamps durations", () => {
    const plan = normalizePlan({ clips: [{ title: "A", speech: " hello ", idea: "bars", durationSec: 500 }, { speech: "" }, { speech: "x", durationSec: "nope" }, null] });
    expect(plan).toHaveLength(2);
    expect(plan[0]).toMatchObject({ title: "A", speech: "hello", durationSec: 60 });
    expect(plan[1].durationSec).toBe(8);
    expect(plan[1].title).toBe("Clip 2");
  });
  it("returns [] for junk", () => {
    expect(normalizePlan(null)).toEqual([]);
    expect(normalizePlan({ clips: "x" })).toEqual([]);
  });
});

describe("timeline math", () => {
  const clips = [{ durationSec: 4 }, { durationSec: 6 }, { durationSec: 2 }];
  it("computes starts and total", () => {
    expect(clipStarts(clips)).toEqual([0, 4, 10]);
    expect(totalDuration(clips)).toBe(12);
  });
  it("locates global time, clamping at the end", () => {
    expect(locate(clips, 0)).toEqual({ index: 0, local: 0 });
    expect(locate(clips, 4)).toEqual({ index: 1, local: 0 });
    expect(locate(clips, 9.5)).toEqual({ index: 1, local: 5.5 });
    expect(locate(clips, 99)).toEqual({ index: 2, local: 2 });
    expect(locate([], 3)).toBeNull();
  });
  it("estimates narration length with sane bounds", () => {
    expect(estimateSpeechSeconds("a b c")).toBe(4);
    expect(estimateSpeechSeconds(Array(1000).fill("w").join(" "))).toBe(30);
  });
});

describe("persist helpers", () => {
  it("names batches sequentially and sortably", () => {
    const d = new Date(2026, 11, 23, 19, 5, 9);
    expect(batchName(3, d)).toBe("0003-20261223-190509");
  });
  it("slugifies project names into safe ids", () => {
    expect(slugify("My First Video!")).toBe("my-first-video");
    expect(slugify("../../etc")).toBe("etc");
    expect(slugify("???")).toBe("project");
  });
});
