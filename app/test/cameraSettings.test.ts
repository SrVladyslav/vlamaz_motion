import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CameraSettings } from "../src/components/CameraSettings";
import { useStore } from "../src/lib/store";
import type { StyleTemplate } from "../src/lib/types";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const style = {
  id: "t",
  name: "Test style",
  global: { palette: { accent: "#FCA702", background: "#111111" }, radius: { xl: 12 }, font: { heading: "Rubik", body: "Poppins" }, stroke: { thin: 2, normal: 4, thick: 6 } },
  camera: {
    "16_9": { radius: 40, borderColor: "#FCA702", borderWidth: 4, width: 360, height: 360, proportion: "1:1" },
    square: { radius: 40, borderColor: "#FCA702", borderWidth: 4, width: 360, height: 360, proportion: "1:1" },
    "9_16": { radius: 40, borderColor: "#FCA702", borderWidth: 4, width: 420, height: 560, proportion: "3:4" },
  },
} as StyleTemplate;

let host: HTMLDivElement;
let root: Root;

const typeInto = (input: HTMLInputElement, value: string) => {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const inputs = () => [...host.querySelectorAll<HTMLInputElement>("input[type=number]")];
const resetButtons = () => [...host.querySelectorAll<HTMLButtonElement>("button[aria-label^='Back to the style template']")];

beforeEach(() => {
  localStorage.clear();
  useStore.setState({ styles: [style], project: null, cameraOverrides: {} });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(createElement(CameraSettings)));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("Settings > Camera", () => {
  it("shows the template's values of the first format and one tab per format", () => {
    expect([...host.querySelectorAll("[role=tab]")].map((t) => t.textContent)).toEqual(["YouTube · 16:9", "Instagram · 1:1", "TikTok / Reels · 9:16"]);
    expect(inputs().map((i) => i.value)).toEqual(["360", "360", "40", "4"]);
    expect(host.textContent).toContain("Test style");
    // nothing was changed: no reset button is active
    expect(resetButtons().every((b) => b.disabled)).toBe(true);
  });

  it("a change overwrites the template (and is kept), and its reset button brings the template back", () => {
    typeInto(inputs()[0], "480");
    expect(useStore.getState().cameraOverrides["16_9"]).toEqual({ width: 480 });
    expect(JSON.parse(localStorage.getItem("vlamaz.cameraOverrides")!)).toEqual({ "16_9": { width: 480 } });
    expect(inputs()[0].value).toBe("480");
    expect(host.textContent).toContain("4:3"); // 480x360
    const active = resetButtons().filter((b) => !b.disabled);
    expect(active).toHaveLength(2); // the width, and the size as a whole (proportion row)
    act(() => active[0].click());
    expect(useStore.getState().cameraOverrides).toEqual({});
    expect(localStorage.getItem("vlamaz.cameraOverrides")).toBeNull();
    expect(inputs()[0].value).toBe("360");
  });

  it("each format keeps its own settings, and the format tab shows which one was changed", () => {
    typeInto(inputs()[2], "10"); // radius
    expect(useStore.getState().cameraOverrides).toEqual({ "16_9": { radius: 10 } });
    const tabs = [...host.querySelectorAll<HTMLButtonElement>("[role=tab]")];
    act(() => tabs[2].click());
    expect(inputs().map((i) => i.value)).toEqual(["420", "560", "40", "4"]);
    expect(host.textContent).toContain("3:4");
  });

  it("the proportion buttons keep the width and set the height, and the format reset undoes everything", () => {
    const four3 = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "4:3")!;
    act(() => four3.click());
    expect(useStore.getState().cameraOverrides["16_9"]).toEqual({ height: 270 });
    typeInto(inputs()[3], "9");
    const all = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes("Reset this format"))!;
    expect(all.disabled).toBe(false);
    act(() => all.click());
    expect(useStore.getState().cameraOverrides).toEqual({});
  });

  it("out-of-range typing is clamped when the box is left", () => {
    typeInto(inputs()[3], "99"); // border width: at most 40
    expect(useStore.getState().cameraOverrides["16_9"]).toBeUndefined();
    act(() => {
      inputs()[3].dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    expect(useStore.getState().cameraOverrides["16_9"]).toEqual({ borderWidth: 40 });
  });
});
