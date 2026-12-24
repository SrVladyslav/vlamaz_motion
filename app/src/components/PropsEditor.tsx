import { Plus, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Switch, Textarea } from "@/components/ui/form";
import { useT } from "@/i18n";

type Json = unknown;
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

export const isColor = (key: string, v: Json): v is string => typeof v === "string" && (HEX.test(v) || (/colou?r|fill|stroke/i.test(key) && /^(#|rgb|hsl)/i.test(v)));

/** "#abc" -> "#aabbcc", "#aabbccdd" -> "#aabbcc" (the native color input only takes 6 digits). */
export function toColorInput(v: string): string {
  if (/^#[0-9a-f]{3}$/i.test(v)) return "#" + [...v.slice(1)].map((c) => c + c).join("");
  if (/^#[0-9a-f]{8}$/i.test(v)) return v.slice(0, 7);
  return /^#[0-9a-f]{6}$/i.test(v) ? v : "#ffffff";
}

const label = (k: string) => k.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]/g, " ");

function Row({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[88px_1fr] items-start gap-2">
      <div className="truncate pt-1.5 text-[11px] capitalize text-subtle" title={name}>
        {label(name)}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function JsonField({ value, onChange }: { value: Json; onChange: (v: Json) => void }) {
  const [text, setText] = useState(() => JSON.stringify(value));
  const [bad, setBad] = useState(false);
  return (
    <Textarea
      className={`min-h-14 font-mono text-[11px] ${bad ? "border-destructive/60" : ""}`}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        try {
          onChange(JSON.parse(e.target.value));
          setBad(false);
        } catch {
          setBad(true);
        }
      }}
    />
  );
}

function Node({ name, value, onChange }: { name: string; value: Json; onChange: (v: Json) => void }) {
  const t = useT();
  if (isColor(name, value)) {
    return (
      <Row name={name}>
        <div className="flex items-center gap-2">
          <input type="color" value={toColorInput(value)} onChange={(e) => onChange(e.target.value)} />
          <Input value={value} onChange={(e) => onChange(e.target.value)} className="font-mono text-xs" />
        </div>
      </Row>
    );
  }
  if (typeof value === "string") {
    const long = value.length > 48 || value.includes("\n");
    return (
      <Row name={name}>{long ? <Textarea rows={3} value={value} onChange={(e) => onChange(e.target.value)} /> : <Input value={value} onChange={(e) => onChange(e.target.value)} />}</Row>
    );
  }
  if (typeof value === "number") {
    return (
      <Row name={name}>
        <Input type="number" value={value} step="any" onChange={(e) => onChange(e.target.value === "" ? 0 : Number(e.target.value))} />
      </Row>
    );
  }
  if (typeof value === "boolean") {
    return (
      <Row name={name}>
        <Switch checked={value} onCheckedChange={onChange} />
      </Row>
    );
  }
  if (Array.isArray(value)) {
    if (value.every((v) => typeof v === "string")) {
      const items = value as string[];
      return (
        <Row name={name}>
          <div className="flex flex-col gap-1.5">
            {items.map((it, i) => (
              <div key={i} className="flex gap-1">
                <Input value={it} onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))} />
                <Button variant="ghost" size="icon-sm" onClick={() => onChange(items.filter((_, j) => j !== i))} title={t("props.remove")}>
                  <X />
                </Button>
              </div>
            ))}
            <Button variant="outline" size="sm" className="self-start" onClick={() => onChange([...items, ""])}>
              <Plus /> {t("props.add")}
            </Button>
          </div>
        </Row>
      );
    }
    if (value.every((v) => typeof v === "number")) {
      return (
        <Row name={name}>
          <Input
            defaultValue={(value as number[]).join(", ")}
            onChange={(e) => {
              const nums = e.target.value.split(",").map((x) => x.trim()).filter(Boolean).map(Number).filter(Number.isFinite);
              onChange(nums);
            }}
            className="font-mono text-xs"
          />
        </Row>
      );
    }
    return (
      <Row name={name}>
        <JsonField value={value} onChange={onChange} />
      </Row>
    );
  }
  if (value && typeof value === "object") {
    const obj = value as Record<string, Json>;
    return (
      <div className="rounded-lg border border-border p-2">
        <div className="mb-2 text-[11px] font-medium capitalize text-muted-foreground">{label(name)}</div>
        <div className="flex flex-col gap-2">
          {Object.entries(obj).map(([k, v]) => (
            <Node key={k} name={k} value={v} onChange={(nv) => onChange({ ...obj, [k]: nv })} />
          ))}
        </div>
      </div>
    );
  }
  return null;
}

/** Edits a clip's `props` directly: instant, no LLM call. */
export function PropsEditor({ value, onChange }: { value: Record<string, unknown>; onChange: (v: Record<string, unknown>) => void }) {
  const t = useT();
  // Keys starting with "_" are reserved for the app (for example the drag offsets `_layout`).
  const entries = Object.entries(value).filter(([k]) => !k.startsWith("_"));
  if (entries.length === 0) return <div className="text-xs text-subtle">{t("props.none")}</div>;
  return (
    <div className="flex flex-col gap-2.5">
      {entries.map(([k, v]) => (
        <Node key={k} name={k} value={v} onChange={(nv) => onChange({ ...value, [k]: nv })} />
      ))}
    </div>
  );
}
