/**
 * Dictation: record the microphone, cut it into short chunks at pauses, and have each chunk transcribed by the
 * speech engine on the backend. The pure helpers (segmenter, WAV encoder, text insertion) are separate from the
 * browser plumbing so they can be tested.
 */
import { api } from "./tauri";

export const TARGET_RATE = 16000;

export function rms(block: Float32Array): number {
  if (block.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < block.length; i++) sum += block[i] * block[i];
  return Math.sqrt(sum / block.length);
}

export interface SegmenterOptions {
  /** Sample rate of the blocks pushed in. */
  rate: number;
  /** A pause this long after speech ends a chunk. */
  silenceMs?: number;
  /** A chunk never gets longer than this, even if the speaker does not pause. */
  maxMs?: number;
  /** Less speech than this in a chunk counts as noise and is dropped. */
  minSpeechMs?: number;
  /** Silence kept at the start and end of a chunk so words are not clipped. */
  padMs?: number;
}

/**
 * Cuts a stream of microphone blocks into chunks of speech. A block counts as speech when its level is clearly
 * above a slowly adapting noise floor. Chunks with no speech are never returned, so silence costs nothing.
 */
export class Segmenter {
  private blocks: Float32Array[] = [];
  private total = 0;
  private speech = 0;
  private silenceRun = 0;
  private floor = 0.003;
  private readonly silence: number;
  private readonly max: number;
  private readonly minSpeech: number;
  private readonly pad: number;

  constructor(o: SegmenterOptions) {
    const ms = (v: number) => Math.round((o.rate * v) / 1000);
    this.silence = ms(o.silenceMs ?? 800);
    this.max = ms(o.maxMs ?? 25000);
    this.minSpeech = ms(o.minSpeechMs ?? 250);
    this.pad = ms(o.padMs ?? 250);
  }

  /** The level above which a block is speech. */
  get threshold(): number {
    return Math.max(0.01, this.floor * 3);
  }

  /** Feeds one block; returns a finished chunk when a pause or the length limit ends one. */
  push(block: Float32Array): Float32Array | null {
    const loud = rms(block) > this.threshold;
    if (loud) {
      this.speech += block.length;
      this.silenceRun = 0;
    } else {
      this.silenceRun += block.length;
      this.floor = this.floor * 0.95 + rms(block) * 0.05;
    }
    this.blocks.push(block);
    this.total += block.length;

    if (this.speech === 0) {
      // nothing said yet: keep only a short lead-in instead of growing forever
      while (this.total - this.blocks[0].length >= this.pad) this.total -= this.blocks.shift()!.length;
      return null;
    }
    if (this.speech >= this.minSpeech && this.silenceRun >= this.silence) return this.take();
    if (this.total >= this.max) return this.take();
    return null;
  }

  /** What is left when recording stops (null if it holds no speech). */
  flush(): Float32Array | null {
    return this.speech >= this.minSpeech ? this.take() : this.reset();
  }

  private take(): Float32Array {
    const all = new Float32Array(this.total);
    let at = 0;
    for (const b of this.blocks) {
      all.set(b, at);
      at += b.length;
    }
    this.reset();
    // trim the trailing silence down to a short tail
    const keep = Math.max(0, all.length - Math.max(0, this.trailingSilence(all) - this.pad));
    return keep < all.length ? all.slice(0, keep) : all;
  }

  private trailingSilence(all: Float32Array): number {
    const t = this.threshold;
    const step = 160;
    let n = 0;
    for (let end = all.length; end > 0; end -= step) {
      const part = all.subarray(Math.max(0, end - step), end);
      if (rms(part) > t) break;
      n += part.length;
    }
    return n;
  }

  private reset(): null {
    this.blocks = [];
    this.total = 0;
    this.speech = 0;
    this.silenceRun = 0;
    return null;
  }
}

/** Averages samples down to `to` Hz (a box filter: enough for speech recognition). */
export function downsample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return input;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const a = Math.floor(i * ratio);
    const b = Math.min(input.length, Math.max(a + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = a; j < b; j++) sum += input[j];
    out[i] = sum / (b - a);
  }
  return out;
}

