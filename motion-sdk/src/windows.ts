//! The window family: `code`, `diff`, `terminal`, `browser`. Each one is a macOS-style window (see chrome.ts)
//! whose content is only props. Every `update(k)` is a pure function of k.

import { clamp01, resolveEase, stagger } from "./ease";
import { windowFrame, windowHeight, type WindowFrame } from "./chrome";
import { tokenize, type TokClass } from "./highlight";
import { series, sv } from "./theme";
import { div, fillRuns, parseHighlight, type Box, type Visual } from "./visuals";

/** A window also reports its content area (canvas px) so a clip can place another visual inside it. */
export interface WindowVisual extends Visual {
  content: { x: number; y: number; w: number; h: number };
}

/** Share of the reveal used by the window frame itself; the content gets the rest. */
const FRAME = 0.15;

function showFrame(f: WindowFrame, k: number): number {
  const e = resolveEase("out")(clamp01(k / FRAME));
  f.el.style.opacity = String(e);
  f.el.style.transform = `translateY(${(1 - e) * 18}px)`;
  return clamp01((k - FRAME) / (1 - FRAME));
}

/** Token colors: brand series by default, each overridable in the template as `visuals.code.<cls>Color`. */
function tokColor(cls: TokClass): string {
  switch (cls) {
    case "kw": return sv("code", "kwColor", series(3));
    case "str": return sv("code", "strColor", series(4));
    case "num": return sv("code", "numColor", series(0));
    case "fn": return sv("code", "fnColor", series(1));
    case "ty": return sv("code", "tyColor", series(2));
    case "com": return sv("code", "comColor", "var(--grey)");
    case "punct": return sv("code", "punctColor", "var(--muted)");
    default: return sv("code", "textColor", "var(--text)");
  }
}

const caretEl = (size: number): HTMLElement => {
  const c = document.createElement("span");
  c.setAttribute("data-mo-caret", "");
  c.style.cssText = `display:inline-block;width:${Math.round(size * 0.55)}px;height:${Math.round(size * 1.05)}px;margin-left:2px;vertical-align:text-bottom;background:var(--accent);`;
  return c;
};

// ---------------------------------------------------------------- code

export interface CodeOpts extends Box {
  w: number;
  /** Omit to fit the number of lines. */
  h?: number;
  code: string;
  /** js ts python rust bash json sql html (anything else is shown plain). */
  language?: string;
  /** Shown in the title bar. */
  filename?: string;
  size?: number;
  lineNumbers?: boolean;
  /** 1-based lines to emphasise; the others are dimmed. */
  highlight?: number[];
  /** Typewriter (default) or line-by-line fade (`false`). */
  type?: boolean;
}

interface CodeRow {
  row: HTMLElement;
  gut: HTMLElement | null;
  codeEl: HTMLElement;
  spans: { sp: HTMLElement; text: string; start: number; shown: number }[];
  start: number;
  len: number;
  lit: boolean;
}

/** Tint of an emphasised line (only once the line has started). */
const LIT = "color-mix(in srgb, var(--accent) 12%, transparent)";

