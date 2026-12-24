import { Check, CornerDownRight, Film, Pause, Play, Plus, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cameraEditTarget, cameraRuns, chainLength, chainOf, clampCenter, clipCameras, cropBox, MAX_ZOOM, newTake, takeLength, takesInTheWay } from "@/lib/camera";
import { useT } from "@/i18n";
import { formatLength } from "@/lib/media";
import { formatTime } from "@/lib/timeline";
import { useStore } from "@/lib/store";
import { pickLibraryFiles } from "@/lib/tauri";
import type { CameraTake, LibraryItem } from "@/lib/types";
import { useFileUrl } from "@/lib/useFileUrl";
import { cn } from "@/lib/utils";

const MIN_LEN = 0.5;
const FRAME_MAX = { w: 380, h: 250 };

function Steps({ step }: { step: 1 | 2 }) {
  const t = useT();
  return (
    <div className="flex items-center gap-2 text-[11px] font-medium">
      {([1, 2] as const).map((n) => (
        <div key={n} className={cn("flex items-center gap-1.5", step === n ? "text-foreground" : "text-subtle")}>
          <span className={cn("flex size-4 items-center justify-center rounded-full text-[10px]", step === n ? "bg-primary text-primary-foreground" : step > n ? "bg-success/30 text-success" : "bg-white/10")}>{step > n ? <Check className="size-3" /> : n}</span>
          {t(n === 1 ? "cam.step1" : "cam.step2")}
          {n === 1 && <span className="mx-1 h-px w-6 bg-border" />}
        </div>
      ))}
    </div>
  );
}

function PickCard({ item, selected, onPick, onOpen }: { item: LibraryItem; selected: boolean; onPick: () => void; onOpen: () => void }) {
  const project = useStore((s) => s.project)!;
  const url = useFileUrl(project.id, item.file);
  return (
    <button onClick={onPick} onDoubleClick={onOpen} className={cn("flex flex-col gap-1 rounded-xl border-2 p-1.5 text-left transition-colors", selected ? "border-primary bg-primary/10" : "border-input hover:border-white/30")}>
      <div className="relative aspect-video overflow-hidden rounded-lg bg-black">
        {url && <video src={`${url}#t=0.1`} preload="metadata" muted playsInline className="pointer-events-none size-full object-cover" />}
        <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1 font-mono text-[10px] tabular-nums">{formatLength(item.durationSec)}</span>
      </div>
      <span className="truncate px-0.5 text-xs font-medium">{item.name}</span>
    </button>
  );
}

