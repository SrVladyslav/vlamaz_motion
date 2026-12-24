import { describe, expect, it } from "vitest";
import { Segmenter, cleanTranscript, downsample, encodeWav16k, insertDictated, rms } from "../src/lib/dictation";

const RATE = 16000;
const block = (level: number, n = 160) => new Float32Array(n).fill(level);
/** `ms` of a constant-level signal, pushed in 10 ms blocks. Returns the chunks the segmenter produced. */
function feed(seg: Segmenter, level: number, ms: number): Float32Array[] {
  const out: Float32Array[] = [];
  for (let i = 0; i < ms / 10; i++) {
    const c = seg.push(block(level));
    if (c) out.push(c);
  }
  return out;
}

describe("Segmenter", () => {
  it("never returns chunks for silence", () => {
    const seg = new Segmenter({ rate: RATE });
    expect(feed(seg, 0.001, 5000)).toHaveLength(0);
    expect(seg.flush()).toBeNull();
  });

  it("cuts a chunk after a pause that follows speech", () => {
    const seg = new Segmenter({ rate: RATE });
    expect(feed(seg, 0.2, 1000)).toHaveLength(0);
    const chunks = feed(seg, 0.001, 1000);
    expect(chunks).toHaveLength(1);
    // about 1 s of speech plus a short tail, not the whole second of silence
    expect(chunks[0].length).toBeGreaterThan(RATE * 1.0);
    expect(chunks[0].length).toBeLessThan(RATE * 1.4);
  });

  it("keeps a brief pause inside one chunk", () => {
    const seg = new Segmenter({ rate: RATE });
    feed(seg, 0.2, 800);
    expect(feed(seg, 0.001, 300)).toHaveLength(0);
    feed(seg, 0.2, 800);
    const rest = seg.flush();
    expect(rest).not.toBeNull();
    expect(rest!.length).toBeGreaterThan(RATE * 1.8);
  });

  it("splits a long monologue at the length limit", () => {
    const seg = new Segmenter({ rate: RATE, maxMs: 5000 });
    expect(feed(seg, 0.2, 12000).length).toBe(2);
  });

  it("ignores a short click and flushes real speech on stop", () => {
    const seg = new Segmenter({ rate: RATE });
    feed(seg, 0.3, 50);
    expect(seg.flush()).toBeNull();
    feed(seg, 0.2, 600);
    expect(seg.flush()).not.toBeNull();
  });

  it("adapts to steady background noise", () => {
    const seg = new Segmenter({ rate: RATE });
    // a quiet hum that is above the minimum threshold once, then learned as the floor
    feed(seg, 0.004, 3000);
    expect(feed(seg, 0.004, 2000)).toHaveLength(0);
    expect(seg.flush()).toBeNull();
  });
});

describe("encodeWav16k", () => {
  it("writes a valid 16 kHz mono PCM16 header", () => {
    const wav = encodeWav16k(new Float32Array([0, 0.5, -0.5, 1, -1]));
    const v = new DataView(wav.buffer);
    const tag = (at: number) => String.fromCharCode(...wav.slice(at, at + 4));
    expect([tag(0), tag(8), tag(12), tag(36)]).toEqual(["RIFF", "WAVE", "fmt ", "data"]);
    expect(v.getUint16(20, true)).toBe(1);
    expect(v.getUint16(22, true)).toBe(1);
    expect(v.getUint32(24, true)).toBe(16000);
    expect(v.getUint16(34, true)).toBe(16);
    expect(v.getUint32(40, true)).toBe(10);
    expect(v.getUint32(4, true)).toBe(wav.length - 8);
    expect(v.getInt16(44 + 2, true)).toBe(16383);
    expect(v.getInt16(44 + 6, true)).toBe(0x7fff);
    expect(v.getInt16(44 + 8, true)).toBe(-0x8000);
  });

  it("downsamples other rates", () => {
    const wav = encodeWav16k(new Float32Array(48000), 48000);
    expect(new DataView(wav.buffer).getUint32(40, true)).toBe(16000 * 2);
  });
});

describe("downsample", () => {
  it("averages and keeps the length ratio", () => {
    const out = downsample(new Float32Array([1, 1, 1, 3, 3, 3]), 6, 2);
    expect(Array.from(out)).toEqual([1, 3]);
  });
  it("returns the input when the rates match", () => {
    const a = new Float32Array(4);
    expect(downsample(a, 16000, 16000)).toBe(a);
  });
});

describe("rms", () => {
  it("is zero for silence and the level for a constant", () => {
    expect(rms(new Float32Array(0))).toBe(0);
    expect(rms(block(0.5))).toBeCloseTo(0.5);
  });
});

describe("cleanTranscript", () => {
  it("drops text without letters or digits and squeezes whitespace", () => {
    expect(cleanTranscript(" . ... ")).toBe("");
    expect(cleanTranscript("♪")).toBe("");
    expect(cleanTranscript("  hello \n world ")).toBe("hello world");
    expect(cleanTranscript("Привіт")).toBe("Привіт");
  });
});

describe("insertDictated", () => {
  it("appends with a space", () => {
    expect(insertDictated("Hello", 5, "world")).toEqual({ value: "Hello world", caret: 11 });
  });
  it("needs no space at the start or after whitespace", () => {
    expect(insertDictated("", 0, "Hi").value).toBe("Hi");
    expect(insertDictated("Hi\n", 3, "there").value).toBe("Hi\nthere");
  });
  it("inserts in the middle and keeps the rest apart", () => {
    const r = insertDictated("ab cd", 2, "XY");
    expect(r.value).toBe("ab XY cd");
    expect(r.value.slice(r.caret)).toBe(" cd");
  });
  it("clamps an out-of-range caret", () => {
    expect(insertDictated("abc", 99, "d").value).toBe("abc d");
    expect(insertDictated("abc", -4, "d").value).toBe("d abc");
  });
});
