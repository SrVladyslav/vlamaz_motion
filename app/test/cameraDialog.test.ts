import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => "C:/project/file.mp4", convertFileSrc: (p: string) => p, Channel: class {} }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: async () => null }));

import { CameraDialog } from "../src/components/CameraDialog";
import { cameraRuns, cameraVoids } from "../src/lib/camera";
import { useStore } from "../src/lib/store";
import type { Clip, LibraryItem, Project } from "../src/lib/types";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const item = (id: string, name: string, durationSec: number): LibraryItem => ({ id, kind: "camera", name, file: `assets/library/camera/${id}.mp4`, durationSec, width: 1280, height: 720 });
const clip = (id: string, durationSec: number, extra: Partial<Clip> = {}): Clip =>
  ({ id, name: id, promptMode: "auto", prompt: "", durationSec, autoDuration: false, cameraOn: true, layoutCamera: true, versions: [], current: -1, props: null, status: "idle", cameraTake: null, ...extra }) as Clip;
const take = (itemId: string) => ({ itemId, inSec: 0, outSec: 0, zoom: 1, cx: 0.5, cy: 0.5 });

const project = (clips: Clip[]): Project => ({
  id: "p1",
  name: "P",
  aspect: "16:9",
  fps: 30,
  styleId: "t",
  cameraEnabled: true,
  library: [item("a", "intro", 5), item("b", "outro", 4)],
  connectorId: null,
  model: null,
  nextBatch: 1,
  clips,
});

let host: HTMLDivElement;
let root: Root;
const text = () => document.body.textContent ?? "";
const button = (label: string | RegExp) =>
  [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((b) => (typeof label === "string" ? b.textContent?.trim() === label : label.test(b.textContent ?? "")))!;
const click = (el: Element | undefined) => {
  expect(el, "button not found").toBeTruthy();
  act(() => (el as HTMLElement).click());
};
const tabs = () => [...document.body.querySelectorAll("[role=tab]")].map((t) => t.textContent);

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(createElement(CameraDialog)));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useStore.setState({ cameraDialog: null });
});