/** Step 2: the video in the shape of the camera slot (drag to move, slider to zoom) and the line that trims its length. */
function Framing({ item, take, onChange, slotAspect, clipSeconds, partial }: { item: LibraryItem; take: CameraTake; onChange: (t: CameraTake) => void; slotAspect: number; clipSeconds: number; /** An earlier video of the chain already fills the start of the clip: `clipSeconds` is what is left of it. */ partial: boolean }) {
  const t = useT();
  const project = useStore((s) => s.project)!;
  const url = useFileUrl(project.id, item.file);
  const video = useRef<HTMLVideoElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: item.width || 0, h: item.height || 0 });
  const [duration, setDuration] = useState(item.durationSec);
  const [now, setNow] = useState(take.inSec);
  const [playing, setPlaying] = useState(false);
  const latest = useRef(take);
  latest.current = take;

  const fw = slotAspect >= FRAME_MAX.w / FRAME_MAX.h ? FRAME_MAX.w : Math.round(FRAME_MAX.h * slotAspect);
  const fh = Math.round(fw / slotAspect);
  const total = duration > 0 ? duration : Math.max(take.outSec, 1);
  const out = take.outSec > 0 ? Math.min(take.outSec, total) : total;
  const box = cropBox(fw, fh, size.w, size.h, take);

  // The preview plays inside the trim and starts over from its start.
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const tick = () => {
      const cur = latest.current;
      const end = cur.outSec > 0 ? cur.outSec : v.duration || Infinity;
      if (v.currentTime >= end - 0.03) {
        v.pause();
        v.currentTime = cur.inSec;
      }
      setNow(v.currentTime);
    };
    const onPause = () => setPlaying(false);
    const onPlay = () => setPlaying(true);
    v.addEventListener("timeupdate", tick);
    v.addEventListener("pause", onPause);
    v.addEventListener("play", onPlay);
    return () => {
      v.removeEventListener("timeupdate", tick);
      v.removeEventListener("pause", onPause);
      v.removeEventListener("play", onPlay);
    };
  }, [url]);

  const seek = (s: number) => {
    const v = video.current;
    if (v) v.currentTime = s;
    setNow(s);
  };
  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (!v.paused) return v.pause();
    if (v.currentTime < take.inSec || v.currentTime >= out - 0.05) v.currentTime = take.inSec;
    void v.play();
  };

  // ---- drag the picture
  const startPan = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const y0 = e.clientY;
    const base = latest.current;
    const move = (ev: PointerEvent) => {
      const b = cropBox(fw, fh, size.w, size.h, base);
      // the picture follows the pointer: the visible centre moves the other way
      const c = clampCenter(fw, fh, size.w, size.h, { zoom: base.zoom, cx: base.cx - (ev.clientX - x0) / b.width, cy: base.cy - (ev.clientY - y0) / b.height });
      onChange({ ...latest.current, cx: c.cx, cy: c.cy });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const setZoom = (zoom: number) => {
    const c = clampCenter(fw, fh, size.w, size.h, { zoom, cx: take.cx, cy: take.cy });
    onChange({ ...take, zoom, ...c });
  };

  // ---- the length line: two handles trim the start and the end, a click looks at a moment
  const timeAt = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    return Math.min(total, Math.max(0, ((clientX - r.left) / r.width) * total));
  };
  const startHandle = (which: "in" | "out") => (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const move = (ev: PointerEvent) => {
      const s = Math.round(timeAt(ev.clientX) * 100) / 100;
      const cur = latest.current;
      const curOut = cur.outSec > 0 ? Math.min(cur.outSec, total) : total;
      if (which === "in") {
        const inSec = Math.min(s, curOut - MIN_LEN);
        onChange({ ...cur, inSec: Math.max(0, inSec) });
        seek(Math.max(0, inSec));
      } else {
        const outSec = Math.max(s, cur.inSec + MIN_LEN);
        onChange({ ...cur, outSec: Math.min(total, outSec) });
        seek(Math.min(total, outSec));
      }
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const len = Math.max(0, out - take.inSec);
  const pct = (s: number) => `${(s / total) * 100}%`;
  const left = { clip: formatTime(clipSeconds) };
  const verdict =
    duration <= 0
      ? t("cam.unmeasured")
      : clipSeconds <= 0.05
        ? t("cam.laterClip")
        : len > clipSeconds + 0.05
          ? t(partial ? "cam.longerLeft" : "cam.longer", left)
          : len < clipSeconds - 0.05
            ? t(partial ? "cam.shorterLeft" : "cam.shorter", left)
            : t(partial ? "cam.fitsLeft" : "cam.fits", left);

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-col items-center gap-2">
        <div
          className="relative cursor-grab overflow-hidden rounded-2xl border-2 border-primary bg-black active:cursor-grabbing"
          style={{ width: fw, height: fh, touchAction: "none" }}
          onPointerDown={startPan}
          onWheel={(e) => setZoom(Math.min(MAX_ZOOM, Math.max(1, take.zoom - e.deltaY * 0.002)))}
        >
          {url && (
            <video
              ref={video}
              src={url}
              playsInline
              preload="auto"
              className="pointer-events-none absolute max-w-none select-none"
              style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                setSize({ w: v.videoWidth, h: v.videoHeight });
                if (Number.isFinite(v.duration) && v.duration > 0) setDuration(v.duration);
                v.currentTime = latest.current.inSec;
              }}
            />
          )}
          <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3 opacity-40">
            {Array.from({ length: 9 }, (_, i) => (
              <div key={i} className="border border-white/25" />
            ))}
          </div>
        </div>
        <p className="text-[11px] text-subtle">{t("cam.frameHint")}</p>
        <label className="flex w-full max-w-[380px] items-center gap-3 text-xs">
          <span className="w-12 shrink-0 text-subtle">{t("cam.zoom")}</span>
          <input type="range" min={1} max={MAX_ZOOM} step={0.01} value={take.zoom} onChange={(e) => setZoom(Number(e.target.value))} className="min-w-0 flex-1" />
          <span className="w-10 shrink-0 text-right font-mono tabular-nums text-muted-foreground">{take.zoom.toFixed(1)}×</span>
        </label>
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold uppercase tracking-wider text-subtle">{t("cam.trim")}</span>
          <span className="font-mono tabular-nums text-muted-foreground">{t("cam.plays", { len: formatTime(len) })}</span>
        </div>
        <div className="flex items-center gap-3">
          <Button variant="secondary" size="icon-sm" onClick={toggle}>
            {playing ? <Pause /> : <Play />}
          </Button>
          <div
            ref={track}
            className="relative h-9 min-w-0 flex-1 cursor-pointer rounded-lg bg-white/8"
            onPointerDown={(e) => {
              seek(Math.min(out, Math.max(take.inSec, timeAt(e.clientX))));
            }}
          >
            <div className="absolute inset-y-0 rounded-lg border-y-2 border-primary bg-primary/20" style={{ left: pct(take.inSec), width: `${((out - take.inSec) / total) * 100}%` }} />
            <div className="pointer-events-none absolute inset-y-0 w-px bg-foreground" style={{ left: pct(Math.min(total, now)) }} />
            {(["in", "out"] as const).map((w) => (
              <div
                key={w}
                role="slider"
                aria-label={t(w === "in" ? "cam.startHandle" : "cam.endHandle")}
                aria-valuenow={w === "in" ? take.inSec : out}
                title={t(w === "in" ? "cam.startHandle" : "cam.endHandle")}
                onPointerDown={startHandle(w)}
                className="absolute inset-y-0 z-10 flex w-3 -translate-x-1/2 cursor-ew-resize items-center justify-center rounded-md bg-primary"
                style={{ left: pct(w === "in" ? take.inSec : out), touchAction: "none" }}
              >
                <span className="h-4 w-0.5 rounded-full bg-primary-foreground/70" />
              </div>
            ))}
          </div>
        </div>
        <div className="flex justify-between pl-10 font-mono text-[11px] tabular-nums text-muted-foreground">
          <span>
            {t("cam.from")} {formatTime(take.inSec)}
          </span>
          <span>
            {t("cam.to")} {formatTime(out)}
          </span>
        </div>
        <p className="text-[11px] leading-snug text-subtle">{t("cam.trimHint")}</p>
        <p className="rounded-lg bg-white/5 px-2.5 py-1.5 text-[11px] leading-snug text-muted-foreground">{verdict}</p>
      </div>
    </div>
  );
}

