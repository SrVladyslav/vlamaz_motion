import reference from "../../../motion-sdk/REFERENCE.md?raw";
import type { Aspect, ComponentInfo, PromptMode, SlotState, StyleTemplate } from "./types";
import { CANVAS } from "./types";
import type { SlotRule } from "./cameraStyle";

export const SDK_REFERENCE: string = reference;

export interface ClipPromptOpts {
  aspect: Aspect;
  camera: boolean;
  /** Seconds the clip must last, or null = the model decides ("auto duration"). */
  durationSec: number | null;
  mode: PromptMode;
  style: StyleTemplate;
  /** The camera slot's default size and the proportion every size of it keeps (from Settings > Camera). */
  cameraSlot?: SlotRule;
}

const OUTPUT_RULES = `OUTPUT FORMAT: reply with exactly ONE fenced \`\`\`html code block containing the complete clip
document, and nothing else (no explanation before or after).`;

function header(o: ClipPromptOpts): string {
  const { w, h } = CANVAS[o.aspect];
  return [
    `CANVAS: ${w}x${h}`,
    `CAMERA: ${o.camera ? "ON" : "OFF"}`,
    `DURATION: ${o.durationSec == null ? "AUTO" : o.durationSec}`,
  ].join("\n");
}

function styleSummary(style: StyleTemplate): string {
  const g = style.global;
  return `STYLE "${style.name}" (already applied by the SDK; use these only to reason about contrast and mood):
palette ${JSON.stringify(g.palette)}, series ${JSON.stringify(g.series ?? [])}, fonts ${JSON.stringify(g.font)}.`;
}

function modeRules(mode: PromptMode): string {
  if (mode === "declarative") {
    return `MODE: DECLARATIVE. The user message contains an ANIMATION SCRIPT written by a director. Build exactly that:
the same visuals, in the same order, with the same content, and the reveal times given as progress (\`at\`, 0..1) in
the script. Where the script leaves a detail open, choose something sensible and on-brand. Do not add visuals it does not list.`;
  }
  return mode === "manual"
    ? `MODE: MANUAL. Build exactly the figure, data and structure the user describes. Do not substitute other
visuals and do not invent data they did not give; where they give no numbers, use clearly plausible placeholders.
If no listed visual can draw what they describe, build it as a custom figure with Motion.draw (see the reference).`
    : `MODE: AUTO. The user gives what the presenter says out loud. Choose the visuals that explain it best
(a chart, table, mind map of blocks and links, equation, neural-network diagram, token view, code window, terminal,
browser, diff, stat, callout, timeline, flow, pie, or a few bullet points), lay them out well, and time the animation
to follow the order of the speech. Code, commands, diffs and URLs ALWAYS use the code / terminal / diff / browser
visuals. When no listed visual fits the idea (a loss surface, a vector field...), build a custom figure with
Motion.draw, which keeps the Vlamaz style.`;
}

function durationRules(d: number | null): string {
  return d == null
    ? "DURATION: choose the length the animation needs, between 4 and 20 seconds."
    : `DURATION: the scene duration MUST be exactly ${d} seconds. Pace the animation to fit it.`;
}

/** The sentence about the slot's size: its default and the one shape it may have. */
export function slotSizeRule(slot: SlotRule): string {
  const r = Math.round(slot.ratio * 1000) / 1000;
  return `SLOT SIZE: the default is ${slot.width}x${slot.height} px and its proportion is ${slot.proportion} (w / h = ${r}). Every \`camera\` keyframe MUST keep exactly that proportion (w = h * ${r}): you may make the slot smaller or bigger for the layout (anywhere from ${slot.minWidth} to ${slot.maxWidth} px wide, for example ${slot.minWidth}x${Math.round(slot.minWidth / slot.ratio)} while a chart needs room, or ${slot.maxWidth}x${Math.round(slot.maxWidth / slot.ratio)} for a full-attention moment), and it may move, but it never changes shape.`;
}

/**
 * The revision request behind "adapt the animation" on a smooth transition: the clip's content makes room for the
 * slot while it glides in (the glide itself is drawn by the SDK; this only moves the content out of its way).
 */
