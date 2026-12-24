import { describe, expect, it } from "vitest";
import { canGroup, clashing, makeGroup, nextGroupId, nextGroupName, readGroups, renameGroup, topLevel, ungroup } from "../src/lib/groups";
import type { ComponentInfo } from "../src/lib/types";

const c = (id: string, extra: Partial<ComponentInfo> = {}): ComponentInfo => ({ id, type: "block", name: id, text: "", rect: null, dx: 0, dy: 0, scale: 1, margin: 0, movable: true, ...extra });
const list: ComponentInfo[] = [
  c("a", { group: "g-1" }),
  c("b", { group: "g-1" }),
  c("c"),
  c("d"),
  c("l", { type: "link", movable: false }),
  c("g-1", { type: "group", members: ["a", "b"] }),
];

describe("selection helpers", () => {
  it("a member stands for its group; duplicates and unknown ids collapse", () => {
    expect(topLevel(["a", "c", "b", "zzz", "c"], list)).toEqual(["g-1", "c"]);
  });
  it("a group and its members clash", () => {
    expect(clashing("g-1", list)).toEqual(["a", "b"]);
    expect(clashing("a", list)).toEqual(["g-1"]);
    expect(clashing("c", list)).toEqual([]);
  });
  it("a figure's part stands for the figure, and for the user group around it", () => {
    const l: ComponentInfo[] = [
      c("f.part-1", { type: "part", group: "f", local: true }),
      c("f.part-2", { type: "part", group: "f", local: true }),
      c("f", { type: "custom", group: "g-2", members: ["f.part-1", "f.part-2"] }),
      c("x", { group: "g-2" }),
      c("g-2", { type: "group", members: ["f", "x"] }),
    ];
    expect(topLevel(["f.part-1", "x"], l)).toEqual(["g-2"]);
    expect(topLevel(["f.part-2"], l)).toEqual(["g-2"]);
    expect(clashing("f", l).sort()).toEqual(["f.part-1", "f.part-2", "g-2"]);
    expect(clashing("f.part-1", l).sort()).toEqual(["f", "g-2"]);
    expect(canGroup(["f.part-1", "f.part-2"], l)).toBe(false); // local offsets: parts cannot leave their figure
  });
  it("grouping needs two or more free components", () => {
    expect(canGroup(["c", "d"], list)).toBe(true);
    expect(canGroup(["c"], list)).toBe(false);
    expect(canGroup(["c", "l"], list)).toBe(false); // links follow their blocks
    expect(canGroup(["c", "cam"], [...list, { ...list[0], id: "cam", type: "camera" }])).toBe(false); // the camera slot stays on its own
    expect(canGroup(["c", "g-1"], list)).toBe(false); // no nested groups yet
    expect(canGroup(["c", "a"], list)).toBe(false); // a is already in a group
    expect(canGroup(["c", "nope"], list)).toBe(false);
  });
});

describe("group, ungroup, rename", () => {
  it("makes a group and keeps the rest of the props", () => {
    const { props, id } = makeGroup({ title: "x", _layout: { c: { dx: 5, dy: 0 } } }, ["c", "d"], "  Matrix ");
    expect(id).toBe("g-1");
    expect(props).toEqual({ title: "x", _layout: { c: { dx: 5, dy: 0 } }, _groups: { "g-1": { name: "Matrix", members: ["c", "d"] } } });
  });
  it("picks unused ids and names", () => {
    const g = { "g-1": { name: "Group 1", members: ["a", "b"] } };
    expect(nextGroupId(g)).toBe("g-2");
    expect(nextGroupId(g, ["g-2"])).toBe("g-3");
    expect(nextGroupName(g)).toBe("Group 2");
    expect(makeGroup({ _groups: g }, ["c", "d"], "").props._groups).toMatchObject({ "g-2": { name: "Group 2" } });
  });
  it("takes members out of stored groups that still claim them", () => {
    const { props } = makeGroup({ _groups: { "g-1": { name: "Old", members: ["a", "b", "c"] } } }, ["a", "b"], "New");
    // Old kept only "c": a single member is not a group any more
    expect(readGroups(props)).toEqual({ "g-2": { name: "New", members: ["a", "b"] } });
  });
  it("ungroup bakes the group's offset into the members and drops its size and margin", () => {
    const props = {
      _groups: { "g-1": { name: "M", members: ["a", "b"] } },
      _layout: { "g-1": { dx: 40, dy: -10, scale: 2, margin: 30 }, a: { dx: 5, dy: 5, scale: 1.5 } },
    };
    expect(ungroup(props, "g-1")).toEqual({ _layout: { a: { dx: 45, dy: -5, scale: 1.5 }, b: { dx: 40, dy: -10 } } });
  });
  it("ungroup of a group that was never moved leaves no layout behind", () => {
    const props = { x: 1, _groups: { "g-1": { name: "M", members: ["a", "b"] } } };
    expect(ungroup(props, "g-1")).toEqual({ x: 1 });
    expect(ungroup(props, "nope")).toBe(props);
  });
  it("renames, ignoring empty names and unknown groups", () => {
    const props = { _groups: { "g-1": { name: "M", members: ["a", "b"] } } };
    expect(readGroups(renameGroup(props, "g-1", " Grid "))["g-1"].name).toBe("Grid");
    expect(renameGroup(props, "g-1", "  ")).toBe(props);
    expect(renameGroup(props, "zz", "x")).toBe(props);
  });
  it("reads bad _groups safely", () => {
    expect(readGroups({ _groups: [1, 2] })).toEqual({});
    expect(readGroups({ _groups: { a: "x", b: { members: "no" }, c: { name: 3, members: ["q", 4] } } })).toEqual({ c: { name: "c", members: ["q"] } });
    expect(readGroups(null)).toEqual({});
  });
});
