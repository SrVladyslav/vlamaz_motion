import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/form";
import { useT } from "@/i18n";
import { readGroups } from "@/lib/groups";
import { useStore } from "@/lib/store";

/** The name popup for "Group" (new group from the selection) and "Rename group". */
export function GroupDialog() {
  const t = useT();
  const dlg = useStore((s) => s.groupDialog);
  const clip = useStore((s) => s.project?.clips.find((c) => c.id === s.groupDialog?.clipId));
  const [name, setName] = useState("");
  const renaming = !!dlg?.groupId;

  useEffect(() => {
    if (!dlg || !clip) return;
    const groups = readGroups(clip.props);
    if (dlg.groupId) return setName(groups[dlg.groupId]?.name ?? "");
    const taken = new Set(Object.values(groups).map((g) => g.name));
    let n = 1;
    while (taken.has(t("group.defaultName", { n }))) n++;
    setName(t("group.defaultName", { n }));
    // only when the dialog opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dlg?.clipId, dlg?.groupId]);

  const close = () => useStore.getState().setGroupDialog(null);
  const submit = () => {
    const n = name.trim();
    if (!dlg || !n) return;
    const st = useStore.getState();
    if (dlg.groupId) st.renameGroup(dlg.clipId, dlg.groupId, n);
    else if (!st.groupSelection(dlg.clipId, n)) st.setNotice(t("comp.groupNeedsTwo"));
    close();
  };

  return (
    <Dialog open={!!dlg} onOpenChange={(o) => !o && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{renaming ? t("group.renameTitle") : t("group.createTitle")}</DialogTitle>
          {!renaming && <DialogDescription>{t("group.hint")}</DialogDescription>}
        </DialogHeader>
        <DialogBody>
          <Input autoFocus placeholder={t("group.namePlaceholder")} value={name} maxLength={60} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && submit()} />
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            {t("common.cancel")}
          </Button>
          <Button disabled={!name.trim()} onClick={submit}>
            {renaming ? t("group.rename") : t("group.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