describe("camera video popup with a tab per video", () => {
  it("starts with one tab ('Clip 1') that asks for a video; the + appears once one is chosen", async () => {
    useStore.setState({ project: project([clip("c1", 8), clip("c2", 6)]), undoStack: [], redoStack: [] });
    act(() => useStore.getState().openCameraDialog({ clipId: "c1" }));
    expect(tabs()).toEqual(["Clip 1"]);
    expect(text()).toContain("Choose a video");
    expect(document.body.querySelector("[aria-label='Add another video after this one']")).toBeNull();
    // choose a video: now a second video can be added after it
    click(button(/intro/));
    expect(document.body.querySelector("[aria-label='Add another video after this one']")).not.toBeNull();
    click(button("Next"));
    expect(text()).toContain("Frame and trim");
    click(button("Accept"));
    const c1 = useStore.getState().project!.clips[0];
    expect(c1.cameraTake?.itemId).toBe("a");
    expect(c1.cameraThen).toBeUndefined();
    expect(useStore.getState().cameraDialog).toBeNull();
  });

  it("reopened on a clip that has a video it shows the tab and a +, and a second video is saved after the first", () => {
    useStore.setState({ project: project([clip("c1", 8, { cameraTake: take("a") }), clip("c2", 6)]), undoStack: [], redoStack: [] });
    act(() => useStore.getState().openCameraDialog({ clipId: "c1" }));
    expect(tabs()).toEqual(["Clip 1"]);
    expect(text()).toContain("Frame and trim");
    click(document.body.querySelector("[aria-label='Add another video after this one']")!);
    expect(tabs()).toEqual(["Clip 1", "Clip 2"]);
    expect(text()).toContain("starts right where the one before it ends");
    // the + is gone until the new tab has a video
    expect(document.body.querySelector("[aria-label='Add another video after this one']")).toBeNull();
    click(button(/outro/));
    click(button("Next"));
    click(button("Accept"));
    const c1 = useStore.getState().project!.clips[0];
    expect(c1.cameraTake?.itemId).toBe("a");
    expect(c1.cameraThen?.map((t) => t.itemId)).toEqual(["b"]);
    // intro (5 s) then outro (4 s) on an 8 s clip: the chain ends 9 s in, i.e. inside the next clip
    const p = useStore.getState().project!;
    expect(cameraRuns(p.clips, p.library).map((r) => [r.item.id, r.tlStart, r.length])).toEqual([["a", 0, 5], ["b", 5, 4]]);
  });

  it("'Add new clip' from the empty stretch opens on a new tab, and Cancel there drops it again", () => {
    useStore.setState({ project: project([clip("c1", 8, { cameraTake: take("a") }), clip("c2", 6)]), undoStack: [], redoStack: [] });
    act(() => useStore.getState().openCameraDialog({ clipId: "c1", addNew: true }));
    expect(tabs()).toEqual(["Clip 1", "Clip 2"]);
    expect(text()).toContain("Pick one of your camera videos");
    click(button("Cancel"));
    expect(tabs()).toEqual(["Clip 1"]);
    expect(useStore.getState().cameraDialog).not.toBeNull();
    expect(text()).toContain("Frame and trim");
  });

  it("removing a video takes its tab out; removing the last one clears the clip and closes", () => {
    useStore.setState({ project: project([clip("c1", 8, { cameraTake: take("a"), cameraThen: [take("b")], cameraFade: true }), clip("c2", 6)]), undoStack: [], redoStack: [] });
    act(() => useStore.getState().openCameraDialog({ clipId: "c1" }));
    expect(tabs()).toEqual(["Clip 1", "Clip 2"]);
    click(button("Remove video")); // Clip 1 (intro)
    expect(tabs()).toEqual(["Clip 1"]);
    click(button("Accept"));
    const c1 = useStore.getState().project!.clips[0];
    expect([c1.cameraTake?.itemId, c1.cameraThen]).toEqual(["b", undefined]);
    act(() => useStore.getState().openCameraDialog({ clipId: "c1" }));
    click(button("Remove video"));
    const after = useStore.getState().project!.clips[0];
    expect([after.cameraTake, after.cameraThen, after.cameraFade]).toEqual([null, undefined, undefined]);
    expect(useStore.getState().cameraDialog).toBeNull();
  });
});

describe("what the empty stretch offers", () => {
  const withVoid = () => {
    useStore.setState({ project: project([clip("c1", 8, { cameraTake: take("a") }), clip("c2", 6)]), undoStack: [], redoStack: [] });
    const p = useStore.getState().project!;
    return cameraVoids(p.clips, cameraRuns(p.clips, p.library));
  };
  it("Fade out is a switch on the clip that owns the video", () => {
    expect(withVoid()[0]).toMatchObject({ from: 5, length: 3, fadeOut: false });
    useStore.getState().setCameraFade("c1", true);
    const p = useStore.getState().project!;
    expect(cameraVoids(p.clips, cameraRuns(p.clips, p.library))[0]?.fadeOut).toBe(true);
    useStore.getState().setCameraFade("c1", false);
    expect(useStore.getState().project!.clips[0].cameraFade).toBeUndefined();
  });
  it("Sync clip ends the clip where the video ends (and the empty stretch is gone)", () => {
    withVoid();
    useStore.getState().syncClipToCamera("c1");
    const p = useStore.getState().project!;
    expect(p.clips[0].durationSec).toBe(5);
    expect(p.clips[0].autoDuration).toBe(false);
    expect(cameraVoids(p.clips, cameraRuns(p.clips, p.library))).toEqual([null, null]);
    // and it can be undone
    void useStore.getState().undo();
  });
  it("Sync clip does nothing when there is no empty stretch, and never cuts a hundredth off the video", () => {
    useStore.setState({ project: { ...project([clip("c1", 8, { cameraTake: take("a") })]), library: [item("a", "intro", 5.123)] }, undoStack: [], redoStack: [] });
    useStore.getState().syncClipToCamera("c1");
    expect(useStore.getState().project!.clips[0].durationSec).toBe(5.13);
    useStore.getState().syncClipToCamera("c1");
    expect(useStore.getState().project!.clips[0].durationSec).toBe(5.13);
  });
});
