export type EaseFn = (x: number) => number;

export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;

export const ease: Record<string, EaseFn> = {
  linear: (x) => x,
  inOut: (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
  out: (x) => 1 - Math.pow(1 - x, 3),
  in: (x) => x * x * x,
  back: (x) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
  },
};

export type EaseName = keyof typeof ease;

export function resolveEase(e?: EaseName | EaseFn): EaseFn {
  if (typeof e === "function") return e;
  return ease[e ?? "inOut"] ?? ease.inOut;
}

/** Progress of the window [a, b] inside p, clamped to 0..1 and eased. */
export function seg(p: number, a: number, b: number, e?: EaseName | EaseFn): number {
  if (b <= a) return p >= b ? 1 : 0;
  return resolveEase(e)(clamp01((p - a) / (b - a)));
}

/**
 * Progress of item i of n inside a reveal k (0..1) so items appear one after another.
 * overlap 0 = strictly sequential, 1 = all at once.
 */
export function stagger(k: number, i: number, n: number, overlap = 0.5, e?: EaseName | EaseFn): number {
  if (n <= 1) return resolveEase(e)(clamp01(k));
  const span = 1 / (1 + (n - 1) * (1 - overlap));
  const start = (i * (1 - overlap)) * span;
  return resolveEase(e)(clamp01((k - start) / span));
}
