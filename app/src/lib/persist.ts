import { api } from "./tauri";
import type { Clip, Project } from "./types";

type Persisted = Omit<Clip, "status" | "error" | "jobId">;

export function serializeProject(p: Project): string {
  const clips: Persisted[] = p.clips.map((c) => {
    const { status: _s, error: _e, jobId: _j, ...rest } = c;
    void _s;
    void _e;
    void _j;
    return rest;
  });
  return JSON.stringify({ ...p, clips }, null, 2);
}

/** Restores transient fields; a clip that never produced a version starts idle. */
export function hydrateProject(text: string): Project {
  const raw = JSON.parse(text) as Project;
  return {
    ...raw,
    clips: raw.clips.map((c) => ({
      ...c,
      status: c.current >= 0 ? "ready" : "idle",
      error: undefined,
      jobId: undefined,
    })),
  };
}

export const versionPaths = (batch: string, clipId: string) => ({
  html: `history/${batch}/${clipId}.html`,
  props: `history/${batch}/${clipId}.props.json`,
});

export async function saveProjectFile(p: Project): Promise<void> {
  await api.write(p.id, "project.json", serializeProject(p));
}

export async function writeVersion(project: string, batch: string, clipId: string, html: string, props: unknown): Promise<void> {
  const paths = versionPaths(batch, clipId);
  await api.write(project, paths.html, html);
  await api.write(project, paths.props, JSON.stringify(props, null, 2));
}

/** Keeps what a failed job produced (the in-memory job log is gone after a restart). */
export async function writeJobLog(project: string, jobId: string, text: string): Promise<void> {
  await api.write(project, `logs/${jobId}.txt`, text);
}

export async function readVersionHtml(project: string, batch: string, clipId: string): Promise<string> {
  return api.read(project, versionPaths(batch, clipId).html);
}

export async function readVersionProps(project: string, batch: string, clipId: string): Promise<Record<string, unknown>> {
  return JSON.parse(await api.read(project, versionPaths(batch, clipId).props));
}

export function batchName(n: number, now = new Date()): string {
  const p = (x: number, w = 2) => String(x).padStart(w, "0");
  return `${p(n, 4)}-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

export function slugify(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return s || "project";
}

export const uid = (prefix: string): string => `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
