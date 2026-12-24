import { Send, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/form";
import { InfoTip } from "@/components/ui/info-tip";
import { useT } from "@/i18n";
import { useStore } from "@/lib/store";
import type { Clip, ComponentInfo } from "@/lib/types";

const ACTIVE = ["queued", "running", "validating", "retrying"];

/**
 * "Ask the AI to change it": for the whole clip, or for the selected `targets` (one component, a
 * group, or several components).
 */
export function AskBox({ clip, targets = [], onClear }: { clip: Clip; targets?: ComponentInfo[]; onClear?: () => void }) {
  const t = useT();
  const revise = useStore((s) => s.revise);
  const [request, setRequest] = useState("");
  const busy = ACTIVE.includes(clip.status);
  const hasVersion = clip.current >= 0;
  const group = targets.length === 1 && targets[0].type === "group" ? targets[0] : null;
  const single = targets.length === 1 && !group;
  const kind = targets.length === 0 ? "clip" : group ? "group" : single ? "component" : "components";
  const label = kind === "clip" ? t("ask.wholeClip") : group ? t("ask.group", { name: group.name }) : single ? t("ask.component", { name: targets[0].name }) : t("ask.components", { n: targets.length });

  const send = () => {
    if (!request.trim() || busy || !hasVersion) return;
    revise(clip.id, request.trim(), targets.length ? targets.map((c) => c.id) : null);
    setRequest("");
  };

  const note = kind === "clip" ? t("ask.noteClip") : kind === "group" ? t("ask.noteGroup") : kind === "component" ? t("ask.noteComponent") : t("ask.noteComponents");

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-subtle">{t("right.ask")}</h3>
        <InfoTip label={t("ask.info")}>
          {note} {t("ask.send")}
        </InfoTip>
      </div>
      <div className="flex items-center gap-1.5 text-[11px]">
        <span className="text-subtle">{t("ask.appliesTo")}</span>
        <span className="inline-flex items-center gap-1 rounded-pill border border-primary/40 bg-primary/10 px-2 py-0.5 text-primary">
          {label}
          {targets.length > 0 && onClear && (
            <button title={t("ask.backToClip")} onClick={onClear} className="hover:text-foreground">
              <X className="size-3" />
            </button>
          )}
        </span>
      </div>
      <Textarea
        rows={3}
        dictation
        value={request}
        onChange={(e) => setRequest(e.target.value)}
        onKeyDown={(e) => (e.ctrlKey || e.metaKey) && e.key === "Enter" && send()}
        placeholder={
          !hasVersion
            ? t("ask.generateFirst")
            : kind === "clip"
              ? t("ask.phClip")
              : kind === "group"
                ? t("ask.phGroup")
                : t("ask.phComponent")
        }
        disabled={!hasVersion}
      />
      <Button onClick={send} disabled={!request.trim() || busy || !hasVersion}>
        <Send /> {kind === "clip" ? t("ask.btnClip") : kind === "group" ? t("ask.btnGroup") : kind === "component" ? t("ask.btnComponent") : t("ask.btnComponents")}
      </Button>
    </div>
  );
}
