import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { toColorInput } from "@/components/PropsEditor";
import { Input, Switch, Textarea } from "@/components/ui/form";
import { useT } from "@/i18n";
import { readStyle } from "@/lib/style";
import { useStore } from "@/lib/store";
import type { Clip, ComponentInfo, StyleKey, StyleOverride } from "@/lib/types";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 border-t border-border/60 pt-2 first:border-t-0 first:pt-0">
      <h4 className="text-[10px] font-semibold uppercase tracking-wider text-subtle">{title}</h4>
      {children}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[96px_1fr] items-center gap-2" title={hint}>
      <div className="text-[11px] leading-tight text-subtle">{label}</div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

const small = "h-7 rounded-md border border-input bg-panel px-2 text-xs";

/** A color swatch plus hex field. Empty = the clip's own color. */
function ColorField({ value, onChange, title }: { value: string | undefined; onChange: (v: string | undefined) => void; title: string }) {
  const t = useT();
  const { commit } = useStore.getState();
  return (
    <div className="flex items-center gap-1.5">
      <input type="color" aria-label={title} value={toColorInput(value ?? "#ffffff")} onFocus={commit} onChange={(e) => onChange(e.target.value)} className={value ? "" : "opacity-40"} />
      <Input value={value ?? ""} placeholder={t("comp.auto")} onFocus={commit} onChange={(e) => onChange(e.target.value.trim() || undefined)} className={`${small} font-mono`} />
      {value && (
        <button type="button" title={t("comp.useDefault")} onClick={() => onChange(undefined)} className="text-subtle hover:text-foreground">
          <X className="size-3" />
        </button>
      )}
    </div>
  );
}

function NumField({ value, onChange, min, max, step = 1, unit, placeholder }: { value: number | undefined; onChange: (v: number | undefined) => void; min: number; max: number; step?: number; unit?: string; placeholder?: string }) {
  const t = useT();
  const { commit } = useStore.getState();
  return (
    <div className="flex items-center gap-1.5">
      <Input
        type="number"
        min={min}
        max={max}
        step={step}
        value={value ?? ""}
        placeholder={placeholder ?? t("comp.auto")}
        onFocus={commit}
        onChange={(e) => {
          const n = e.target.value === "" ? undefined : Number(e.target.value);
          onChange(n === undefined || !Number.isFinite(n) ? undefined : Math.min(max, Math.max(min, n)));
        }}
        className={`${small} text-right tabular-nums`}
      />
      {unit && <span className="w-5 text-[11px] text-subtle">{unit}</span>}
    </div>
  );
}

/** The content of a text component. Keeps what is typed locally so clearing the box does not jump back to the original. */
function TextField({ stored, content, onChange }: { stored: string | undefined; content: string; onChange: (v: string) => void }) {
  const t = useT();
  const { commit } = useStore.getState();
  const shown = stored === undefined ? content : stored === " " ? "" : stored;
  const [txt, setTxt] = useState(shown);
  useEffect(() => setTxt(shown), [shown]);
  return (
    <div className="flex flex-col gap-1">
      <Textarea
        rows={3}
        value={txt}
        onFocus={commit}
        onChange={(e) => {
          setTxt(e.target.value);
          // an empty override would mean "back to the original", so an empty box is stored as a blank
          onChange(e.target.value === "" ? " " : e.target.value);
        }}
        className="min-h-14 px-2.5 py-2 text-xs"
      />
      <p className="text-[10px] leading-snug text-subtle">{t("comp.textHint")}</p>
    </div>
  );
}

const WEIGHTS = [300, 400, 500, 600, 700, 800, 900];

/**
 * The properties of one component, Figma style: only the fields the component supports (`caps`) are shown.
 * They are saved in the clip's `_style` prop, so they survive reloads and show in the export.
 * `size` and `margin` are the size multiplier and edge margin controls (they live in the layout, not in `_style`).
 */
