//! A tiny syntax highlighter for the code window. No dependency, no network: a regex scanner per language
//! family. It only has to look right on short snippets shown in a video, not parse the language.

export type TokClass = "kw" | "str" | "num" | "fn" | "ty" | "com" | "punct" | "plain";
export interface Tok {
  text: string;
  cls: TokClass;
}

const words = (s: string) => new Set(s.split(/\s+/).filter(Boolean));

interface Lang {
  /** Comment patterns (regex source), tried first. */
  comments: string[];
  /** String patterns (regex source). */
  strings: string[];
  keywords: Set<string>;
  /** Words colored as types (besides Capitalized identifiers). */
  types?: Set<string>;
  /** Treat `$name` as a type-colored variable (shell). */
  dollarVars?: boolean;
  /** JSON-style: a string followed by `:` is a key. */
  keys?: boolean;
  /** HTML-style: `<tag` / `</tag` / `>` are keywords. */
  tags?: boolean;
  /** Case-insensitive keywords (SQL). */
  nocase?: boolean;
}

const C_COMMENTS = ["\\/\\/[^\\n]*", "\\/\\*[\\s\\S]*?(?:\\*\\/|$)"];
const DQ = '"(?:\\\\.|[^"\\\\\\n])*"?';
const SQ = "'(?:\\\\.|[^'\\\\\\n])*'?";
const BT = "`(?:\\\\[\\s\\S]|[^`\\\\])*`?";

const JS: Lang = {
  comments: C_COMMENTS,
  strings: [DQ, SQ, BT],
  keywords: words(
    "const let var function return if else for while do switch case break continue new class extends import export from default async await try catch finally throw typeof instanceof in of yield this super null undefined true false void delete interface type enum implements public private protected readonly static as satisfies",
  ),
  types: words("string number boolean any unknown never object Promise Array Map Set Record"),
};

const PY: Lang = {
  comments: ["#[^\\n]*"],
  strings: ['"""[\\s\\S]*?(?:"""|$)', "'''[\\s\\S]*?(?:'''|$)", DQ, SQ],
  keywords: words(
    "def class return if elif else for while in not and or is import from as with try except finally raise pass break continue lambda yield global nonlocal async await None True False assert del self",
  ),
  types: words("int str float bool list dict set tuple bytes"),
};

const RUST: Lang = {
  comments: C_COMMENTS,
  strings: [DQ, "'(?:\\\\.|[^'\\\\\\n])'"],
  keywords: words(
    "fn let mut const static struct enum impl trait pub use mod crate self super match if else for while loop break continue return as in where async await move ref dyn type unsafe true false",
  ),
  types: words("i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 bool char str String Vec Option Result Box Self"),
};

const SH: Lang = {
  comments: ["#[^\\n]*"],
  strings: [DQ, SQ],
  keywords: words("if then else elif fi for while do done case esac in function return export local echo cd exit set unset source sudo"),
  dollarVars: true,
};

const JSON_: Lang = { comments: [], strings: [DQ], keywords: words("true false null"), keys: true };

const SQL: Lang = {
  comments: ["--[^\\n]*", "\\/\\*[\\s\\S]*?(?:\\*\\/|$)"],
  strings: [SQ, DQ],
  keywords: words(
    "select from where group by order having limit offset insert into values update set delete create table drop alter add join inner left right outer on as and or not null is in like between distinct union all case when then else end primary key foreign references index count sum avg min max asc desc",
  ),
  types: words("int integer text varchar boolean date timestamp float double serial"),
  nocase: true,
};

const HTML: Lang = { comments: ["<!--[\\s\\S]*?(?:-->|$)"], strings: [DQ, SQ], keywords: new Set(), tags: true };

const LANGS: Record<string, Lang> = {
  js: JS, javascript: JS, jsx: JS, ts: JS, typescript: JS, tsx: JS, mjs: JS,
  py: PY, python: PY,
  rs: RUST, rust: RUST,
  sh: SH, bash: SH, shell: SH, zsh: SH, powershell: SH,
  json: JSON_,
  sql: SQL,
  html: HTML, xml: HTML, svg: HTML,
};

/** Language names the highlighter knows (for the docs and the tests). */
export const LANGUAGES = Object.keys(LANGS);

const NUM = "0x[\\da-fA-F_]+|\\d[\\d_]*\\.?\\d*(?:[eE][+-]?\\d+)?";

const cache = new Map<Lang, RegExp>();
function scanner(l: Lang): RegExp {
  let re = cache.get(l);
  if (re) return re;
  const parts: string[] = [];
  // order matters: comment, string, tag, $var, number, word, punctuation, whitespace, anything else
  parts.push(l.comments.length ? `(?<com>${l.comments.join("|")})` : "(?<com>(?!))");
  parts.push(`(?<str>${l.strings.join("|")})`);
  parts.push(l.tags ? "(?<tag><\\/?[A-Za-z][\\w:-]*|\\/?>)" : "(?<tag>(?!))");
  parts.push(l.dollarVars ? "(?<var>\\$\\{?\\w+\\}?)" : "(?<var>(?!))");
  parts.push(`(?<num>${NUM})`);
  parts.push("(?<word>[A-Za-z_$][\\w$]*)");
  parts.push("(?<punct>[{}()\\[\\];,.:<>=+\\-*/%&|^!?~@#\\\\]+)");
  parts.push("(?<ws>\\s+)");
  parts.push("(?<other>[\\s\\S])");
  re = new RegExp(parts.join("|"), "g");
  cache.set(l, re);
  return re;
}

/** Splits `code` into tokens (a token never spans a line break), grouped per line. */
export function tokenize(code: string, language?: string): Tok[][] {
  const lang = LANGS[(language ?? "").toLowerCase().trim()];
  const flat: Tok[] = [];
  if (!lang) {
    flat.push({ text: code, cls: "plain" });
  } else {
    const re = scanner(lang);
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(code))) {
      const g = m.groups ?? {};
      const text = m[0];
      if (text === "") {
        re.lastIndex++;
        continue;
      }
      let cls: TokClass = "plain";
      if (g.com !== undefined) cls = "com";
      else if (g.str !== undefined) {
        cls = "str";
        if (lang.keys && /^\s*:/.test(code.slice(re.lastIndex, re.lastIndex + 12))) cls = "ty";
      } else if (g.tag !== undefined) cls = "kw";
      else if (g.var !== undefined) cls = "ty";
      else if (g.num !== undefined) cls = "num";
      else if (g.word !== undefined) {
        const w = lang.nocase ? text.toLowerCase() : text;
        if (lang.keywords.has(w)) cls = "kw";
        else if (lang.types?.has(text) || (/^[A-Z][A-Za-z0-9]*$/.test(text) && text.length > 1 && !lang.nocase)) cls = "ty";
        else if (/^\s*\(/.test(code.slice(re.lastIndex, re.lastIndex + 4))) cls = "fn";
      } else if (g.punct !== undefined) cls = "punct";
      flat.push({ text, cls });
    }
  }
  // break tokens at line ends
  const lines: Tok[][] = [[]];
  for (const t of flat) {
    const parts = t.text.split("\n");
    parts.forEach((p, i) => {
      if (i > 0) lines.push([]);
      if (p) lines[lines.length - 1].push({ text: p.replace(/\r$/, ""), cls: t.cls });
    });
  }
  return lines;
}
