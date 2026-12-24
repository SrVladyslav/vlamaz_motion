//! Groups of components: pure helpers over a clip's props.
//!
//! A group is stored in `props._groups` as `{ [groupId]: { name, members } }`. Its own offset, size
//! multiplier and edge margin live in `props._layout[groupId]`, like any other component, and the
//! SDK composes them on top of the members (see motion-sdk/src/components.ts).

import type { ComponentInfo, LayoutOffsets } from "./types";

export interface GroupDef {
  name: string;
  members: string[];
}
export type Groups = Record<string, GroupDef>;
export type Props = Record<string, unknown>;

export function readGroups(props: Props | null | undefined): Groups {
  const raw = props?._groups;
  const out: Groups = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    const g = v as { name?: unknown; members?: unknown } | null;
    if (!g || typeof g !== "object" || !Array.isArray(g.members)) continue;
    out[id] = { name: typeof g.name === "string" ? g.name : id, members: g.members.filter((m): m is string => typeof m === "string") };
  }
  return out;
}

const readLayout = (props: Props | null | undefined): LayoutOffsets => ((props?._layout as LayoutOffsets | undefined) ?? {}) as LayoutOffsets;

/** `props` with `_groups` / `_layout` replaced, or removed when empty. */
function withParts(props: Props, groups: Groups, layout: LayoutOffsets): Props {
  const { _groups: _g, _layout: _l, ...rest } = props;
  void _g;
  void _l;
  return {
    ...rest,
    ...(Object.keys(layout).length ? { _layout: layout } : {}),
    ...(Object.keys(groups).length ? { _groups: groups } : {}),
  };
}

export function nextGroupId(groups: Groups, taken: Iterable<string> = []): string {
  const used = new Set([...Object.keys(groups), ...taken]);
  for (let n = 1; ; n++) if (!used.has(`g-${n}`)) return `g-${n}`;
}

export function nextGroupName(groups: Groups): string {
  const names = new Set(Object.values(groups).map((g) => g.name));
  for (let n = 1; ; n++) if (!names.has(`Group ${n}`)) return `Group ${n}`;
}

/** The id of the item that holds `c` (its group or figure), if any. */
const parentOf = (c: ComponentInfo | undefined) => c?.group;

/**
 * The top-level items a list of ids stands for: a member or part stands for its group or figure (and a figure
 * that is in a group for that group), duplicates collapse, order is kept. Ids that are not in `list` are dropped.
 */
export function topLevel(ids: string[], list: ComponentInfo[]): string[] {
  const byId = new Map(list.map((c) => [c.id, c]));
  const out: string[] = [];
  for (const id of ids) {
    let c = byId.get(id);
    if (!c) continue;
    for (let i = 0; i < 8 && parentOf(c) && byId.has(parentOf(c)!); i++) c = byId.get(parentOf(c)!);
    if (!out.includes(c!.id)) out.push(c!.id);
  }
  return out;
}

/** A parent and what it holds cannot be selected together (they would move twice): every ancestor and descendant of `id`. */
export function clashing(id: string, list: ComponentInfo[]): string[] {
  const byId = new Map(list.map((c) => [c.id, c]));
  if (!byId.has(id)) return [];
  const out: string[] = [];
  for (let c = byId.get(id), i = 0; c && parentOf(c) && i < 8; c = byId.get(parentOf(c)!), i++) out.push(parentOf(c)!);
  const down = (x: string) => {
    for (const m of byId.get(x)?.members ?? []) {
      if (out.includes(m)) continue;
      out.push(m);
      down(m);
    }
  };
  down(id);
  return out;
}

/** Group needs two or more free components (not links, not the camera slot, not already in a group, not a group). */
export function canGroup(ids: string[], list: ComponentInfo[]): boolean {
  const byId = new Map(list.map((c) => [c.id, c]));
  const items = ids.map((id) => byId.get(id));
  return items.length >= 2 && items.every((c) => !!c && c.type !== "link" && c.type !== "camera" && c.type !== "group" && !c.group);
}

/** Puts `ids` in a new group. Returns the new props and the group's id. */
export function makeGroup(props: Props, ids: string[], name: string, taken: Iterable<string> = []): { props: Props; id: string } {
  const old = readGroups(props);
  const groups: Groups = {};
  // a stored group that still lists one of these ids would claim it first, so take them out
  for (const [gid, g] of Object.entries(old)) {
    const members = g.members.filter((m) => !ids.includes(m));
    if (members.length >= 2) groups[gid] = { ...g, members };
  }
  const id = nextGroupId(old, taken);
  groups[id] = { name: name.trim() || nextGroupName(old), members: [...ids] };
  return { props: withParts(props, groups, readLayout(props)), id };
}

/** Dissolves a group. Its offset is added to each member so nothing jumps; its size and margin are dropped. */
export function ungroup(props: Props, groupId: string): Props {
  const groups = readGroups(props);
  const g = groups[groupId];
  if (!g) return props;
  const layout: LayoutOffsets = { ...readLayout(props) };
  const own = layout[groupId];
  delete layout[groupId];
  if (own && (own.dx || own.dy)) {
    for (const m of g.members) {
      const e = layout[m];
      layout[m] = { ...e, dx: (e?.dx ?? 0) + own.dx, dy: (e?.dy ?? 0) + own.dy };
    }
  }
  delete groups[groupId];
  return withParts(props, groups, layout);
}

export function renameGroup(props: Props, groupId: string, name: string): Props {
  const groups = readGroups(props);
  if (!groups[groupId] || !name.trim()) return props;
  groups[groupId] = { ...groups[groupId], name: name.trim() };
  return withParts(props, groups, readLayout(props));
}
