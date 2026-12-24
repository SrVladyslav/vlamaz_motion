import { create } from "zustand";
import sdkJs from "../../../motion-sdk/dist/motion-sdk.js?raw";
import { extractJson } from "./clip";
import { MAX_RETRIES, PipelineError, replyFromTerminal, runClipPipeline, type ConnectorCall } from "./pipeline";
import { batchName, hydrateProject, readVersionHtml, readVersionProps, saveProjectFile, serializeProject, slugify, uid, writeJobLog, writeVersion } from "./persist";
import { canGroup, clashing, makeGroup, readGroups, renameGroup as renameGroupProps, topLevel, ungroup as ungroupProps } from "./groups";
import { effectiveOrder, keepUserKeys, moveInOrder, patchStyle as patchStyleProps, readOrder, readStyle, resetStyle as resetStyleProps, type Move } from "./style";
import { DIRECTOR_SYSTEM, PLAN_SYSTEM, clipSystemPrompt, directorUserPrompt, generateUserPrompt, normalizeDirector, normalizePlan, planUserPrompt, reviseUserPrompt, type PlannedClip } from "./prompts";
import { validateInSandbox } from "./sandbox";
import { translate, useLang } from "@/i18n";
import { api, fileUrl, runConnector, type ProjectSummary } from "./tauri";
import { nameFromPath, probeMedia } from "./media";
import { clipStarts, totalDuration } from "./timeline";
import { cameraRuns, cameraVoids, withoutItem } from "./camera";
import { FORMAT_OF_ASPECT, loadCameraOverrides, patchOverrides, resolveCamera, saveCameraOverrides, slotRule, withCameraSettings, type CameraField, type CameraOverride, type CameraOverrides, type SlotRule } from "./cameraStyle";
import {
  CANVAS,
  type AppSettings,
  type Clip,
  type ComponentInfo,
  type CameraFormat,
  type CameraTake,
  type ConnectorInfo,
  type Job,
  type JobEnvelope,
  type LayoutOffsets,
  type LibraryItem,
  type LibraryKind,
  type ModelInfo,
  type Project,
  type PromptMode,
  type SlotState,
  type StyleOverride,
  type StyleTemplate,
} from "./types";

export const SDK_JS: string = sdkJs;

export interface NewClipSpec {
  name?: string;
  mode: PromptMode;
  text: string;
  idea?: string;
  durationSec: number | null; // null = auto duration
  cameraOn: boolean;
}

export interface PlanFlow {
  stage: "planning" | "review" | "error";
  script: string;
  clips: (PlannedClip & { mode: PromptMode; cameraOn: boolean })[];
  error?: string;
  jobId?: string;
  /** The director agent (animation script) rather than the plain script planner. */
  director?: boolean;
}

interface State {
  ready: boolean;
  settings: AppSettings | null;
  connectors: ConnectorInfo[];
  models: Record<string, ModelInfo[]>;
  styles: StyleTemplate[];
  projects: ProjectSummary[];
  project: Project | null;
  htmlCache: Record<string, string>;
  selectedClipId: string | null;
  playhead: number;
  playing: boolean;
  tab: "timeline" | "process" | "settings";
  zoom: number;
  jobs: Job[];
  pausedUntil: number | null;
  undoStack: string[];
  redoStack: string[];
  notice: string | null;
  addDialogIndex: number | null;
  planFlow: PlanFlow | null;
  rightTab: "general" | "components";
  setRightTab(t: State["rightTab"]): void;
  /** Components reported by each clip's iframe (keyed by clip id). */
  componentsByClip: Record<string, ComponentInfo[]>;
  setComponents(clipId: string, list: ComponentInfo[]): void;
  /** The selection: component ids and group ids, in the order they were picked. */
  selectedComponentIds: string[];
  /** The last item picked (the one the panels show first). Always `selectedComponentIds.at(-1)`. */
  selectedComponentId: string | null;
  /** Selects one item (or clears the selection with null). */
  selectComponent(id: string | null): void;
  /** Ctrl+click: adds the item to the selection, or removes it if it is already in. */
  toggleComponent(id: string): void;
  selectComponents(ids: string[]): void;
  /** Puts the selected components of the shown clip in a new group named `name`. Returns false if they cannot be grouped. */
  groupSelection(clipId: string, name: string): boolean;
  ungroup(clipId: string, groupId: string): void;
  renameGroup(clipId: string, groupId: string, name: string): void;
  /** The name popup: creating a group from the selection, or renaming one. */
  groupDialog: { clipId: string; groupId?: string } | null;
  setGroupDialog(d: State["groupDialog"]): void;
  openDialog: boolean;
  setOpenDialog(open: boolean): void;
  newProjectOpen: boolean;
  setNewProjectOpen(open: boolean): void;
  saveNow(): Promise<void>;
  /** Writes a drag result (or a reset) into the clip's `_layout` prop. */
  setLayout(clipId: string, layout: LayoutOffsets, opts?: { commit?: boolean }): void;
  /** Writes one component's look overrides (text, colors, border, padding, size...) into the clip's `_style` prop. */
  setStyle(clipId: string, componentId: string, patch: StyleOverride, opts?: { commit?: boolean }): void;
  resetStyle(clipId: string, componentId: string): void;
  /** Moves a component in the layer order (back to front, `_order` prop). */
  moveLayer(clipId: string, componentId: string, to: Move | number): void;
  /** Sends a message to the iframe of the clip being shown (set by the Player). */
  frameCommand: ((msg: Record<string, unknown>) => void) | null;
  setFrameCommand(fn: State["frameCommand"]): void;


  init(): Promise<void>;
  refreshConnectors(): Promise<void>;
  enableConnector(id: string, hash: string, acknowledged: boolean): Promise<void>;
  disableConnector(id: string): Promise<void>;
  loadModels(connectorId: string): Promise<void>;
  refreshSettings(): Promise<void>;