export function code(parent: HTMLElement, o: CodeOpts): WindowVisual {
  const size = o.size ?? sv("code", "size", 30);
  const lh = sv("code", "lineHeight", 1.55);
  const lines = tokenize((o.code ?? "").replace(/\s+$/, ""), o.language);
  const h = o.h ?? windowHeight(lines.length, size, lh);
  const f = windowFrame(parent, { ...o, h, title: o.filename, size });
  const s = f.spec;
  const nums = o.lineNumbers ?? sv("code", "lineNumbers", true);
  const typed = o.type !== false;
  const hl = new Set(o.highlight ?? []);
  const gutW = nums ? Math.ceil(String(lines.length).length * size * 0.62 + size * 0.9) : 0;
  const inner = div(f.body, `position:absolute;left:${s.padX}px;top:${s.padY}px;right:${s.padX}px;font-family:var(--font-mono);font-size:${size}px;line-height:${lh};`);
  const rows: CodeRow[] = [];
  let total = 0;
  lines.forEach((toks, i) => {
    const lit = hl.has(i + 1);
    const row = div(
      inner,
      `display:flex;height:${Math.round(size * lh)}px;white-space:pre;margin:0 -${s.padX / 2}px;padding:0 ${s.padX / 2}px;`,
    );
    let gut: HTMLElement | null = null;
    if (nums) {
      gut = div(row, `flex:none;width:${gutW}px;padding-right:${Math.round(size * 0.9)}px;text-align:right;color:${sv("code", "gutterColor", "var(--grey)")};`);
      gut.textContent = String(i + 1);
    }
    const codeEl = div(row, "flex:1;min-width:0;overflow:hidden;");
    const start = total;
    const spans = toks.map((t) => {
      const sp = document.createElement("span");
      sp.style.color = tokColor(t.cls);
      codeEl.appendChild(sp);
      const rec = { sp, text: t.text, start: total, shown: -1 };
      total += t.text.length;
      return rec;
    });
    rows.push({ row, gut, codeEl, spans, start, len: total - start, lit });
  });
  const caret = caretEl(size);
  const dim = hl.size > 0;

  return {
    el: f.el,
    content: f.content,
    update(k) {
      const kc = showFrame(f, k);
      if (!typed) {
        rows.forEach((r, i) => {
          const e = stagger(kc, i, rows.length, 0.6, "out");
          r.spans.forEach((sp) => {
            if (sp.shown !== sp.text.length) {
              sp.sp.textContent = sp.text;
              sp.shown = sp.text.length;
            }
          });
          r.row.style.opacity = String(e * (dim && !hl.has(i + 1) ? 0.35 : 1));
          r.row.style.transform = `translateX(${(1 - e) * -14}px)`;
          r.row.style.background = r.lit ? LIT : "";
        });
        caret.remove();
        return;
      }
      const n = kc >= 1 ? total : Math.floor(kc * total + 1e-9);
      let last = -1;
      rows.forEach((r, i) => {
        for (const sp of r.spans) {
          const v = Math.max(0, Math.min(sp.text.length, n - sp.start));
          if (v !== sp.shown) {
            sp.sp.textContent = sp.text.slice(0, v);
            sp.shown = v;
          }
        }
        const started = r.len === 0 ? n > 0 && n >= r.start : n > r.start;
        if (started) last = i;
        if (r.gut) r.gut.style.opacity = started ? "1" : "0";
        r.row.style.opacity = dim && !hl.has(i + 1) ? "0.35" : "1";
        r.row.style.transform = "";
        r.row.style.background = r.lit && started ? LIT : "";
      });
      if (kc > 0 && kc < 1 && last >= 0) {
        const t = rows[last].codeEl;
        if (caret.parentNode !== t || caret.nextSibling) t.appendChild(caret);
      } else caret.remove();
    },
  };
}

// ---------------------------------------------------------------- diff

export interface DiffOpts extends Box {
  w: number;
  h?: number;
  filename?: string;
  /** "+" added, "-" removed, " " unchanged. */
  lines: { op: "+" | "-" | " "; text: string }[];
  language?: string;
  size?: number;
}