export function glideRevisionRequest(from: SlotState, dur: number): string {
  const r = from.rect;
  const px = (n: number) => Math.round(n);
  return `The camera slot now glides into this clip from the previous clip: it starts at x=${px(r.x)}, y=${px(r.y)}, ${px(r.w)}x${px(r.h)} px (corner radius ${px(from.look.radius)}, border ${px(from.look.borderWidth)} px) and reaches this clip's first \`camera\` keyframe over the first ${dur} s, moving in a straight line (the SDK draws that; do not animate the slot yourself). Re-lay out the animation around it: keep every visual out of the area the slot sweeps on the way, and reveal visuals only once the slot has settled (or place them where the slot never goes). Make the first \`camera\` keyframe the slot's resting place for the opening. Every \`camera\` keyframe must keep the slot's proportion. Change nothing else.`;
}

function cameraRules(on: boolean, slot?: SlotRule): string {
  return on
    ? `CAMERA: ON. Include \`camera\` keyframes (the presenter's video slot). Keep all content out of the slot. The SDK draws and styles the slot itself (radius and border come from the style template), and the user may move or resize it: never style \`.mo-camera\` yourself.${slot ? `\n${slotSizeRule(slot)}` : ""}`
    : "CAMERA: OFF. Do not include `camera`. Use the whole canvas.";
}

/**
 * What a revision is about: the selected components. A group comes first, followed by its members,
 * so the model sees both the group's own offset and each member.
 */
export type Focus = ComponentInfo[];

/** Custom figures and their parts are not `Motion.visual`s: the clip draws them itself. */
const isCustom = (c: ComponentInfo) => c.type === "custom" || c.type === "part";

const keep = (c: ComponentInfo) =>
  isCustom(c) ? `\`Motion.component(el, { name: "${c.name}" })\`` : `\`name: "${c.name}"\``;

/** Part of a figure that is itself in the list: it is described through the figure. */
const isLocalPart = (c: ComponentInfo, all: Focus) => !!c.local && !!c.group && all.some((x) => x.id === c.group);

function focusRules(focus: Focus): string {
  const groups = focus.filter((c) => c.type === "group");
  const parts = focus.filter((c) => c.type !== "group" && !isLocalPart(c, focus));
  const figures = parts.filter((c) => c.members?.length);
  const reserved = "Do not touch the `_layout`, `_groups`, `_style` or `_order` props.";
  const common = "Change only what the request asks for: content, size, colors, position, when they appear (their reveal window in render), or remove them if asked. Every other visual, prop and timing must stay exactly as it is.";
  if (groups.length === 0 && parts.length === 1 && figures.length === 1) {
    const f = figures[0];
    const own = focus.filter((c) => c.group === f.id);
    return `\nThe request is about ONE FIGURE only: "${f.name}", a figure the clip draws itself (plain HTML/SVG, not a Motion.visual)${own.length ? `, made of ${own.length} parts` : ""}. ${common} Treat the figure as a whole (for example, "make it bigger" means all its parts, keeping their relative layout). Keep it as one wrapper element with its pieces as direct children, registered with ${keep(f)} (unless you remove it)${f.auto ? "; it has no name in the code yet, so find it by its box and text and register it with that call" : ""}. ${reserved}`;
  }
  if (groups.length === 0 && parts.length === 1) {
    const c = parts[0];
    if (isCustom(c)) {
      return `\nThe request is about ONE COMPONENT only: "${c.name}" (${c.type === "part" ? "one piece of a figure" : "an element"} the clip draws itself, plain HTML/SVG, not a Motion.visual). Change only that element: its content, size, colors, position, when it appears (its reveal window in render), or remove it if asked. Everything else must stay exactly as it is. Keep it registered with ${keep(c)}${c.auto ? " (it has no name in the code yet, so find it by its box and text and register it with that call)" : ""} (unless you remove it). ${reserved}`;
    }
    return `\nThe request is about ONE COMPONENT only: "${c.name}" (a ${c.type} visual, name: "${c.name}"). Change only that component: its content, size, colors, position, when it appears (its reveal window in render), or remove it if asked. Every other visual, prop and timing must stay exactly as it is. Keep ${keep(c)} on it (unless you remove it). ${reserved}`;
  }
  if (groups.length === 1 && parts.every((c) => c.group === groups[0].id)) {
    const g = groups[0];
    return `\nThe request is about ONE GROUP of components only: "${g.name}", made of ${parts.map((c) => `"${c.name}"`).join(", ")}. ${common} Treat the group as a whole (for example, "make it bigger" means all its members, keeping their relative layout). Keep every member's \`name\` (unless you remove it). ${reserved}`;
  }
  return `\nThe request is about THESE COMPONENTS only: ${parts.map((c) => `"${c.name}"`).join(", ")}. ${common} Keep each one's \`name\` (or \`Motion.component\` name for elements the clip draws itself) (unless you remove it). ${reserved}`;
}

