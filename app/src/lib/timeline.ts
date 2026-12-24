export interface Timed {
  durationSec: number;
}

export function clipStarts(clips: Timed[]): number[] {
  const out: number[] = [];
  let t = 0;
  for (const c of clips) {
    out.push(t);
    t += c.durationSec;
  }
  return out;
}

export function totalDuration(clips: Timed[]): number {
  return clips.reduce((a, c) => a + c.durationSec, 0);
}

/** Which clip is at global time T, and the local time inside it. Clamps to the last frame. */
export function locate(clips: Timed[], T: number): { index: number; local: number } | null {
  if (clips.length === 0) return null;
  const starts = clipStarts(clips);
  const total = totalDuration(clips);
  const t = Math.max(0, Math.min(T, total));
  for (let i = clips.length - 1; i >= 0; i--) {
    if (t >= starts[i]) return { index: i, local: Math.min(t - starts[i], clips[i].durationSec) };
  }
  return { index: 0, local: 0 };
}

export const formatTime = (s: number): string => {
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return `${m}:${sec.toFixed(1).padStart(4, "0")}`;
};

export const roundTenth = (n: number): number => Math.round(n * 10) / 10;

/** Words-per-second estimate for narration (about 150 words per minute). */
export function estimateSpeechSeconds(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.min(30, Math.max(4, roundTenth(words / 2.5)));
}