export function diff(parent: HTMLElement, o: DiffOpts): WindowVisual {
  const size = o.size ?? sv("code", "size", 30);
  const lh = sv("code", "lineHeight", 1.55);
  const src = o.lines ?? [];
  const toks = tokenize(src.map((l) => l.text.replace(/\n/g, " ")).join("\n"), o.language);
  const h = o.h ?? windowHeight(src.length, size, lh);
  const f = windowFrame(parent, { ...o, h, title: o.filename, size });
  const s = f.spec;
  const inner = div(f.body, `position:absolute;left:0;top:${s.padY}px;right:0;font-family:var(--font-mono);font-size:${size}px;line-height:${lh};`);
  const add = sv("diff", "addColor", series(4));
  const del = sv("diff", "delColor", series(2));
  const rows = src.map((l, i) => {
    const color = l.op === "+" ? add : l.op === "-" ? del : "transparent";
    const row = div(
      inner,
      `display:flex;height:${Math.round(size * lh)}px;white-space:pre;padding:0 ${s.padX}px;${l.op === " " ? "" : `background:color-mix(in srgb, ${color} 16%, transparent);box-shadow:inset 4px 0 0 ${color};`}`,
    );
    const mark = div(row, `flex:none;width:${Math.round(size * 1.3)}px;color:${l.op === " " ? "transparent" : color};font-weight:700;`);
    mark.textContent = l.op === " " ? "" : l.op;
    const t = div(row, "flex:1;min-width:0;overflow:hidden;");
    for (const tk of toks[i] ?? []) {
      const sp = document.createElement("span");
      sp.style.color = tokColor(tk.cls);
      sp.textContent = tk.text;
      t.appendChild(sp);
    }
    return row;
  });
  return {
    el: f.el,
    content: f.content,
    update(k) {
      const kc = showFrame(f, k);
      rows.forEach((r, i) => {
        const e = stagger(kc, i, rows.length, 0.6, "out");
        r.style.opacity = String(e);
        r.style.transform = `translateX(${(1 - e) * -14}px)`;
      });
    },
  };
}

// ---------------------------------------------------------------- terminal

export interface TerminalOpts extends Box {
  w: number;
  h?: number;
  title?: string;
  prompt?: string;
  /** cmd = typed command, out = output, err = error output, ok = success output. */
  lines: { type?: "cmd" | "out" | "err" | "ok"; text: string }[];
  size?: number;
}

export function terminal(parent: HTMLElement, o: TerminalOpts): WindowVisual {
  const size = o.size ?? sv("code", "size", 30);
  const lh = sv("code", "lineHeight", 1.55);
  const src = o.lines ?? [];
  const h = o.h ?? windowHeight(src.length, size, lh);
  const f = windowFrame(parent, { ...o, h, title: o.title ?? "zsh", size });
  const s = f.spec;
  const prompt = o.prompt ?? sv("terminal", "prompt", "$");
  const inner = div(f.body, `position:absolute;left:${s.padX}px;top:${s.padY}px;right:${s.padX}px;font-family:var(--font-mono);font-size:${size}px;line-height:${lh};`);
  const color = (t: string) => (t === "err" ? sv("terminal", "errColor", "var(--coral)") : t === "ok" ? sv("terminal", "okColor", series(4)) : t === "out" ? sv("terminal", "outColor", "var(--muted)") : "var(--text)");
  // Reveal clock: a command costs its length plus a pause, any other line a fixed slice.
  let units = 0;
  const rows = src.map((l) => {
    const type = l.type ?? "out";
    const row = div(inner, `height:${Math.round(size * lh)}px;white-space:pre;overflow:hidden;visibility:hidden;`);
    let p: HTMLElement | null = null;
    if (type === "cmd") {
      p = document.createElement("span");
      p.style.cssText = `color:${sv("terminal", "promptColor", "var(--accent)")};font-weight:700;margin-right:${Math.round(size * 0.6)}px;`;
      p.textContent = prompt;
      row.appendChild(p);
    }
    const t = document.createElement("span");
    t.style.color = color(type);
    row.appendChild(t);
    const cost = type === "cmd" ? l.text.length + 5 : 5;
    const rec = { row, t, type, text: l.text, start: units, cost };
    units += cost;
    return rec;
  });
  const caret = caretEl(size);
  return {
    el: f.el,
    content: f.content,
    update(k) {
      const kc = showFrame(f, k);
      const u = kc * units;
      let active = -1;
      rows.forEach((r, i) => {
        const started = kc > 0 && (kc >= 1 || u > r.start);
        r.row.style.visibility = started ? "visible" : "hidden";
        const shown = r.type === "cmd" ? Math.max(0, Math.min(r.text.length, Math.floor(u - r.start + 1e-9))) : r.text.length;
        const text = started ? r.text.slice(0, kc >= 1 ? r.text.length : shown) : "";
        if (r.t.textContent !== text) r.t.textContent = text;
        if (started && r.type === "cmd" && kc < 1 && u < r.start + r.cost) active = i;
      });
      if (active >= 0) rows[active].row.appendChild(caret);
      else caret.remove();
    },
  };
}

