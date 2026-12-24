import { Camera, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toColorInput } from "@/components/PropsEditor";
import { Block } from "@/components/ui/block";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { useT } from "@/i18n";
import {
  ASPECT_OF_FORMAT,
  CAMERA_FORMATS,
  FORMAT_OF_ASPECT,
  PROPORTION_PRESETS,
  formatProportion,
  parseProportion,
  resolveCamera,
  slotRule,
  templateCamera,
  type CameraField,
} from "@/lib/cameraStyle";
import { useStore } from "@/lib/store";
import { CANVAS, type CameraFormat, type CameraFormatSettings, type StyleTemplate } from "@/lib/types";
import { cn } from "@/lib/utils";

const PREVIEW = { w: 480, h: 300 };
const MIN_SIDE = 40;
const GAP = 40;

/** A small "back to the style template" button next to a setting. Only active when the setting was changed. */
function ResetButton({ changed, label, onClick }: { changed: boolean; label: string; onClick: () => void }) {
  return (
    <Button type="button" variant="ghost" size="icon-sm" disabled={!changed} title={label} aria-label={label} onClick={onClick} className={cn(!changed && "invisible")}>
      <RotateCcw />
    </Button>
  );
}

function Row({ label, children, reset }: { label: string; children: React.ReactNode; reset: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[132px_1fr_28px] items-center gap-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="min-w-0">{children}</div>
      {reset}
    </div>
  );
}

/** A number box that accepts what is typed while it is in range and clamps when it is left. */
function NumberBox({ value, min, max, unit, onCommit }: { value: number; min: number; max: number; unit: string; onCommit: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = (raw: string) => {
    const n = Number(raw);
    if (raw.trim() === "" || !Number.isFinite(n)) return setText(String(value));
    const v = Math.min(max, Math.max(min, Math.round(n)));
    setText(String(v));
    if (v !== value) onCommit(v);
  };
  return (
    <div className="flex items-center gap-1.5">
      <Input
        type="number"
        min={min}
        max={max}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value.trim() !== "" && Number.isFinite(n) && n >= min && n <= max && Math.round(n) !== value) onCommit(Math.round(n));
        }}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && commit((e.target as HTMLInputElement).value)}
        className="h-8 w-24 rounded-lg px-2.5 text-right text-xs tabular-nums"
      />
      <span className="text-[11px] text-subtle">{unit}</span>
    </div>
  );
}

