import { describe, expect, it } from "vitest";
import { canMove, effectiveOrder, keepUserKeys, moveInOrder, patchStyle, readOrder, readStyle, resetStyle } from "../src/lib/style";
import type { ComponentInfo } from "../src/lib/types";

const c = (id: string, extra: Partial<ComponentInfo> = {}): ComponentInfo => ({ id, type: "block", name: id, text: "", rect: null, dx: 0, dy: 0, scale: 1, margin: 0, movable: true, ...extra });
// a, b, c are free; g groups d and e (registered after them, as the SDK lists groups last)
const list = [c("a"), c("b"), c("c"), c("d", { group: "g" }), c("e", { group: "g" }), c("g", { type: "group", members: ["d", "e"] })];

describe("patchStyle", () => {
  it("adds fields, removes cleared ones and drops an emptied component", () => {
    let p = patchStyle({ title: "x" }, "a", { bg: "#111111", radius: 8 });
    expect(readStyle(p)).toEqual({ a: { bg: "#111111", radius: 8 } });
    p = patchStyle(p, "a", { radius: undefined });
    expect(readStyle(p).a).toEqual({ bg: "#111111" });
    p = patchStyle(p, "a", { bg: "" });
    expect(p).toEqual({ title: "x" });
    expect("_style" in p).toBe(false);
  });
  it("ignores NaN numbers and keeps other components and props", () => {
    const p = patchStyle(patchStyle({ k: 1 }, "a", { opacity: 0.5 }), "b", { padX: Number.NaN });
    expect(readStyle(p)).toEqual({ a: { opacity: 0.5 } });
    expect(p.k).toBe(1);
  });
  it("resetStyle removes one component only", () => {
    const p = resetStyle(patchStyle(patchStyle({}, "a", { bg: "#fff" }), "b", { bg: "#000" }), "a");
    expect(readStyle(p)).toEqual({ b: { bg: "#000" } });
  });
});

describe("the camera slot has no layer", () => {
  const withCam = [c("camera", { type: "camera" }), ...list];
  it("is left out of the order and cannot be moved in it", () => {
    expect(effectiveOrder(withCam, [])).toEqual(effectiveOrder(list, []));
    expect(moveInOrder(withCam, [], "camera", "front")).toEqual(effectiveOrder(list, []));
    expect(canMove(withCam, [], "camera", "front")).toBe(false);
    expect(canMove(withCam, [], "camera", "back")).toBe(false);
  });
});

describe("layer order", () => {
  it("lists unlisted components in drawing order, a group at its frontmost member, then the listed ones", () => {
    expect(effectiveOrder(list, [])).toEqual(["a", "b", "c", "d", "e", "g"]);
    expect(effectiveOrder(list, ["b", "ghost", "b"])).toEqual(["a", "c", "d", "e", "g", "b"]);
  });
  // what matters is the order among siblings: the top level here is a, b, c and the group g (its members are inside it)
  const top = (order: string[]) => order.filter((x) => ["a", "b", "c", "g"].includes(x));
  it("moves one step, to the front and to the back among siblings", () => {
    expect(top(moveInOrder(list, [], "a", "front"))).toEqual(["b", "c", "g", "a"]);
    expect(top(moveInOrder(list, [], "c", "back"))).toEqual(["c", "a", "b", "g"]);
    // `c` and the group are siblings: one step forward puts `c` in front of the group
    expect(top(moveInOrder(list, [], "c", "forward"))).toEqual(["a", "b", "g", "c"]);
    expect(top(moveInOrder(list, [], "b", "backward"))).toEqual(["b", "a", "c", "g"]);
    // every component stays in the order exactly once
    expect([...moveInOrder(list, [], "a", "front")].sort()).toEqual(["a", "b", "c", "d", "e", "g"]);
  });
  it("a member only moves inside its group and keeps everything else in place", () => {
    const next = moveInOrder(list, [], "d", "front");
    expect(next.indexOf("d")).toBeGreaterThan(next.indexOf("e"));
    expect(next.filter((x) => !["d", "e"].includes(x))).toEqual(["a", "b", "c", "g"]);
    expect(moveInOrder(list, [], "e", "forward")).toEqual(effectiveOrder(list, []));
  });
  it("moves to a sibling index", () => {
    expect(top(moveInOrder(list, [], "c", 0))).toEqual(["c", "a", "b", "g"]);
    expect(moveInOrder(list, [], "a", 99)).toEqual(moveInOrder(list, [], "a", "front"));
  });
  it("canMove tells when a step is impossible", () => {
    expect(canMove(list, [], "a", "back")).toBe(false);
    expect(canMove(list, [], "a", "front")).toBe(true);
    expect(canMove(list, [], "g", "front")).toBe(false);
    expect(canMove(list, [], "e", "forward")).toBe(false);
  });
  it("readOrder drops junk", () => {
    expect(readOrder({ _order: ["a", 3, null, "b"] })).toEqual(["a", "b"]);
    expect(readOrder({ _order: "a" })).toEqual([]);
    expect(readOrder(null)).toEqual([]);
  });
});

describe("keepUserKeys", () => {
  it("carries groups, look overrides and layer order over a revision unless the new props set them", () => {
    const old = { _groups: { g: 1 }, _style: { a: { bg: "#fff" } }, _order: ["a"], title: "old" };
    expect(keepUserKeys(old, { title: "new" })).toEqual({ title: "new", _groups: { g: 1 }, _style: { a: { bg: "#fff" } }, _order: ["a"] });
    expect(keepUserKeys(old, { _order: ["b"] })._order).toEqual(["b"]);
    expect(keepUserKeys(null, { x: 1 })).toEqual({ x: 1 });
  });
});
