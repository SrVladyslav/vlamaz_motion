import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Trash2 } from "lucide-react";
import { Input } from "@/components/ui/form";
import { useT } from "@/i18n";
import { useStore } from "@/lib/store";

/** Asks for a name and creates the project (which then opens in the editor). Used by the Welcome screen and the top bar. */
export function NewProjectDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const n = name.trim();
    if (!n || busy) return;
    setBusy(true);
    try {
      await useStore.getState().createProject(n);
      onOpenChange(false);
      setName("");
    } catch (e) {
      useStore.getState().setNotice(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("newProject.title")}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <Input autoFocus placeholder={t("newProject.placeholder")} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void submit()} />
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button disabled={!name.trim() || busy} onClick={() => void submit()}>
            {t("common.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** "Are you sure?" before a project is deleted for good. Used by the Project menu and the Welcome screen. */
export function DeleteProjectDialog({ project, onOpenChange }: { project: { id: string; name: string } | null; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  // Keeps the name visible while the dialog fades out after `project` goes back to null.
  const [shown, setShown] = useState(project);
  if (project && project !== shown) setShown(project);

  const confirm = async () => {
    if (!project || busy) return;
    setBusy(true);
    try {
      await useStore.getState().deleteProject(project.id);
    } catch (e) {
      useStore.getState().setNotice(String(e));
    } finally {
      setBusy(false);
      onOpenChange(false);
    }
  };

  return (
    <Dialog open={!!project} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("deleteProject.title")}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-2 text-sm">
          <p>{t("deleteProject.question", { name: shown?.name ?? "" })}</p>
          <p className="text-xs text-subtle">{t("deleteProject.warning")}</p>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" autoFocus onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button className="bg-destructive text-black hover:bg-destructive/85" disabled={busy} onClick={() => void confirm()}>
            <Trash2 /> {t("deleteProject.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
