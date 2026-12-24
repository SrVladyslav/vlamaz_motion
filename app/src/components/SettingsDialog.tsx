import { FolderOpen, KeyRound, RefreshCw, RotateCcw, ShieldAlert, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge, Input, Label } from "@/components/ui/form";
import { LanguagePicker } from "@/components/LanguagePicker";
import { useT } from "@/i18n";
import { useStore } from "@/lib/store";
import { api, pickFolder } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import type { ConnectorInfo } from "@/lib/types";

function Block({ title, desc, children, actions }: { title: string; desc?: string; children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border">
      <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <h3 className="font-heading text-sm font-semibold">{title}</h3>
          {desc && <p className="mt-0.5 text-xs text-subtle">{desc}</p>}
        </div>
        {actions}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

function ConnectorCard({ c }: { c: ConnectorInfo }) {
  const t = useT();
  const { enableConnector, disableConnector } = useStore.getState();
  const [ack, setAck] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const needsReview = c.status === "new" || c.status === "changed";

  return (
    <div className={`rounded-xl border ${needsReview ? "border-primary/60" : "border-border"}`}>
      {needsReview && (
        <div className="flex items-start gap-3 rounded-t-xl border-b border-primary/40 bg-primary/10 px-4 py-3">
          <ShieldAlert className="mt-0.5 size-5 shrink-0 text-primary" />
          <div className="text-xs leading-relaxed">
            <div className="font-heading text-sm font-bold tracking-wide text-primary">{c.status === "changed" ? t("settings.attentionChanged") : t("settings.attentionNew")}</div>
            <p className="mt-1 text-muted-foreground">
              {t("settings.riskBefore")} <strong className="text-foreground">{t("settings.riskPerms")}</strong>. {t("settings.riskTrust")}{" "}
              <strong className="text-foreground">{c.author || t("settings.itsAuthor")}</strong>. {t("settings.riskAfter")}
            </p>
          </div>
        </div>
      )}
      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-heading text-sm font-semibold">{c.name}</span>
              {c.version && <span className="text-[11px] text-subtle">v{c.version}</span>}
              <Badge tone={c.status === "enabled" ? "success" : c.status === "invalid" ? "danger" : "primary"} >
                {c.status === "invalid" ? t("settings.statusInvalid") : c.status === "enabled" ? t("settings.statusEnabled") : c.status === "changed" ? t("settings.statusChanged") : t("settings.statusDisabled")}
              </Badge>
            </div>
            {c.description && <p className="mt-1 text-xs text-muted-foreground">{c.description}</p>}
          </div>
          {c.status === "enabled" && (
            <Button variant="outline" size="sm" onClick={() => void disableConnector(c.id)}>
              {t("settings.disable")}
            </Button>
          )}
        </div>

        {c.status === "invalid" ? (
          <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">{c.error}</div>
        ) : (
          <dl className="grid grid-cols-[84px_1fr] gap-x-3 gap-y-1 text-xs">
            <dt className="text-subtle">{t("settings.author")}</dt>
            <dd>{c.author || t("settings.unknown")}</dd>
            {c.license && (
              <>
                <dt className="text-subtle">{t("settings.license")}</dt>
                <dd>{c.license}</dd>
              </>
            )}
            {c.homepage && (
              <>
                <dt className="text-subtle">{t("settings.homepage")}</dt>
                <dd className="truncate">{c.homepage}</dd>
              </>
            )}
            <dt className="text-subtle">{t("settings.folder")}</dt>
            <dd className="break-all font-mono text-[11px] select-text">{c.dir}</dd>
            <dt className="text-subtle">{t("settings.environment")}</dt>
            <dd>{c.env.length ? c.env.join(", ") : t("settings.noneRequested")}</dd>
            <dt className="text-subtle">SHA-256</dt>
            <dd className="break-all font-mono text-[10px] text-muted-foreground select-text">{c.hash}</dd>
          </dl>
        )}

        {needsReview && (
          <div className="flex flex-col gap-2.5 border-t border-border pt-3">
            <label className="flex cursor-pointer items-start gap-2 text-xs">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5 size-3.5 accent-primary" />
              <span>{t("settings.ack")}</span>
            </label>
            {err && <div className="text-xs text-destructive">{err}</div>}
            <Button
              className="self-start"
              disabled={!ack}
              onClick={async () => {
                try {
                  await enableConnector(c.id, c.hash, ack);
                } catch (e) {
                  setErr(String(e));
                }
              }}
            >
              {t("settings.enable")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function EnvEditor() {
  const t = useT();
  const settings = useStore((s) => s.settings)!;
  const { refreshSettings } = useStore.getState();
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const add = async () => {
    try {
      await api.envSet(name.trim(), value);
      setName("");
      setValue("");
      setErr(null);
      await refreshSettings();
    } catch (e) {
      setErr(String(e));
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {settings.envNames.length === 0 ? (
        <p className="text-xs text-subtle">{t("settings.envNone")}</p>
      ) : (
        <div className="divide-y divide-border rounded-lg border border-border">
          {settings.envNames.map((n) => (
            <div key={n} className="flex items-center gap-3 px-3 py-2">
              <KeyRound className="size-3.5 text-subtle" />
              <span className="font-mono text-xs">{n}</span>
              <span className="font-mono text-xs text-subtle">••••••••</span>
              <Button
                variant="ghost"
                size="icon-sm"
                className="ml-auto"
                title={t("settings.delete")}
                onClick={async () => {
                  await api.envDelete(n);
                  await refreshSettings();
                }}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
        </div>
      )}
      <div className="grid grid-cols-[1fr_1.4fr_auto] items-end gap-2">
        <div className="flex flex-col gap-1">
          <Label>{t("settings.envName")}</Label>
          <Input value={name} onChange={(e) => setName(e.target.value.toUpperCase())} placeholder="OPENAI_API_KEY" className="font-mono text-xs" />
        </div>
        <div className="flex flex-col gap-1">
          <Label>{t("settings.envValue")}</Label>
          <Input type="password" value={value} onChange={(e) => setValue(e.target.value)} placeholder={t("settings.envValuePh")} autoComplete="off" />
        </div>
        <Button onClick={() => void add()} disabled={!name.trim() || !value}>
          {t("settings.save")}
        </Button>
      </div>
      {err && <div className="text-xs text-destructive">{err}</div>}
      <p className="text-[11px] text-subtle">{t("settings.envNote")}</p>
    </div>
  );
}

function ExportFolderRow() {
  const t = useT();
  const exportDir = useStore((s) => s.settings?.exportDir ?? null);
  const { refreshSettings } = useStore.getState();
  const [err, setErr] = useState<string | null>(null);

  const save = async (value: string | null) => {
    try {
      await api.setExportDir(value);
      setErr(null);
      await refreshSettings();
    } catch (e) {
      setErr(String(e));
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1 break-all rounded-md border border-input bg-panel px-2.5 py-1.5 font-mono text-[11px] select-text">
          {exportDir ?? t("settings.exportDefault")}
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={async () => {
            const dir = await pickFolder();
            if (dir) await save(dir);
          }}
        >
          <FolderOpen /> {t("settings.browse")}
        </Button>
        <Button variant="outline" size="sm" disabled={!exportDir} onClick={() => void save(null)}>
          <RotateCcw /> {t("settings.resetDefault")}
        </Button>
      </div>
      {err && <div className="text-xs text-destructive">{err}</div>}
      <p className="text-[11px] text-subtle">{t("settings.exportFolderNote")}</p>
    </div>
  );
}

type SettingsTab = "general" | "connectors";

export function SettingsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useT();
  const connectors = useStore((s) => s.connectors);
  const settings = useStore((s) => s.settings);
  const { refreshConnectors, refreshSettings } = useStore.getState();
  const [maxPar, setMaxPar] = useState<string | null>(null);
  const [budget, setBudget] = useState<string | null>(null);
  const [tab, setTab] = useState<SettingsTab>("general");

  useEffect(() => {
    if (open) setTab("general");
  }, [open]);

  const tabs: { id: SettingsTab; label: string }[] = [
    { id: "general", label: t("settings.tabGeneral") },
    { id: "connectors", label: t("settings.tabConnectors") },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide className="h-[86vh] max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t("settings.title")}</DialogTitle>
          <DialogDescription>{t("settings.desc")}</DialogDescription>
        </DialogHeader>
        <div className="flex shrink-0 items-center gap-1 border-b border-border px-3" role="tablist">
          {tabs.map((tb) => (
            <button
              key={tb.id}
              role="tab"
              aria-selected={tab === tb.id}
              onClick={() => setTab(tb.id)}
              className={cn(
                "relative flex h-9 items-center px-3 text-xs font-medium transition-colors",
                tab === tb.id ? "text-foreground" : "text-subtle hover:text-foreground",
              )}
            >
              {tb.label}
              {tab === tb.id && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-primary" />}
            </button>
          ))}
        </div>
        <DialogBody className="flex flex-col gap-5">
          {tab === "general" ? (
            <>
          <Block title={t("language.label")}>
            <LanguagePicker />
          </Block>

          <Block title={t("settings.envTitle")} desc={t("settings.envDesc")}>
            <EnvEditor />
          </Block>

          <Block title={t("settings.limits")} desc={t("settings.limitsDesc")}>
            <div className="grid grid-cols-2 gap-4">
              <div className="flex flex-col gap-1">
                <Label>{t("settings.parallel")}</Label>
                <Input
                  type="number"
                  min={1}
                  max={8}
                  value={maxPar ?? settings?.maxParallel ?? 3}
                  onChange={(e) => setMaxPar(e.target.value)}
                  onBlur={async () => {
                    if (maxPar !== null) await api.setMaxParallel(Math.max(1, Math.min(8, Number(maxPar) || 3)));
                    setMaxPar(null);
                    await refreshSettings();
                  }}
                />
                <p className="text-[11px] text-subtle">{t("settings.parallelNote")}</p>
              </div>
              <div className="flex flex-col gap-1">
                <Label>{t("settings.budget")}</Label>
                <Input
                  type="number"
                  min={0}
                  placeholder={t("settings.unlimited")}
                  value={budget ?? settings?.dailyBudget ?? ""}
                  onChange={(e) => setBudget(e.target.value)}
                  onBlur={async () => {
                    if (budget !== null) await api.setBudget(budget === "" ? null : Number(budget));
                    setBudget(null);
                    await refreshSettings();
                  }}
                />
                <p className="text-[11px] text-subtle">{t("settings.budgetNote")}</p>
              </div>
            </div>
          </Block>

          <Block title={t("settings.folders")}>
            <dl className="grid grid-cols-[92px_1fr] gap-x-3 gap-y-1.5 text-xs">
              <dt className="text-subtle">{t("settings.projects")}</dt>
              <dd className="break-all font-mono text-[11px] select-text">{settings?.paths.projects}</dd>
              <dt className="text-subtle">{t("settings.connectorsFolder")}</dt>
              <dd className="break-all font-mono text-[11px] select-text">{settings?.paths.connectors}</dd>
              <dt className="text-subtle">{t("settings.version")}</dt>
              <dd>
                {settings?.version} {settings?.dev && <Badge className="ml-1">{t("settings.devBuild")}</Badge>}
              </dd>
            </dl>
            <div className="mt-4 flex flex-col gap-1.5 border-t border-border pt-4">
              <Label>{t("settings.exportFolder")}</Label>
              <ExportFolderRow />
            </div>
          </Block>

          <Block title={t("settings.licenses")}>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t("settings.licensesText")}
            </p>
          </Block>
            </>
          ) : (
          <Block
            title={t("settings.connectors")}
            desc={t("settings.connectorsDesc")}
            actions={
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => void api.openFolder("connectors")}>
                  <FolderOpen /> {t("settings.openFolder")}
                </Button>
                <Button variant="outline" size="sm" onClick={() => void refreshConnectors()}>
                  <RefreshCw /> {t("settings.refresh")}
                </Button>
              </div>
            }
          >
            <div className="flex flex-col gap-3">
              {connectors.length === 0 && <p className="text-xs text-subtle">{t("settings.noConnectors", { path: settings?.paths.connectors ?? "" })}</p>}
              {connectors.map((c) => (
                <ConnectorCard key={c.id + c.hash} c={c} />
              ))}
            </div>
          </Block>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