type Confirm = "replace" | "overwrite" | null;

/** One tab of the popup: a video of the chain the clip starts (null = still to be chosen). */
interface Draft {
  take: CameraTake | null;
  step: 1 | 2;
  /** Added with the "+" button in this session (so Cancel can drop it again). */
  fresh?: boolean;
}

function Body({ clipId, dropped, addNew, takeOver, onClose }: { clipId: string; dropped?: string; addNew?: boolean; takeOver?: boolean; onClose: () => void }) {
  const t = useT();
  const project = useStore((s) => s.project)!;
  const components = useStore((s) => s.componentsByClip[clipId]);
  const { setCameraChain, addLibraryItem } = useStore.getState();
  const clips = project.clips;
  // the clip that was clicked, and the clip whose chain of videos the popup edits (an earlier one when this clip only shows its videos)
  const clicked = clips.find((c) => c.id === clipId);
  const clickedIndex = clips.findIndex((c) => c.id === clipId);
  const target = cameraEditTarget(clips, project.library, clickedIndex, takeOver || !!dropped);
  const index = target.ownerIndex;
  const clip = clips[index];
  const cameras = useMemo(() => project.library.filter((i) => i.kind === "camera"), [project.library]);
  const runs = cameraRuns(clips, project.library);
  const shown = clipCameras(clips, runs)[clickedIndex];
  const hasVideo = !!shown;
  const ownChain = clip ? chainOf(clip, project.library) : [];
  const own = ownChain.length > 0;

  // The videos this clip starts, one tab each ("Clip 1", "Clip 2"...): the next one starts where the one before it ends.
  const [drafts, setDrafts] = useState<Draft[]>(() => {
    if (dropped) {
      const it = project.library.find((i) => i.id === dropped);
      return [{ take: it ? newTake(it) : null, step: it ? 2 : 1 }];
    }
    const saved: Draft[] = ownChain.map((take) => ({ take, step: 2 }));
    if (saved.length === 0) return [{ take: null, step: 1 }];
    return addNew ? [...saved, { take: null, step: 1, fresh: true }] : saved;
  });
  const [active, setActive] = useState(() => (addNew && !dropped && own ? ownChain.length : target.inherited ? Math.min(target.firstPart, Math.max(0, ownChain.length - 1)) : 0));
  // A drop on a clip that already shows a video asks first.
  const [confirm, setConfirm] = useState<Confirm>(dropped && hasVideo ? "replace" : null);

  if (!clip) return null;

  const cur = drafts[Math.min(active, drafts.length - 1)];
  const at = drafts.indexOf(cur);
  const setDraft = (patch: Partial<Draft>) => setDrafts((all) => all.map((d, i) => (i === at ? { ...d, ...patch } : d)));
  const item = project.library.find((i) => i.id === cur.take?.itemId);
  const takes = drafts.map((d) => d.take).filter((x): x is CameraTake => !!x);
  // what the earlier videos of the chain already fill of this clip
  const before = chainLength(drafts.slice(0, at).map((d) => d.take).filter((x): x is CameraTake => !!x), project.library);
  const resolved = useStore.getState().currentStyle()?.camera;
  const camRect = components?.find((c) => c.type === "camera")?.rect;
  const slotAspect = camRect && camRect.w > 0 && camRect.h > 0 ? camRect.w / camRect.h : resolved?.width && resolved?.height ? resolved.width / resolved.height : 4 / 3;

  const pick = (it: LibraryItem) => setDraft({ take: it.id === cur.take?.itemId ? cur.take : newTake(it) });
  const upload = async () => {
    const files = await pickLibraryFiles("camera");
    let first: LibraryItem | null = null;
    for (const f of files) {
      const added = await addLibraryItem("camera", f);
      first ??= added;
    }
    if (first) pick(first);
  };
  const apply = (clear: string[]) => {
    if (takes.length === 0) return;
    setCameraChain(clip.id, takes, { clearTakesOf: clear });
    onClose();
  };
  const accept = () => {
    if (takes.length === 0) return;
    if (takesInTheWay(clips, project.library, index, takes).length > 0) setConfirm("overwrite");
    else apply([]);
  };
  const addTab = () => {
    setDrafts((all) => [...all, { take: null, step: 1, fresh: true }]);
    setActive(drafts.length);
  };
  const removeTab = () => {
    const left = drafts.filter((_, i) => i !== at);
    if (left.every((d) => !d.take)) {
      if (own) setCameraChain(clip.id, []);
      onClose();
      return;
    }
    setDrafts(left);
    setActive(Math.max(0, at - 1));
  };
  const cancelStep1 = () => {
    // a tab that was just added is dropped again; otherwise the popup closes
    if (cur.fresh && drafts.length > 1) {
      setDrafts(drafts.filter((_, i) => i !== at));
      setActive(Math.max(0, at - 1));
    } else onClose();
  };

  // ---- the questions
  if (confirm === "replace") {
    return (
      <>
        <DialogHeader>
          <DialogTitle>{t("cam.replaceTitle")}</DialogTitle>
        </DialogHeader>
        <DialogBody className="text-[13px] text-muted-foreground">{t("cam.replaceBody", { clip: clip.name, video: item?.name ?? "" })}</DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button onClick={() => setConfirm(null)}>{t("cam.replaceYes")}</Button>
        </DialogFooter>
      </>
    );
  }
  if (confirm === "overwrite" && takes.length > 0) {
    const inWay = takesInTheWay(clips, project.library, index, takes);
    return (
      <>
        <DialogHeader>
          <DialogTitle>{t("cam.overwriteTitle")}</DialogTitle>
        </DialogHeader>
        <DialogBody className="text-[13px] text-muted-foreground">{t("cam.overwriteBody", { names: inWay.map((c) => `“${c.name}”`).join(", ") })}</DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setConfirm(null)}>
            {t("cam.back")}
          </Button>
          <Button variant="outline" onClick={() => apply([])}>
            {t("cam.overwriteNo")}
          </Button>
          <Button onClick={() => apply(inWay.map((c) => c.id))}>{t("cam.overwriteYes")}</Button>
        </DialogFooter>
      </>
    );
  }

  const canAdd = drafts.every((d) => !!d.take);
  const unusable = takes.some((tk) => {
    const it = project.library.find((i) => i.id === tk.itemId);
    return !it || takeLength(tk, it) <= 0;
  });

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("cam.title")}</DialogTitle>
        <DialogDescription>{t("cam.for", { clip: (clicked ?? clip).name })}</DialogDescription>
        <div className="flex items-center gap-1 pt-2" role="tablist" aria-label={t("cam.tabsLabel")}>
          {drafts.map((_, i) => {
            const earlier = target.inherited && target.earlierParts.has(i);
            return (
              <button
                key={i}
                role="tab"
                aria-selected={i === at}
                onClick={() => setActive(i)}
                title={earlier ? t("cam.startedBefore", { clip: clip.name }) : undefined}
                className={cn("flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors", i === at ? "border-primary bg-primary/15 text-foreground" : "border-input text-subtle hover:border-white/30 hover:text-foreground")}
              >
                {earlier ? <CornerDownRight className="size-3" /> : <Film className="size-3" />}
                {t("cam.clipTab", { n: i + 1 })}
              </button>
            );
          })}
          {canAdd && (
            <button
              onClick={addTab}
              title={t("cam.addClip")}
              aria-label={t("cam.addClip")}
              className="flex size-7 items-center justify-center rounded-lg border border-dashed border-input text-subtle transition-colors hover:border-primary hover:bg-primary hover:text-primary-foreground"
            >
              <Plus className="size-3.5" />
            </button>
          )}
        </div>
        <div className="pt-1.5">
          <Steps step={cur.step} />
        </div>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-3">
        {target.inherited && (
          <div className="flex items-center justify-between gap-3 rounded-lg bg-white/5 px-2.5 py-1.5 text-[11px] leading-snug text-muted-foreground">
            <span>{t("cam.inheritedNote", { clip: clip.name })}</span>
            <Button variant="outline" size="sm" className="shrink-0" onClick={() => useStore.getState().openCameraDialog({ clipId, takeOver: true })}>
              {t("cam.takeOver")}
            </Button>
          </div>
        )}
        {cur.step === 1 ? (
          <>
            <p className="text-xs text-muted-foreground">{t("cam.pick")}</p>
            {at === 0 && hasVideo && !own && <p className="rounded-lg bg-white/5 px-2.5 py-1.5 text-[11px] leading-snug text-muted-foreground">{t("cam.continues", { clip: clips[shown!.run.ownerIndex].name })}</p>}
            {at > 0 && <p className="rounded-lg bg-white/5 px-2.5 py-1.5 text-[11px] leading-snug text-muted-foreground">{t("cam.followsPrev")}</p>}
            {cameras.length === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-input p-6 text-xs text-subtle">
                <Film className="size-6" />
                {t("cam.libraryEmpty")}
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2.5">
                {cameras.map((c) => (
                  <PickCard
                    key={c.id}
                    item={c}
                    selected={c.id === cur.take?.itemId}
                    onPick={() => pick(c)}
                    onOpen={() => {
                      pick(c);
                      setDraft({ step: 2 });
                    }}
                  />
                ))}
              </div>
            )}
            <Button variant="outline" className="w-full border-2" onClick={() => void upload()}>
              <Upload /> {t("cam.uploadNew")}
            </Button>
          </>
        ) : item && cur.take ? (
          <Framing key={`${at}:${item.id}`} item={item} take={cur.take} onChange={(tk) => setDraft({ take: tk })} slotAspect={slotAspect} clipSeconds={Math.max(0, clip.durationSec - before)} partial={before > 0.05} />
        ) : null}
      </DialogBody>
      <DialogFooter>
        {cur.take && (
          <Button variant="destructive" className="mr-auto" onClick={removeTab}>
            <Trash2 /> {t("cam.remove")}
          </Button>
        )}
        {cur.step === 1 ? (
          <>
            <Button variant="ghost" onClick={cancelStep1}>
              {t("common.cancel")}
            </Button>
            <Button disabled={!item} onClick={() => setDraft({ step: 2 })}>
              {t("cam.next")}
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => setDraft({ step: 1 })}>
              {dropped && !own ? t("cam.change") : t("cam.back")}
            </Button>
            <Button onClick={accept} disabled={takes.length === 0 || unusable}>
              <Check /> {t("cam.accept")}
            </Button>
          </>
        )}
      </DialogFooter>
    </>
  );
}

/** The popup opened by clicking (or dropping a video on) the blue camera line of a clip. */
export function CameraDialog() {
  const dialog = useStore((s) => s.cameraDialog);
  const close = () => useStore.getState().openCameraDialog(null);
  return (
    <Dialog open={!!dialog} onOpenChange={(o) => !o && close()}>
      <DialogContent wide>{dialog && <Body key={`${dialog.clipId}:${dialog.itemId ?? ""}:${dialog.addNew ? "new" : ""}:${dialog.takeOver ? "own" : ""}`} clipId={dialog.clipId} dropped={dialog.itemId} addNew={dialog.addNew} takeOver={dialog.takeOver} onClose={close} />}</DialogContent>
    </Dialog>
  );
}
