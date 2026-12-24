import { Camera, CameraOff, CircleAlert, Loader2, Plus } from "lucide-react";
import { useRef } from "react";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";
import { useStore } from "@/lib/store";
import { clipStarts, formatTime, roundTenth, totalDuration } from "@/lib/timeline";
import type { Clip } from "@/lib/types";

const ACTIVE = ["queued", "running", "validating", "retrying"];

function tickStep(zoom: number): number {
  for (const s of [1, 2, 5, 10, 15, 30, 60, 120]) if (s * zoom >= 64) return s;
  return 300;
}

export function Timeline() {
  const t = useT();
  const project = useStore((s) => s.project)!;
  const zoom = useStore((s) => s.zoom);
  const playhead = useStore((s) => s.playhead);
  const selected = useStore((s) => s.selectedClipId);
  const { select, setPlayhead, setClipDuration, commit, openAddDialog, setZoom } = useStore.getState();
  const scroller = useRef<HTMLDivElement>(null);

  const clips = project.clips;
  const starts = clipStarts(clips);
  const total = totalDuration(clips);
  const step = tickStep(zoom);
  const width = Math.max(total * zoom + 240, 600);

  const seekFromPointer = (e: React.PointerEvent) => {
    const el = scroller.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setPlayhead((e.clientX - rect.left + el.scrollLeft) / zoom);
  };

  const startResize = (e: React.PointerEvent, clip: Clip) => {
    e.stopPropagation();
    e.preventDefault();
    const x0 = e.clientX;
    const d0 = clip.durationSec;
    commit();
    const move = (ev: PointerEvent) => setClipDuration(clip.id, roundTenth(d0 + (ev.clientX - x0) / zoom));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const camOn = (c: Clip) => project.cameraEnabled && c.cameraOn;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between border-b border-border px-3 py-1.5 text-[11px] text-subtle">
        <span>
          {t("timeline.summary", { clips: t("common.clips", { count: clips.length }), time: formatTime(total) })}
        </span>
        <label className="flex items-center gap-2">
          {t("timeline.zoom")}
          <input type="range" min={8} max={160} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} className="w-28" />
        </label>
      </div>

      <div ref={scroller} className="relative min-h-0 flex-1 overflow-auto">
        <div className="relative" style={{ width, height: "100%", minHeight: 150 }}>
          {/* ruler */}
          <div className="absolute inset-x-0 top-0 h-6 cursor-pointer border-b border-border bg-background" onPointerDown={(e) => { seekFromPointer(e); (e.target as HTMLElement).setPointerCapture?.(e.pointerId); }} onPointerMove={(e) => e.buttons === 1 && seekFromPointer(e)}>
            {Array.from({ length: Math.ceil(width / zoom / step) + 1 }, (_, i) => i * step).map((tick) => (
              <div key={tick} className="absolute top-0 h-full border-l border-white/15 pl-1 text-[10px] leading-6 text-subtle" style={{ left: tick * zoom }}>
                {formatTime(tick).replace(/\.0$/, "")}
              </div>
            ))}
          </div>

          {/* clips */}
          {clips.map((c, i) => {
            const active = ACTIVE.includes(c.status);
            return (
              <div
                key={c.id}
                onClick={() => {
                  select(c.id);
                  setPlayhead(starts[i]);
                }}
                className={cn(
                  "absolute top-8 flex h-[78px] cursor-pointer flex-col justify-between overflow-hidden rounded-lg border bg-card px-2.5 py-2 transition-colors",
                  selected === c.id ? "border-primary bg-primary/[0.08]" : "border-input hover:border-white/30",
                  c.status === "failed" && "border-destructive/60",
                )}
                style={{ left: starts[i] * zoom + 1, width: Math.max(c.durationSec * zoom - 2, 34) }}
              >
                <div className="flex items-center gap-1.5">
                  {active ? <Loader2 className="size-3 shrink-0 animate-spin text-primary" /> : c.status === "failed" ? <CircleAlert className="size-3 shrink-0 text-destructive" /> : null}
                  <span className="truncate font-heading text-xs font-semibold">{c.name}</span>
                </div>
                <div className="flex items-center gap-1.5 text-[10px] text-subtle">
                  <span className="font-mono tabular-nums">{c.durationSec.toFixed(1)}{t("unit.s")}</span>
                  {c.autoDuration && <span className="rounded border border-input px-1">{t("right.autoBadge")}</span>}
                  {c.promptMode !== "auto" && <span className="rounded border border-input px-1">{c.promptMode === "manual" ? t("timeline.tagManual") : t("timeline.tagDecl")}</span>}
                  {active && <span className="text-primary">{t(`status.${c.status}`)}</span>}
                </div>
                <div
                  className="absolute right-0 top-0 h-[calc(100%-26px)] w-2 cursor-ew-resize hover:bg-primary/60"
                  title={t("timeline.stretch")}
                  onPointerDown={(e) => startResize(e, c)}
                  onClick={(e) => e.stopPropagation()}
                />
              </div>
            );
          })}

          {/* camera lane */}
          <div className="absolute inset-x-0 top-[124px] h-5">
            {clips.map((c, i) => (
              <div
                key={c.id}
                className={cn("absolute top-0 flex h-4 items-center gap-1 overflow-hidden rounded-sm px-1.5 text-[9px]", camOn(c) ? "bg-cyan/20 text-cyan" : "bg-white/5 text-subtle")}
                style={{ left: starts[i] * zoom + 1, width: Math.max(c.durationSec * zoom - 2, 12) }}
                title={camOn(c) ? t("timeline.cameraOn") : t("timeline.cameraOff")}
              >
                {camOn(c) ? <Camera className="size-2.5" /> : <CameraOff className="size-2.5" />}
              </div>
            ))}
          </div>

          {/* insertion points */}
          {Array.from({ length: clips.length + 1 }, (_, i) => (
            <button
              key={i}
              title={i === clips.length ? t("timeline.addEnd") : t("timeline.addHere")}
              onClick={() => openAddDialog(i)}
              className="absolute top-[88px] z-10 flex size-5 -translate-x-1/2 items-center justify-center rounded-full border border-input bg-background text-muted-foreground transition-colors hover:border-primary hover:bg-primary hover:text-primary-foreground"
              style={{ left: (starts[i] ?? total) * zoom }}
            >
              <Plus className="size-3" />
            </button>
          ))}

          {/* playhead */}
          <div className="pointer-events-none absolute bottom-0 top-0 z-20 w-px bg-primary" style={{ left: playhead * zoom }}>
            <div className="-ml-[5px] size-[11px] rotate-45 rounded-[2px] bg-primary" style={{ marginTop: 0 }} />
          </div>
        </div>
      </div>
    </div>
  );
}
