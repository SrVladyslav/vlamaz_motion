import { FolderOpen, FolderPlus, Trash2 } from "lucide-react";
import { useState } from "react";
import { LanguagePicker } from "@/components/LanguagePicker";
import {
  DeleteProjectDialog,
  NewProjectDialog,
} from "@/components/ProjectDialogs";
import { Button } from "@/components/ui/button";
import { formatRelative, useLang, useT } from "@/i18n";
import { useStore } from "@/lib/store";

const RECENT_COUNT = 6;

/** Start screen shown when no project is open, like the project manager of a video editor. */
export function Welcome() {
  const t = useT();
  const lang = useLang((s) => s.lang);
  const explicit = useLang((s) => s.explicit);
  const projects = useStore((s) => s.projects);
  const version = useStore((s) => s.settings?.version);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(
    null,
  );
  const recent = projects.slice(0, RECENT_COUNT);

  const open = (id: string) =>
    void useStore
      .getState()
      .openProject(id)
      .catch((e) => useStore.getState().setNotice(`${e}`));

  return (
    <div className="relative flex min-h-0 flex-1 flex-col items-center overflow-y-auto bg-panel px-6 pb-20 pt-[4vh]">
      <img
        src="/logo.png"
        alt="Vlamaz Motion"
        draggable={false}
        className="h-[20vh] w-auto shrink-0 select-none"
      />
      <p className="mt-6 text-center font-sans text-3xl font-semibold tracking-tight">
        {t("welcome.title")}{" "}
        <span className="font-great-vibes text-5xl font-normal tracking-normal text-primary">
          Vlamaz Motion
        </span>
      </p>
      <p className="mt-2 max-w-md text-center text-sm text-subtle">
        {t("welcome.subtitle")}
      </p>

      <div className="mt-8 flex items-center gap-3">
        <Button
          size="lg"
          className="h-11 px-6 text-sm"
          onClick={() => setCreating(true)}
        >
          <FolderPlus /> {t("welcome.new")}
        </Button>
        <Button
          size="lg"
          variant="outline"
          className="h-11 px-6 text-sm"
          onClick={() => useStore.getState().setOpenDialog(true)}
        >
          <FolderOpen /> {t("welcome.load")}
        </Button>
      </div>

      {recent.length > 0 && (
        <section className="mt-10 w-full max-w-lg">
          <h2 className="mb-2 font-sans text-xs font-semibold uppercase tracking-wider text-subtle">
            {t("welcome.recent")}
          </h2>
          <div className="flex flex-col gap-1.5">
            {recent.map((p) => (
              <div key={p.id} className="group relative">
                <button
                  onClick={() => open(p.id)}
                  className="flex w-full items-center gap-3 rounded-lg border border-border bg-card py-2 pl-3 pr-11 text-left transition-colors hover:border-primary/50 hover:bg-white/5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold">
                      {p.name}
                    </div>
                    <div className="text-[11px] text-subtle">
                      {t("welcome.recentMeta", {
                        clips: t("common.clips", { count: p.clipCount }),
                        when: p.updated ? formatRelative(p.updated, lang) : "—",
                      })}
                    </div>
                  </div>
                </button>
                <button
                  title={t("deleteProject.menu")}
                  aria-label={t("deleteProject.menu")}
                  onClick={() => setDeleting({ id: p.id, name: p.name })}
                  className="absolute right-2 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-subtle opacity-0 transition-all hover:bg-destructive/15 hover:text-destructive focus-visible:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {!explicit && (
        <div className="absolute inset-x-0 bottom-12 flex flex-col items-center gap-2">
          <span className="text-[11px] uppercase tracking-wider text-subtle">
            {t("welcome.chooseLanguage")}
          </span>
          <LanguagePicker />
        </div>
      )}
      {explicit && version && (
        <span className="absolute bottom-3 right-4 text-[11px] text-subtle">
          {t("welcome.version", { version })}
        </span>
      )}
      <p className="absolute inset-x-0 bottom-3 text-center text-[11px] text-subtle">
        ©2027 · Created with <span className="text-destructive">♥️</span> by
        Vlad!
      </p>

      <NewProjectDialog open={creating} onOpenChange={setCreating} />
      <DeleteProjectDialog
        project={deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
      />
    </div>
  );
}
