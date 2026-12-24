import { ChevronDown, Film, Music, Pause, Pencil, Play, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Label, Textarea } from "@/components/ui/form";
import { useT, type TKey } from "@/i18n";
import { formatLength, nameFromPath } from "@/lib/media";
import { useStore } from "@/lib/store";
import { api, fileUrl, onFileDrop, pickLibraryFiles } from "@/lib/tauri";
import type { LibraryItem, LibraryKind } from "@/lib/types";
import { useFileUrl } from "@/lib/useFileUrl";
import { cn } from "@/lib/utils";

const KINDS: LibraryKind[] = ["camera", "effect", "video"];

/** Where a drag from the library ends up: the popup of the clip whose camera line is under the pointer. */
export function dropOnCameraLine(el: Element | null, itemId: string) {
  const clipId = (el?.closest("[data-cam-clip]") as HTMLElement | null)?.dataset.camClip;
  if (clipId) useStore.getState().requestCameraVideo(clipId, itemId);
}

function Thumb({ item }: { item: LibraryItem }) {
  const project = useStore((s) => s.project)!;
  const url = useFileUrl(project.id, item.file);
  return (
    <div className="relative aspect-video overflow-hidden rounded-lg bg-black">
      {url ? <video src={`${url}#t=0.1`} preload="metadata" muted playsInline className="pointer-events-none size-full object-cover" /> : <Film className="absolute left-1/2 top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 text-subtle" />}
      <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1 font-mono text-[10px] tabular-nums">{formatLength(item.durationSec)}</span>
    </div>
  );
}

function VideoCard({ item, draggable, onRemove }: { item: LibraryItem; draggable: boolean; onRemove: () => void }) {
  const t = useT();
  const setLibraryDrag = useStore((s) => s.setLibraryDrag);

  const startDrag = (e: React.PointerEvent) => {
    if (!draggable || e.button !== 0) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let active = false;
    const cleanup = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", key);
      document.body.style.userSelect = "";
      setLibraryDrag(null);
    };
    const move = (ev: PointerEvent) => {
      if (!active && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      if (!active) document.body.style.userSelect = "none";
      active = true;
      setLibraryDrag({ itemId: item.id, x: ev.clientX, y: ev.clientY });
    };
    const up = (ev: PointerEvent) => {
      const dropped = active ? document.elementFromPoint(ev.clientX, ev.clientY) : null;
      cleanup();
      if (dropped) dropOnCameraLine(dropped, item.id);
    };
    const key = (ev: KeyboardEvent) => ev.key === "Escape" && cleanup();
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("keydown", key);
  };

  return (
    <div className={cn("group relative flex flex-col gap-1", draggable && "cursor-grab active:cursor-grabbing")} onPointerDown={startDrag} title={draggable ? t("lib.dragTitle") : undefined} style={{ touchAction: "none" }}>
      <Thumb item={item} />
      <div className="truncate px-0.5 text-xs font-medium">{item.name}</div>
      <Button
        variant="secondary"
        size="icon-sm"
        className="absolute right-1 top-1 size-6 opacity-0 transition-opacity group-hover:opacity-100"
        title={t("lib.remove")}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={onRemove}
      >
        <Trash2 className="size-3.5" />
      </Button>
    </div>
  );
}