  createProject(name: string): Promise<void>;
  openProject(id: string): Promise<void>;
  /** Saves and returns to the Welcome screen. Refuses while jobs are running. */
  closeProject(): Promise<void>;
  /** Permanently deletes a project folder. If it is the open one, returns to the Welcome screen first. */
  deleteProject(id: string): Promise<void>;
  updateProject(patch: Partial<Pick<Project, "name" | "aspect" | "fps" | "styleId" | "cameraEnabled" | "connectorId" | "model">>): void;

  /** "My elements": the slide-up library over the left panel. */
  libraryOpen: boolean;
  setLibraryOpen(open: boolean): void;
  libraryTab: LibraryKind;
  setLibraryTab(tab: LibraryKind): void;
  /** Copies a file into the project's library and adds it to the list. Null when it was refused (the notice says why). */
  addLibraryItem(kind: LibraryKind, source: string, meta?: Partial<Pick<LibraryItem, "name" | "usage" | "effect">>): Promise<LibraryItem | null>;
  updateLibraryItem(id: string, patch: Partial<Pick<LibraryItem, "name" | "usage" | "effect">>): void;
  /** Deletes the file and every take that uses it. Forgets the undo history (it could not bring the file back). */
  removeLibraryItem(id: string): Promise<void>;
  /** A library item being dragged towards the timeline (pointer based: the window's file drop would break HTML5 drag and drop). */
  libraryDrag: { itemId: string; x: number; y: number } | null;
  setLibraryDrag(d: State["libraryDrag"]): void;
  /** The "camera video" popup of one clip. `itemId` = a video already picked (dropped), which skips the first step. */
  cameraDialog: { clipId: string; itemId?: string; /** Open on a new, empty "+" tab after the clip's videos. */ addNew?: boolean; /** Start a video of the clip's own (cutting the one that runs into it) instead of editing the chain that runs into it. */ takeOver?: boolean } | null;
  openCameraDialog(d: State["cameraDialog"]): void;
  /** A library video was dropped on a clip's camera line: opens the framing popup (asking first if the clip already shows a video). */
  requestCameraVideo(clipId: string, itemId: string): void;
  /** Sets the videos a clip starts, in order (none = removes them). `clearTakesOf` = following clips whose own video the new ones replace. */
  setCameraChain(clipId: string, takes: CameraTake[], opts?: { clearTakesOf?: string[] }): void;
  /** The camera slot fades out (or not) when the videos that `clipId` started have ended. */
  setCameraFade(clipId: string, on: boolean): void;
  /** Smooth transition into `clipId` from the previous clip, taking `seconds` (undefined = a plain cut again). */
  setCameraGlide(clipId: string, seconds: number | undefined): void;
  /** Where the slot is at the start and end of the clip's current version, as the loaded clip reported it (no undo step; nothing happens when it is the same). */
  setCameraEdges(clipId: string, edges: { start: SlotState; end: SlotState } | null): void;
  /** Cuts or stretches the clip the videos of `clipId` end in so that clip ends together with them. */
  syncClipToCamera(clipId: string): void;

  /** What the user changed in Settings > Camera, per canvas format, over the style template. */
  cameraOverrides: CameraOverrides;
  /** A field set to `undefined` goes back to the style template's value. */
  setCameraOverride(format: CameraFormat, patch: Partial<Record<CameraField, CameraOverride[CameraField] | undefined>>): void;
  /** Back to the style template's values: the given fields, or all of the format. */
  resetCameraOverride(format: CameraFormat, fields?: CameraField[]): void;

  addClip(index: number, spec: NewClipSpec, batch?: string): string;
  startPlan(script: string, manual: boolean, kind?: "plan" | "director", insertAt?: number): Promise<void>;
  confirmPlan(clips: PlanFlow["clips"]): void;
  closePlan(): void;

  patchClip(id: string, patch: Partial<Clip>, opts?: { commit?: boolean }): void;
  setClipDuration(id: string, seconds: number): void;
  setProps(id: string, props: Record<string, unknown>): void;
  deleteClip(id: string): void;
  moveClip(id: string, dir: -1 | 1): void;
  restoreVersion(id: string, index: number): Promise<void>;
  revise(id: string, request: string, componentIds?: string[] | null): void;
  rewriteScript(id: string): void;
  regenerate(id: string): void;
  cancelJob(jobId: string): void;
  clearFinishedJobs(): void;
  commit(): void;
  undo(): Promise<void>;
  redo(): Promise<void>;

  select(id: string | null): void;
  setPlayhead(t: number): void;
  setPlaying(p: boolean): void;
  setTab(t: State["tab"]): void;
  setZoom(z: number): void;
  setNotice(n: string | null): void;
  exportOpen: boolean;
  setExportOpen(open: boolean): void;
  openAddDialog(index: number | null): void;
  getClipHtml(clip: Clip): Promise<string | null>;
  currentStyle(): StyleTemplate;
}

const UNDO_LIMIT = 100;
/** Where the confirmed plan goes in the timeline (null = the end). */
let planInsertAt: number | null = null;

