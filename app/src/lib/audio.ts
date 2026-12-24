import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { api } from "./tauri";
import type { AudioDownloadEvent, AudioStatus } from "./types";

/** Speech models for dictation: what is on disk, and the progress of downloads in flight. */
interface AudioState {
  status: AudioStatus | null;
  /** model id -> bytes done / total, while it downloads */
  progress: Record<string, { done: number; total: number }>;
  /** model id -> last download error */
  errors: Record<string, string>;
  refresh(): Promise<void>;
  download(id: string): Promise<void>;
  cancel(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  select(id: string): Promise<void>;
}

export const useAudio = create<AudioState>((set, get) => ({
  status: null,
  progress: {},
  errors: {},
  async refresh() {
    try {
      set({ status: await api.audioModels() });
    } catch {
      /* not running inside Tauri (tests, plain browser): dictation stays unavailable */
    }
  },
  async download(id) {
    set((s) => ({ errors: { ...s.errors, [id]: "" }, progress: { ...s.progress, [id]: { done: 0, total: 0 } } }));
    try {
      await api.audioDownload(id);
    } catch (e) {
      set((s) => ({ errors: { ...s.errors, [id]: String(e) } }));
    }
    await get().refresh();
  },
  async cancel(id) {
    await api.audioCancel(id);
  },
  async remove(id) {
    try {
      await api.audioDelete(id);
    } catch (e) {
      set((s) => ({ errors: { ...s.errors, [id]: String(e) } }));
    }
    await get().refresh();
  },
  async select(id) {
    try {
      await api.audioSelect(id);
    } catch (e) {
      set((s) => ({ errors: { ...s.errors, [id]: String(e) } }));
    }
    await get().refresh();
  },
}));

let started = false;

/** Loads the model list and starts listening to download progress. Safe to call from every component. */
export function ensureAudio(): void {
  if (started) return;
  started = true;
  void useAudio.getState().refresh();
  void listen<AudioDownloadEvent>("audio-download", (e) => {
    const ev = e.payload;
    useAudio.setState((s) => {
      const progress = { ...s.progress };
      const errors = { ...s.errors };
      if (ev.state === "progress") progress[ev.id] = { done: ev.done, total: ev.total };
      else delete progress[ev.id];
      if (ev.state === "error") errors[ev.id] = ev.error ?? "download failed";
      return { progress, errors };
    });
    if (ev.state !== "progress") void useAudio.getState().refresh();
    else if (!useAudio.getState().status?.downloading.includes(ev.id)) void useAudio.getState().refresh();
  }).catch(() => {
    started = false;
  });
}

/** True when dictation can run right now: the engine exists and a model is on disk. */
export function dictationReady(s: AudioStatus | null): boolean {
  return !!s && s.engine && s.models.some((m) => m.downloaded);
}

export function formatBytes(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)} GB`;
  return `${Math.round(n / 1e6)} MB`;
}
