//! Per-component look overrides and layer order: pure helpers over a clip's props.
//!
//! `props._style` is `{ [componentId]: StyleOverride }` (only the fields the user changed) and `props._order`
//! lists component ids back to front. Both are applied by the SDK (motion-sdk/src/components.ts) on every
//! build and render, so the preview and the export agree.

import type { ComponentInfo, StyleOverride } from "./types";

export type Props = Record<string, unknown>;
export type StyleMap = Record<string, StyleOverride>;

export function readStyle(props: Props | null | undefined): StyleMap {
  const raw = props?._style;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as StyleMap;
}

export function readOrder(props: Props | null | undefined): string[] {
  const raw = props?._order;
  return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
}

/** `props` with `_style` / `_order` replaced, or removed when empty. */
function withKeys(props: Props, style: StyleMap, order: string[]): Props {
  const { _style: _s, _order: _o, ...rest } = props;
  void _s;
  void _o;
  return { ...rest, ...(Object.keys(style).length ? { _style: style } : {}), ...(order.length ? { _order: order } : {}) };
}

/**
 * Applies `patch` to one component's overrides. A field set to `undefined` (or an empty string) is removed,
 * and a component left with no fields is dropped.
 */
export function patchStyle(props: Props, id: string, patch: StyleOverride): Props {
  const style = { ...readStyle(props) };
  const next: Record<string, unknown> = { ...(style[id] ?? {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === "" || (typeof v === "number" && !Number.isFinite(v))) delete next[k];
    else next[k] = v;
  }
  if (Object.keys(next).length) style[id] = next as StyleOverride;
  else delete style[id];
  return withKeys(props, style, readOrder(props));
}

export function resetStyle(props: Props, id: string): Props {
  const style = { ...readStyle(props) };
  delete style[id];
  return withKeys(props, style, readOrder(props));
}

/** Back-to-front order of every component of the clip: unlisted ones first (natural order), then the listed ones. */
export function effectiveOrder(list: ComponentInfo[], order: string[]): string[] {
  const known = new Set(list.map((c) => c.id));
  const listed = order.filter((id, i) => known.has(id) && order.indexOf(id) === i);
  const listedSet = new Set(listed);
  // as drawn: a group takes the place of its frontmost member
  // (the camera slot has no layer: its video is always drawn on top)
  const natural = list.filter((c) => c.type !== "group" && c.type !== "camera").map((c) => c.id);
  for (const g of list.filter((c) => c.type === "group")) {
    const at = Math.max(-1, ...(g.members ?? []).map((m) => natural.indexOf(m)));
    natural.splice(at + 1, 0, g.id);
  }
  return [...natural.filter((id) => !listedSet.has(id)), ...listed];
}

export type Move = "front" | "back" | "forward" | "backward";

/**
 * The new `_order` after moving `id` among its siblings (same parent: the same group or figure, or the top level).
 * `to` is either a step (`front`, `back`, `forward`, `backward`) or the sibling index in back-to-front order.
 * Returns the whole order (every component), so what was not touched keeps its place.
 */
export function moveInOrder(list: ComponentInfo[], order: string[], id: string, to: Move | number): string[] {
  const byId = new Map(list.map((c) => [c.id, c]));
  const me = byId.get(id);
  if (!me) return order;
  const full = effectiveOrder(list, order);
  if (me.type === "camera") return full;
  const sameParent = (x: string) => (byId.get(x)?.group ?? null) === (me.group ?? null);
  const sibs = full.filter(sameParent);
  const from = sibs.indexOf(id);
  let target: number;
  if (typeof to === "number") target = to;
  else if (to === "front") target = sibs.length - 1;
  else if (to === "back") target = 0;
  else target = from + (to === "forward" ? 1 : -1);
  target = Math.max(0, Math.min(sibs.length - 1, target));
  if (target === from) return full;
  const moved = sibs.filter((x) => x !== id);
  moved.splice(target, 0, id);
  // the siblings' slots in the full order are refilled in their new arrangement
  let n = 0;
  return full.map((x) => (sameParent(x) ? moved[n++] : x));
}

/** Can `id` still move this way among its siblings? (for disabling menu items) */
export function canMove(list: ComponentInfo[], order: string[], id: string, to: Move): boolean {
  const next = moveInOrder(list, order, id, to);
  return next.join("\n") !== effectiveOrder(list, order).join("\n");
}

/** A revision may drop the app's reserved keys: the user's groups, look overrides and layer order survive it. */
export function keepUserKeys(old: Props | null | undefined, next: Props): Props {
  const out = { ...next };
  for (const k of ["_groups", "_style", "_order"]) if (old?.[k] !== undefined && out[k] === undefined) out[k] = old[k];
  return out;
}