export function clipSystemPrompt(o: ClipPromptOpts, revision = false, focus?: Focus | null): string {
  return [
    "You write one animated explainer clip as a single self-contained HTML file for the Vlamaz Motion app.",
    "The visual style is 3Blue1Brown-like on the Vlamaz brand.",
    "",
    header(o),
    "",
    modeRules(o.mode),
    durationRules(o.durationSec),
    cameraRules(o.camera, o.cameraSlot),
    revision
      ? "\nThis is a REVISION of an existing clip. Change only what the request asks for. Keep the same props structure, the same visuals and the same timing wherever the request does not touch them. Return the complete updated clip." +
        (focus?.length ? focusRules(focus) : "")
      : "",
    "",
    styleSummary(o.style),
    "",
    SDK_REFERENCE,
    "",
    OUTPUT_RULES,
  ].join("\n");
}

export function generateUserPrompt(mode: PromptMode, text: string, idea?: string): string {
  if (mode === "declarative") {
    return `ANIMATION SCRIPT:\n${(idea?.trim() || text.trim())}\n\nWHAT THE USER ASKED FOR:\n${text.trim()}`;
  }
  if (mode === "manual") return `FIGURE REQUEST:\n${text.trim()}`;
  const hint = idea?.trim() ? `\n\nSUGGESTED VISUAL (from the plan, follow it unless something clearly fits better):\n${idea.trim()}` : "";
  return `WHAT THE PRESENTER SAYS:\n${text.trim()}${hint}`;
}

function describeComponent(c: ComponentInfo): string {
  const lines = [`name: ${c.name}`, `type: ${c.type}`, `current text: ${c.text || "(none)"}`];
  if (c.type === "group") {
    lines.push("this is a GROUP: the user's named set of the components below, moved and resized together; it is not a visual in the code");
    if (c.dx || c.dy) lines.push(`the user moved the whole group by dx=${c.dx}, dy=${c.dy} px (already applied on top of its members' coordinates; fold it into the members' coordinates and keep the clip's _layout and _groups untouched)`);
    if (c.scale !== 1) lines.push(`the user set a group size multiplier ${c.scale} around the group's centre (already applied; fold it into the members' sizes and positions and keep _layout and _groups untouched)`);
    if (c.margin) lines.push(`the user asked to keep the whole group at least ${c.margin}px away from the canvas edges (fold that into the members' positions/sizes)`);
  }
  if (c.type === "custom" || c.type === "part") {
    lines.push(c.type === "part"
      ? `this is ONE PIECE of the figure "${c.group ?? "?"}": an element the clip draws itself (plain HTML/SVG, not a Motion.visual); its offsets are in the figure's own units`
      : `this is an element (or figure) the clip draws itself with plain HTML/SVG, not a Motion.visual${c.members?.length ? `; its ${c.members.length} pieces are direct children` : ""}`);
    if (c.auto) lines.push(`it has no name in the code: find it by its box and text, and register it with Motion.component(el, { name: "${c.name}" }) when you change it`);
  }
  if (c.rect) lines.push(`box on screen now: x=${c.rect.x} y=${c.rect.y} w=${c.rect.w} h=${c.rect.h} (canvas px)`);
  if (c.dx || c.dy) lines.push(`the user dragged it by dx=${c.dx}, dy=${c.dy} px (already applied on top of its coordinates; fold it into the coordinates and keep the clip's _layout untouched)`);
  if (c.scale !== 1) lines.push(`the user set a size multiplier ${c.scale} (applied on top of its size; fold it into the sizes and keep the clip's _layout untouched)`);
  if (c.margin) lines.push(`the user asked to keep it at least ${c.margin}px away from the canvas edges (fold that into its position/size)`);
  if (c.style && Object.keys(c.style).length) lines.push(`the user set these look overrides (applied on top of the clip's own styling; keep the clip's _style untouched and do not undo them): ${JSON.stringify(c.style)}`);
  if (c.from || c.to) lines.push(`link from "${c.from ?? "?"}" to "${c.to ?? "?"}"`);
  return lines.join("\n");
}

