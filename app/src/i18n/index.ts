import { create } from "zustand";
import { en } from "./en";
import { es } from "./es";
import { ru } from "./ru";
import { uk } from "./uk";
import type { Dict, PluralSuffix } from "./types";

export type Lang = "en" | "es" | "ru" | "uk";
export const LANGS: { id: Lang; name: string }[] = [
  { id: "en", name: "English" },
  { id: "es", name: "Español" },
  { id: "ru", name: "Русский" },
  { id: "uk", name: "Українська" },
];

export const DICTS: Record<Lang, Dict> = { en, es, ru, uk };

/** Keys as written at call sites: plural families (`clips_one`, `clips_few`…) are used as `clips`. */
export type TKey = keyof typeof en extends infer K ? (K extends `${infer B}_${PluralSuffix}` ? B : K) : never;
export type TParams = Record<string, string | number>;

const STORAGE_KEY = "vlamaz.lang";

/** Maps `navigator.language` (e.g. "es-MX", "uk-UA") to a supported language; English when unsupported. */
export function detectLang(nav: string | undefined = typeof navigator === "undefined" ? undefined : navigator.language): Lang {
  const base = (nav ?? "").toLowerCase().split(/[-_]/)[0];
  return LANGS.some((l) => l.id === base) ? (base as Lang) : "en";
}

function readStored(): Lang | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return LANGS.some((l) => l.id === v) ? (v as Lang) : null;
  } catch {
    return null;
  }
}

interface LangState {
  lang: Lang;
  /** True once the user has picked a language (the Welcome screen stops offering the picker). */
  explicit: boolean;
  setLang(lang: Lang): void;
}

const stored = readStored();
export const useLang = create<LangState>((set) => ({
  lang: stored ?? detectLang(),
  explicit: stored !== null,
  setLang(lang) {
    try {
      localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      /* private mode: the choice just is not remembered */
    }
    set({ lang, explicit: true });
  },
}));

function applyDocumentLang(lang: Lang) {
  if (typeof document !== "undefined") document.documentElement.lang = lang;
}
applyDocumentLang(useLang.getState().lang);
useLang.subscribe((s) => applyDocumentLang(s.lang));

export function translateIn(lang: Lang, key: TKey, params?: TParams): string {
  const dict = DICTS[lang] as Record<string, string>;
  let template: string | undefined;
  if (params && typeof params.count === "number") {
    const cat = new Intl.PluralRules(lang).select(params.count);
    template = dict[`${key}_${cat}`] ?? dict[`${key}_other`];
  }
  template ??= dict[key] ?? (en as Record<string, string>)[key] ?? key;
  return params ? template.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m)) : template;
}

/** Non-React translate (store notices, job titles): uses the language at call time. */
export const translate = (key: TKey, params?: TParams): string => translateIn(useLang.getState().lang, key, params);

/** Hook: returns `t` bound to the current language and re-renders when it changes. */
export function useT(): (key: TKey, params?: TParams) => string {
  const lang = useLang((s) => s.lang);
  return (key, params) => translateIn(lang, key, params);
}

/** "3 minutes ago" in the given language. */
export function formatRelative(unixSeconds: number, lang: Lang, nowMs = Date.now()): string {
  const diff = unixSeconds * 1000 - nowMs; // negative = past
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: "auto" });
  const abs = Math.abs(diff);
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 365 * 86400e3],
    ["month", 30 * 86400e3],
    ["day", 86400e3],
    ["hour", 3600e3],
    ["minute", 60e3],
  ];
  for (const [unit, ms] of units) if (abs >= ms) return rtf.format(Math.round(diff / ms), unit);
  return rtf.format(0, "second");
}
