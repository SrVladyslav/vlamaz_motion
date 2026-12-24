import { Loader2, Pause, Play, SkipBack, Square, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useT } from "@/i18n";
import type { ClipConfig } from "@/lib/clip";
import { createClipFrame, registerDocument, type ClipFrameHandle } from "@/lib/sandbox";
import { SDK_JS, useStore } from "@/lib/store";
import { cameraFades, cameraGlides, cameraRuns, cropBox, glideSignature, runAt, slotEnd, type CameraFade, type CameraGlide } from "@/lib/camera";
import { cameraSignature, FORMAT_OF_ASPECT, resolveCamera, withCameraSettings } from "@/lib/cameraStyle";
import { useFileUrl } from "@/lib/useFileUrl";
import { formatTime, locate, totalDuration } from "@/lib/timeline";
import { CANVAS, type Clip, type ComponentInfo, type LayoutOffsets, type SlotState } from "@/lib/types";
import { CANVAS_LABEL } from "@/components/LeftPanel";
import { SelectionMenu } from "@/components/SelectionMenu";
import { topLevel } from "@/lib/groups";
import { Button } from "@/components/ui/button";

interface FrameEntry {
  key: string;
  handle?: ClipFrameHandle;
  ready: boolean;
  stale: boolean;
}

interface CamRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The camera slot's resolved look, as the clip reports it: the video drawn over it copies it. */
interface CamLook {
  radius: number;
  borderWidth: number;
  borderColor: string;
  opacity: number;
}