export function reviseUserPrompt(html: string, props: unknown, request: string, focus?: Focus | null): string {
  const one = focus?.length === 1;
  const target = focus?.length ? `${one ? "COMPONENT TO CHANGE (only this one)" : "COMPONENTS TO CHANGE (only these)"}:\n${focus.map(describeComponent).join("\n\n")}\n\n` : "";
  return `${target}CURRENT CLIP:\n\`\`\`html\n${html}\n\`\`\`\n\nCURRENT PROPS (the user may have edited them; keep their values):\n\`\`\`json\n${JSON.stringify(props, null, 2)}\n\`\`\`\n\nCHANGE REQUEST:\n${request.trim()}`;
}

export function retryUserPrompt(previousHtml: string, problems: string[]): string {
  return `The clip you returned failed validation:\n${problems.map((p) => `- ${p}`).join("\n")}\n\nHere is the clip you returned:\n\`\`\`html\n${previousHtml}\n\`\`\`\n\nFix these problems and return the complete corrected clip.`;
}

// ---------------------------------------------------------------- plan

export const PLAN_SYSTEM = `You split a presenter's script into short animated explainer clips.
Reply with exactly ONE fenced \`\`\`json block and nothing else, shaped like:
{"clips":[{"title":"short name","speech":"verbatim excerpt of the script for this clip","idea":"what the visual will show and which visual types fit (chart, table, mind map, equation, neural network, tokens, bullet list, code window, terminal, browser, diff, stat, timeline, flow, pie, or a custom figure when none fits...)","durationSec":8}]}

Rules:
- One idea per clip. Prefer 5 to 25 seconds each (about 150 spoken words per minute).
- Cover the whole script, in order. "speech" excerpts are verbatim and consecutive, with nothing dropped or repeated.
- "idea" is concrete: name the visual and what appears in it.
- Keep titles under 6 words.`;

// ---------------------------------------------------------------- director (declarative mode)

export const DIRECTOR_SYSTEM = `You are the director of short animated explainer clips (3Blue1Brown style, Vlamaz brand).
The user describes what they want ("generate X with Y", "explain how Z works, especially W"). Turn it into
an ANIMATION SCRIPT per clip: a precise sequence of visuals that another agent will build with the Motion SDK.

Reply with exactly ONE fenced \`\`\`json block and nothing else, shaped like:
{"clips":[{"title":"short name","brief":"one sentence: what this clip must make the viewer understand","durationSec":10,
"script":[{"at":0.0,"visual":"title","content":"exact text / data shown","note":"how it animates or is laid out"}]}]}

Rules:
- Usually ONE clip. Use several clips only when the request clearly has separate parts (each 6 to 20 seconds).
- "script" is ordered. "at" is when the step starts, as progress 0..1 of the clip. Leave the last ~10% still.
- "visual" is one of: title, text, bullets, table, bar, line, scatter, matrix, neural, tokens, block, link, math,
  code, diff, terminal, browser, stat, callout, timeline, flow, pie, custom.
  A diagram (mind map, architecture) = several "block" steps followed by "link" steps naming the blocks they join.
  Use "code" / "terminal" / "diff" / "browser" whenever the content is code, a command, a change or a web page.
  Use "custom" ONLY when no other visual can draw it (a loss surface with its Hessian, a vector field, a unit circle...):
  put in "content" exactly what the figure shows (axes, functions, points, labels) so it can be built from the style's drawing kit.
- "content" is concrete: the real words, numbers, labels, equation (LaTeX for math), block names. No placeholders like "...".
- Be technically correct. Prefer 4 to 8 steps per clip. One idea per clip.
- Keep titles under 6 words.`;

