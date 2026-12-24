import * as React from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

export interface MenuItem {
  label: string;
  onSelect: () => void;
  icon?: React.ReactNode;
  disabled?: boolean;
  /** Shown under the label when disabled, to say why. */
  hint?: string;
}

/**
 * A small menu opened at a screen point (right-click). It closes on outside click, Esc, scroll or
 * when the window loses focus. Radix's context menu needs its own trigger element, but here the
 * click lands on the video overlay and on tree rows, so the caller just decides where to open it.
 */
export function ContextMenu({
  at,
  items,
  onClose,
}: {
  at: { x: number; y: number } | null;
  items: MenuItem[];
  onClose: () => void;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [pos, setPos] = React.useState<{ left: number; top: number } | null>(
    null,
  );

  React.useLayoutEffect(() => {
    if (!at || !ref.current) return setPos(null);
    const r = ref.current.getBoundingClientRect();
    setPos({
      left: Math.max(4, Math.min(at.x, window.innerWidth - r.width - 4)),
      top: Math.max(4, Math.min(at.y, window.innerHeight - r.height - 4)),
    });
  }, [at, items.length]);

  React.useEffect(() => {
    if (!at) return;
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", onClose);
    window.addEventListener("wheel", onClose, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("wheel", onClose);
    };
  }, [at, onClose]);

  if (!at || items.length === 0) return null;
  return createPortal(
    <div
      ref={ref}
      role="menu"
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-[60] min-w-44 rounded-xl border border-input bg-panel p-1 text-xs shadow-2xl"
      style={{
        left: pos?.left ?? at.x,
        top: pos?.top ?? at.y,
        visibility: pos ? "visible" : "hidden",
      }}
    >
      {items.map((it) => (
        <button
          key={it.label}
          role="menuitem"
          disabled={it.disabled}
          title={it.disabled ? it.hint : undefined}
          onClick={() => {
            onClose();
            it.onSelect();
          }}
          className={cn(
            "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-foreground hover:text-background focus-visible:bg-foreground focus-visible:text-background focus-visible:outline-none",
            it.disabled && "cursor-not-allowed opacity-40 hover:bg-transparent hover:text-foreground",
          )}
        >
          {it.icon}
          <span className="flex-1">{it.label}</span>
        </button>
      ))}
    </div>,
    document.body,
  );
}
