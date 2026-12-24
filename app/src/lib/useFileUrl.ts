import { useEffect, useState } from "react";
import { api, fileUrl } from "./tauri";

const cache = new Map<string, string>();

/** The webview URL of a project file (a library video or sound), or null until the backend has resolved its path. */
export function useFileUrl(project: string, rel: string | null | undefined): string | null {
  const key = rel ? `${project}/${rel}` : "";
  const [url, setUrl] = useState<string | null>(() => cache.get(key) ?? null);
  useEffect(() => {
    if (!rel) return setUrl(null);
    const hit = cache.get(key);
    if (hit) return setUrl(hit);
    let alive = true;
    api.absPath(project, rel).then((abs) => {
      const u = fileUrl(abs);
      cache.set(key, u);
      if (alive) setUrl(u);
    });
    return () => {
      alive = false;
    };
  }, [project, rel, key]);
  return url;
}