/** A 16 kHz, mono, 16-bit PCM WAV file. */
export function encodeWav16k(samples: Float32Array, fromRate: number = TARGET_RATE): Uint8Array {
  const pcm = downsample(samples, fromRate, TARGET_RATE);
  const out = new Uint8Array(44 + pcm.length * 2);
  const v = new DataView(out.buffer);
  const tag = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  tag(0, "RIFF");
  v.setUint32(4, 36 + pcm.length * 2, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, TARGET_RATE, true);
  v.setUint32(28, TARGET_RATE * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  tag(36, "data");
  v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return out;
}

/** Text from the engine, or "" when it is only punctuation or a stray symbol. */
export function cleanTranscript(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  return /[\p{L}\p{N}]/u.test(t) ? t : "";
}

/** Puts `text` into `value` at `pos` with sensible spacing. Returns the new value and the caret after the text. */
export function insertDictated(value: string, pos: number, text: string): { value: string; caret: number } {
  const at = Math.max(0, Math.min(value.length, pos));
  const left = value.slice(0, at);
  const right = value.slice(at);
  const lead = left !== "" && !/\s$/.test(left) ? " " : "";
  const tail = right !== "" && !/^\s/.test(right) ? " " : "";
  const added = lead + text + tail;
  return { value: left + added + right, caret: left.length + lead.length + text.length + tail.length };
}

export interface DictationHandlers {
  /** A transcribed batch, in speaking order. */
  onText(text: string): void;
  /** Loudness of the last few tens of milliseconds, 0 to 1. */
  onLevel(level: number): void;
  /** True while at least one chunk waits for the engine. */
  onBusy(busy: boolean): void;
  onError(message: string): void;
}

export class MicDenied extends Error {}

/** One live recording. Create with `Dictation.start`, end with `stop` (which waits for the last batch). */
export class Dictation {
  private pending = 0;
  private chain: Promise<void> = Promise.resolve();
  private stopped = false;
  private peak = 0;
  private peakSamples = 0;

  private constructor(
    private readonly ctx: AudioContext,
    private readonly stream: MediaStream,
    private readonly node: AudioWorkletNode,
    private readonly seg: Segmenter,
    private readonly h: DictationHandlers,
  ) {
    node.port.onmessage = (e: MessageEvent<Float32Array>) => this.onBlock(e.data);
  }

  static async start(h: DictationHandlers): Promise<Dictation> {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (e) {
      throw new MicDenied(String(e));
    }
    try {
      let ctx: AudioContext;
      try {
        ctx = new AudioContext({ sampleRate: TARGET_RATE });
      } catch {
        ctx = new AudioContext(); // the platform picks its own rate; chunks are downsampled when encoded
      }
      await ctx.audioWorklet.addModule(`${import.meta.env.BASE_URL}pcm-recorder.worklet.js`);
      const src = ctx.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(ctx, "pcm-recorder", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 });
      const mute = ctx.createGain();
      mute.gain.value = 0;
      src.connect(node);
      node.connect(mute).connect(ctx.destination);
      await ctx.resume();
      return new Dictation(ctx, stream, node, new Segmenter({ rate: ctx.sampleRate }), h);
    } catch (e) {
      stream.getTracks().forEach((t) => t.stop());
      throw e;
    }
  }

  private onBlock(block: Float32Array) {
    if (this.stopped) return;
    this.peak = Math.max(this.peak, rms(block));
    this.peakSamples += block.length;
    if (this.peakSamples >= this.ctx.sampleRate * 0.05) {
      this.h.onLevel(Math.min(1, this.peak * 6));
      this.peak = 0;
      this.peakSamples = 0;
    }
    const chunk = this.seg.push(block);
    if (chunk) this.enqueue(chunk);
  }

  private enqueue(samples: Float32Array) {
    const wav = encodeWav16k(samples, this.ctx.sampleRate);
    if (this.pending++ === 0) this.h.onBusy(true);
    this.chain = this.chain.then(async () => {
      try {
        const text = cleanTranscript(await api.audioTranscribe(wav));
        if (text) this.h.onText(text);
      } catch (e) {
        this.h.onError(String(e));
      } finally {
        if (--this.pending === 0) this.h.onBusy(false);
      }
    });
  }

  /** Ends the recording, transcribes what is left and resolves when the last batch has been delivered. */
  async stop(): Promise<void> {
    if (this.stopped) return this.chain;
    this.stopped = true;
    this.node.port.onmessage = null;
    this.stream.getTracks().forEach((t) => t.stop());
    void this.ctx.close();
    const rest = this.seg.flush();
    if (rest) this.enqueue(rest);
    await this.chain;
  }
}
