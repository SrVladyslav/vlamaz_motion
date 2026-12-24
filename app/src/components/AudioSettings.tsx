import { Download, FolderOpen, RefreshCw, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Block } from "@/components/ui/block";
import { Flag } from "@/components/ui/flag";
import { Badge } from "@/components/ui/form";
import { LANGS, useT, type TKey } from "@/i18n";
import { ensureAudio, formatBytes, useAudio } from "@/lib/audio";
import { api } from "@/lib/tauri";
import type { AudioModel } from "@/lib/types";

function ModelCard({ m }: { m: AudioModel }) {
  const t = useT();
  const { download, cancel, remove, select } = useAudio.getState();
  const progress = useAudio((s) => s.progress[m.id]);
  const downloading = useAudio((s) => s.status?.downloading.includes(m.id) ?? false) || !!progress;
  const error = useAudio((s) => s.errors[m.id]);
  const [confirm, setConfirm] = useState(false);
  const percent = progress && progress.total ? Math.floor((100 * progress.done) / progress.total) : 0;

  useEffect(() => {
    if (!confirm) return;
    const id = setTimeout(() => setConfirm(false), 3000);
    return () => clearTimeout(id);
  }, [confirm]);

  return (
    <div className={`rounded-xl border ${m.selected ? "border-primary/60" : "border-border"}`}>
      <div className="flex items-start justify-between gap-3 p-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-heading text-sm font-semibold">{m.label}</span>
            <span className="text-[11px] text-subtle">{formatBytes(m.sizeBytes)}</span>
            {m.isDefault && <Badge>{t("audio.default")}</Badge>}
            {m.selected && <Badge tone="primary">{t("audio.inUse")}</Badge>}
            <Badge tone={m.downloaded ? "success" : "default"}>{m.downloaded ? t("audio.downloaded") : t("audio.notDownloaded")}</Badge>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{t(`audio.desc.${m.id}` as TKey)}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5" title={m.multilingual ? t("audio.multilingualHint") : t("audio.englishOnlyHint")}>
            {/* the app's own languages, so you can see at a glance that dictation works in each of them */}
            {LANGS.filter((l) => m.multilingual || l.id === "en").map((l) => (
              <Flag key={l.id} lang={l.id} name={l.name} />
            ))}
            <span className="ml-0.5 text-[11px] text-subtle">{m.multilingual ? t("audio.multilingual") : t("audio.englishOnly")}</span>
          </div>
          <p className="mt-1 break-all font-mono text-[10px] text-subtle select-text">{m.file}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {downloading ? (
            <Button variant="outline" size="sm" onClick={() => void cancel(m.id)}>
              <X /> {t("audio.cancel")}
            </Button>
          ) : m.downloaded ? (
            <>
              {!m.selected && (
                <Button variant="outline" size="sm" onClick={() => void select(m.id)}>
                  {t("audio.use")}
                </Button>
              )}
              <Button
                variant={confirm ? "destructive" : "ghost"}
                size={confirm ? "sm" : "icon-sm"}
                title={t("audio.delete")}
                onClick={() => (confirm ? void remove(m.id) : setConfirm(true))}
              >
                <Trash2 /> {confirm && t("audio.confirmDelete")}
              </Button>
            </>
          ) : (
            <Button size="sm" onClick={() => void download(m.id)}>
              <Download /> {t("audio.download")}
            </Button>
          )}
        </div>
      </div>
      {downloading && (
        <div className="flex flex-col gap-1 border-t border-border px-4 py-2.5">
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
          </div>
          <span className="text-[11px] text-subtle">{t("audio.downloading", { percent })}</span>
        </div>
      )}
      {error && <div className="border-t border-destructive/40 px-4 py-2 text-xs text-destructive">{error}</div>}
    </div>
  );
}

/** Settings, Audio tab: the speech models dictation can use. Same layout as the connectors tab. */
export function AudioSettings() {
  const t = useT();
  const status = useAudio((s) => s.status);
  const { refresh } = useAudio.getState();

  useEffect(() => {
    ensureAudio();
    void refresh();
  }, [refresh]);

  const anyModel = status?.models.some((m) => m.downloaded) ?? false;
  return (
    <Block
      title={t("audio.title")}
      desc={t("audio.desc")}
      actions={
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void api.openFolder("audio")}>
            <FolderOpen /> {t("settings.openFolder")}
          </Button>
          <Button variant="outline" size="sm" onClick={() => void refresh()}>
            <RefreshCw /> {t("settings.refresh")}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {status && (
          <div className="flex flex-col gap-2 text-xs">
            <div className="flex items-center gap-2">
              <Badge tone={status.engine ? "success" : "danger"}>{status.engine ? t("audio.engineOk") : t("audio.engineMissing")}</Badge>
            </div>
            {status.engine && !anyModel && <p className="text-muted-foreground">{t("audio.noModel")}</p>}
            <dl className="grid grid-cols-[92px_1fr] gap-x-3">
              <dt className="text-subtle">{t("audio.folder")}</dt>
              <dd className="break-all font-mono text-[11px] select-text">{status.dir}</dd>
            </dl>
          </div>
        )}
        {status?.models.map((m) => (
          <ModelCard key={m.id} m={m} />
        ))}
        <p className="text-[11px] text-subtle">{t("audio.note")}</p>
      </div>
    </Block>
  );
}