export function ComponentProps({ clip, item, size, margin }: { clip: Clip; item: ComponentInfo; size: React.ReactNode; margin: React.ReactNode }) {
  const t = useT();
  const { setStyle, resetStyle } = useStore.getState();
  const caps = new Set<StyleKey>(item.caps ?? []);
  const has = (k: StyleKey) => caps.has(k);
  const s: StyleOverride = readStyle(clip.props)[item.id] ?? {};
  const set = (patch: StyleOverride) => setStyle(clip.id, item.id, patch, { commit: false });
  const hasText = has("text");
  const hasFont = has("animate") || has("fontSize") || has("weight") || has("align") || has("color");
  const hasBox = has("bg") || has("borderColor") || has("borderWidth") || has("radius");
  const base = item.rect ? { w: Math.round(item.rect.w / (item.scale || 1)), h: Math.round(item.rect.h / (item.scale || 1)) } : null;
  const isLink = item.type === "link";

  if (item.type === "group") {
    return (
      <div className="flex flex-col gap-2.5">
        <Section title={t("comp.secSize")}>{size}</Section>
        <Section title={t("comp.secSpacing")}>{margin}</Section>
        <p className="text-[10px] leading-snug text-subtle">{t("comp.groupProps")}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2.5">
      {(hasText || hasFont) && !isLink && (
        <Section title={t("comp.secText")}>
          {hasText && <TextField stored={s.text} content={item.content ?? ""} onChange={(v) => set({ text: v })} />}
          {has("color") && (
            <Field label={t("comp.textColor")}>
              <ColorField title={t("comp.textColor")} value={s.color} onChange={(v) => set({ color: v })} />
            </Field>
          )}
          {has("fontSize") && (
            <Field label={t("comp.fontSize")}>
              <NumField value={s.fontSize} min={8} max={400} unit="px" onChange={(v) => set({ fontSize: v })} />
            </Field>
          )}
          {has("weight") && (
            <Field label={t("comp.weight")}>
              <select value={s.weight ?? ""} onChange={(e) => set({ weight: e.target.value ? Number(e.target.value) : undefined })} onFocus={() => useStore.getState().commit()} className={`${small} w-full`}>
                <option value="">{t("comp.auto")}</option>
                {WEIGHTS.map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {has("align") && (
            <Field label={t("comp.align")}>
              <select value={s.align ?? ""} onChange={(e) => set({ align: (e.target.value || undefined) as StyleOverride["align"] })} onFocus={() => useStore.getState().commit()} className={`${small} w-full`}>
                <option value="">{t("comp.auto")}</option>
                <option value="left">{t("comp.alignLeft")}</option>
                <option value="center">{t("comp.alignCenter")}</option>
                <option value="right">{t("comp.alignRight")}</option>
              </select>
            </Field>
          )}
          {has("animate") && (
            <Field label={t("comp.animate")} hint={t("comp.animateHint")}>
              <div className="flex items-center gap-2">
                <Switch checked={s.animate !== false} onCheckedChange={(v) => setStyle(clip.id, item.id, { animate: v ? undefined : false })} />
                <span className="text-[10px] leading-snug text-subtle">{s.animate === false ? t("comp.animateOff") : t("comp.animateScript")}</span>
              </div>
            </Field>
          )}
        </Section>
      )}
      {isLink && has("color") && (
        <Section title={t("comp.secFill")}>
          <Field label={t("comp.linkColor")}>
            <ColorField title={t("comp.linkColor")} value={s.color} onChange={(v) => set({ color: v })} />
          </Field>
        </Section>
      )}

      {(has("w") || has("h") || item.movable) && (
        <Section title={t("comp.secSize")}>
          {has("w") && (
            <Field label={t("comp.width")}>
              <NumField value={s.w} min={1} max={4000} unit="px" placeholder={base ? String(base.w) : undefined} onChange={(v) => set({ w: v })} />
            </Field>
          )}
          {has("h") && (
            <Field label={t("comp.height")}>
              <NumField value={s.h} min={1} max={4000} unit="px" placeholder={base ? String(base.h) : undefined} onChange={(v) => set({ h: v })} />
            </Field>
          )}
          {item.movable && size}
        </Section>
      )}

      {hasBox && (
        <Section title={t("comp.secFill")}>
          {has("bg") && (
            <Field label={t("comp.bg")}>
              <ColorField title={t("comp.bg")} value={s.bg} onChange={(v) => set({ bg: v })} />
            </Field>
          )}
          {has("borderColor") && (
            <Field label={t("comp.borderColor")}>
              <ColorField title={t("comp.borderColor")} value={s.borderColor} onChange={(v) => set({ borderColor: v })} />
            </Field>
          )}
          {has("borderWidth") && (
            <Field label={t("comp.borderWidth")}>
              <NumField value={s.borderWidth} min={0} max={40} unit="px" onChange={(v) => set({ borderWidth: v })} />
            </Field>
          )}
          {has("radius") && (
            <Field label={t("comp.radius")}>
              <NumField value={s.radius} min={0} max={400} unit="px" onChange={(v) => set({ radius: v })} />
            </Field>
          )}
        </Section>
      )}

      {(has("padX") || has("padY") || (item.movable && !item.local)) && (
        <Section title={t("comp.secSpacing")}>
          {has("padX") && (
            <Field label={t("comp.padX")} hint={t("comp.paddingHint")}>
              <NumField value={s.padX} min={0} max={400} unit="px" onChange={(v) => set({ padX: v })} />
            </Field>
          )}
          {has("padY") && (
            <Field label={t("comp.padY")} hint={t("comp.paddingHint")}>
              <NumField value={s.padY} min={0} max={400} unit="px" onChange={(v) => set({ padY: v })} />
            </Field>
          )}
          {margin}
        </Section>
      )}

      {has("opacity") && (
        <Section title={t("comp.secAppearance")}>
          <Field label={t("comp.opacity")}>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={s.opacity ?? 1}
                onPointerDown={() => useStore.getState().commit()}
                onChange={(e) => set({ opacity: Number(e.target.value) >= 1 ? undefined : Number(e.target.value) })}
                className="min-w-0 flex-1"
              />
              <span className="w-9 text-right text-[11px] tabular-nums text-subtle">{Math.round((s.opacity ?? 1) * 100)}%</span>
            </div>
          </Field>
        </Section>
      )}

      {Object.keys(s).length > 0 && (
        <button className="self-start text-[11px] text-primary underline-offset-2 hover:underline" onClick={() => resetStyle(clip.id, item.id)}>
          {t("comp.resetStyle")}
        </button>
      )}
    </div>
  );
}
