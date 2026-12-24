import { Check, Film, Pause, Play, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cameraRuns, clampCenter, clipCameras, cropBox, MAX_ZOOM, newTake, takeLength, takesInTheWay } from "@/lib/camera";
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
function Framing({ item, take, onChange, slotAspect, clipSeconds }: { item: LibraryItem; take: CameraTake; onChange: (t: CameraTake) => void; slotAspect: number; clipSeconds: number }) {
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
  const verdict = duration <= 0 ? t("cam.unmeasured") : len > clipSeconds + 0.05 ? t("cam.longer", { clip: formatTime(clipSeconds) }) : len < clipSeconds - 0.05 ? t("cam.shorter", { clip: formatTime(clipSeconds) }) : t("cam.fits", { clip: formatTime(clipSeconds) });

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

function Body({ clipId, dropped, onClose }: { clipId: string; dropped?: string; onClose: () => void }) {
  const t = useT();
  const project = useStore((s) => s.project)!;
  const components = useStore((s) => s.componentsByClip[clipId]);
  const { setCameraTake, addLibraryItem } = useStore.getState();
  const clips = project.clips;
  const index = clips.findIndex((c) => c.id === clipId);
  const clip = clips[index];
  const cameras = useMemo(() => project.library.filter((i) => i.kind === "camera"), [project.library]);
  const runs = cameraRuns(clips, project.library);
  const shown = clipCameras(clips, runs)[index];
  const hasVideo = !!shown;
  const own = clip?.cameraTake && project.library.find((i) => i.id === clip.cameraTake!.itemId) ? clip.cameraTake : null;

  const [itemId, setItemId] = useState<string | null>(dropped ?? own?.itemId ?? null);
  const [take, setTake] = useState<CameraTake | null>(() => {
    if (dropped) {
      const it = project.library.find((i) => i.id === dropped);
      return it ? newTake(it) : null;
    }
    return own;
  });
  const [step, setStep] = useState<1 | 2>(take ? 2 : 1);
  // A drop on a clip that already shows a video asks first.
  const [confirm, setConfirm] = useState<Confirm>(dropped && hasVideo ? "replace" : null);
  const item = project.library.find((i) => i.id === itemId);

  if (!clip) return null;

  const camRect = components?.find((c) => c.type === "camera")?.rect;
  const slotAspect = camRect && camRect.w > 0 && camRect.h > 0 ? camRect.w / camRect.h : 4 / 3;
  const pick = (it: LibraryItem) => {
    setItemId(it.id);
    setTake(it.id === take?.itemId ? take : newTake(it));
  };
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
    if (!take) return;
    setCameraTake(clipId, take, { clearTakesOf: clear });
    onClose();
  };
  const accept = () => {
    if (!take) return;
    if (takesInTheWay(clips, project.library, index, take).length > 0) setConfirm("overwrite");
    else apply([]);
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
  if (confirm === "overwrite" && take) {
    const inWay = takesInTheWay(clips, project.library, index, take);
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

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("cam.title")}</DialogTitle>
        <DialogDescription>{t("cam.for", { clip: clip.name })}</DialogDescription>
        <div className="pt-1">
          <Steps step={step} />
        </div>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-3">
        {step === 1 ? (
          <>
            <p className="text-xs text-muted-foreground">{t("cam.pick")}</p>
            {hasVideo && !own && <p className="rounded-lg bg-white/5 px-2.5 py-1.5 text-[11px] leading-snug text-muted-foreground">{t("cam.continues", { clip: clips[shown!.run.ownerIndex].name })}</p>}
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
                    selected={c.id === itemId}
                    onPick={() => pick(c)}
                    onOpen={() => {
                      pick(c);
                      setStep(2);
                    }}
                  />
                ))}
              </div>
            )}
            <Button variant="outline" className="w-full border-2" onClick={() => void upload()}>
              <Upload /> {t("cam.uploadNew")}
            </Button>
          </>
        ) : item && take ? (
          <Framing key={item.id} item={item} take={take} onChange={setTake} slotAspect={slotAspect} clipSeconds={clip.durationSec} />
        ) : null}
      </DialogBody>
      <DialogFooter>
        {own && (
          <Button
            variant="destructive"
            className="mr-auto"
            onClick={() => {
              setCameraTake(clipId, null);
              onClose();
            }}
          >
            <Trash2 /> {t("cam.remove")}
          </Button>
        )}
        {step === 1 ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button disabled={!item} onClick={() => setStep(2)}>
              {t("cam.next")}
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => setStep(1)}>
              {dropped && !own ? t("cam.change") : t("cam.back")}
            </Button>
            <Button onClick={accept} disabled={!take || !item || takeLength(take, item) <= 0}>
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
      <DialogContent wide>{dialog && <Body key={`${dialog.clipId}:${dialog.itemId ?? ""}`} clipId={dialog.clipId} dropped={dialog.itemId} onClose={close} />}</DialogContent>
    </Dialog>
  );
}
