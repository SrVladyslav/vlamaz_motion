export interface StyleTemplate {
  id: string;
  name: string;
  global: {
    palette: Record<string, string> & { series?: never };
    series?: string[];
    radius: Record<string, number>;
    font: { heading: string; body: string; mono?: string };
    stroke?: { thin: number; normal: number; thick: number };
  };
  visuals?: Record<string, Record<string, string | number | boolean>>;
  /**
   * Look of the camera slot. Anything left out falls back to radius.xl, the accent color and the normal stroke.
   * The host resolves the template's per-format section into this one (the size fields are only for the prompts).
   */
  camera?: { radius?: number; borderColor?: string; borderWidth?: number; width?: number; height?: number; proportion?: string };
}

export const FALLBACK_STYLE: StyleTemplate = {
  id: "fallback",
  name: "Fallback",
  global: {
    palette: {
      background: "#131313",
      surface: "#1f1f21",
      text: "#F7F7F7",
      muted: "#CFCDD1",
      accent: "#FCA702",
      accentText: "#030303",
      blue: "#3B82F6",
      cyan: "#21D6EF",
      coral: "#F19586",
      graphite: "#39383A",
      grey: "#6A686C",
      greyLight: "#CFCDD1",
      black: "#030303",
    },
    series: ["#FCA702", "#21D6EF", "#F19586", "#A78BFA", "#7EE787", "#3B82F6"],
    radius: { sm: 4, md: 6, lg: 8, xl: 12, pill: 9999 },
    font: { heading: "Rubik", body: "Poppins", mono: "ui-monospace, Consolas, monospace" },
    stroke: { thin: 2, normal: 4, thick: 6 },
  },
};

let current: StyleTemplate = FALLBACK_STYLE;

export function getStyle(): StyleTemplate {
  return current;
}

/** Per-visual setting from the style template, with a default. */
export function sv<T extends string | number | boolean>(visual: string, key: string, fallback: T): T {
  const v = current.visuals?.[visual]?.[key];
  return (v === undefined ? fallback : v) as T;
}

export function series(i: number): string {
  const s = current.global.series ?? FALLBACK_STYLE.global.series!;
  return s[i % s.length];
}

export function radius(name: "sm" | "md" | "lg" | "xl" | "pill"): number {
  return current.global.radius[name] ?? FALLBACK_STYLE.global.radius[name];
}

export function applyTheme(style: StyleTemplate | undefined, target: HTMLElement): void {
  current = style ?? FALLBACK_STYLE;
  const g = current.global;
  const set = (k: string, v: string) => target.style.setProperty(k, v);
  const p = { ...FALLBACK_STYLE.global.palette, ...g.palette };
  set("--bg", p.background);
  set("--surface", p.surface);
  set("--text", p.text);
  set("--muted", p.muted);
  set("--accent", p.accent);
  set("--accent-text", p.accentText);
  set("--blue", p.blue);
  set("--cyan", p.cyan);
  set("--coral", p.coral);
  set("--graphite", p.graphite);
  set("--grey", p.grey);
  set("--grey-light", p.greyLight);
  set("--black", p.black);
  for (const [k, v] of Object.entries({ ...FALLBACK_STYLE.global.radius, ...g.radius })) set(`--r-${k}`, `${v}px`);
  set("--font-heading", `"${g.font.heading}", system-ui, sans-serif`);
  set("--font-body", `"${g.font.body}", system-ui, sans-serif`);
  set("--font-mono", g.font.mono ?? FALLBACK_STYLE.global.font.mono!);
  const st = g.stroke ?? FALLBACK_STYLE.global.stroke!;
  set("--stroke-thin", `${st.thin}px`);
  set("--stroke", `${st.normal}px`);
  set("--stroke-thick", `${st.thick}px`);
  // camera slot: the template's `camera` section, else the old look (radius.xl, accent, normal stroke)
  const cam = current.camera ?? {};
  const n = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(max, v)) : undefined);
  const radiusPx = n(cam.radius, 400);
  const widthPx = n(cam.borderWidth, 40);
  const color = typeof cam.borderColor === "string" && SAFE_COLOR.test(cam.borderColor.trim()) ? cam.borderColor.trim() : undefined;
  set("--cam-radius", radiusPx !== undefined ? `${radiusPx}px` : "var(--r-xl)");
  set("--cam-border-width", widthPx !== undefined ? `${widthPx}px` : "var(--stroke)");
  set("--cam-border-color", color ?? "var(--accent)");
}

/** Same shape of value `props._style` accepts for colors (hex, rgb/hsl, var(), keyword). */
const SAFE_COLOR = /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\([\d\s.,%/-]+\)|var\(--[\w-]+\)|[a-z]{3,24})$/i;
