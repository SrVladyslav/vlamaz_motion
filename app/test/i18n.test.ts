import { describe, expect, it } from "vitest";
import { DICTS, LANGS, detectLang, formatRelative, translateIn } from "../src/i18n";

const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const base = (k: string) => k.replace(/_(one|few|many|other)$/, "");

describe("translations", () => {
  const en = DICTS.en as Record<string, string>;
  for (const { id } of LANGS.filter((l) => l.id !== "en")) {
    const d = DICTS[id] as Record<string, string>;
    it(`${id} has every key of en, no extras for plain keys, no empty values`, () => {
      const plain = Object.keys(en).filter((k) => !/_(one|few|many|other)$/.test(k));
      for (const k of plain) expect(d[k], `${id}:${k}`).toBeTruthy();
      for (const k of new Set(Object.keys(en).filter((k) => k.endsWith("_other")))) expect(d[k], `${id}:${k}`).toBeTruthy();
      for (const [k, v] of Object.entries(d)) {
        expect(v.trim(), `${id}:${k}`).not.toBe("");
        expect(k in en || base(k) + "_other" in en, `${id} has unknown key ${k}`).toBe(true);
      }
    });
    it(`${id} keeps the {placeholders} of en`, () => {
      for (const [k, v] of Object.entries(d)) {
        const enKey = k in en ? k : base(k) + "_other";
        // A plural form may drop {count} ("one" in some languages) but may never invent or lose other names.
        const names = (s: string) => params(s).filter((p) => p !== "count");
        expect(names(v), `${id}:${k}`).toEqual(names(en[enKey]));
      }
    });
  }
});

describe("translate", () => {
  it("interpolates and falls back to English", () => {
    expect(translateIn("en", "welcome.version", { version: "1.2" })).toBe("Version 1.2");
    expect(translateIn("ru", "newProject.title")).toBe("Новый проект");
  });
  it("uses Russian and Ukrainian plural forms", () => {
    expect(translateIn("ru", "common.clips", { count: 1 })).toBe("1 клип");
    expect(translateIn("ru", "common.clips", { count: 2 })).toBe("2 клипа");
    expect(translateIn("ru", "common.clips", { count: 5 })).toBe("5 клипов");
    expect(translateIn("ru", "common.clips", { count: 21 })).toBe("21 клип");
    expect(translateIn("uk", "common.clips", { count: 3 })).toBe("3 кліпи");
    expect(translateIn("uk", "common.clips", { count: 11 })).toBe("11 кліпів");
    expect(translateIn("en", "common.clips", { count: 1 })).toBe("1 clip");
    expect(translateIn("es", "common.clips", { count: 0 })).toBe("0 clips");
  });
});

describe("detectLang", () => {
  it("maps system languages and falls back to English", () => {
    expect(detectLang("es-MX")).toBe("es");
    expect(detectLang("uk-UA")).toBe("uk");
    expect(detectLang("ru")).toBe("ru");
    expect(detectLang("fr-FR")).toBe("en");
    expect(detectLang("")).toBe("en");
    expect(detectLang(undefined)).toBe("en");
  });
});

describe("formatRelative", () => {
  it("formats in the chosen language", () => {
    const now = Date.UTC(2026, 0, 10, 12, 0, 0);
    expect(formatRelative(now / 1000 - 3 * 3600, "en", now)).toBe("3 hours ago");
    expect(formatRelative(now / 1000 - 3 * 3600, "es", now)).toBe("hace 3 horas");
  });
});