export function Player() {
  const t = useT();
  const project = useStore((s) => s.project)!;
  const playhead = useStore((s) => s.playhead);
  const playing = useStore((s) => s.playing);
  const setPlayhead = useStore((s) => s.setPlayhead);
  const setPlaying = useStore((s) => s.setPlaying);
  const styles = useStore((s) => s.styles);
  const getClipHtml = useStore((s) => s.getClipHtml);

  const clips = project.clips;
  const total = totalDuration(clips);
  const loc = locate(clips, playhead);
  const { w: W, h: H } = CANVAS[project.aspect];
  const cameraOverrides = useStore((s) => s.cameraOverrides);
  const baseStyle = styles.find((s) => s.id === project.styleId) ?? styles[0];
  // the camera settings of this format (style template, overwritten by Settings > Camera) are part of the style the clips are built with
  const style = useMemo(() => withCameraSettings(baseStyle, project.aspect, cameraOverrides), [baseStyle, project.aspect, cameraOverrides]);
  const cameraSig = baseStyle ? cameraSignature(resolveCamera(baseStyle, cameraOverrides, FORMAT_OF_ASPECT[project.aspect])) : "";
  const current: Clip | undefined = loc ? clips[loc.index] : undefined;

  const hostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const frames = useRef(new Map<string, FrameEntry>());
  const [box, setBox] = useState({ w: 800, h: 450 });
  const [camRect, setCamRect] = useState<CamRect | null>(null);
  const [camLook, setCamLook] = useState<CamLook | null>(null);
  /** The picture size of the camera video that is loaded (for the crop). */
  const [vidSize, setVidSize] = useState({ w: 0, h: 0 });
  // One box per selected item (a group gives the box around its members).
  const [focusRects, setFocusRects] = useState<CamRect[]>([]);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const selIds = useStore((s) => s.selectedComponentIds);
  const selSig = selIds.join("\n");
  const selClip = useStore((s) => s.selectedClipId);
  const shownList = useStore((s) => s.componentsByClip[selClip ?? ""]);
  /** `base` is each dragged item's offset when the drag began; `clickTop` is the item under the pointer. */
  const drag = useRef<{ token: object; released: boolean; active: boolean; moved: boolean; items: string[]; base: Record<string, { dx: number; dy: number; ps: number }>; sx: number; sy: number; clickTop: string; plainClick: boolean } | null>(null);
  const dragLayout = useRef<LayoutOffsets | null>(null);
  const [dragging, setDragging] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  // The camera video playing at the playhead: it starts with the clip that carries it and may run on through the next ones.
  const runs = cameraRuns(clips, project.library);
  const run = runAt(runs, playhead);
  // when the camera slot fades out in each clip (the user's "Fade out" choice for the end of a video)
  const fades = cameraFades(clips, runs);
  const fadeOf = useRef(new Map<string, CameraFade | null>());
  fadeOf.current = new Map(clips.map((c, i) => [c.id, fades[i]]));
  const fadeSig = fades.map((f) => (f ? [f.from, f.dur, f.inAt, f.inDur].map((v) => (v === undefined ? "" : v.toFixed(3))).join("/") : "-")).join(",");
  // smooth transitions: where each clip's slot starts (the previous clip's end state), and how long it takes to settle
  const glides = cameraGlides(clips, project.cameraEnabled);
  const glideOf = useRef(new Map<string, CameraGlide | null>());
  glideOf.current = new Map(clips.map((c, i) => [c.id, glides[i]]));
  const glideSig = glides.map(glideSignature).join(",");
  const videoSrc = useFileUrl(project.id, run?.item.file);
  const wantedTime = run ? run.take.inSec + (playhead - run.tlStart) : 0;
  const latest = useRef({ playhead, loc, clips, wantedTime, run: !!run, playing });
  latest.current = { playhead, loc, clips, wantedTime, run: !!run, playing };

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setBox({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  const scale = Math.max(0.05, Math.min((box.w - 24) / W, (box.h - 24) / H));

  // ---- keep an iframe for the current clip and the next one (so the cut is instant)
  const wantedKey = (c: Clip) => `${c.versions[c.current]?.id}|${project.cameraEnabled && c.cameraOn}|${project.aspect}|${project.styleId}|${cameraSig}`;
  const sig = clips.map((c) => `${c.id}:${c.current >= 0 ? wantedKey(c) : "-"}`).join(",");
  useEffect(() => {
    const idx = loc?.index ?? 0;
    const wanted = new Set<string>();
    [idx, idx + 1].forEach((i) => {
      const c = clips[i];
      if (c && c.current >= 0 && c.versions[c.current]) wanted.add(c.id);
    });
    // a clip with a smooth transition needs to know where the one before it ends: load that one too when it was never measured
    const before = clips[idx - 1];
    if (clips[idx]?.cameraGlide && before && before.current >= 0 && before.versions[before.current] && !slotEnd(before)) wanted.add(before.id);
    for (const [id, entry] of frames.current) {
      const c = clips.find((x) => x.id === id);
      if (!wanted.has(id) || !c || entry.key !== wantedKey(c)) {
        entry.stale = true;
        entry.handle?.dispose();
        frames.current.delete(id);
      }
    }
    for (const id of wanted) {
      if (frames.current.has(id) || !style) continue;
      const c = clips.find((x) => x.id === id)!;
      const entry: FrameEntry = { key: wantedKey(c), ready: false, stale: false };
      frames.current.set(id, entry);
      void (async () => {
        const html = await getClipHtml(c);
        if (!html || entry.stale) return;
        const cfg: ClipConfig = {
          width: W,
          height: H,
          duration: c.durationSec,
          props: c.props ?? undefined,
          style,
          camera: project.cameraEnabled && c.cameraOn,
        };
        const url = await registerDocument(html, cfg, SDK_JS);
        if (entry.stale || !stageRef.current) return;
        const handle = createClipFrame(url, W, H, "position:absolute;left:0;top:0;visibility:hidden;background:#000;");
        entry.handle = handle;
        handle.on((m) => {
          if (m.type === "ready") {
            entry.ready = true;
            const live = latest.current;
            const cc = live.clips.find((x) => x.id === id);
            if (cc) {
              if (cc.props) handle.post({ type: "props", props: cc.props });
              handle.post({ type: "duration", duration: cc.durationSec });
              handle.post({ type: "cameraFade", fade: fadeOf.current.get(id) ?? null });
              handle.post({ type: "cameraGlide", glide: glideOf.current.get(id) ?? null });
            }
            const st = useStore.getState();
            handle.post({ type: "focus", ids: st.selectedClipId === id ? st.selectedComponentIds : [] });
            if (live.loc && live.clips[live.loc.index]?.id === id) handle.post({ type: "seek", t: live.loc.local });
          } else if (m.type === "frame") {
            const live = latest.current;
            if (live.loc && live.clips[live.loc.index]?.id === id) {
              setCamRect((m.camera as CamRect | null) ?? null);
              setCamLook((m.cameraLook as CamLook | null) ?? null);
            }
            if (useStore.getState().selectedClipId === id) setFocusRects((m.focuses as CamRect[] | undefined) ?? []);
          } else if (m.type === "edges") {
            // where this clip's slot starts and ends: the next clip's smooth transition glides from the end
            useStore.getState().setCameraEdges(id, (m.edges as { start: SlotState; end: SlotState } | null) ?? null);
          } else if (m.type === "components") {
            useStore.getState().setComponents(id, (m.list as ComponentInfo[]) ?? []);
          } else if (m.type === "nudged") {
            dragLayout.current = (m.layout as LayoutOffsets) ?? {};
            // moving or resizing the camera slot: the video follows it live
            if (m.camera) {
              setCamRect(m.camera as CamRect);
              setCamLook((m.cameraLook as CamLook | null) ?? null);
            }
            setFocusRects((m.focuses as CamRect[] | undefined) ?? []);
          } else if (m.type === "error") {
            console.warn(`[clip ${id}]`, m.message);
          }
        });
        stageRef.current.appendChild(handle.iframe);
        applyVisibility();
      })();
    }
    applyVisibility();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, loc?.index, W, H, style?.id]);

  function applyVisibility() {
    const live = latest.current;
    const curId = live.loc ? live.clips[live.loc.index]?.id : undefined;
    for (const [id, e] of frames.current) if (e.handle) e.handle.iframe.style.visibility = id === curId ? "visible" : "hidden";
  }

  // ---- the slot's fade-out follows the videos (they move when clips are stretched or a video is changed)
  useEffect(() => {
    for (const [id, e] of frames.current) if (e.ready) e.handle?.post({ type: "cameraFade", fade: fadeOf.current.get(id) ?? null });
  }, [fadeSig]);

  // ---- the smooth transitions follow the clips (the previous clip may be moved, redone or measured later)
  useEffect(() => {
    for (const [id, e] of frames.current) if (e.ready) e.handle?.post({ type: "cameraGlide", glide: glideOf.current.get(id) ?? null });
  }, [glideSig]);

  // ---- let other panels (size / margin controls) talk to the clip being shown
  useEffect(() => {
    const id = current?.id;
    useStore.getState().setFrameCommand(id ? (msg) => frames.current.get(id)?.handle?.post(msg) : null);
    return () => useStore.getState().setFrameCommand(null);
  }, [current?.id]);

  // ---- the selected components stay fully visible, everything else is dimmed
  // (the list is a dependency because a new group only exists in the clip once it has rebuilt)
  useEffect(() => {
    for (const [id, e] of frames.current) if (e.ready) e.handle?.post({ type: "focus", ids: id === selClip ? selIds : [] });
    if (selIds.length === 0) setFocusRects([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selSig, selClip, sig, shownList]);

  // ---- click a component in the viewer to select it (Ctrl+click adds or removes), drag to move the selection
  const stagePoint = (e: React.PointerEvent | React.MouseEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  };
  /** Asks the clip which component is at a point. Calls `done` once (with null after 800 ms). */
  const pickAt = (handle: ClipFrameHandle, x: number, y: number, done: (id: string | null) => void): (() => void) => {
    const reqId = Math.random().toString(36).slice(2);
    let over = false;
    const end = (id: string | null) => {
      if (over) return;
      over = true;
      off();
      clearTimeout(timer);
      done(id);
    };
    const off = handle.on((m) => {
      if (m.type === "picked" && m.reqId === reqId) end((m.id as string | null) ?? null);
    });
    const timer = setTimeout(() => end(null), 800);
    handle.post({ type: "pick", x, y, reqId });
    return () => {
      over = true;
      off();
      clearTimeout(timer);
    };
  };
  /** What a picked id stands for in the list: its group when it has one. */
  const topOf = (clipId: string, id: string | null) => (id ? topLevel([id], useStore.getState().componentsByClip[clipId] ?? [])[0] ?? null : null);

  const onStageDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!current || e.button !== 0) return;
    setMenuAt(null);
    const entry = frames.current.get(current.id);
    if (!entry?.ready || !entry.handle) return;
    const { x, y } = stagePoint(e);
    const additive = e.ctrlKey || e.metaKey;
    const token = {};
    const d = { token, released: false, active: false, moved: false, items: [] as string[], base: {} as Record<string, { dx: number; dy: number; ps: number }>, sx: e.clientX, sy: e.clientY, clickTop: "", plainClick: !additive };
    drag.current = d;
    e.currentTarget.setPointerCapture(e.pointerId);
    pickAt(entry.handle, x, y, (picked) => {
      if (drag.current !== d) return;
      const st = useStore.getState();
      const top = topOf(current.id, picked);
      if (additive) {
        // Ctrl+click only changes the selection, it never drags
        if (top) {
          if (st.selectedClipId !== current.id) st.select(current.id);
          st.toggleComponent(top);
        }
        drag.current = null;
        return;
      }
      if (!top) {
        st.selectComponent(null);
        drag.current = null;
        return;
      }
      if (st.selectedClipId !== current.id) st.select(current.id);
      // Pressing on something already selected keeps the whole selection so it can be dragged together
      if (!st.selectedComponentIds.includes(top)) st.selectComponent(top);
      d.clickTop = top;
      const list = st.componentsByClip[current.id] ?? [];
      const items = useStore.getState().selectedComponentIds.filter((id) => list.find((c) => c.id === id)?.movable);
      if (d.released || items.length === 0) {
        // a quick click on one of several selected items narrows the selection to it
        if (d.released && st.selectedComponentIds.length > 1) st.selectComponent(top);
        drag.current = null;
        return;
      }
      d.items = items;
      for (const id of items) {
        const info = list.find((c) => c.id === id)!;
        // a part's offset is local to its figure, so a screen drag is divided by the figure's scale
        d.base[id] = { dx: info.dx, dy: info.dy, ps: info.parentScale || 1 };
      }
      d.active = true;
      dragLayout.current = null;
      setDragging(true);
    });
  };
  const onStageMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || !d.active || !current) return;
    const mx = e.clientX - d.sx;
    const my = e.clientY - d.sy;
    if (!d.moved && Math.hypot(mx, my) < 3) return;
    d.moved = true;
    const handle = frames.current.get(current.id)?.handle;
    for (const id of d.items) handle?.post({ type: "nudge", id, dx: Math.round(d.base[id].dx + mx / scale / d.base[id].ps), dy: Math.round(d.base[id].dy + my / scale / d.base[id].ps) });
  };
  const onStageUp = () => {
    const d = drag.current;
    if (!d) return;
    d.released = true;
    if (d.active) {
      drag.current = null;
      setDragging(false);
      if (d.moved && current && dragLayout.current) useStore.getState().setLayout(current.id, dragLayout.current);
      // a click without moving on one of several selected items narrows the selection to it
      else if (!d.moved && d.plainClick && d.clickTop && useStore.getState().selectedComponentIds.length > 1) useStore.getState().selectComponent(d.clickTop);
    }
  };
  const onStageContext = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!current) return;
    const entry = frames.current.get(current.id);
    if (!entry?.ready || !entry.handle) return;
    const { x, y } = stagePoint(e);
    const at = { x: e.clientX, y: e.clientY };
    pickAt(entry.handle, x, y, (picked) => {
      const st = useStore.getState();
      const top = topOf(current.id, picked);
      // right-clicking something outside the selection selects it first, like in Figma
      if (top && !st.selectedComponentIds.includes(top)) {
        if (st.selectedClipId !== current.id) st.select(current.id);
        st.selectComponent(top);
      }
      if (useStore.getState().selectedComponentIds.length > 0) setMenuAt(at);
    });
  };

  // ---- seek the current frame whenever time moves
  useEffect(() => {
    if (!loc || !current) return;
    const e = frames.current.get(current.id);
    if (e?.ready) e.handle?.post({ type: "seek", t: loc.local });
    applyVisibility();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playhead, loc?.index]);

  useEffect(() => {
    setCamRect(null);
    setCamLook(null);
  }, [loc?.index]);

  // ---- props / duration edits go in without reloading
  const propsSig = clips.map((c) => `${c.id}:${c.durationSec}:${JSON.stringify(c.props)}`).join("|");
  useEffect(() => {
    for (const [id, e] of frames.current) {
      const c = clips.find((x) => x.id === id);
      if (!c || !e.ready) continue;
      if (c.props) e.handle?.post({ type: "props", props: c.props });
      e.handle?.post({ type: "duration", duration: c.durationSec });
      if (loc && clips[loc.index]?.id === id) e.handle?.post({ type: "seek", t: loc.local });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propsSig]);

  // ---- playback clock
  useEffect(() => {
    if (!playing) return;
    const st = useStore.getState();
    if (st.playhead >= totalDuration(st.project!.clips) - 0.01) st.setPlayhead(0);
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const s = useStore.getState();
      const end = totalDuration(s.project!.clips);
      const next = s.playhead + (now - last) / 1000;
      last = now;
      if (next >= end) {
        s.setPlayhead(end);
        s.setPlaying(false);
        return;
      }
      s.setPlayhead(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  // ---- camera video follows the timeline (time-locked; audio keeps going when the slot is hidden)
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (!run || !project.cameraEnabled) {
      v.pause();
      return;
    }
    if (!playing || Math.abs(v.currentTime - wantedTime) > 0.3) v.currentTime = wantedTime;
    if (playing && v.paused && v.readyState >= 2) void v.play().catch(() => undefined);
    if (!playing) v.pause();
  }, [playhead, playing, run, wantedTime, videoSrc, project.cameraEnabled]);

  const showCam = project.cameraEnabled && !!run && !!current && current.cameraOn && !!camRect;
  // the frame is the camera slot's own look (style template + the user's overrides), not a second copy of it
  const look = camLook ?? { radius: style?.camera?.radius ?? style?.global.radius.xl ?? 12, borderWidth: style?.camera?.borderWidth ?? style?.global.stroke?.normal ?? 4, borderColor: style?.camera?.borderColor ?? style?.global.palette.accent ?? "#FCA702", opacity: 1 };
  // the picture inside the border, framed like the export does it (see `cropBox`)
  const border = look.borderWidth > 0 ? Math.max(1, look.borderWidth * scale) : 0;
  const innerW = Math.max(0, (camRect?.w ?? 0) * scale - 2 * border);
  const innerH = Math.max(0, (camRect?.h ?? 0) * scale - 2 * border);
  const crop = run ? cropBox(innerW, innerH, vidSize.w, vidSize.h, run.take) : { left: 0, top: 0, width: innerW, height: innerH };
  const busy = current && ["queued", "running", "validating", "retrying"].includes(current.status);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-panel">
      <div ref={hostRef} className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
        <div className="relative overflow-hidden rounded-lg border border-border bg-black shadow-2xl" style={{ width: W * scale, height: H * scale }}>
          <div ref={stageRef} style={{ width: W, height: H, transform: `scale(${scale})`, transformOrigin: "0 0", position: "absolute", left: 0, top: 0 }} />
          {videoSrc && (
            <div
              className="absolute overflow-hidden"
              style={{
                left: (camRect?.x ?? 0) * scale,
                top: (camRect?.y ?? 0) * scale,
                width: (camRect?.w ?? 0) * scale,
                height: (camRect?.h ?? 0) * scale,
                boxSizing: "border-box",
                borderRadius: look.radius * scale,
                border: border > 0 ? `${border}px solid ${look.borderColor}` : "none",
                opacity: look.opacity,
                visibility: showCam ? "visible" : "hidden",
                pointerEvents: "none",
              }}
            >
              <video
                ref={videoRef}
                src={videoSrc}
                playsInline
                preload="auto"
                className="absolute max-w-none"
                style={{ left: crop.left, top: crop.top, width: crop.width, height: crop.height }}
                onLoadedMetadata={(e) => {
                  const v = e.currentTarget;
                  setVidSize({ w: v.videoWidth, h: v.videoHeight });
                  v.currentTime = latest.current.wantedTime;
                  if (latest.current.playing && latest.current.run) void v.play().catch(() => undefined);
                }}
              />
            </div>
          )}
          {current && current.current >= 0 && !busy && (
            <div
              className="absolute inset-0 z-10"
              style={{ cursor: dragging ? "grabbing" : "default", touchAction: "none" }}
              onPointerDown={onStageDown}
              onPointerMove={onStageMove}
              onPointerUp={onStageUp}
              onPointerCancel={onStageUp}
              onContextMenu={onStageContext}
            >
              {selClip === current.id &&
                focusRects.map((r, i) => (
                  <div
                    key={i}
                    className="pointer-events-none absolute rounded-sm border-2 border-primary"
                    style={{ left: r.x * scale - 2, top: r.y * scale - 2, width: r.w * scale + 4, height: r.h * scale + 4, boxShadow: "0 0 0 1px rgba(0,0,0,.5)" }}
                  />
                ))}
            </div>
          )}
          {(!current || current.current < 0 || busy) && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background/85 px-8 text-center">
              {!current ? (
                <>
                  <div className="font-heading text-lg font-semibold">{t("player.noClips")}</div>
                  <div className="max-w-sm text-xs text-muted-foreground">{t("player.noClipsHint")}</div>
                </>
              ) : current.status === "failed" ? (
                <>
                  <TriangleAlert className="size-6 text-destructive" />
                  <div className="font-heading text-sm font-semibold">{t("player.failed")}</div>
                  <div className="max-w-md text-xs text-muted-foreground">{current.error}</div>
                </>
              ) : (
                <>
                  <Loader2 className="size-6 animate-spin text-primary" />
                  <div className="font-heading text-sm font-semibold">{current.name}</div>
                  <div className="text-xs text-muted-foreground">{t(`status.${current.status}`)}…</div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {current && <SelectionMenu clip={current} at={menuAt} onClose={() => setMenuAt(null)} />}

      <div className="flex items-center gap-3 border-t border-border bg-background px-3 py-2">
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon-sm" title={t("player.start")} onClick={() => setPlayhead(0)}>
            <SkipBack />
          </Button>
          <Button size="icon-sm" title={t("player.playPause")} onClick={() => setPlaying(!playing)} disabled={total === 0}>
            {playing ? <Pause /> : <Play />}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            title={t("player.stop")}
            onClick={() => {
              setPlaying(false);
              setPlayhead(0);
            }}
          >
            <Square />
          </Button>
        </div>
        <div className="w-28 shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
          {formatTime(playhead)} / {formatTime(total)}
        </div>
        <input
          type="range"
          className="h-1 min-w-0 flex-1"
          min={0}
          max={Math.max(total, 0.01)}
          step={0.01}
          value={Math.min(playhead, total)}
          onChange={(e) => setPlayhead(Number(e.target.value))}
          disabled={total === 0}
        />
        <div className="shrink-0 text-[11px] text-subtle">
          {t(CANVAS_LABEL[project.aspect]).split(" (")[0]} · {W}×{H} · {t("player.fps", { fps: project.fps })}
        </div>
      </div>
    </div>
  );
}
