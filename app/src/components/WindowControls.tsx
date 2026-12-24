import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Copy, Minus, Square, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";

const BTN =
  "flex h-full w-[46px] items-center justify-center text-muted-foreground outline-none transition-colors hover:bg-white/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60 [&_svg]:pointer-events-none [&_svg]:size-4";

/**
 * Minimize / maximize-restore / close for the frameless window (`decorations: false`).
 * Self-contained: put it anywhere in a bar whose height it should fill. F11 toggles full screen.
 */
export function WindowControls({ className }: { className?: string }) {
  const t = useT();
  const tauri = isTauri();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!tauri) return;
    const win = getCurrentWindow();
    let off: (() => void) | undefined;
    let alive = true;
    const sync = () => void win.isMaximized().then((m) => alive && setMaximized(m)).catch(() => {});
    sync();
    void win.onResized(sync).then((un) => (alive ? (off = un) : un()));
    return () => {
      alive = false;
      off?.();
    };
  }, [tauri]);

  useEffect(() => {
    if (!tauri) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "F11") return;
      e.preventDefault();
      const win = getCurrentWindow();
      void win.isFullscreen().then((f) => win.setFullscreen(!f));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tauri]);

  if (!tauri) return null;
  const win = getCurrentWindow();
  const toggleLabel = maximized ? t("window.restore") : t("window.maximize");

  return (
    <div className={cn("flex h-full shrink-0 items-stretch", className)}>
      <button type="button" className={BTN} title={t("window.minimize")} aria-label={t("window.minimize")} onClick={() => void win.minimize()}>
        <Minus />
      </button>
      <button type="button" className={BTN} title={toggleLabel} aria-label={toggleLabel} onClick={() => void win.toggleMaximize()}>
        {maximized ? <Copy className="-scale-x-100" /> : <Square className="!size-3.5" />}
      </button>
      <button
        type="button"
        className={cn(BTN, "hover:bg-[#e81123] hover:text-white")}
        title={t("window.close")}
        aria-label={t("window.close")}
        onClick={() => void win.close()}
      >
        <X />
      </button>
    </div>
  );
}
