import { Channel, convertFileSrc, invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type { AppSettings, ConnectorInfo, JobEnvelope, ModelInfo, StyleTemplate } from "./types";

export interface ProjectSummary {
  id: string;
  name: string;
  updated: number;
  clipCount: number;
}

export const api = {
  settingsGet: () => invoke<AppSettings>("settings_get"),
  setMaxParallel: (value: number) => invoke<void>("settings_set_max_parallel", { value }),
  setBudget: (value: number | null) => invoke<void>("settings_set_budget", { value }),
  setExportDir: (value: string | null) => invoke<void>("settings_set_export_dir", { value }),
  envSet: (name: string, value: string) => invoke<void>("env_set", { name, value }),
  envDelete: (name: string) => invoke<void>("env_delete", { name }),

  connectors: () => invoke<ConnectorInfo[]>("connectors_list"),
  connectorEnable: (id: string, hash: string, acknowledged: boolean) => invoke<void>("connector_enable", { id, hash, acknowledged }),
  connectorDisable: (id: string) => invoke<void>("connector_disable", { id }),
  connectorModels: async (id: string): Promise<ModelInfo[]> => (await invoke<{ models: ModelInfo[] }>("connector_describe", { id })).models,
  connectorCancel: (jobId: string) => invoke<void>("connector_cancel", { jobId }),

  styles: () => invoke<StyleTemplate[]>("styles_list"),

  projects: () => invoke<ProjectSummary[]>("projects_list"),
  projectCreate: (id: string) => invoke<void>("project_create", { id }),
  projectDelete: (id: string) => invoke<void>("project_delete", { id }),
  read: (project: string, rel: string) => invoke<string>("project_read", { project, rel }),
  write: (project: string, rel: string, content: string) => invoke<void>("project_write", { project, rel, content }),
  exists: (project: string, rel: string) => invoke<boolean>("project_exists", { project, rel }),
  absPath: (project: string, rel: string) => invoke<string>("project_abs_path", { project, rel }),
  importVideo: (project: string, source: string) => invoke<string>("project_import_video", { project, source }),
  openFolder: (kind: "connectors" | "projects" | "renders", project?: string) => invoke<void>("open_folder", { kind, project: project ?? null }),

  clipRegister: (html: string) => invoke<string>("clip_register", { html }),
};

/**
 * Runs a job on the backend. Resolves when the job is finished, with its terminal envelope (the
 * `result` or `error` event). That envelope is the command's return value, not a Channel message:
 * big Channel messages arrive asynchronously and could land after this promise resolved.
 */
export function runConnector(
  args: { jobId: string; connectorId: string; model: string | null; system: string; prompt: string },
  onEnvelope: (e: JobEnvelope) => void,
): Promise<JobEnvelope | null> {
  const ch = new Channel<JobEnvelope>();
  ch.onmessage = onEnvelope;
  return invoke<JobEnvelope | null>("connector_run", { ...args, onEvent: ch });
}

export async function pickVideo(): Promise<string | null> {
  const r = await open({ multiple: false, filters: [{ name: "Video", extensions: ["mp4", "mov", "mkv", "webm", "m4v"] }] });
  return typeof r === "string" ? r : null;
}

export async function pickFolder(): Promise<string | null> {
  const r = await open({ directory: true, multiple: false });
  return typeof r === "string" ? r : null;
}

export const fileUrl = (absPath: string): string => convertFileSrc(absPath);

/** URL a sandboxed iframe uses to load a registered clip document. */
export function clipUrl(id: string): string {
  return navigator.userAgent.includes("Windows") ? `http://clip.localhost/${id}` : `clip://localhost/${id}`;
}

export interface ExportClipArg {
  doc: string;
  duration: number;
  start: number;
  camera_on: boolean;
}

export interface ExportProgress {
  frame: number;
  total: number;
  stage: "rendering" | "encoding";
}

export const exportApi = {
  tools: () => invoke<{ ffmpeg: { Ok?: string; Err?: string } | string; chromium: { Ok?: string; Err?: string } | string }>("export_tools"),
  cancel: () => invoke<void>("export_cancel"),
  reveal: (path: string) => invoke<void>("export_reveal", { path }),
  run: (
    args: {
      project: string;
      fileName: string;
      /** Folder for this export only; null = the Settings folder, else the project's renders folder. */
      outDir: string | null;
      cameraRel: string | null;
      params: { clips: ExportClipArg[]; fps: number; width: number; height: number; scale: number; with_camera: boolean };
    },
    onProgress: (p: ExportProgress) => void,
  ): Promise<string> => {
    const ch = new Channel<ExportProgress>();
    ch.onmessage = onProgress;
    return invoke<string>("export_run", { ...args, onEvent: ch });
  },
};
