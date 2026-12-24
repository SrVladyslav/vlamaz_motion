import { Folder, FolderOpen, Pencil } from "lucide-react";
import { useCallback, useMemo } from "react";
import { ContextMenu, type MenuItem } from "@/components/ui/context-menu";
import { useT } from "@/i18n";
import { canGroup, topLevel } from "@/lib/groups";
import { useStore } from "@/lib/store";
import type { Clip } from "@/lib/types";

/** The right-click menu for the current selection of `clip`: Group, Ungroup, Rename. Shared by the video and the list. */
export function SelectionMenu({ clip, at, onClose }: { clip: Clip; at: { x: number; y: number } | null; onClose: () => void }) {
  const t = useT();
  const list = useStore((s) => s.componentsByClip[clip.id]);
  const selected = useStore((s) => s.selectedComponentIds);

  const items = useMemo<MenuItem[]>(() => {
    const all = list ?? [];
    const top = topLevel(selected, all);
    const groups = top.filter((id) => all.find((c) => c.id === id)?.type === "group");
    const st = useStore.getState;
    const out: MenuItem[] = [];
    // Group: two or more free components (a group cannot hold a group in this version)
    if (groups.length === 0) out.push({ label: t("comp.group"), icon: <Folder className="size-3.5" />, disabled: !canGroup(top, all), hint: t("comp.groupNeedsTwo"), onSelect: () => st().setGroupDialog({ clipId: clip.id }) });
    if (groups.length > 0) out.push({ label: t("comp.ungroup"), icon: <FolderOpen className="size-3.5" />, onSelect: () => groups.forEach((g) => st().ungroup(clip.id, g)) });
    if (groups.length === 1 && top.length === 1) out.push({ label: t("comp.renameGroup"), icon: <Pencil className="size-3.5" />, onSelect: () => st().setGroupDialog({ clipId: clip.id, groupId: groups[0] }) });
    return out;
  }, [list, selected, clip.id, t]);

  const close = useCallback(onClose, [onClose]);
  return <ContextMenu at={at} items={items} onClose={close} />;
}
