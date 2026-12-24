import {
  Check,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  FolderOpen,
  FolderPlus,
  Redo2,
  Save,
  Settings,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  AddClipDialog,
  OpenProjectDialog,
  PlanDialog,
} from "@/components/Dialogs";
import { CameraDialog } from "@/components/CameraDialog";
import { ExportDialog } from "@/components/ExportDialog";
import { DragGhost } from "@/components/LibraryPanel";
import { LeftPanel } from "@/components/LeftPanel";
import { Player } from "@/components/Player";
import { ProcessTab } from "@/components/ProcessTab";
import { DeleteProjectDialog, NewProjectDialog } from "@/components/ProjectDialogs";
import { RightPanel } from "@/components/RightPanel";
import { GroupDialog } from "@/components/GroupDialog";
import { SettingsDialog } from "@/components/SettingsDialog";
import { Timeline } from "@/components/Timeline";
import { Welcome } from "@/components/Welcome";
import { WindowControls } from "@/components/WindowControls";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/form";
import { useT } from "@/i18n";
import { onSaved, useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

/** "Project" dropdown: New / Open / Save (icon, label, hotkey; the keys are bound in `App`) and Delete (no hotkey, asks first). */
function ProjectMenu() {
  const t = useT();
  const project = useStore((s) => s.project);
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  const [recent, setRecent] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const off = onSaved(() => {
      setRecent(true);
      clearTimeout(timer);
      timer = setTimeout(() => setRecent(false), 1800);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, []);

  return (
    <>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="data-[state=open]:bg-white/8 data-[state=open]:text-foreground">
          {t("topbar.project")}
          {recent ? <Check className="!size-3.5 text-success" /> : <ChevronDown className="!size-3.5" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onSelect={() => useStore.getState().setNewProjectOpen(true)}>
          <FolderPlus />
          {t("newProject.title")}
          <DropdownMenuShortcut>Ctrl+N</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => useStore.getState().setOpenDialog(true)}>
          <FolderOpen />
          {t("topbar.open")}
          <DropdownMenuShortcut>Ctrl+O</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void useStore.getState().saveNow()}>
          <Save />
          {t("topbar.save")}
          <DropdownMenuShortcut>Ctrl+S</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="text-destructive data-[highlighted]:bg-destructive data-[highlighted]:text-black [&_svg]:text-destructive data-[highlighted]:[&_svg]:text-black"
          onSelect={() => project && setDeleting({ id: project.id, name: project.name })}
        >
          <Trash2 />
          {t("deleteProject.menu")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <DeleteProjectDialog project={deleting} onOpenChange={(o) => !o && setDeleting(null)} />
    </>
  );
}

function TopBar({ onSettings }: { onSettings: () => void }) {
  const t = useT();
  const project = useStore((s) => s.project)!;
  const canUndo = useStore((s) => s.undoStack.length > 0);
  const canRedo = useStore((s) => s.redoStack.length > 0);
  const newProjectOpen = useStore((s) => s.newProjectOpen);
  const { updateProject, undo, redo, closeProject, setNewProjectOpen } =
    useStore.getState();

  return (
    <header
      data-tauri-drag-region
      className="relative flex h-11 shrink-0 items-center gap-3 border-b border-border bg-background px-3"
    >
      <div data-tauri-drag-region className="flex items-center gap-2">
        <button
          title={t("topbar.home")}
          aria-label={t("topbar.home")}
          onClick={() => void closeProject()}
          className="flex size-7 items-center justify-center rounded-md transition-colors hover:bg-white/10"
        >
          <img
            src="/logo.png"
            alt=""
            draggable={false}
            className="size-6 select-none"
          />
        </button>
        <span
          data-tauri-drag-region
          className="font-heading text-sm font-semibold"
        >
          Vlamaz Motion
        </span>
      </div>
      <ProjectMenu />
      <Button
        size="sm"
        title={t("topbar.exportTitle")}
        onClick={() => useStore.getState().setExportOpen(true)}
      >
        <Clapperboard /> {t("topbar.export")}
      </Button>
      {/* Empty bar space: grab it to move the window, double-click to maximize. */}
      <div data-tauri-drag-region className="h-full min-w-4 flex-1" />

      {/* Central island: stays centered on the whole bar whatever the width of the side groups. */}
      <div className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1">
        <Button
          variant="ghost"
          size="icon-sm"
          title={t("topbar.undo")}
          disabled={!canUndo}
          onClick={() => void undo()}
        >
          <Undo2 />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          title={t("topbar.redo")}
          disabled={!canRedo}
          onClick={() => void redo()}
        >
          <Redo2 />
        </Button>
        <Input
          key={project.id}
          defaultValue={project.name}
          onBlur={(e) =>
            e.target.value.trim() &&
            e.target.value !== project.name &&
            updateProject({ name: e.target.value.trim() })
          }
          className="mx-1 h-7 w-72 border border-input bg-panel px-2.5 text-center font-medium"
        />
        <Button
          variant="ghost"
          size="icon-sm"
          title={t("topbar.settings")}
          onClick={onSettings}
        >
          <Settings />
        </Button>
      </div>

      {/* Window buttons: self-contained, move this line to rearrange. -mr-3 cancels the header padding. */}
      <WindowControls className="-mr-3" />

      <NewProjectDialog open={newProjectOpen} onOpenChange={setNewProjectOpen} />
    </header>
  );
}

function BottomPanel() {
  const t = useT();
  const tab = useStore((s) => s.tab);
  const jobs = useStore((s) => s.jobs);
  const setTab = useStore((s) => s.setTab);
  const active = jobs.filter((j) =>
    ["queued", "running", "validating", "retrying", "paused"].includes(
      j.status,
    ),
  ).length;
  const failed = jobs.filter((j) => j.status === "failed").length;
  const libraryOpen = useStore((s) => s.libraryOpen);
  const setLibraryOpen = useStore((s) => s.setLibraryOpen);
  const tabs = [
    { id: "timeline" as const, label: t("bottom.timeline") },
    {
      id: "process" as const,
      label: t("bottom.process"),
      badge: active || failed ? `${active || failed}` : null,
    },
  ];
  return (
    <section className="flex h-[236px] shrink-0 flex-col border-t border-border bg-background">
      <div className="flex shrink-0 items-center border-b border-border">
        {/* Sits under the left panel (same width) because that is the panel it slides up over. */}
        <button
          onClick={() => setLibraryOpen(!libraryOpen)}
          aria-expanded={libraryOpen}
          title={libraryOpen ? t("lib.close") : t("bottom.myElements")}
          className={cn(
            "flex h-8 w-[300px] shrink-0 items-center gap-2 border-r border-border px-3 text-xs font-medium transition-colors",
            libraryOpen ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-white/5 hover:text-foreground",
          )}
        >
          <ChevronUp className={cn("size-4 transition-transform duration-200", libraryOpen && "rotate-180")} />
          {t("bottom.myElements")}
        </button>
        <div className="flex items-center gap-1 px-2">
        {tabs.map((tb) => (
          <button
            key={tb.id}
            onClick={() => setTab(tb.id)}
            className={cn(
              "relative flex h-8 items-center gap-1.5 px-3 text-xs font-medium transition-colors",
              tab === tb.id
                ? "text-foreground"
                : "text-subtle hover:text-foreground",
            )}
          >
            {tb.label}
            {tb.badge && (
              <span
                className={cn(
                  "rounded-full px-1.5 text-[10px] font-semibold",
                  failed && !active
                    ? "bg-destructive/20 text-destructive"
                    : "bg-primary text-primary-foreground",
                )}
              >
                {tb.badge}
              </span>
            )}
            {tab === tb.id && (
              <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-primary" />
            )}
          </button>
        ))}
        </div>
      </div>
      {tab === "timeline" ? <Timeline /> : <ProcessTab />}
    </section>
  );
}

export default function App() {
  const t = useT();
  const ready = useStore((s) => s.ready);
  const hasProject = useStore((s) => s.project !== null);
  const notice = useStore((s) => s.notice);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    void useStore.getState().init();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (!useStore.getState().project) return; // Welcome screen: no shortcuts
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        // An input being edited has not fired its blur yet: blur it so its value is in the project first.
        (document.activeElement as HTMLElement | null)?.blur?.();
        setTimeout(() => void useStore.getState().saveNow(), 0);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        useStore.getState().setNewProjectOpen(true);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        useStore.getState().setOpenDialog(true);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "e") {
        e.preventDefault();
        useStore.getState().setExportOpen(true);
        return;
      }
      if (
        t.tagName === "INPUT" ||
        t.tagName === "TEXTAREA" ||
        t.isContentEditable
      )
        return;
      const s = useStore.getState();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        void (e.shiftKey ? s.redo() : s.undo());
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        void s.redo();
      } else if (e.code === "Space") {
        e.preventDefault();
        s.setPlaying(!s.playing);
      } else if (e.key === "Home") s.setPlayhead(0);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Ctrl + wheel zooms the timeline (wheel up = zoom in). Trackpad pinch arrives the same way, with ctrlKey set.
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault(); // never let the webview zoom the whole page
      const s = useStore.getState();
      if (!s.project) return;
      // deltaMode 1 = lines: scale to roughly pixel steps so a notch zooms by about the same amount everywhere
      const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      s.setZoom(s.zoom * Math.exp(-dy * 0.002));
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => window.removeEventListener("wheel", onWheel);
  }, []);

  if (!ready) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-subtle">
        {t("common.loading")}
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col">
      {hasProject ? (
        <>
          <TopBar onSettings={() => setSettingsOpen(true)} />
          <main className="flex min-h-0 flex-1">
            <LeftPanel />
            <Player />
            <RightPanel />
          </main>
          <BottomPanel />
          <AddClipDialog />
          <PlanDialog />
          <ExportDialog />
          <CameraDialog />
          <DragGhost />
        </>
      ) : (
        <>
          <div data-tauri-drag-region className="flex h-9 shrink-0 items-stretch justify-end bg-panel">
            <WindowControls />
          </div>
          <Welcome />
        </>
      )}
      {notice && (
        <div
          className={cn(
            "fixed left-1/2 z-40 flex max-w-xl -translate-x-1/2 items-start gap-3 rounded-lg border border-destructive/40 bg-card px-4 py-2.5 text-xs shadow-xl",
            hasProject ? "bottom-[250px]" : "bottom-24",
          )}
        >
          <span className="min-w-0 break-words">{notice}</span>
          <button
            onClick={() => useStore.getState().setNotice(null)}
            className="text-subtle hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>
      )}
      <OpenProjectDialog />
      <GroupDialog />
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  );
}