// ---------------------------------------------------------------- browser

export interface BrowserOpts extends Box {
  w: number;
  h: number;
  url: string;
  tabs?: string[];
  heading?: string;
  /** Paragraph(s) under the heading; `*stars*` highlight words. */
  body?: string;
  size?: number;
}

export function browser(parent: HTMLElement, o: BrowserOpts): WindowVisual {
  const size = o.size ?? 30;
  const toolbarH = sv("browser", "toolbarHeight", 68);
  const f = windowFrame(parent, { ...o, toolbarH, size });
  const s = f.spec;
  const tabs = o.tabs?.length ? o.tabs : [];
  const tabLeft = s.dotInset * 2 + 3 * s.dot + 2 * s.dotGap;
  tabs.slice(0, 4).forEach((t, i) => {
    const chip = div(
      f.bar,
      `position:absolute;left:${tabLeft + i * 270}px;bottom:0;width:260px;height:${s.barH - 14}px;border-radius:12px 12px 0 0;display:flex;align-items:center;padding:0 18px;font-family:var(--font-body);font-size:${Math.round(size * 0.55)}px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;${
        i === 0 ? "background:color-mix(in srgb, white 7%, transparent);color:var(--text);" : "color:var(--muted);"
      }`,
    );
    chip.textContent = t;
  });
  const tb = f.toolbar!;
  const glyphs = div(tb, `position:absolute;left:${s.dotInset}px;top:0;height:${toolbarH}px;display:flex;align-items:center;gap:26px;font-size:${Math.round(size * 1.1)}px;color:var(--muted);`);
  ["\u2039", "\u203A", "\u21BB"].forEach((g) => {
    const e = div(glyphs, "line-height:1;");
    e.textContent = g;
  });
  const pill = div(
    tb,
    `position:absolute;left:${s.dotInset + 190}px;right:${s.dotInset}px;top:${(toolbarH - 44) / 2}px;height:44px;border-radius:9999px;background:rgba(255,255,255,.07);display:flex;align-items:center;padding:0 22px;font-family:var(--font-body);font-size:${Math.round(size * 0.78)}px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`,
  );
  pill.textContent = o.url;
  const pad = Math.round(size * 1.6);
  const page = div(f.body, `position:absolute;left:${pad}px;right:${pad}px;top:${pad}px;`);
  let head: HTMLElement | null = null;
  let para: HTMLElement | null = null;
  if (o.heading) {
    head = div(page, `font-family:var(--font-heading);font-weight:800;font-size:${Math.round(size * 1.7)}px;line-height:1.1;margin-bottom:${Math.round(size * 0.6)}px;`);
    fillRuns(head, parseHighlight(o.heading));
  }
  if (o.body) {
    para = div(page, `font-size:${Math.round(size * 0.95)}px;line-height:1.45;color:var(--muted);white-space:pre-wrap;`);
    fillRuns(para, parseHighlight(o.body));
  }
  return {
    el: f.el,
    content: f.content,
    update(k) {
      const kc = showFrame(f, k);
      const fade = (el: HTMLElement | null, e: number) => {
        if (!el) return;
        el.style.opacity = String(e);
        el.style.transform = `translateY(${(1 - e) * 12}px)`;
      };
      fade(head, stagger(kc, 0, 2, 0.3, "out"));
      fade(para, stagger(kc, 1, 2, 0.3, "out"));
    },
  };
}
