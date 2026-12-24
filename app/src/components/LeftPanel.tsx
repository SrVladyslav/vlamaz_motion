import { Clapperboard, FolderOpen, Sparkles } from "lucide-react";
import { useState } from "react";
import { LibraryPanel } from "@/components/LibraryPanel";
import { Button } from "@/components/ui/button";
import { Label, Segmented, Switch, Textarea } from "@/components/ui/form";
import { Select } from "@/components/ui/select";
import { useT, type TKey } from "@/i18n";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { CANVAS, type Aspect, type PromptMode } from "@/lib/types";

const MODES = [
  "declarative",
  "auto",
  "manual",
] as const satisfies readonly PromptMode[];
export const CANVAS_LABEL: Record<Aspect, TKey> = {
  "16:9": "canvas.landscape",
  "1:1": "canvas.square",
  "9:16": "canvas.vertical",
};

const wordCount = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="border-b border-border px-3 py-3">
      <h3 className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-subtle">
        {title}
      </h3>
      <div className="flex flex-col gap-2.5">{children}</div>
    </section>
  );
}

export function LeftPanel() {
  const t = useT();
  const project = useStore((s) => s.project)!;
  const styles = useStore((s) => s.styles);
  const connectors = useStore((s) => s.connectors);
  const models = useStore((s) => s.models);
  const { updateProject, startPlan, addClip, setTab, setLibraryOpen } = useStore.getState();
  const libraryOpen = useStore((s) => s.libraryOpen);
  // "My elements" slides up over the generate panel. Once it has settled the panel behind it is not drawn at all.
  const [libraryMounted, setLibraryMounted] = useState(libraryOpen);
  const [librarySettled, setLibrarySettled] = useState(false);
  if (libraryOpen && !libraryMounted) setLibraryMounted(true);
  if (!libraryOpen && librarySettled) setLibrarySettled(false);
  const [script, setScript] = useState("");
  const [mode, setModeState] = useState<PromptMode>(
    () =>
      (localStorage.getItem("vlamaz.genMode") as PromptMode) || "declarative",
  );
  const setMode = (m: PromptMode) => {
    setModeState(m);
    localStorage.setItem("vlamaz.genMode", m);
  };
  const [manualPlan, setManualPlan] = useState(
    () => localStorage.getItem("vlamaz.manualPlan") !== "0",
  );

  const enabled = connectors.filter((c) => c.status === "enabled");
  const connector =
    enabled.find((c) => c.id === project.connectorId) ?? enabled[0];
  const modelList = connector ? (models[connector.id] ?? []) : [];
  const words = wordCount(script);
  const single =
    mode === "manual" || (mode === "auto" && words > 0 && words < 60);
  const needsReview = mode === "declarative" || (mode === "auto" && !single);

  const generate = () => {
    if (!script.trim()) return;
    if (mode === "declarative") {
      void startPlan(script.trim(), manualPlan, "director");
    } else if (single) {
      addClip(project.clips.length, {
        mode,
        text: script.trim(),
        durationSec: null,
        cameraOn: true,
      });
    } else {
      void startPlan(script.trim(), manualPlan);
    }
    setScript("");
  };

  const placeholder: Record<PromptMode, string> = {
    declarative: t("left.phDeclarative"),
    auto: t("left.phAuto"),
    manual: t("left.phManual"),
  };
  const hint: Record<PromptMode, string> = {
    declarative: t("left.hintDeclarative"),
    auto: single ? t("left.hintShort") : t("left.hintLong"),
    manual: t("left.hintManual"),
  };

  return (
    <div className="relative w-[300px] shrink-0 overflow-hidden border-r border-border bg-background">
    <aside className={cn("flex h-full w-full flex-col overflow-y-auto", libraryOpen && librarySettled && "invisible")}>
      <Section title={t("left.generate")}>
        <Segmented
          value={mode}
          onChange={setMode}
          options={MODES.map((m) => ({ value: m, label: t(`mode.${m}`) }))}
        />
        <Textarea
          rows={9}
          value={script}
          onChange={(e) => setScript(e.target.value)}
          placeholder={placeholder[mode]}
          className="min-h-44"
          counter={t("left.words", { count: words })}
          dictation
        />
        {(mode !== "auto" || words > 0) && (
          <p className="text-[11px] leading-snug text-subtle">{hint[mode]}</p>
        )}
        {needsReview && (
          <div className="flex flex-col gap-1.5">
            <Label>
              {mode === "declarative"
                ? t("plan.animationScript")
                : t("left.planLabel")}
            </Label>
            <Segmented
              value={manualPlan ? "manual" : "auto"}
              onChange={(v) => {
                setManualPlan(v === "manual");
                localStorage.setItem(
                  "vlamaz.manualPlan",
                  v === "manual" ? "1" : "0",
                );
              }}
              options={[
                { value: "manual", label: t("left.reviewPlan") },
                { value: "auto", label: t("add.auto") },
              ]}
            />
            <p className="text-[11px] leading-snug text-subtle">
              {manualPlan ? t("left.reviewOn") : t("left.reviewOff")}
            </p>
          </div>
        )}
        <Button onClick={generate} disabled={!script.trim() || !connector}>
          <Sparkles />{" "}
          {mode === "declarative"
            ? manualPlan
              ? t("left.btnScriptReview")
              : t("left.btnScriptGo")
            : single
              ? t("left.btnClip")
              : manualPlan
                ? t("left.btnPlanReview")
                : t("left.btnPlanGo")}
        </Button>
        {!connector && (
          <button
            className="text-left text-[11px] text-primary underline-offset-2 hover:underline"
            onClick={() => setTab("settings")}
          >
            {t("left.noConnector")}
          </button>
        )}
      </Section>

      <Section title={t("left.video")}>
        <Select
          label={t("left.format")}
          value={project.aspect}
          onValueChange={(v) => updateProject({ aspect: v as Aspect })}
          options={(Object.keys(CANVAS) as Aspect[]).map((a) => ({
            value: a,
            label: t(CANVAS_LABEL[a]),
          }))}
        />
        <Select
          label={t("left.style")}
          value={project.styleId}
          onValueChange={(v) => updateProject({ styleId: v })}
          options={styles.map((s) => ({ value: s.id, label: s.name }))}
        />
        <div className="flex flex-col gap-1">
          <Label>{t("left.frameRate")}</Label>
          <Segmented
            value={project.fps}
            onChange={(v) => updateProject({ fps: v })}
            options={[
              { value: 30, label: "30" },
              { value: 60, label: "60" },
            ]}
          />
        </div>
      </Section>

      <Section title={t("left.camera")}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-[13px]">
            <Clapperboard className="size-4 text-muted-foreground" />{" "}
            {t("left.cameraSlot")}
          </div>
          <Switch
            checked={project.cameraEnabled}
            onCheckedChange={(v) => updateProject({ cameraEnabled: v })}
          />
        </div>
        {project.cameraEnabled && (
          <div className="rounded-xl border-2 border-border p-2.5">
            <Button variant="outline" size="sm" className="w-full border-2" onClick={() => setLibraryOpen(true)}>
              <FolderOpen /> {t("left.openLibrary")}
            </Button>
            <p className="mt-1.5 text-[11px] leading-snug text-subtle">{t("left.cameraHint")}</p>
          </div>
        )}
      </Section>

      <Section title={t("left.model")}>
        <div className="flex flex-col gap-1">
          <Select
            label={t("left.connector")}
            value={connector?.id}
            onValueChange={(v) =>
              updateProject({ connectorId: v, model: null })
            }
            options={enabled.map((c) => ({ value: c.id, label: c.name }))}
            placeholder={t("left.noneEnabled")}
            disabled={enabled.length === 0}
          />
        </div>
        {modelList.length > 0 && (
          <div className="flex flex-col gap-1">
            <Select
              label={t("left.model")}
              value={project.model ?? modelList[0].id}
              onValueChange={(v) =>
                updateProject({ model: v === modelList[0].id ? null : v })
              }
              options={modelList.map((m) => ({ value: m.id, label: m.label }))}
            />
          </div>
        )}
      </Section>
    </aside>
    {libraryMounted && (
      <LibraryPanel
        closing={!libraryOpen}
        onClosed={() => setLibraryMounted(false)}
        onSettled={() => setLibrarySettled(true)}
      />
    )}
    </div>
  );
}