/** The canvas of one format with the camera frame on it: drag its right or bottom edge to change the width or the height. */
function Canvas({ format, cur, bg, onSize }: { format: CameraFormat; cur: CameraFormatSettings; bg: string; onSize: (w: number, h: number) => void }) {
  const canvas = CANVAS[ASPECT_OF_FORMAT[format]];
  const scale = Math.min(PREVIEW.w / canvas.w, PREVIEW.h / canvas.h);
  const frame = useRef<HTMLDivElement>(null);
  const left = Math.min(GAP, Math.max(0, canvas.w - cur.width));
  const top = Math.min(GAP, Math.max(0, canvas.h - cur.height));
  const latest = useRef({ cur, left, top, scale, canvas });
  latest.current = { cur, left, top, scale, canvas };

  /** `axis`: which edge is dragged. The corner keeps the proportion the frame had when the drag began. */
  const drag = (axis: "x" | "y" | "xy") => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const start = latest.current;
    const ratio = start.cur.width / start.cur.height;
    const move = (ev: PointerEvent) => {
      const r = frame.current!.parentElement!.getBoundingClientRect();
      const px = (ev.clientX - r.left) / start.scale - start.left;
      const py = (ev.clientY - r.top) / start.scale - start.top;
      const clampW = (v: number) => Math.min(start.canvas.w, Math.max(MIN_SIDE, Math.round(v)));
      const clampH = (v: number) => Math.min(start.canvas.h, Math.max(MIN_SIDE, Math.round(v)));
      if (axis === "x") onSize(clampW(px), start.cur.height);
      else if (axis === "y") onSize(start.cur.width, clampH(py));
      else {
        // as large as the pointer asks on either side, within the canvas and the minimum
        const w = Math.min(start.canvas.w, start.canvas.h * ratio, Math.max(MIN_SIDE, MIN_SIDE * ratio, px, py * ratio));
        onSize(Math.round(w), Math.round(w / ratio));
      }
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const border = cur.borderWidth > 0 ? Math.max(1, cur.borderWidth * scale) : 0;
  const handle = "absolute z-10 flex items-center justify-center";
  return (
    <div className="flex justify-center">
      <div className="relative overflow-hidden rounded-md border border-border" style={{ width: canvas.w * scale, height: canvas.h * scale, background: bg, touchAction: "none" }}>
        {/* the safe area every clip keeps its content in */}
        <div className="pointer-events-none absolute border border-dashed border-white/10" style={{ inset: 60 * scale }} />
        <div
          ref={frame}
          className="absolute flex items-center justify-center text-white/40"
          style={{
            left: left * scale,
            top: top * scale,
            width: cur.width * scale,
            height: cur.height * scale,
            boxSizing: "border-box",
            border: border ? `${border}px solid ${cur.borderColor}` : "none",
            borderRadius: cur.radius * scale,
            background: "rgba(255,255,255,.06)",
          }}
        >
          <div className="pointer-events-none flex flex-col items-center gap-0.5 overflow-hidden">
            <Camera className="size-4" />
            <span className="font-mono text-[10px] tabular-nums">
              {cur.width}×{cur.height}
            </span>
          </div>
          <div onPointerDown={drag("x")} className={cn(handle, "-right-1.5 top-2 bottom-2 w-3 cursor-ew-resize")} style={{ touchAction: "none" }}>
            <span className="h-8 max-h-full w-1 rounded-full bg-primary" />
          </div>
          <div onPointerDown={drag("y")} className={cn(handle, "-bottom-1.5 left-2 right-2 h-3 cursor-ns-resize")} style={{ touchAction: "none" }}>
            <span className="h-1 w-8 max-w-full rounded-full bg-primary" />
          </div>
          <div onPointerDown={drag("xy")} className={cn(handle, "-bottom-1.5 -right-1.5 size-3.5 cursor-nwse-resize")} style={{ touchAction: "none" }}>
            <span className="size-2.5 rounded-sm bg-primary ring-2 ring-black/40" />
          </div>
        </div>
      </div>
    </div>
  );
}

function Panel({ format, style }: { format: CameraFormat; style: StyleTemplate }) {
  const t = useT();
  const overrides = useStore((s) => s.cameraOverrides);
  const { setCameraOverride, resetCameraOverride } = useStore.getState();
  const canvas = CANVAS[ASPECT_OF_FORMAT[format]];
  const tpl = templateCamera(style, format);
  const cur = resolveCamera(style, overrides, format);
  const own = overrides[format] ?? {};
  const changed = (f: CameraField) => own[f] !== undefined && own[f] !== tpl[f];
  const anyChanged = (["radius", "borderColor", "borderWidth", "width", "height"] as CameraField[]).some(changed);
  const sizeChanged = changed("width") || changed("height");
  // a value equal to the template's is no change: it is not kept (so the template can still move it later)
  const set = (patch: Partial<Record<CameraField, number | string>>) =>
    setCameraOverride(format, Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v === tpl[k as CameraField] ? undefined : v])));
  const rule = slotRule(cur, ASPECT_OF_FORMAT[format]);
  const ratio = cur.width / cur.height;
  const preset = PROPORTION_PRESETS.find((p) => Math.abs((parseProportion(p) ?? 0) - ratio) < 0.01);

  const applyProportion = (p: string) => {
    const r = parseProportion(p)!;
    let w = cur.width;
    let h = Math.round(w / r);
    if (h > canvas.h) {
      h = canvas.h;
      w = Math.round(h * r);
    }
    if (w > canvas.w) {
      w = canvas.w;
      h = Math.round(w / r);
    }
    set({ width: Math.max(MIN_SIDE, w), height: Math.max(MIN_SIDE, h) });
  };
  const resetLabel = (value: string | number) => t("camset.reset", { value });

  return (
    <div className="flex flex-col gap-4">
      <Canvas format={format} cur={cur} bg={style.global.palette.background ?? "#131313"} onSize={(w, h) => set({ width: w, height: h })} />
      <p className="text-center text-[11px] text-subtle">
        {t("camset.canvas", { w: canvas.w, h: canvas.h })} · {t("camset.dragHint")}
      </p>

      <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
        <div className="flex flex-col gap-2.5">
          <h4 className="text-[10px] font-semibold uppercase tracking-wider text-subtle">{t("camset.size")}</h4>
          <Row label={t("camset.width")} reset={<ResetButton changed={changed("width")} label={resetLabel(`${tpl.width} px`)} onClick={() => resetCameraOverride(format, ["width"])} />}>
            <NumberBox value={cur.width} min={MIN_SIDE} max={canvas.w} unit="px" onCommit={(v) => set({ width: v })} />
          </Row>
          <Row label={t("camset.height")} reset={<ResetButton changed={changed("height")} label={resetLabel(`${tpl.height} px`)} onClick={() => resetCameraOverride(format, ["height"])} />}>
            <NumberBox value={cur.height} min={MIN_SIDE} max={canvas.h} unit="px" onCommit={(v) => set({ height: v })} />
          </Row>
          <Row label={t("camset.proportion")} reset={<ResetButton changed={sizeChanged} label={resetLabel(`${tpl.width}×${tpl.height}`)} onClick={() => resetCameraOverride(format, ["width", "height"])} />}>
            <div className="flex flex-wrap items-center gap-1">
              {PROPORTION_PRESETS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => applyProportion(p)}
                  className={cn("h-7 rounded-lg border px-2 text-[11px] font-medium tabular-nums transition-colors", p === preset ? "border-primary bg-primary/15 text-foreground" : "border-input text-subtle hover:border-white/30 hover:text-foreground")}
                >
                  {p}
                </button>
              ))}
              {!preset && (
                <span className="px-1 text-[11px] text-muted-foreground">
                  {t("camset.custom")} · {formatProportion(cur.width, cur.height)}
                </span>
              )}
            </div>
          </Row>
        </div>

        <div className="flex flex-col gap-2.5">
          <h4 className="text-[10px] font-semibold uppercase tracking-wider text-subtle">{t("camset.look")}</h4>
          <Row label={t("camset.radius")} reset={<ResetButton changed={changed("radius")} label={resetLabel(`${tpl.radius} px`)} onClick={() => resetCameraOverride(format, ["radius"])} />}>
            <NumberBox value={cur.radius} min={0} max={400} unit="px" onCommit={(v) => set({ radius: v })} />
          </Row>
          <Row label={t("camset.borderWidth")} reset={<ResetButton changed={changed("borderWidth")} label={resetLabel(`${tpl.borderWidth} px`)} onClick={() => resetCameraOverride(format, ["borderWidth"])} />}>
            <NumberBox value={cur.borderWidth} min={0} max={40} unit="px" onCommit={(v) => set({ borderWidth: v })} />
          </Row>
          <Row label={t("camset.borderColor")} reset={<ResetButton changed={changed("borderColor")} label={resetLabel(tpl.borderColor)} onClick={() => resetCameraOverride(format, ["borderColor"])} />}>
            <ColorBox value={cur.borderColor} onCommit={(v) => set({ borderColor: v })} />
          </Row>
        </div>
      </div>

      <div className="flex items-start justify-between gap-3 border-t border-border pt-3">
        <p className="text-[11px] leading-snug text-subtle">{t("camset.ai", { min: rule.minWidth, max: rule.maxWidth, proportion: formatProportion(cur.width, cur.height) })}</p>
        <Button variant="outline" size="sm" disabled={!anyChanged} onClick={() => resetCameraOverride(format)}>
          <RotateCcw /> {t("camset.resetAll")}
        </Button>
      </div>
    </div>
  );
}

