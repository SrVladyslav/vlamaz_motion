import {
  ArrowLeft,
  ArrowRight,
  Camera,
  History,
  RefreshCw,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { AskBox } from "@/components/AskBox";
import { ComponentsTab } from "@/components/ComponentsTab";
import { PropsEditor } from "@/components/PropsEditor";
import {
  Badge,
  Input,
  Label,
  Segmented,
  Switch,
  Textarea,
} from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { useLang, useT } from "@/i18n";
import { useStore } from "@/lib/store";
import type { PromptMode } from "@/lib/types";
import { cn } from "@/lib/utils";

const ACTIVE = ["queued", "running", "validating", "retrying"];
const MODES = [
  "declarative",
  "auto",
  "manual",
] as const satisfies readonly PromptMode[];

function Section({
  title,
  children,
  icon,
}: {
  title: string;
  children: React.ReactNode;
  icon?: React.ReactNode;
}) {
  return (
    <section className="border-b border-border px-3 py-3">
      <h3 className="mb-2.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-subtle">
        {icon}
        {title}
      </h3>
      <div className="flex flex-col gap-2.5">{children}</div>
    </section>
  );
}

export function RightPanel() {
  const t = useT();
  const lang = useLang((s) => s.lang);
  const project = useStore((s) => s.project)!;
  const selectedId = useStore((s) => s.selectedClipId);
  const rightTab = useStore((s) => s.rightTab);
  const {
    patchClip,
    setClipDuration,
    setProps,
    revise,
    regenerate,
    rewriteScript,
    deleteClip,
    moveClip,
    restoreVersion,
    commit,
    setRightTab,
  } = useStore.getState();
  const clip = project.clips.find((c) => c.id === selectedId);

  if (!clip) {
    return (
      <aside className="flex w-[330px] shrink-0 items-center justify-center border-l border-border bg-background p-6 text-center text-xs text-subtle">
        {t("right.empty")}
      </aside>
    );
  }

  const index = project.clips.indexOf(clip);
  const busy = ACTIVE.includes(clip.status);
  const hasVersion = clip.current >= 0;
  const cameraNow = project.cameraEnabled && clip.cameraOn;
  const needsRelayout = hasVersion && clip.layoutCamera !== cameraNow;

  return (
    <aside className="flex w-[330px] shrink-0 flex-col overflow-y-auto border-l border-border bg-background">
      <div className="flex items-center gap-2 border-b border-border px-3 py-3">
        <Input
          key={clip.id}
          defaultValue={clip.name}
          onBlur={(e) =>
            e.target.value.trim() &&
            e.target.value !== clip.name &&
            patchClip(
              clip.id,
              { name: e.target.value.trim() },
              { commit: true },
            )
          }
          className="h-8 border border-transparent bg-transparent px-2.5 font-heading text-sm font-semibold hover:border-input"
        />
        <Badge
          tone={
            clip.status === "failed" ? "danger" : busy ? "primary" : "success"
          }
          className="capitalize"
        >
          {t(`status.${clip.status}`)}
        </Badge>
      </div>

      {clip.status === "failed" && clip.error && (
        <div className="m-3 flex gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 break-words">{clip.error}</div>
        </div>
      )}

      <div className="flex border-b border-border">
        {(["general", "components"] as const).map((tb) => (
          <button
            key={tb}
            onClick={() => setRightTab(tb)}
            className={cn(
              "flex-1 border-b-2 px-3 py-2 text-xs font-medium transition-colors",
              rightTab === tb
                ? "border-primary text-foreground"
                : "border-transparent text-subtle hover:text-foreground",
            )}
          >
            {tb === "general"
              ? t("right.tabGeneral")
              : t("right.tabComponents")}
          </button>
        ))}
      </div>

      {rightTab === "components" ? (
        <ComponentsTab clip={clip} />
      ) : (
        <>
          <Section title={t("right.timing")}>
            <div className="grid grid-cols-[1fr_auto] items-end gap-2">
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <Label>{t("right.duration")}</Label>
                  <InfoTip label={t("common.info")}>
                    {t("right.durationHint")}
                  </InfoTip>
                </div>
                <Input
                  type="number"
                  min={1}
                  max={600}
                  step={0.1}
                  value={clip.durationSec}
                  onFocus={commit}
                  onChange={(e) =>
                    setClipDuration(clip.id, Number(e.target.value) || 1)
                  }
                />
              </div>
              {clip.autoDuration && (
                <Badge tone="cyan">{t("right.autoBadge")}</Badge>
              )}
            </div>
            {project.cameraEnabled && (
              <div className="flex items-center justify-between pt-1">
                <div className="flex items-center gap-2 text-[13px]">
                  <Camera className="size-4 text-muted-foreground" />{" "}
                  {t("right.showCamera")}
                </div>
                <Switch
                  checked={clip.cameraOn}
                  onCheckedChange={(v) =>
                    patchClip(clip.id, { cameraOn: v }, { commit: true })
                  }
                />
              </div>
            )}
            {needsRelayout && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() =>
                  revise(
                    clip.id,
                    cameraNow
                      ? "The camera slot is now ON for this clip. Re-lay out the animation around the camera slot and add camera keyframes."
                      : "The camera is now OFF for this clip. Remove the camera slot and re-lay out the animation to use the whole canvas.",
                  )
                }
              >
                <RefreshCw />{" "}
                {cameraNow ? t("right.relayoutOn") : t("right.relayoutOff")}
              </Button>
            )}
          </Section>

          <Section title={t("right.prompt")}>
            <Segmented
              value={clip.promptMode}
              onChange={(v: PromptMode) =>
                patchClip(clip.id, { promptMode: v }, { commit: true })
              }
              options={MODES.map((m) => ({ value: m, label: t(`mode.${m}`) }))}
            />
            <p className="text-[11px] leading-snug text-subtle">
              {clip.promptMode === "declarative"
                ? t("right.hintDeclarative")
                : clip.promptMode === "auto"
                  ? t("right.hintAuto")
                  : t("right.hintManual")}
            </p>
            <Textarea
              rows={4}
              dictation
              value={clip.prompt}
              onFocus={commit}
              onChange={(e) => patchClip(clip.id, { prompt: e.target.value })}
            />
            {clip.promptMode === "declarative" && (
              <>
                <Label>{t("plan.animationScript")}</Label>
                <Textarea
                  rows={6}
                  value={clip.idea ?? ""}
                  placeholder={t("right.scriptPlaceholder")}
                  onFocus={commit}
                  onChange={(e) => patchClip(clip.id, { idea: e.target.value })}
                  className="font-mono text-[11px]"
                />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || !clip.prompt.trim()}
                  onClick={() => rewriteScript(clip.id)}
                >
                  <RefreshCw /> {t("right.rewrite")}
                </Button>
              </>
            )}
            <Button
              variant="outline"
              size="sm"
              disabled={busy || !(clip.prompt.trim() || clip.idea?.trim())}
              onClick={() => regenerate(clip.id)}
            >
              <RefreshCw />{" "}
              {clip.promptMode === "declarative"
                ? t("right.regenScript")
                : t("right.regenScratch")}
            </Button>
          </Section>

          <section className="border-b border-border px-3 py-3">
            <AskBox clip={clip} />
          </section>

          {hasVersion && clip.props && (
            <Section title={t("right.properties")}>
              <PropsEditor
                value={clip.props}
                onChange={(p) => setProps(clip.id, p)}
              />
            </Section>
          )}

          {clip.versions.length > 0 && (
            <Section
              title={t("right.history", { count: clip.versions.length })}
              icon={<History className="size-3" />}
            >
              <div className="flex flex-col gap-1">
                {clip.versions
                  .map((v, i) => ({ v, i }))
                  .reverse()
                  .map(({ v, i }) => (
                    <button
                      key={v.id}
                      onClick={() => void restoreVersion(clip.id, i)}
                      disabled={busy || i === clip.current}
                      className="flex items-center justify-between gap-2 rounded-xl border border-border px-2.5 py-2.5 text-left text-xs transition-colors hover:bg-white/5 disabled:opacity-100 data-[current=true]:border-primary/50"
                      data-current={i === clip.current}
                    >
                      <span className="min-w-0 flex-1 truncate">{v.note}</span>
                      <span className="shrink-0 text-[10px] text-subtle">
                        {i === clip.current
                          ? t("right.current")
                          : new Date(v.createdAt).toLocaleTimeString(lang)}
                      </span>
                    </button>
                  ))}
              </div>
            </Section>
          )}

          <Section title={t("right.clip")}>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={index === 0}
                onClick={() => moveClip(clip.id, -1)}
              >
                <ArrowLeft /> {t("right.earlier")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={index === project.clips.length - 1}
                onClick={() => moveClip(clip.id, 1)}
              >
                {t("right.later")} <ArrowRight />
              </Button>
              <Button
                variant="destructive"
                size="sm"
                className="ml-auto"
                onClick={() => deleteClip(clip.id)}
              >
                <Trash2 /> {t("right.delete")}
              </Button>
            </div>
          </Section>
        </>
      )}
    </aside>
  );
}
