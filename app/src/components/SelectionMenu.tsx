import { ArrowDownToLine, ArrowUpToLine, ChevronDown, ChevronUp, Folder, FolderOpen, Pencil } from "lucide-react";
import { useCallback, useMemo } from "react";
import { ContextMenu, type MenuItem } from "@/components/ui/context-menu";
import { useT } from "@/i18n";
import { canGroup, topLevel } from "@/lib/groups";
import { canMove, effectiveOrder, readOrder, type Move } from "@/lib/style";
import { useStore } from "@/lib/store";
import type { Clip } from "@/lib/types";

/** The right-click menu for the current selection of `clip`: Group, Ungroup, Rename and the layer order. Shared by the video and the list. */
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
    // layer order: applies to every selected item, and is offered while at least one of them can still move that way
    // (the camera slot has no layer: its video is always drawn on top)
    const layered = selected.filter((id) => all.find((c) => c.id === id)?.type !== "camera");
    if (layered.length > 0) {
      const order = readOrder(clip.props);
      const rank = new Map(effectiveOrder(all, order).map((id, i) => [id, i]));
      const run = (to: Move) => {
        // the one that leads goes first, so a selection moves together
        const lead = [...layered].sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0));
        if (to === "front" || to === "forward") lead.reverse();
        for (const id of lead) st().moveLayer(clip.id, id, to);
      };
      const can = (to: Move) => layered.some((id) => canMove(all, order, id, to));
      out.push(
        { label: t("comp.order.front"), icon: <ArrowUpToLine className="size-3.5" />, disabled: !can("front"), onSelect: () => run("front") },
        { label: t("comp.order.forward"), icon: <ChevronUp className="size-3.5" />, disabled: !can("forward"), onSelect: () => run("forward") },
        { label: t("comp.order.backward"), icon: <ChevronDown className="size-3.5" />, disabled: !can("backward"), onSelect: () => run("backward") },
        { label: t("comp.order.back"), icon: <ArrowDownToLine className="size-3.5" />, disabled: !can("back"), onSelect: () => run("back") },
      );
    }
    return out;
  }, [list, selected, clip.id, clip.props, t]);

  const close = useCallback(onClose, [onClose]);
  return <ContextMenu at={at} items={items} onClose={close} />;
}
