/** What the webview can tell about a media file without decoding it: length and, for videos, picture size. */
export interface MediaInfo {
  durationSec: number;
  width: number;
  height: number;
}

/** Reads the metadata of a video or sound from its URL. Never rejects: an unreadable file gives zeros. */
export function probeMedia(url: string, kind: "video" | "audio"): Promise<MediaInfo> {
  return new Promise((resolve) => {
    const el = document.createElement(kind);
    let done = false;
    const finish = (info: MediaInfo) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      el.removeAttribute("src");
      el.load();
      resolve(info);
    };
    const timer = setTimeout(() => finish({ durationSec: 0, width: 0, height: 0 }), 10_000);
    el.preload = "metadata";
    el.onloadedmetadata = () =>
      finish({
        durationSec: Number.isFinite(el.duration) ? Math.round(el.duration * 100) / 100 : 0,
        width: el instanceof HTMLVideoElement ? el.videoWidth : 0,
        height: el instanceof HTMLVideoElement ? el.videoHeight : 0,
      });
    el.onerror = () => finish({ durationSec: 0, width: 0, height: 0 });
    el.src = url;
  });
}

/** "1:05" / "0:07.5" style length for the cards. */
export function formatLength(s: number): string {
  if (!(s > 0)) return "–:––";
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return `${m}:${(s < 10 ? sec.toFixed(1) : Math.round(sec).toString()).padStart(s < 10 ? 4 : 2, "0")}`;
}

/** A readable default name from a file path ("C:\\clips\\intro_take2.mp4" → "intro take2"). */
export function nameFromPath(path: string): string {
  const file = path.split(/[\\/]/).pop() ?? path;
  return file.replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").trim() || file;
}