function EffectRow({ item, playing, onPlay, onEdit, onRemove }: { item: LibraryItem; playing: boolean; onPlay: () => void; onEdit: () => void; onRemove: () => void }) {
  const t = useT();
  return (
    <div className="group flex items-start gap-2 rounded-xl border border-input bg-card p-2">
      <Button variant="secondary" size="icon-sm" className="mt-0.5" title={playing ? t("lib.pause") : t("lib.play")} onClick={onPlay}>
        {playing ? <Pause /> : <Play />}
      </Button>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-xs font-semibold">{item.name}</span>
          <span className="shrink-0 font-mono text-[10px] tabular-nums text-subtle">{formatLength(item.durationSec)}</span>
        </div>
        {item.usage && <p className="line-clamp-2 text-[11px] leading-snug text-muted-foreground">{item.usage}</p>}
        {item.effect && <p className="line-clamp-2 text-[11px] leading-snug text-subtle">{item.effect}</p>}
      </div>
      <div className="flex shrink-0 flex-col gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
        <Button variant="ghost" size="icon-sm" className="size-6" title={t("lib.edit")} onClick={onEdit}>
          <Pencil className="size-3.5" />
        </Button>
        <Button variant="ghost" size="icon-sm" className="size-6" title={t("lib.remove")} onClick={onRemove}>
          <Trash2 className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}

/** The popup that describes a sound effect: its name, when to use it and what it does. `file` = a new upload, `item` = editing one. */
function EffectDialog({ file, item, onDone }: { file?: string; item?: LibraryItem; onDone: () => void }) {
  const t = useT();
  const [name, setName] = useState(item?.name ?? (file ? nameFromPath(file) : ""));
  const [usage, setUsage] = useState(item?.usage ?? "");
  const [effect, setEffect] = useState(item?.effect ?? "");
  const [busy, setBusy] = useState(false);
  const { addLibraryItem, updateLibraryItem } = useStore.getState();

  const save = async () => {
    if (!name.trim() || busy) return;
    if (item) updateLibraryItem(item.id, { name: name.trim(), usage: usage.trim(), effect: effect.trim() });
    else if (file) {
      setBusy(true);
      await addLibraryItem("effect", file, { name, usage, effect });
    }
    onDone();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onDone()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{item ? t("effect.titleEdit") : t("effect.title")}</DialogTitle>
          <p className="truncate text-xs text-subtle">{item ? item.file.split("/").pop() : file?.split(/[\\/]/).pop()}</p>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1.5">
            <Label>{t("effect.name")}</Label>
            <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={t("effect.namePh")} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>{t("effect.usage")}</Label>
            <Textarea rows={3} value={usage} onChange={(e) => setUsage(e.target.value)} placeholder={t("effect.usagePh")} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>{t("effect.effect")}</Label>
            <Textarea rows={3} value={effect} onChange={(e) => setEffect(e.target.value)} placeholder={t("effect.effectPh")} />
          </div>
          <p className="text-[11px] leading-snug text-subtle">{t("effect.hint")}</p>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onDone}>
            {file ? t("effect.skip") : t("common.cancel")}
          </Button>
          <Button onClick={() => void save()} disabled={!name.trim() || busy}>
            {item ? t("effect.save") : t("effect.add")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RemoveDialog({ item, onDone }: { item: LibraryItem; onDone: () => void }) {
  const t = useT();
  const used = useStore((s) => s.project!.clips.some((c) => c.cameraTake?.itemId === item.id));
  return (
    <Dialog open onOpenChange={(o) => !o && onDone()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("lib.removeTitle", { name: item.name })}</DialogTitle>
        </DialogHeader>
        <DialogBody className="text-[13px] text-muted-foreground">{used ? t("lib.removeBody") : t("lib.removeBodyUnused")}</DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onDone}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              void useStore.getState().removeLibraryItem(item.id);
              onDone();
            }}
          >
            <Trash2 /> {t("lib.remove")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The ghost that follows the pointer while a library video is dragged towards the timeline. */
export function DragGhost() {
  const drag = useStore((s) => s.libraryDrag);
  const item = useStore((s) => s.project?.library.find((i) => i.id === drag?.itemId));
  if (!drag || !item) return null;
  return createPortal(
    <div className="pointer-events-none fixed z-[100] flex items-center gap-1.5 rounded-lg border border-primary bg-card/95 px-2 py-1 text-xs font-medium shadow-xl" style={{ left: drag.x + 12, top: drag.y + 12 }}>
      <Film className="size-3.5 text-cyan" /> {item.name}
    </div>,
    document.body,
  );
}

/** "My elements": the project's uploaded cameras, sound effects and videos. It slides up over the left panel. */
export function LibraryPanel({ closing, onClosed, onSettled }: { closing: boolean; onClosed: () => void; onSettled: () => void }) {
  const t = useT();
  const project = useStore((s) => s.project)!;
  const tab = useStore((s) => s.libraryTab);
  const setTab = useStore((s) => s.setLibraryTab);
  const setOpen = useStore((s) => s.setLibraryOpen);
  const panel = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState(false);
  const [pending, setPending] = useState<string[]>([]);
  const [editing, setEditing] = useState<LibraryItem | null>(null);
  const [removing, setRemoving] = useState<LibraryItem | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const tabRef = useRef(tab);
  tabRef.current = tab;

  const items = project.library.filter((i) => i.kind === tab);
  const tabLabel = (k: LibraryKind) => t(`lib.tab.${k}` as TKey);

  const addFiles = async (kind: LibraryKind, paths: string[]) => {
    if (kind === "effect") return setPending((p) => [...p, ...paths]);
    for (const path of paths) await useStore.getState().addLibraryItem(kind, path);
  };
  const upload = async () => {
    const files = await pickLibraryFiles(tab);
    if (files.length) await addFiles(tab, files);
  };

  // Files dragged in from the file manager: dropped on this panel they are copied into the open tab.
  useEffect(() => {
    let off: (() => void) | undefined;
    let gone = false;
    const inside = (x: number, y: number) => {
      const r = panel.current?.getBoundingClientRect();
      return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    };
    void onFileDrop((e) => {
      if (e.type === "leave") return setHover(false);
      const over = inside(e.x, e.y);
      if (e.type === "over") return setHover(over);
      setHover(false);
      if (over && e.paths.length) void addFiles(tabRef.current, e.paths);
    }).then((fn) => (gone ? fn() : (off = fn)));
    return () => {
      gone = true;
      off?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => () => audio.current?.pause(), []);
  const play = async (item: LibraryItem) => {
    if (playing === item.id) {
      audio.current?.pause();
      return setPlaying(null);
    }
    audio.current?.pause();
    const a = new Audio(fileUrl(await api.absPath(project.id, item.file)));
    a.onended = () => setPlaying((p) => (p === item.id ? null : p));
    audio.current = a;
    setPlaying(item.id);
    void a.play().catch(() => setPlaying(null));
  };

  return (
    <div
      ref={panel}
      className={cn("absolute inset-0 z-20 flex flex-col bg-background", closing ? "library-exit" : "library-enter")}
      onAnimationEnd={(e) => e.target === e.currentTarget && (closing ? onClosed() : onSettled())}
    >
      <div className="flex shrink-0 items-center justify-between border-b border-border px-3 py-2">
        <h2 className="font-heading text-sm font-semibold">{t("lib.title")}</h2>
        <Button variant="ghost" size="icon-sm" title={t("lib.close")} onClick={() => setOpen(false)}>
          <ChevronDown />
        </Button>
      </div>

      <div className="flex shrink-0 gap-1 border-b border-border px-2 pt-2">
        {KINDS.map((k) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={cn("relative flex h-8 flex-1 items-center justify-center gap-1.5 text-xs font-medium transition-colors", tab === k ? "text-foreground" : "text-subtle hover:text-foreground")}
          >
            {tabLabel(k)}
            <span className="rounded-full bg-white/10 px-1.5 text-[10px] tabular-nums">{project.library.filter((i) => i.kind === k).length}</span>
            {tab === k && <span className="absolute inset-x-1 -bottom-px h-0.5 rounded-full bg-primary" />}
          </button>
        ))}
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        <p className="text-[11px] leading-snug text-subtle">{t(`lib.hint.${tab}` as TKey)}</p>
        <Button variant="outline" className="w-full border-2" onClick={() => void upload()}>
          <Upload /> {t("lib.upload")}
        </Button>

        {items.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-input p-4 text-center text-xs text-subtle">
            {tab === "effect" ? <Music className="size-6" /> : <Film className="size-6" />}
            {t(`lib.empty.${tab}` as TKey)}
          </div>
        ) : tab === "effect" ? (
          <div className="flex flex-col gap-2">
            {items.map((i) => (
              <EffectRow key={i.id} item={i} playing={playing === i.id} onPlay={() => void play(i)} onEdit={() => setEditing(i)} onRemove={() => setRemoving(i)} />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            {items.map((i) => (
              <VideoCard key={i.id} item={i} draggable={tab === "camera"} onRemove={() => setRemoving(i)} />
            ))}
          </div>
        )}
      </div>

      {hover && (
        <div className="pointer-events-none absolute inset-2 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-background/85 text-sm font-medium text-primary">
          {t("lib.dropOverlay", { tab: tabLabel(tab) })}
        </div>
      )}

      {pending.length > 0 && <EffectDialog key={pending[0]} file={pending[0]} onDone={() => setPending((p) => p.slice(1))} />}
      {editing && <EffectDialog item={editing} onDone={() => setEditing(null)} />}
      {removing && <RemoveDialog item={removing} onDone={() => setRemoving(null)} />}
    </div>
  );
}
