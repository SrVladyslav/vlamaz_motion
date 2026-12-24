import { Check, ChevronDown, Camera, CameraOff, CircleAlert, Film, Loader2, Plus, RefreshCw, Spline, Sunset, Timer, X } from "lucide-react";
import { useRef } from "react";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";
import { useStore } from "@/lib/store";
import { cameraRuns, cameraVoids, clipCameraParts, GLIDE_CHOICES, GLIDE_SECONDS, glideAvailable, slotEnd } from "@/lib/camera";
import { glideRevisionRequest } from "@/lib/prompts";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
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
  const drag = useStore((s) => s.libraryDrag);
  const { select, setPlayhead, setClipDuration, commit, openAddDialog, setZoom, openCameraDialog, setNotice, setCameraFade, setCameraGlide, syncClipToCamera, patchClip, revise } = useStore.getState();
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
  const runs = cameraRuns(clips, project.library);
  const parts = clipCameraParts(clips, runs);
  // where a video ends inside a clip: the rest of the clip has an empty camera slot, and the user chooses what to do with it
  const voids = cameraVoids(clips, runs);
  // while a library video is dragged: the clip whose camera line is under the pointer
  const dropClip = drag ? (document.elementFromPoint(drag.x, drag.y)?.closest("[data-cam-clip]") as HTMLElement | null)?.dataset.camClip : undefined;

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

          {/* camera lane: click a clip's part to choose its video, or drop a video from My elements on it */}
          <div className="absolute inset-x-0 top-[122px] h-6">
            {clips.map((c, i) => {
              const cam = parts[i];
              const has = cam.length > 0;
              const gap = project.cameraEnabled ? voids[i] : null;
              const w = Math.max(c.durationSec * zoom - 2, 12);
              const name = cam[0]?.run.item.name ?? "";
              return (
                <div
                  key={c.id}
                  data-cam-clip={c.id}
                  onClick={() => (project.cameraEnabled ? openCameraDialog({ clipId: c.id }) : setNotice(t("cam.noSlot")))}
                  className={cn(
                    "absolute top-0 flex h-[22px] cursor-pointer items-center gap-1 overflow-hidden rounded-md border px-1.5 text-[10px] transition-colors",
                    camOn(c) ? "border-cyan/30 bg-cyan/15 text-cyan hover:bg-cyan/25" : "border-transparent bg-white/5 text-subtle hover:bg-white/10",
                    drag && "border-dashed border-cyan/70",
                    drag && dropClip === c.id && "border-solid border-primary bg-primary/25 text-primary",
                  )}
                  style={{ left: starts[i] * zoom + 1, width: w }}
                  title={drag ? t("timeline.cameraDrop") : has ? t("timeline.cameraEdit", { name }) : camOn(c) ? t("timeline.cameraAdd") : t("timeline.cameraOff")}
                >
                  {/* the parts of the clip the videos fill (the last one may end before the clip does; a chain has several) */}
                  {cam.map((part) => (
                    <div
                      key={part.run.part}
                      className={cn("pointer-events-none absolute inset-y-0 flex items-center gap-1 overflow-hidden bg-cyan/30 px-1.5", part.offset > 0.01 && "border-l border-cyan/70", !camOn(c) && "bg-white/10")}
                      style={{ left: part.offset * zoom, width: Math.min(w - part.offset * zoom, part.length * zoom) }}
                    >
                      <Film className="size-2.5 shrink-0" />
                      {(part.offset > 0.01 || part.run.ownerIndex === i) && <span className="truncate font-medium">{part.run.item.name}</span>}
                      {part.offset <= 0.01 && part.run.ownerIndex !== i && <span className="truncate opacity-70">↳ {part.run.item.name}</span>}
                    </div>
                  ))}
                  {!has && (
                    <span className="relative flex min-w-0 items-center gap-1">{camOn(c) ? <Camera className="size-2.5 shrink-0" /> : <CameraOff className="size-2.5 shrink-0" />}</span>
                  )}
                  {/* the menu of the bar: always there; what follows the video's end only where a video ends inside the clip */}
                  {project.cameraEnabled && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        {gap ? (
                          <button
                            type="button"
                            title={`${t("cam.void")}. ${t("cam.voidHint")}`}
                            onClick={(e) => e.stopPropagation()}
                            className={cn(
                              "absolute inset-y-0 flex items-center justify-center rounded-r-md border-l border-dashed border-cyan/70 text-cyan transition-colors hover:bg-cyan/25 data-[state=open]:bg-cyan/30",
                              gap.fadeOut ? "bg-gradient-to-r from-cyan/20 to-transparent" : "bg-black/25",
                            )}
                            style={{ left: gap.from * zoom, width: Math.max(8, gap.length * zoom - 2) }}
                          >
                            {gap.length * zoom >= 18 && <ChevronDown className="size-3" />}
                          </button>
                        ) : (
                          <button
                            type="button"
                            title={t("cam.menu")}
                            onClick={(e) => e.stopPropagation()}
                            className="absolute inset-y-0 right-0 flex items-center justify-center rounded-r-md bg-black/20 transition-colors hover:bg-white/15 data-[state=open]:bg-white/20"
                            style={{ width: Math.min(16, w / 2) }}
                          >
                            <ChevronDown className="size-3" />
                          </button>
                        )}
                      </DropdownMenuTrigger>
                      <DropdownMenuContent className="min-w-64" onClick={(e) => e.stopPropagation()}>
                        <DropdownMenuItem onSelect={() => patchClip(c.id, { cameraOn: !c.cameraOn }, { commit: true })}>
                          {c.cameraOn ? <CameraOff /> : <Camera />}
                          <span className="font-medium">{c.cameraOn ? t("cam.hideInClip") : t("cam.showInClip")}</span>
                        </DropdownMenuItem>
                        {gap && (
                          <>
                            <DropdownMenuItem onSelect={() => setCameraFade(gap.ownerClipId, !gap.fadeOut)}>
                              <Sunset />
                              <span className="flex flex-col">
                                <span className="font-medium">{t("cam.voidFade")}</span>
                                <span className="text-[11px] opacity-70">{t("cam.voidFadeHint")}</span>
                              </span>
                              {gap.fadeOut && <Check className="ml-auto" />}
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => syncClipToCamera(gap.ownerClipId)}>
                              <Timer />
                              <span className="flex flex-col">
                                <span className="font-medium">{t("cam.voidSync")}</span>
                                <span className="text-[11px] opacity-70">{t("cam.voidSyncHint")}</span>
                              </span>
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => openCameraDialog({ clipId: gap.ownerClipId, addNew: true })}>
                              <Plus />
                              <span className="flex flex-col">
                                <span className="font-medium">{t("cam.voidAdd")}</span>
                                <span className="text-[11px] opacity-70">{t("cam.voidAddHint")}</span>
                              </span>
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              );
            })}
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

          {/* smooth transitions: right above the insertion point of a cut between two clips that both show the camera slot */}
          {clips.map((c, i) => {
            if (!glideAvailable(clips, i, project.cameraEnabled)) return null;
            const on = !!c.cameraGlide;
            const pos = "absolute top-[64px] z-10 flex size-5 -translate-x-1/2 items-center justify-center rounded-full border transition-colors";
            const style = { left: starts[i] * zoom };
            if (!on) {
              return (
                <button
                  key={c.id}
                  type="button"
                  title={t("timeline.glideAdd")}
                  onClick={() => setCameraGlide(c.id, GLIDE_SECONDS)}
                  className={cn(pos, "border-input bg-background text-muted-foreground hover:border-cyan hover:bg-cyan hover:text-background")}
                  style={style}
                >
                  <Spline className="size-3" />
                </button>
              );
            }
            return (
              <DropdownMenu key={c.id}>
                <DropdownMenuTrigger asChild>
                  <button type="button" title={t("timeline.glideOn", { seconds: c.cameraGlide! })} className={cn(pos, "border-cyan bg-cyan text-background data-[state=open]:ring-2 data-[state=open]:ring-cyan/40")} style={style}>
                    <Spline className="size-3" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="min-w-64">
                  <div className="px-2 py-1 text-[11px] text-subtle">{t("timeline.glideLength")}</div>
                  {GLIDE_CHOICES.map((d) => (
                    <DropdownMenuItem key={d} onSelect={() => setCameraGlide(c.id, d)}>
                      <span className="font-mono tabular-nums">
                        {d}
                        {t("unit.s")}
                      </span>
                      {c.cameraGlide === d && <Check className="ml-auto" />}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuItem
                    disabled={!slotEnd(clips[i - 1])}
                    onSelect={() => {
                      const from = slotEnd(clips[i - 1]);
                      if (from) revise(c.id, glideRevisionRequest(from, Math.min(c.cameraGlide!, c.durationSec / 2)));
                    }}
                  >
                    <RefreshCw />
                    <span className="flex flex-col">
                      <span className="font-medium">{t("timeline.glideAdapt")}</span>
                      <span className="text-[11px] opacity-70">{t("timeline.glideAdaptHint")}</span>
                    </span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setCameraGlide(c.id, undefined)}>
                    <X />
                    <span className="font-medium">{t("timeline.glideRemove")}</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            );
          })}

          {/* playhead */}
          <div className="pointer-events-none absolute bottom-0 top-0 z-20 w-px bg-primary" style={{ left: playhead * zoom }}>
            <div className="-ml-[5px] size-[11px] rotate-45 rounded-[2px] bg-primary" style={{ marginTop: 0 }} />
          </div>
        </div>
      </div>
    </div>
  );
}