export const directorUserPrompt = (description: string, o: { aspect: Aspect; camera: boolean; cameraSlot?: SlotRule }): string =>
  `CANVAS: ${CANVAS[o.aspect].w}x${CANVAS[o.aspect].h}\nCAMERA SLOT: ${o.camera ? (o.cameraSlot ? `yes, ${o.cameraSlot.width}x${o.cameraSlot.height} px by default, always in the proportion ${o.cameraSlot.proportion} (it may be smaller or bigger, never another shape): keep that space free for the presenter's video` : "yes, keep roughly a quarter of the canvas free for the presenter's video") : "no"}\n\nREQUEST:\n${description.trim()}`;

interface RawStep {
  at?: unknown;
  visual?: unknown;
  content?: unknown;
  note?: unknown;
}

export const VISUALS = new Set([
  "title", "text", "bullets", "table", "bar", "line", "scatter", "matrix", "neural", "tokens", "block", "link", "math",
  "code", "diff", "terminal", "browser", "stat", "callout", "timeline", "flow", "pie",
  // not an SDK visual: a figure the clip composes itself from Motion.draw
  "custom",
]);

/** Readable animation script. This text is what the clip generator receives (and what the user edits). */
export function renderScript(steps: { at: number; visual: string; content: string; note: string }[]): string {
  return steps
    .map((s, i) => `${i + 1}. at ${Math.round(s.at * 100)}%: ${s.visual} - ${s.content}${s.note ? ` (${s.note})` : ""}`)
    .join("\n");
}

/** Validates the director's reply into planned clips (speech = the brief, idea = the rendered script). */
export function normalizeDirector(raw: unknown): PlannedClip[] {
  const arr = (raw as { clips?: unknown })?.clips;
  if (!Array.isArray(arr)) return [];
  const out: PlannedClip[] = [];
  for (const c of arr) {
    if (!c || typeof c !== "object") continue;
    const o = c as Record<string, unknown>;
    const stepsRaw = Array.isArray(o.script) ? (o.script as RawStep[]) : [];
    const steps = stepsRaw
      .filter((s) => s && typeof s === "object" && typeof s.content === "string" && (s.content as string).trim())
      .map((s) => {
        const at = Number(s.at);
        const visual = typeof s.visual === "string" && VISUALS.has(s.visual.toLowerCase()) ? s.visual.toLowerCase() : "text";
        return {
          at: Number.isFinite(at) ? Math.min(0.95, Math.max(0, at)) : 0,
          visual,
          content: (s.content as string).trim(),
          note: typeof s.note === "string" ? s.note.trim() : "",
        };
      })
      .sort((a, b) => a.at - b.at)
      .slice(0, 30);
    if (steps.length === 0) continue;
    const d = Number(o.durationSec);
    const brief = typeof o.brief === "string" && o.brief.trim() ? o.brief.trim() : typeof o.title === "string" ? o.title : "";
    out.push({
      title: (typeof o.title === "string" && o.title.trim()) || `Clip ${out.length + 1}`,
      speech: brief || steps[0].content,
      idea: renderScript(steps),
      durationSec: Number.isFinite(d) ? Math.min(60, Math.max(3, Math.round(d * 10) / 10)) : 10,
    });
  }
  return out.slice(0, 20);
}

export const planUserPrompt = (script: string): string => `SCRIPT:\n${script.trim()}`;

export interface PlannedClip {
  title: string;
  speech: string;
  idea: string;
  durationSec: number;
}

/** Validates the model's plan; drops unusable entries. */
export function normalizePlan(raw: unknown): PlannedClip[] {
  const arr = (raw as { clips?: unknown })?.clips;
  if (!Array.isArray(arr)) return [];
  const out: PlannedClip[] = [];
  for (const c of arr) {
    if (!c || typeof c !== "object") continue;
    const o = c as Record<string, unknown>;
    const speech = typeof o.speech === "string" ? o.speech.trim() : "";
    if (!speech) continue;
    const d = Number(o.durationSec);
    out.push({
      title: (typeof o.title === "string" && o.title.trim()) || `Clip ${out.length + 1}`,
      speech,
      idea: typeof o.idea === "string" ? o.idea.trim() : "",
      durationSec: Number.isFinite(d) ? Math.min(60, Math.max(2, Math.round(d * 10) / 10)) : 8,
    });
  }
  return out.slice(0, 60);
}