/** Short-lived "saved" marker the TopBar shows next to the Save button. */
export const savedAt = { t: 0 };
const flashListeners = new Set<() => void>();
export const onSaved = (cb: () => void) => (flashListeners.add(cb), () => flashListeners.delete(cb));
function flashSaved() {
  savedAt.t = Date.now();
  flashListeners.forEach((l) => l());
}
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function budgetKey(): string {
  return `vlamaz.jobs.${new Date().toISOString().slice(0, 10)}`;
}
function jobsToday(): number {
  return Number(localStorage.getItem(budgetKey()) ?? 0);
}
function countJob(): void {
  localStorage.setItem(budgetKey(), String(jobsToday() + 1));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const useStore = create<State>((set, get) => {
  // ------------------------------------------------------------ helpers
  const patchProject = (fn: (p: Project) => Project) => {
    const p = get().project;
    if (!p) return;
    set({ project: fn(p) });
    scheduleSave();
  };
  /** Items of an older project have no length yet: read it from the files (not an edit, so no undo step). */
  async function measureLibrary(project: Project) {
    for (const item of project.library.filter((i) => i.durationSec <= 0)) {
      const info = await probeMedia(fileUrl(await api.absPath(project.id, item.file)), item.kind === "effect" ? "audio" : "video");
      if (info.durationSec <= 0 || get().project?.id !== project.id) continue;
      patchProject((p) => ({ ...p, library: p.library.map((i) => (i.id === item.id ? { ...i, ...info } : i)) }));
    }
  }
  const selection = (ids: string[]) => ({ selectedComponentIds: ids, selectedComponentId: ids[ids.length - 1] ?? null });
  const patchClipLocal = (id: string, patch: Partial<Clip>) =>
    patchProject((p) => ({ ...p, clips: p.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));

  /** Back to the Welcome screen: forgets everything about the open project. */
  const leaveProject = async () => {
    set({
      project: null,
      undoStack: [],
      redoStack: [],
      selectedClipId: null,
      ...selection([]),
      componentsByClip: {},
      playhead: 0,
      playing: false,
      htmlCache: {},
      exportOpen: false,
      planFlow: null,
      openDialog: false,
      newProjectOpen: false,
      projects: await api.projects(),
    });
  };

  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const p = get().project;
      if (p) void saveProjectFile(p).catch((e) => set({ notice: translate("notice.saveFailed", { error: String(e) }) }));
    }, 400);
  }

  const patchJob = (id: string, patch: Partial<Job>) => set((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j)) }));
  const addJob = (job: Job) => set((s) => ({ jobs: [job, ...s.jobs].slice(0, 200) }));
  const appendLog = (id: string, text: string) =>
    set((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, log: (j.log + text).slice(-20000) } : j)) }));

  function connectorFor(p: Project): { id: string; model: string | null } {
    const id = p.connectorId ?? get().connectors.find((c) => c.status === "enabled")?.id ?? null;
    if (!id) throw new PipelineError(translate("notice.noConnector"), "invalid_request");
    return { id, model: p.model };
  }

  const baseStyleOf = (p: Project): StyleTemplate => get().styles.find((s) => s.id === p.styleId) ?? get().styles[0];
  /** The project's style template with its camera section resolved for the project's format (template + the user's settings). */
  const styleOf = (p: Project): StyleTemplate => withCameraSettings(baseStyleOf(p), p.aspect, get().cameraOverrides);
  /** The camera slot's default size and the proportion its sizes keep, for the model. */
  const slotOf = (p: Project): SlotRule => slotRule(resolveCamera(baseStyleOf(p), get().cameraOverrides, FORMAT_OF_ASPECT[p.aspect]), p.aspect);

  /** One connector call with live status. Handles queue pause on rate limits. */
  async function callConnector(jobId: string, call: ConnectorCall, attempt: number): Promise<string> {
    let internalRetried = false;
    for (let limited = 0; ; limited++) {
      const until = get().pausedUntil;
      if (until && until > Date.now()) {
        patchJob(jobId, { status: "paused", message: translate("job.pausedUntil", { time: new Date(until).toLocaleTimeString(useLang.getState().lang) }) });
        await sleep(Math.min(2000, until - Date.now()));
        continue;
      }
      const budget = get().settings?.dailyBudget;
      if (budget && jobsToday() >= budget) {
        throw new PipelineError(translate("notice.budget", { budget }), "invalid_request");
      }
      const p = get().project!;
      const { id: connectorId, model } = connectorFor(p);
      const backendId = `${jobId}-a${attempt}-${limited}`;
      patchJob(jobId, { status: attempt === 0 ? "queued" : "retrying", message: attempt === 0 ? translate("job.queued") : translate("job.retry", { n: attempt }) });
      countJob();
      try {
        return await new Promise<string>((resolve, reject) => {
          let settled = false;
          const done = (fn: () => void) => {
            if (!settled) {
              settled = true;
              fn();
            }
          };
          runConnector({ jobId: backendId, connectorId, model, system: call.system, prompt: call.prompt }, (env: JobEnvelope) => {
            if (env.kind === "started") {
              patchJob(jobId, { status: attempt === 0 ? "running" : "retrying", message: translate("job.generating"), startedAt: Date.now() });
            } else if (env.kind === "log") {
              appendLog(jobId, `[connector] ${env.text}\n`);
            } else {
              const ev = env.event;
              if (ev.type === "progress") patchJob(jobId, { message: ev.message });
              else if (ev.type === "delta") appendLog(jobId, ev.text);
              else if (ev.type === "result") done(() => resolve(ev.text));
              else if (ev.type === "error") done(() => reject(new PipelineError(ev.message, ev.kind, ev.retry_after_sec)));
            }
          }).then(
            // The terminal event is the command's return value (see runConnector).
            (term) =>
              done(() => {
                try {
                  resolve(replyFromTerminal(term));
                } catch (e) {
                  reject(e);
                }
              }),
            (e) => done(() => reject(new PipelineError(String(e), "internal"))),
          );
          backendIds.set(jobId, backendId);
        });
      } catch (e) {
        if (e instanceof PipelineError && e.kind === "rate_limited" && limited < 3) {
          const secs = e.retryAfterSec ?? 300;
          set({ pausedUntil: Date.now() + secs * 1000 });
          appendLog(jobId, `\n[queue] usage limit reached. Pausing for ${Math.round(secs / 60)} min.\n`);
          continue;
        }
        // A transient connector failure (the CLI died, an empty reply, a timeout) costs the whole
        // generation if it is not retried, so give it one more go. Auth, bad requests and
        // cancellations are not transient.
        if (e instanceof PipelineError && e.kind === "internal" && !internalRetried) {
          internalRetried = true;
          appendLog(jobId, `\n[queue] connector failed (${e.message}). Trying once more.\n`);
          continue;
        }
        throw e;
      }
    }
  }
  const backendIds = new Map<string, string>();

  function newJob(kind: Job["kind"], title: string, clipId?: string): Job {
    const p = get().project!;
    const c = connectorFor(p);
    return {
      id: uid("job"),
      kind,
      clipId,
      title,
      connectorId: c.id,
      model: c.model,
      status: "queued",
      message: translate("job.queued"),
      attempt: 0,
      startedAt: null,
      endedAt: null,
      createdAt: Date.now(),
      log: "",
    };
  }

  /** Generate or revise one clip end to end. */
  async function runClipJob(clipId: string, kind: "generate" | "revise", batch: string, request?: string, componentIds?: string[] | null) {
    const st = get();
    const p = st.project!;
    const clip = p.clips.find((c) => c.id === clipId)!;
    // A group goes in followed by its members; a member is never listed twice.
    const known = st.componentsByClip[clipId] ?? [];
    const focus: ComponentInfo[] = [];
    for (const id of componentIds ?? []) {
      const c = known.find((x) => x.id === id);
      if (!c || c.type === "camera") continue; // the camera slot is not drawn by the clip: nothing for the LLM to change
      for (const x of [c, ...(c.members ?? []).map((m) => known.find((k) => k.id === m))]) if (x && !focus.some((f) => f.id === x.id)) focus.push(x);
    }
    // one group or figure (with its members/parts) is named by itself; otherwise count the real components
    const parts = focus.filter((c) => c.type !== "group");
    const root = focus[0]?.members?.length ? focus[0] : null;
    const asGroup = root && focus.slice(1).every((c) => c.group === root.id) ? root : null;
    const focusLabel = !focus.length ? "" : asGroup ? asGroup.name : parts.length === 1 ? parts[0].name : translate("job.nComponents", { n: parts.filter((c) => !(c.local && focus.some((f) => f.id === c.group))).length });
    let job: Job;
    try {
      job = newJob(kind, `${translate(kind === "revise" ? "job.titleRevise" : "job.titleGenerate", { name: clip.name })}${focusLabel ? ` › ${focusLabel}` : ""}`, clipId);
    } catch (e) {
      patchClipLocal(clipId, { status: "failed", error: (e as Error).message });
      return;
    }
    addJob(job);
    patchClipLocal(clipId, { status: "queued", error: undefined, jobId: job.id });

    const style = styleOf(p);
    const { w, h } = CANVAS[p.aspect];
    const camera = p.cameraEnabled && clip.cameraOn;
    const fixed = kind === "revise" ? clip.durationSec : clip.autoDuration ? null : clip.durationSec;
    const slot = slotOf(p);
    const system = clipSystemPrompt({ aspect: p.aspect, camera, durationSec: fixed, mode: clip.promptMode, style, cameraSlot: slot }, kind === "revise", focus);
    let prompt: string;
    if (kind === "revise") {
      const html = await get().getClipHtml(clip);
      prompt = reviseUserPrompt(html ?? "", clip.props ?? {}, request ?? "", focus);
    } else {
      prompt = generateUserPrompt(clip.promptMode, clip.prompt, clip.idea);
    }

    try {
      const result = await runClipPipeline(
        { system, prompt },
        {
          call: (req, attempt) => callConnector(job.id, req, attempt),
          validate: (html) => validateInSandbox(html, { sdk: SDK_JS, style, W: w, H: h, camera, cameraRatio: slot.ratio, duration: fixed }),
          onStatus: (status, _message, attempt) => {
            // The pipeline reports English log-style text; the UI shows its own translation of each state.
            const message = status === "validating" ? translate("job.validating") : attempt === 0 ? translate("job.generating") : translate("job.retryOf", { n: attempt, max: MAX_RETRIES });
            patchJob(job.id, { status: status === "validating" ? "validating" : status, message, attempt });
            patchClipLocal(clipId, { status });
          },
        },
      );

      get().commit();
      const versionId = uid("v");
      await writeVersion(p.id, batch, clipId, result.html, result.props);
      set((s) => ({ htmlCache: { ...s.htmlCache, [`${clipId}:${versionId}`]: result.html } }));
      patchProject((proj) => ({
        ...proj,
        clips: proj.clips.map((c) => {
          if (c.id !== clipId) return c;
          const versions = [...c.versions, { id: versionId, batch, createdAt: Date.now(), note: request ? (focusLabel ? `${focusLabel}: ${request}` : request) : "initial generation" }];
          const stretch = c.autoDuration && kind === "generate";
          return {
            ...c,
            versions,
            current: versions.length - 1,
            // A revision may drop the app's reserved keys; the user's groups survive it.
            props: kind === "revise" ? keepUserKeys(c.props, result.props) : result.props,
            durationSec: stretch ? Math.round(result.duration * 10) / 10 : c.durationSec,
            layoutCamera: camera,
            status: "ready",
            error: undefined,
            jobId: undefined,
          };
        }),
      }));
      patchJob(job.id, { status: "done", message: result.repairs.length ? translate("job.doneFixed", { fixes: result.repairs.join(", ") }) : translate("job.done"), endedAt: Date.now() });
    } catch (e) {
      const err = e instanceof PipelineError ? e : new PipelineError(String(e), "internal");
      if (err.detail) appendLog(job.id, `\n[last reply]\n${err.detail.slice(0, 6000)}\n`);
      if (err.kind === "cancelled") {
        patchJob(job.id, { status: "cancelled", message: translate("job.cancelled"), endedAt: Date.now() });
        patchClipLocal(clipId, { status: clip.current >= 0 ? "ready" : "cancelled", jobId: undefined });
      } else {
        patchJob(job.id, { status: "failed", message: err.message, error: err.message, endedAt: Date.now() });
        patchClipLocal(clipId, { status: clip.current >= 0 ? "ready" : "failed", error: err.message, jobId: undefined });
        // Keep the evidence on disk: the last reply and the connector log, to see what really fails.
        const log = get().jobs.find((j) => j.id === job.id)?.log ?? "";
        const header = `${job.title}\nfailed ${new Date().toISOString()}\nkind: ${err.kind}\nerror: ${err.message}\n\n`;
        const reply = err.detail ? `[last reply]\n${err.detail}\n\n` : "";
        void writeJobLog(p.id, job.id, `${header}${reply}[job log]\n${log}\n`).catch(() => {});
      }
    }
  }

  /** Adds a placeholder clip and starts its generation. No undo commit: callers do that once. */
  function insertClip(index: number, spec: NewClipSpec, batch: string): string {
    const p = get().project!;
    const id = uid("clip");
    const clip: Clip = {
      id,
      name: spec.name?.trim() || translate("clip.defaultName", { n: p.clips.length + 1 }),
      promptMode: spec.mode,
      prompt: spec.text,
      idea: spec.idea,
      durationSec: spec.durationSec ?? 8,
      autoDuration: spec.durationSec == null,
      cameraOn: spec.cameraOn,
      layoutCamera: spec.cameraOn,
      versions: [],
      current: -1,
      props: null,
      status: "queued",
    };
    patchProject((proj) => {
      const clips = [...proj.clips];
      clips.splice(Math.max(0, Math.min(index, clips.length)), 0, clip);
      return { ...proj, clips };
    });
    set({ selectedClipId: id });
    void runClipJob(id, "generate", batch);
    return id;
  }

  function takeBatch(): string {
    const p = get().project!;
    const name = batchName(p.nextBatch);
    patchProject((proj) => ({ ...proj, nextBatch: proj.nextBatch + 1 }));
    return name;
  }

  // ------------------------------------------------------------ store
  return {
    ready: false,
    settings: null,
    connectors: [],
    models: {},
    styles: [],
    projects: [],
    project: null,
    htmlCache: {},
    selectedClipId: null,
    playhead: 0,
    playing: false,
    tab: "timeline",
    zoom: 36,
    jobs: [],
    pausedUntil: null,
    undoStack: [],
    redoStack: [],
    notice: null,
    addDialogIndex: null,
    exportOpen: false,
    setExportOpen: (exportOpen) => set({ exportOpen }),
    planFlow: null,
    rightTab: "general",
    setRightTab: (rightTab) => set({ rightTab }),
    componentsByClip: {},
    setComponents: (clipId, list) => set((s) => ({ componentsByClip: { ...s.componentsByClip, [clipId]: list } })),
    selectedComponentIds: [],
    selectedComponentId: null,
    selectComponent: (id) => set(id ? { ...selection([id]), rightTab: "components", playing: false } : selection([])),
    toggleComponent: (id) =>
      set((s) => {
        const list = s.componentsByClip[s.selectedClipId ?? ""] ?? [];
        const bad = clashing(id, list);
        const ids = s.selectedComponentIds.includes(id) ? s.selectedComponentIds.filter((x) => x !== id) : [...s.selectedComponentIds.filter((x) => !bad.includes(x)), id];
        return { ...selection(ids), rightTab: "components" as const, playing: false };
      }),
    selectComponents: (ids) => set(ids.length ? { ...selection(ids), rightTab: "components", playing: false } : selection([])),
    groupDialog: null,
    setGroupDialog: (groupDialog) => set({ groupDialog }),
    groupSelection(clipId, name) {
      const st = get();
      const clip = st.project?.clips.find((c) => c.id === clipId);
      const list = st.componentsByClip[clipId] ?? [];
      const ids = topLevel(st.selectedComponentIds, list);
      if (!clip?.props || !canGroup(ids, list)) return false;
      st.commit();
      const { props, id } = makeGroup(clip.props, ids, name, list.map((c) => c.id));
      patchClipLocal(clipId, { props });
      set(selection([id]));
      return true;
    },
    ungroup(clipId, groupId) {
      const clip = get().project?.clips.find((c) => c.id === clipId);
      if (!clip?.props || !readGroups(clip.props)[groupId]) return;
      get().commit();
      const members = readGroups(clip.props)[groupId].members;
      patchClipLocal(clipId, { props: ungroupProps(clip.props, groupId) });
      set(selection(members));
    },
    renameGroup(clipId, groupId, name) {
      const clip = get().project?.clips.find((c) => c.id === clipId);
      if (!clip?.props || !name.trim()) return;
      get().commit();
      patchClipLocal(clipId, { props: renameGroupProps(clip.props, groupId, name) });
    },
    openDialog: false,
    setOpenDialog: (openDialog) => set({ openDialog }),
    newProjectOpen: false,
    setNewProjectOpen: (newProjectOpen) => set({ newProjectOpen }),
    async saveNow() {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = null;
      const p = get().project;
      if (!p) return;
      try {
        await saveProjectFile(p);
        set({ projects: await api.projects(), notice: null });
        flashSaved();
      } catch (e) {
        set({ notice: translate("notice.saveFailed", { error: String(e) }) });
      }
    },
    frameCommand: null,
    setFrameCommand: (frameCommand) => set({ frameCommand }),
    setStyle(clipId, componentId, patch, opts) {
      const clip = get().project?.clips.find((c) => c.id === clipId);
      if (!clip?.props) return;
      if (opts?.commit !== false) get().commit();
      patchClipLocal(clipId, { props: patchStyleProps(clip.props, componentId, patch) });
    },
    resetStyle(clipId, componentId) {
      const clip = get().project?.clips.find((c) => c.id === clipId);
      if (!clip?.props || !readStyle(clip.props)[componentId]) return;
      get().commit();
      patchClipLocal(clipId, { props: resetStyleProps(clip.props, componentId) });
    },
    moveLayer(clipId, componentId, to) {
      const st = get();
      const clip = st.project?.clips.find((c) => c.id === clipId);
      const list = st.componentsByClip[clipId] ?? [];
      if (!clip?.props) return;
      const order = readOrder(clip.props);
      const next = moveInOrder(list, order, componentId, to);
      if (next.join("\n") === effectiveOrder(list, order).join("\n")) return;
      st.commit();
      const { _order: _old, ...rest } = clip.props as Record<string, unknown>;
      void _old;
      patchClipLocal(clipId, { props: { ...rest, _order: next } });
    },
    setLayout(clipId, layout, opts) {
      const clip = get().project?.clips.find((c) => c.id === clipId);
      if (!clip?.props) return;
      if (opts?.commit !== false) get().commit();
      const { _layout: _old, ...rest } = clip.props as Record<string, unknown>;
      void _old;
      patchClipLocal(clipId, { props: Object.keys(layout).length ? { ...rest, _layout: layout } : rest });
    },

    async init() {
      const [settings, connectors, styles, projects] = await Promise.all([api.settingsGet(), api.connectors(), api.styles(), api.projects()]);
      set({ settings, connectors, styles, projects });
      // No project is opened here: the Welcome screen lets the user start or load one.
      set({ ready: true });
      for (const c of connectors.filter((c) => c.status === "enabled")) void get().loadModels(c.id);
    },

    async refreshConnectors() {
      const connectors = await api.connectors();
      set({ connectors });
      for (const c of connectors.filter((c) => c.status === "enabled")) void get().loadModels(c.id);
    },
    async enableConnector(id, hash, acknowledged) {
      await api.connectorEnable(id, hash, acknowledged);
      await get().refreshConnectors();
      const p = get().project;
      if (p && !p.connectorId) get().updateProject({ connectorId: id });
    },
    async disableConnector(id) {
      await api.connectorDisable(id);
      await get().refreshConnectors();
    },
    async loadModels(connectorId) {
      try {
        const models = await api.connectorModels(connectorId);
        set((s) => ({ models: { ...s.models, [connectorId]: models } }));
      } catch (e) {
        set({ notice: translate("notice.modelsFailed", { connector: connectorId, error: String(e) }) });
      }
    },
    async refreshSettings() {
      set({ settings: await api.settingsGet() });
    },

    async createProject(name) {
      const base = slugify(name);
      const id = (await api.projects()).some((p) => p.id === base) ? `${base}-${uid("p").slice(2)}` : base;
      await api.projectCreate(id);
      const enabled = get().connectors.find((c) => c.status === "enabled");
      const project: Project = {
        id,
        name,
        aspect: "16:9",
        fps: 30,
        styleId: get().styles[0]?.id ?? "vlamaz",
        cameraEnabled: true,
        library: [],
        connectorId: enabled?.id ?? null,
        model: null,
        nextBatch: 1,
        clips: [],
      };
      await saveProjectFile(project);
      set({ project, undoStack: [], redoStack: [], selectedClipId: null, playhead: 0, playing: false, htmlCache: {}, projects: await api.projects() });
    },

    async openProject(id) {
      const project = hydrateProject(await api.read(id, "project.json"));
      set({ project, undoStack: [], redoStack: [], selectedClipId: project.clips[0]?.id ?? null, ...selection([]), componentsByClip: {}, playhead: 0, playing: false, htmlCache: {}, libraryOpen: false, cameraDialog: null });
      void measureLibrary(project);
    },

    async closeProject() {
      // Running jobs read `get().project!`, so the project cannot go away underneath them.
      if (get().jobs.some((j) => ["queued", "running", "validating", "retrying", "paused"].includes(j.status))) {
        set({ notice: translate("notice.jobsRunning") });
        return;
      }
      await get().saveNow();
      await leaveProject();
    },

    async deleteProject(id) {
      const open = get().project?.id === id;
      if (open && get().jobs.some((j) => ["queued", "running", "validating", "retrying", "paused"].includes(j.status))) {
        set({ notice: translate("notice.jobsRunning") });
        return;
      }
      if (open) {
        // No save: a pending autosave would write project.json back into the folder being deleted.
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = null;
      }
      await api.projectDelete(id);
      if (open) await leaveProject();
      else set({ projects: await api.projects() });
    },

    updateProject(patch) {
      get().commit();
      patchProject((p) => ({ ...p, ...patch }));
    },

    libraryOpen: false,
    setLibraryOpen: (libraryOpen) => set({ libraryOpen }),
    libraryTab: "camera",
    setLibraryTab: (libraryTab) => set({ libraryTab }),
    libraryDrag: null,
    setLibraryDrag: (libraryDrag) => set({ libraryDrag }),
    cameraOverrides: loadCameraOverrides(),
    setCameraOverride(format, patch) {
      const next = patchOverrides(get().cameraOverrides, format, patch);
      saveCameraOverrides(next);
      set({ cameraOverrides: next });
    },
    resetCameraOverride(format, fields) {
      const all: CameraField[] = ["radius", "borderColor", "borderWidth", "width", "height"];
      get().setCameraOverride(format, Object.fromEntries((fields ?? all).map((f) => [f, undefined])));
    },
    cameraDialog: null,
    openCameraDialog: (cameraDialog) => set({ cameraDialog }),
    requestCameraVideo(clipId, itemId) {
      if (!get().project?.cameraEnabled) return set({ notice: translate("cam.noSlot") });
      set({ cameraDialog: { clipId, itemId } });
    },

    async addLibraryItem(kind, source, meta) {
      const p = get().project;
      if (!p) return null;
      try {
        const rel = await api.importLibrary(p.id, kind, source);
        const url = fileUrl(await api.absPath(p.id, rel));
        const info = await probeMedia(url, kind === "effect" ? "audio" : "video");
        const item: LibraryItem = {
          id: uid("lib"),
          kind,
          name: meta?.name?.trim() || nameFromPath(source),
          file: rel,
          durationSec: info.durationSec,
          ...(kind === "effect" ? { usage: meta?.usage?.trim() ?? "", effect: meta?.effect?.trim() ?? "" } : { width: info.width, height: info.height }),
        };
        get().commit();
        patchProject((proj) => ({ ...proj, library: [...proj.library, item] }));
        return item;
      } catch (e) {
        set({ notice: translate("lib.rejected", { file: nameFromPath(source), error: String(e) }) });
        return null;
      }
    },
    updateLibraryItem(id, patch) {
      get().commit();
      patchProject((p) => ({ ...p, library: p.library.map((i) => (i.id === id ? { ...i, ...patch } : i)) }));
    },
    async removeLibraryItem(id) {
      const p = get().project;
      const item = p?.library.find((i) => i.id === id);
      if (!p || !item) return;
      patchProject((proj) => ({
        ...proj,
        library: proj.library.filter((i) => i.id !== id),
        clips: proj.clips.map((c) => withoutItem(c, id)),
      }));
      // Older snapshots still name the file, and the file is going: undo must not go back past this.
      set({ undoStack: [], redoStack: [] });
      try {
        await api.removeLibraryFile(p.id, item.file);
      } catch (e) {
        set({ notice: String(e) });
      }
    },
    setCameraChain(clipId, takes, opts) {
      get().commit();
      const clear = new Set(opts?.clearTakesOf ?? []);
      patchProject((p) => ({
        ...p,
        clips: p.clips.map((c) => {
          if (c.id === clipId) {
            const [head, ...rest] = takes;
            return {
              ...c,
              cameraTake: head ?? null,
              cameraThen: rest.length ? rest : undefined,
              cameraFade: head ? c.cameraFade : undefined,
              cameraOn: head && p.cameraEnabled ? true : c.cameraOn,
            };
          }
          return clear.has(c.id) ? { ...c, cameraTake: null, cameraThen: undefined, cameraFade: undefined } : c;
        }),
      }));
    },
    setCameraFade(clipId, on) {
      get().commit();
      patchClipLocal(clipId, { cameraFade: on ? true : undefined });
    },
    setCameraGlide(clipId, seconds) {
      get().commit();
      patchClipLocal(clipId, { cameraGlide: seconds && seconds > 0 ? seconds : undefined });
    },
    setCameraEdges(clipId, edges) {
      const clip = get().project?.clips.find((c) => c.id === clipId);
      const versionId = clip?.versions[clip.current]?.id;
      if (!clip || !versionId) return;
      const next = edges ? { versionId, start: edges.start, end: edges.end } : undefined;
      if (JSON.stringify(next) === JSON.stringify(clip.cameraEdges)) return;
      patchClipLocal(clipId, { cameraEdges: next });
    },
    syncClipToCamera(clipId) {
      const p = get().project;
      if (!p) return;
      const runs = cameraRuns(p.clips, p.library);
      const voids = cameraVoids(p.clips, runs);
      const i = voids.findIndex((v) => v?.ownerClipId === clipId);
      if (i < 0) return;
      // up to the hundredth, so no part of the video is cut off by rounding
      const d = Math.min(600, Math.max(1, Math.ceil((voids[i]!.end - clipStarts(p.clips)[i]) * 100 - 1e-6) / 100));
      get().commit();
      patchClipLocal(p.clips[i].id, { durationSec: d, autoDuration: false });
    },

    addClip(index, spec, batch) {
      get().commit();
      return insertClip(index, spec, batch ?? takeBatch());
    },

    async startPlan(script, manual, kind = "plan", insertAt) {
      planInsertAt = insertAt ?? null;
      const director = kind === "director";
      let job: Job;
      try {
        job = newJob("plan", director ? translate("job.titleDirectorScript") : translate("job.titlePlan"));
      } catch (e) {
        set({ planFlow: { stage: "error", script, clips: [], error: (e as Error).message, director } });
        return;
      }
      addJob(job);
      set({ planFlow: { stage: "planning", script, clips: [], jobId: job.id, director } });
      const proj = get().project!;
      const system = director ? DIRECTOR_SYSTEM : PLAN_SYSTEM;
      const first = director ? directorUserPrompt(script, { aspect: proj.aspect, camera: proj.cameraEnabled, cameraSlot: slotOf(proj) }) : planUserPrompt(script);
      const normalize = director ? normalizeDirector : normalizePlan;
      try {
        let plan: PlannedClip[] = [];
        let prompt = first;
        for (let attempt = 0; attempt <= MAX_RETRIES && plan.length === 0; attempt++) {
          const reply = await callConnector(job.id, { system, prompt }, attempt);
          plan = normalize(extractJson(reply));
          if (plan.length === 0) {
            appendLog(job.id, `\n[invalid ${director ? "script" : "plan"} reply]\n${reply.slice(0, 4000)}\n`);
            prompt = `${first}\n\nYour previous reply was not valid. Reply with ONE \`\`\`json block exactly in the requested shape.`;
          }
        }
        if (plan.length === 0) throw new PipelineError(translate(director ? "notice.noUsableScript" : "notice.noUsablePlan"), "content");
        patchJob(job.id, { status: "done", message: translate(director ? "job.scripted" : "job.planned", { count: plan.length }), endedAt: Date.now() });
        const mode: PromptMode = director ? "declarative" : "auto";
        const clips = plan.map((c) => ({ ...c, mode, cameraOn: true }));
        if (manual) {
          set({ planFlow: { stage: "review", script, clips, director } });
        } else {
          set({ planFlow: null });
          get().confirmPlan(clips);
        }
      } catch (e) {
        const err = e instanceof PipelineError ? e : new PipelineError(String(e), "internal");
        patchJob(job.id, { status: err.kind === "cancelled" ? "cancelled" : "failed", message: err.message, error: err.message, endedAt: Date.now() });
        set({ planFlow: { stage: "error", script, clips: [], error: err.message, director } });
      }
    },

    confirmPlan(clips) {
      const p = get().project!;
      get().commit();
      const batch = takeBatch();
      set({ planFlow: null });
      clips.forEach((c, i) =>
        insertClip((planInsertAt ?? p.clips.length) + i, { name: c.title, mode: c.mode, text: c.speech, idea: c.idea, durationSec: c.durationSec, cameraOn: c.cameraOn }, batch),
      );
    },
    closePlan() {
      set({ planFlow: null });
    },

    patchClip(id, patch, opts) {
      if (opts?.commit) get().commit();
      patchClipLocal(id, patch);
    },
    setClipDuration(id, seconds) {
      const d = Math.min(600, Math.max(1, Math.round(seconds * 10) / 10));
      patchClipLocal(id, { durationSec: d, autoDuration: false });
    },
    setProps(id, props) {
      patchClipLocal(id, { props });
    },
    deleteClip(id) {
      get().commit();
      patchProject((p) => ({ ...p, clips: p.clips.filter((c) => c.id !== id) }));
      if (get().selectedClipId === id) set({ selectedClipId: get().project?.clips[0]?.id ?? null });
    },
    moveClip(id, dir) {
      get().commit();
      patchProject((p) => {
        const i = p.clips.findIndex((c) => c.id === id);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= p.clips.length) return p;
        const clips = [...p.clips];
        [clips[i], clips[j]] = [clips[j], clips[i]];
        return { ...p, clips };
      });
    },

    async restoreVersion(id, index) {
      const p = get().project!;
      const clip = p.clips.find((c) => c.id === id);
      const v = clip?.versions[index];
      if (!clip || !v) return;
      const props = await readVersionProps(p.id, v.batch, id);
      get().commit();
      patchClipLocal(id, { current: index, props, status: "ready", error: undefined });
    },

    revise(id, request, componentIds) {
      if (!request.trim()) return;
      const batch = takeBatch();
      void runClipJob(id, "revise", batch, request, componentIds ?? null);
    },
    rewriteScript(id) {
      const clip = get().project?.clips.find((c) => c.id === id);
      if (!clip || !clip.prompt.trim()) return;
      void (async () => {
        patchClipLocal(id, { status: "queued", error: undefined });
        try {
          const proj = get().project!;
          const job = newJob("plan", translate("job.titleDirector", { name: clip.name }), id);
          addJob(job);
          const reply = await callConnector(job.id, { system: DIRECTOR_SYSTEM, prompt: directorUserPrompt(clip.prompt, { aspect: proj.aspect, camera: proj.cameraEnabled, cameraSlot: slotOf(proj) }) }, 0);
          const plan = normalizeDirector(extractJson(reply));
          if (plan.length === 0) {
            appendLog(job.id, `\n[invalid script reply]\n${reply.slice(0, 4000)}\n`);
            patchJob(job.id, { status: "failed", message: translate("job.noScript"), endedAt: Date.now() });
            patchClipLocal(id, { status: clip.current >= 0 ? "ready" : "failed", error: translate("notice.directorNoScript") });
            return;
          }
          patchJob(job.id, { status: "done", message: translate("job.scriptWritten"), endedAt: Date.now() });
          get().commit();
          patchClipLocal(id, { idea: plan[0].idea, status: clip.current >= 0 ? "ready" : "idle" });
          void runClipJob(id, "generate", takeBatch());
        } catch (e) {
          patchClipLocal(id, { status: clip.current >= 0 ? "ready" : "failed", error: String((e as Error).message ?? e) });
        }
      })();
    },
    regenerate(id) {
      const batch = takeBatch();
      void runClipJob(id, "generate", batch);
    },

    cancelJob(jobId) {
      const backend = backendIds.get(jobId);
      if (backend) void api.connectorCancel(backend);
      patchJob(jobId, { message: translate("job.cancelling") });
    },
    clearFinishedJobs() {
      set((s) => ({ jobs: s.jobs.filter((j) => ["queued", "running", "validating", "retrying", "paused"].includes(j.status)) }));
    },

    commit() {
      const p = get().project;
      if (!p) return;
      const snap = serializeProject(p);
      const stack = get().undoStack;
      if (stack[stack.length - 1] === snap) return;
      set({ undoStack: [...stack, snap].slice(-UNDO_LIMIT), redoStack: [] });
    },
    async undo() {
      const { project, undoStack } = get();
      if (!project || undoStack.length === 0) return;
      const snap = undoStack[undoStack.length - 1];
      const restored = hydrateProject(snap);
      const merged = mergeTransient(restored, project);
      set({ project: merged, undoStack: undoStack.slice(0, -1), redoStack: [...get().redoStack, serializeProject(project)] });
      scheduleSave();
    },
    async redo() {
      const { project, redoStack } = get();
      if (!project || redoStack.length === 0) return;
      const snap = redoStack[redoStack.length - 1];
      const restored = mergeTransient(hydrateProject(snap), project);
      set({ project: restored, redoStack: redoStack.slice(0, -1), undoStack: [...get().undoStack, serializeProject(project)] });
      scheduleSave();
    },

    select: (id) => set((s) => (s.selectedClipId === id ? {} : { selectedClipId: id, ...selection([]) })),
    setPlayhead: (t) => set({ playhead: Math.max(0, Math.min(t, totalDuration(get().project?.clips ?? []))) }),
    setPlaying: (playing) => set({ playing }),
    setTab: (tab) => set({ tab }),
    setZoom: (zoom) => set({ zoom: Math.min(160, Math.max(8, zoom)) }),
    setNotice: (notice) => set({ notice }),
    openAddDialog: (addDialogIndex) => set({ addDialogIndex }),

    async getClipHtml(clip) {
      const p = get().project;
      const v = clip.versions[clip.current];
      if (!p || !v) return null;
      const key = `${clip.id}:${v.id}`;
      const cached = get().htmlCache[key];
      if (cached) return cached;
      const html = await readVersionHtml(p.id, v.batch, clip.id);
      set((s) => ({ htmlCache: { ...s.htmlCache, [key]: html } }));
      return html;
    },
    currentStyle() {
      return styleOf(get().project!);
    },
  };
});

/** Keeps live job state on clips that exist both in the restored snapshot and now. */
function mergeTransient(restored: Project, current: Project): Project {
  const live = new Map(current.clips.map((c) => [c.id, c]));
  return {
    ...restored,
    clips: restored.clips.map((c) => {
      const l = live.get(c.id);
      return l && ["queued", "running", "validating", "retrying"].includes(l.status) ? { ...c, status: l.status, jobId: l.jobId } : c;
    }),
  };
}
