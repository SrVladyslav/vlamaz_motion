import { Loader2, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Label, Segmented, Switch, Textarea } from "@/components/ui/form";
import { useLang, useT } from "@/i18n";
import { useStore, type PlanFlow } from "@/lib/store";
import { api, type ProjectSummary } from "@/lib/tauri";
import type { PromptMode } from "@/lib/types";

const MODES = ["declarative", "auto", "manual"] as const satisfies readonly PromptMode[];

export function AddClipDialog() {
  const t = useT();
  const index = useStore((s) => s.addDialogIndex);
  const project = useStore((s) => s.project)!;
  const connectors = useStore((s) => s.connectors);
  const { openAddDialog, addClip } = useStore.getState();
  const [mode, setMode] = useState<PromptMode>("declarative");
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [auto, setAuto] = useState(false);
  const [duration, setDuration] = useState(8);
  const [cameraOn, setCameraOn] = useState(true);
  const open = index !== null;
  useEffect(() => {
    if (open) {
      setText("");
      setName("");
    }
  }, [open]);
  const hasConnector = connectors.some((c) => c.status === "enabled");

  const submit = () => {
    if (!text.trim() || index === null) return;
    if (mode === "declarative") {
      // The director writes the script (and may split it into several clips); the plan dialog opens for review.
      void useStore.getState().startPlan(text.trim(), true, "director", index ?? undefined);
    } else {
      addClip(index, { name, mode, text: text.trim(), durationSec: auto ? null : duration, cameraOn });
    }
    openAddDialog(null);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && openAddDialog(null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("add.title")}</DialogTitle>
          <DialogDescription>{index === project.clips.length ? t("add.atEnd") : t("add.atPosition", { pos: (index ?? 0) + 1 })}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1.5">
            <Label>{t("add.buildFrom")}</Label>
            <Segmented
              value={mode}
              onChange={setMode}
              options={MODES.map((m) => ({ value: m, label: t(`mode.${m}Long`) }))}
            />
            <p className="text-[11px] leading-snug text-subtle">
              {mode === "declarative" ? t("add.hintDeclarative") : mode === "auto" ? t("add.hintAuto") : t("add.hintManual")}
            </p>
          </div>
          <Textarea rows={6} autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={mode === "declarative" ? t("add.phDeclarative") : mode === "auto" ? t("add.phAuto") : t("add.phManual")} />
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label>{t("add.name")}</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("clip.defaultName", { n: project.clips.length + 1 })} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>{t("add.length")}</Label>
              <div className="flex items-center gap-2">
                <Input type="number" min={1} max={600} step={0.5} value={duration} disabled={auto} onChange={(e) => setDuration(Number(e.target.value) || 1)} className="w-20" />
                <span className="text-xs text-subtle">{t("add.sec")}</span>
                <label className="ml-auto flex items-center gap-1.5 text-xs">
                  {t("add.auto")} <Switch checked={auto} onCheckedChange={setAuto} />
                </label>
              </div>
            </div>
          </div>
          {project.cameraEnabled && (
            <label className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-[13px]">
              {t("add.camera")}
              <Switch checked={cameraOn} onCheckedChange={setCameraOn} />
            </label>
          )}
        </DialogBody>
        <DialogFooter>
          {!hasConnector && <span className="mr-auto text-xs text-primary">{t("add.needConnector")}</span>}
          <Button variant="ghost" onClick={() => openAddDialog(null)}>
            {t("common.cancel")}
          </Button>
          <Button onClick={submit} disabled={!text.trim() || !hasConnector}>
            <Plus /> {t("add.submit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PlanDialog() {
  const t = useT();
  const flow = useStore((s) => s.planFlow);
  const project = useStore((s) => s.project)!;
  const { closePlan, confirmPlan, cancelJob } = useStore.getState();
  const [clips, setClips] = useState<PlanFlow["clips"]>([]);
  useEffect(() => {
    if (flow?.stage === "review") setClips(flow.clips);
  }, [flow?.stage, flow?.clips]);

  const isDir = !!flow?.director || clips[0]?.mode === "declarative";
  const patch = (i: number, p: Partial<PlanFlow["clips"][number]>) => setClips((cs) => cs.map((c, j) => (j === i ? { ...c, ...p } : c)));

  return (
    <Dialog
      open={!!flow}
      onOpenChange={(o) => {
        if (!o) {
          if (flow?.jobId && flow.stage === "planning") cancelJob(flow.jobId);
          closePlan();
        }
      }}
    >
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>{flow?.stage === "review" ? t(isDir ? "plan.titleReviewScript" : "plan.titleReviewPlan", { clips: t("common.clips", { count: clips.length }) }) : flow?.stage === "error" ? t("plan.titleError") : isDir ? t("plan.titleWriting") : t("plan.titlePlanning")}</DialogTitle>
          <DialogDescription>
            {flow?.stage === "review" ? (isDir ? t("plan.descReviewScript") : t("plan.descReviewPlan")) : isDir ? t("plan.descDirecting") : t("plan.descPlanning")}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          {flow?.stage === "planning" && (
            <div className="flex items-center justify-center gap-3 py-10 text-sm text-muted-foreground">
              <Loader2 className="size-5 animate-spin text-primary" /> {isDir ? t("plan.directing") : t("plan.understanding")}
            </div>
          )}
          {flow?.stage === "error" && <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">{flow.error}</div>}
          {flow?.stage === "review" &&
            clips.map((c, i) => (
              <div key={i} className="rounded-xl border border-border p-3">
                <div className="mb-2 flex items-center gap-2">
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">{i + 1}</span>
                  <Input value={c.title} onChange={(e) => patch(i, { title: e.target.value })} className="font-heading font-semibold" />
                  <Input type="number" min={2} max={60} step={0.5} value={c.durationSec} onChange={(e) => patch(i, { durationSec: Number(e.target.value) || 2 })} className="w-20" title={t("plan.duration")} />
                  <Button variant="ghost" size="icon-sm" onClick={() => setClips((cs) => cs.filter((_, j) => j !== i))} title={t("plan.remove")}>
                    <Trash2 />
                  </Button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="flex flex-col gap-1">
                    <Label>{c.mode === "declarative" ? t("plan.mustExplain") : t("plan.whatIsSaid")}</Label>
                    <Textarea rows={4} value={c.speech} onChange={(e) => patch(i, { speech: e.target.value })} />
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label>{c.mode === "declarative" ? t("plan.animationScript") : t("plan.whatShown")}</Label>
                    <Textarea rows={c.mode === "declarative" ? 7 : 4} value={c.idea} onChange={(e) => patch(i, { idea: e.target.value })} className={c.mode === "declarative" ? "font-mono text-[11px]" : ""} />
                  </div>
                </div>
                <div className="mt-2 flex items-center gap-3">
                  <Segmented
                    className="w-64"
                    value={c.mode}
                    onChange={(m) => patch(i, { mode: m })}
                    options={MODES.map((m) => ({ value: m, label: t(`mode.${m}`) }))}
                  />
                  {project.cameraEnabled && (
                    <label className="ml-auto flex items-center gap-2 text-xs">
                      {t("plan.camera")} <Switch checked={c.cameraOn} onCheckedChange={(v) => patch(i, { cameraOn: v })} />
                    </label>
                  )}
                </div>
              </div>
            ))}
        </DialogBody>
        <DialogFooter>
          <Button
            variant="ghost"
            onClick={() => {
              if (flow?.jobId && flow.stage === "planning") cancelJob(flow.jobId);
              closePlan();
            }}
          >
            {flow?.stage === "review" ? t("plan.discard") : flow?.stage === "planning" ? t("common.cancel") : t("common.close")}
          </Button>
          {flow?.stage === "review" && (
            <Button onClick={() => confirmPlan(clips)} disabled={clips.length === 0}>
              {t("plan.generate", { count: clips.length })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function OpenProjectDialog() {
  const t = useT();
  const lang = useLang((s) => s.lang);
  const open = useStore((s) => s.openDialog);
  const current = useStore((s) => s.project)?.id;
  const jobs = useStore((s) => s.jobs);
  const { setOpenDialog, openProject, saveNow } = useStore.getState();
  const [list, setList] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = jobs.some((j) => ["queued", "running", "validating", "retrying", "paused"].includes(j.status));

  useEffect(() => {
    if (!open) return;
    setError(null);
    setLoading(true);
    api
      .projects()
      .then(setList)
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false));
  }, [open]);

  const load = async (id: string) => {
    if (id === current) return setOpenDialog(false);
    if (running) return setError(t("open.jobsRunning"));
    await saveNow();
    try {
      await openProject(id);
      setOpenDialog(false);
    } catch (e) {
      setError(t("open.failed", { error: String(e) }));
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpenDialog}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("open.title")}</DialogTitle>
          <DialogDescription>{t("open.desc")}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex max-h-[50vh] flex-col gap-1.5 overflow-y-auto">
          {loading && <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> {t("common.loading")}</div>}
          {error && <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">{error}</div>}
          {!loading && list.length === 0 && !error && <div className="py-6 text-center text-xs text-subtle">{t("open.none")}</div>}
          {list.map((p) => (
            <button
              key={p.id}
              onClick={() => void load(p.id)}
              className="flex items-center gap-3 rounded-lg border border-border px-3 py-2 text-left transition-colors hover:bg-white/5 data-[current=true]:border-primary/50"
              data-current={p.id === current}
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-heading text-sm font-semibold">{p.name}</div>
                <div className="text-[11px] text-subtle">
                  {t("open.meta", { clips: t("common.clips", { count: p.clipCount }), when: p.updated ? new Date(p.updated * 1000).toLocaleString(lang) : t("open.unknown") })}
                </div>
              </div>
              {p.id === current && <span className="text-[10px] font-semibold uppercase text-primary">{t("open.current")}</span>}
            </button>
          ))}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => void api.openFolder("projects")}>
            {t("open.showFolder")}
          </Button>
          <Button variant="ghost" onClick={() => setOpenDialog(false)}>
            {t("common.close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
