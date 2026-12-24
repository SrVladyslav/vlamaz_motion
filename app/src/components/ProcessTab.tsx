import { CheckCircle2, ChevronDown, ChevronRight, CircleAlert, CircleSlash, Clock, Loader2, PauseCircle, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/form";
import { useLang, useT } from "@/i18n";
import { useStore } from "@/lib/store";
import type { Job } from "@/lib/types";

const ACTIVE = ["queued", "running", "validating", "retrying", "paused"];

function StatusIcon({ s }: { s: Job["status"] }) {
  if (s === "done") return <CheckCircle2 className="size-4 text-success" />;
  if (s === "failed") return <CircleAlert className="size-4 text-destructive" />;
  if (s === "cancelled") return <CircleSlash className="size-4 text-subtle" />;
  if (s === "paused") return <PauseCircle className="size-4 text-primary" />;
  if (s === "queued") return <Clock className="size-4 text-subtle" />;
  return <Loader2 className="size-4 animate-spin text-primary" />;
}

function elapsed(j: Job, now: number, t: ReturnType<typeof useT>): string {
  const start = j.startedAt ?? j.createdAt;
  const s = Math.max(0, Math.round(((j.endedAt ?? now) - start) / 1000));
  return s < 60 ? `${s}${t("unit.s")}` : `${Math.floor(s / 60)}${t("unit.m")} ${s % 60}${t("unit.s")}`;
}

export function ProcessTab() {
  const t = useT();
  const lang = useLang((s) => s.lang);
  const jobs = useStore((s) => s.jobs);
  const pausedUntil = useStore((s) => s.pausedUntil);
  const maxParallel = useStore((s) => s.settings?.maxParallel ?? 3);
  const { cancelJob, clearFinishedJobs } = useStore.getState();
  const [open, setOpen] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const running = jobs.filter((j) => ["running", "validating", "retrying"].includes(j.status)).length;
  const queued = jobs.filter((j) => j.status === "queued").length;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between border-b border-border px-3 py-1.5 text-[11px] text-subtle">
        <span>
          {t("process.summary", { running, max: maxParallel, queued, total: jobs.length })}
        </span>
        <Button variant="ghost" size="sm" onClick={clearFinishedJobs}>
          <Trash2 /> {t("process.clear")}
        </Button>
      </div>
      {pausedUntil && pausedUntil > now && (
        <div className="border-b border-primary/30 bg-primary/10 px-3 py-1.5 text-xs text-primary">{t("process.paused", { time: new Date(pausedUntil).toLocaleTimeString(lang) })}</div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {jobs.length === 0 ? (
          <div className="flex h-full items-center justify-center text-xs text-subtle">{t("process.empty")}</div>
        ) : (
          jobs.map((j) => {
            const isOpen = open === j.id;
            const active = ACTIVE.includes(j.status);
            return (
              <div key={j.id} className="border-b border-border">
                <div className="flex items-center gap-3 px-3 py-2">
                  <button onClick={() => setOpen(isOpen ? null : j.id)} className="text-subtle hover:text-foreground">
                    {isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                  </button>
                  <StatusIcon s={j.status} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium">{j.title}</div>
                    <div className="truncate text-[11px] text-subtle">{j.error ?? j.message}</div>
                  </div>
                  <Badge>{t(`jobkind.${j.kind}`)}</Badge>
                  <Badge className="hidden sm:inline-flex">{j.connectorId}</Badge>
                  {j.attempt > 0 && <Badge tone="primary">{t("process.retry", { n: j.attempt })}</Badge>}
                  <Badge tone={j.status === "failed" ? "danger" : j.status === "done" ? "success" : active ? "primary" : "default"} className="min-w-20 justify-center">
                    {t(`status.${j.status}`)}
                  </Badge>
                  <span className="w-14 text-right font-mono text-[11px] tabular-nums text-subtle">{elapsed(j, now, t)}</span>
                  <Button variant="ghost" size="icon-sm" disabled={!active} onClick={() => cancelJob(j.id)} title={t("process.cancel")}>
                    <X />
                  </Button>
                </div>
                {isOpen && (
                  <pre className="mx-3 mb-3 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-panel p-2.5 font-mono text-[11px] leading-relaxed text-muted-foreground select-text">
                    {j.log || t("process.noOutput")}
                  </pre>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