function ColorBox({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <div className="flex items-center gap-1.5">
      <input type="color" value={toColorInput(value)} onChange={(e) => onCommit(e.target.value)} className="h-8 w-9 shrink-0 cursor-pointer rounded-md border border-input bg-panel p-0.5" />
      <Input
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (/^#[0-9a-f]{6}$/i.test(e.target.value.trim())) onCommit(e.target.value.trim());
        }}
        onBlur={() => setText(value)}
        className="h-8 w-28 rounded-lg px-2.5 font-mono text-xs"
      />
    </div>
  );
}

/** Settings > Camera: the look and size of the camera slot for each video format. */
export function CameraSettings() {
  const t = useT();
  const styles = useStore((s) => s.styles);
  const project = useStore((s) => s.project);
  const overrides = useStore((s) => s.cameraOverrides);
  const style = styles.find((s) => s.id === project?.styleId) ?? styles[0];
  const [format, setFormat] = useState<CameraFormat>(project ? FORMAT_OF_ASPECT[project.aspect] : "16_9");

  if (!style) return <p className="text-xs text-subtle">{t("camset.noStyle")}</p>;
  return (
    <Block title={t("settings.tabCamera")} desc={t("camset.intro", { style: style.name })}>
      <div className="mb-4 flex items-center gap-1 border-b border-border" role="tablist">
        {CAMERA_FORMATS.map((f) => (
          <button
            key={f}
            role="tab"
            aria-selected={format === f}
            onClick={() => setFormat(f)}
            className={cn("relative flex h-9 items-center gap-1.5 px-3 text-xs font-medium transition-colors", format === f ? "text-foreground" : "text-subtle hover:text-foreground")}
          >
            {t(`camset.fmt${f}` as "camset.fmt16_9")}
            {overrides[f] && <span className="size-1.5 rounded-full bg-primary" />}
            {format === f && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-primary" />}
          </button>
        ))}
      </div>
      <Panel key={format} format={format} style={style} />
    </Block>
  );
}
