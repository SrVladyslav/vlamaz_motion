import { ArrowRight, BarChart3, ChevronDown, ChevronRight, CircleDot, Folder, Grid3x3, Hexagon, List, MousePointerClick, Move, Network, Rows3, RotateCcw, Shapes, Sigma, Square, Table, Type, TrendingUp, X } from "lucide-react";
import { useEffect, useState } from "react";
import { AskBox } from "@/components/AskBox";
import { SelectionMenu } from "@/components/SelectionMenu";
import { Label } from "@/components/ui/form";
import { InfoTip } from "@/components/ui/info-tip";
import { useT } from "@/i18n";
import { useStore } from "@/lib/store";
import type { Clip, ComponentInfo, LayoutOffsets } from "@/lib/types";
import { cn } from "@/lib/utils";

const ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  title: Type,
  text: Type,
  bullets: List,
  table: Table,
  bar: BarChart3,
  line: TrendingUp,
  scatter: CircleDot,
  matrix: Grid3x3,
  neural: Network,
  tokens: Rows3,
  block: Square,
  group: Folder,
  custom: Shapes,
  part: Hexagon,
  link: ArrowRight,
  math: Sigma,
};

const nameOf = (list: ComponentInfo[], id?: string) => list.find((c) => c.id === id)?.name ?? id ?? "?";

/**
 * Size multiplier and edge margin of the selected items (components and groups). Live in the
 * viewer, saved on release. With several items selected the field shows the first one's value and
 * setting it applies the value to every item.
 */
function SizeControls({ clip, items }: { clip: Clip; items: ComponentInfo[] }) {
  const t = useT();
  const { commit, setLayout } = useStore.getState();
  const c = items[0];
  const [scale, setScale] = useState(c.scale);
  const [margin, setMargin] = useState(c.margin);
  useEffect(() => {
    setScale(c.scale);
    setMargin(c.margin);
  }, [items.map((x) => x.id).join("\n"), c.scale, c.margin]);
  const layout = ((clip.props as Record<string, unknown> | null)?._layout ?? {}) as LayoutOffsets;

  const live = (patch: { scale?: number; margin?: number }) => {
    for (const it of items) useStore.getState().frameCommand?.({ type: "nudge", id: it.id, ...patch });
  };
  const save = (next: { scale: number; margin: number }) => {
    const out: LayoutOffsets = { ...layout };
    for (const it of items) {
      const entry: LayoutOffsets[string] = { dx: it.dx, dy: it.dy };
      if (next.scale !== 1) entry.scale = next.scale;
      if (next.margin && !it.local) entry.margin = next.margin;
      if (entry.dx || entry.dy || entry.scale || entry.margin) out[it.id] = entry;
      else delete out[it.id];
    }
    setLayout(clip.id, out, { commit: false });
  };
  const start = () => commit();
  const sc = (v: number) => Math.min(4, Math.max(0.2, Math.round(v * 100) / 100));
  const mg = (v: number) => Math.min(400, Math.max(0, Math.round(v)));

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between">
          <Label>{t("comp.size")}</Label>
          <div className="flex items-center gap-1 text-xs">
            <input
              type="number"
              step={0.05}
              min={0.2}
              max={4}
              value={scale}
              onFocus={start}
              onChange={(e) => {
                const v = sc(Number(e.target.value) || 1);
                setScale(v);
                live({ scale: v });
                save({ scale: v, margin });
              }}
              className="h-6 w-16 rounded-md border border-input bg-transparent px-1.5 text-right tabular-nums"
            />
            <span className="text-subtle">×</span>
          </div>
        </div>
        <input
          type="range"
          min={0.2}
          max={3}
          step={0.05}
          value={Math.min(3, scale)}
          onPointerDown={start}
          onChange={(e) => {
            const v = sc(Number(e.target.value));
            setScale(v);
            live({ scale: v });
          }}
          onPointerUp={() => save({ scale, margin })}
          onKeyUp={() => save({ scale, margin })}
        />
      </div>
      {!items.some((x) => x.local) && (
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <Label>{t("comp.margin")}</Label>
            <div className="flex items-center gap-1 text-xs">
              <input
                type="number"
                step={10}
                min={0}
                max={400}
                value={margin}
                onFocus={start}
                onChange={(e) => {
                  const v = mg(Number(e.target.value) || 0);
                  setMargin(v);
                  live({ margin: v });
                  save({ scale, margin: v });
                }}
                className="h-6 w-16 rounded-md border border-input bg-transparent px-1.5 text-right tabular-nums"
              />
              <span className="text-subtle">px</span>
            </div>
          </div>
          <input
            type="range"
            min={0}
            max={300}
            step={10}
            value={Math.min(300, margin)}
            onPointerDown={start}
            onChange={(e) => {
              const v = mg(Number(e.target.value));
              setMargin(v);
              live({ margin: v });
            }}
            onPointerUp={() => save({ scale, margin })}
            onKeyUp={() => save({ scale, margin })}
          />
          <p className="text-[11px] leading-snug text-subtle">{t("comp.marginHint")}</p>
        </div>
      )}
      {items.some((x) => x.scale !== 1 || x.margin > 0) && (
        <button
          className="self-start text-[11px] text-primary underline-offset-2 hover:underline"
          onClick={() => {
            commit();
            setScale(1);
            setMargin(0);
            live({ scale: 1, margin: 0 });
            save({ scale: 1, margin: 0 });
          }}
        >
          {t("comp.resetSize")}
        </button>
      )}
    </div>
  );
}

/**
 * Tree of the clip's components. A click selects one (and highlights it in the viewer), Ctrl+click
 * adds or removes it, right-click opens Group / Ungroup. A group is a parent row over its members.
 */
export function ComponentsTab({ clip }: { clip: Clip }) {
  const t = useT();
  const list = useStore((s) => s.componentsByClip[clip.id]) ?? [];
  const selectedIds = useStore((s) => s.selectedComponentIds);
  const { selectComponent, selectComponents, toggleComponent, setLayout } = useStore.getState();
  const items = selectedIds.map((id) => list.find((c) => c.id === id)).filter((c): c is ComponentInfo => !!c);
  const movable = items.filter((c) => c.movable);
  const layout = ((clip.props as Record<string, unknown> | null)?._layout ?? {}) as LayoutOffsets;
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);

  const reset = (id: string) => {
    const { [id]: _drop, ...rest } = layout;
    void _drop;
    setLayout(clip.id, rest);
    useStore.getState().frameCommand?.({ type: "nudge", id, dx: 0, dy: 0, scale: 1, margin: 0 });
  };

  const isSel = (id: string) => selectedIds.includes(id);
  const click = (e: React.MouseEvent, id: string) => {
    if (e.ctrlKey || e.metaKey) return toggleComponent(id);
    selectComponent(selectedIds.length === 1 && isSel(id) ? null : id);
  };
  const context = (e: React.MouseEvent, id: string) => {
    e.preventDefault();
    if (!isSel(id)) selectComponent(id);
    setMenuAt({ x: e.clientX, y: e.clientY });
  };

  const row = (c: ComponentInfo) => {
    const Icon = ICON[c.type] ?? Square;
    const moved = !!(c.dx || c.dy || c.scale !== 1 || c.margin);
    const sel = isSel(c.id);
    // inside a selected group or figure, at any depth
    let viaGroup = false;
    for (let p = c.group, i = 0; p && i < 8; i++) {
      if (isSel(p)) viaGroup = true;
      p = list.find((x) => x.id === p)?.group;
    }
    const isParent = !!c.members?.length;
    return (
      <div key={c.id} className="group flex items-center">
        {isParent && (
          <button
            aria-label={collapsed.has(c.id) ? "expand" : "collapse"}
            onClick={() => setCollapsed((s) => (s.has(c.id) ? new Set([...s].filter((x) => x !== c.id)) : new Set(s).add(c.id)))}
            className="p-0.5 text-subtle hover:text-foreground"
          >
            {collapsed.has(c.id) ? <ChevronRight className="size-3" /> : <ChevronDown className="size-3" />}
          </button>
        )}
        <button
          role="treeitem"
          aria-selected={sel}
          onClick={(e) => click(e, c.id)}
          onContextMenu={(e) => context(e, c.id)}
          className={cn("flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-white/5", sel && "bg-primary/15 text-foreground ring-1 ring-primary/40", !sel && viaGroup && "bg-primary/5")}
        >
          <Icon className={cn("size-3.5 shrink-0", sel || viaGroup ? "text-primary" : "text-muted-foreground")} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{c.name}</span>
            <span className="block truncate text-[10px] text-subtle">
              {c.type === "group" ? t("comp.groupOf", { n: c.members?.length ?? 0 }) : isParent ? t("comp.figureOf", { n: c.members?.length ?? 0 }) : c.type === "link" ? `${nameOf(list, c.from)} → ${nameOf(list, c.to)}` : c.text || c.type}
            </span>
          </span>
          {moved && <Move className="size-3 shrink-0 text-cyan" aria-label={t("comp.moved")} />}
        </button>
        {moved && (
          <button title={t("comp.resetPos")} onClick={() => reset(c.id)} className="p-1 text-subtle opacity-0 hover:text-foreground group-hover:opacity-100">
            <RotateCcw className="size-3" />
          </button>
        )}
      </div>
    );
  };

  // Rows in list order. A group or a figure is drawn where its first member is, with its members under it
  // (a figure can sit inside a group, so this nests).
  const node = (c: ComponentInfo): React.ReactNode => {
    const kids = (c.members ?? []).map((m) => list.find((x) => x.id === m)).filter((m): m is ComponentInfo => !!m);
    if (!kids.length) return row(c);
    return (
      <div key={c.id} className="flex flex-col">
        {row(c)}
        {!collapsed.has(c.id) && <div className="ml-4 flex flex-col border-l border-border pl-1.5">{kids.map(node)}</div>}
      </div>
    );
  };
  const rows: React.ReactNode[] = [];
  const done = new Set<string>();
  for (const c of list) {
    let top = c;
    for (let i = 0; i < 8 && top.group; i++) top = list.find((x) => x.id === top.group) ?? top;
    if (done.has(top.id)) continue;
    done.add(top.id);
    rows.push(node(top));
  }
  const total = list.filter((c) => c.type !== "group" && !c.local).length;

  return (
    <div className="flex flex-col">
      <div className="border-b border-border px-3 py-3">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-subtle">{t("comp.title")}</h3>
          <InfoTip label={t("comp.info")}>{t("comp.multiHint")}</InfoTip>
        </div>
        {clip.current < 0 ? (
          <p className="text-xs text-subtle">{t("comp.generateFirst")}</p>
        ) : list.length === 0 ? (
          <p className="text-xs leading-snug text-subtle">
            {t("comp.none")}
          </p>
        ) : (
          <div role="tree" aria-multiselectable className="flex flex-col">
            <button
              onClick={() => selectComponents([])}
              className={cn("flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium hover:bg-white/5", items.length === 0 && "bg-white/5")}
            >
              <MousePointerClick className="size-3.5 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{clip.name}</span>
              <span className="text-[10px] text-subtle">{total}</span>
            </button>
            {items.length > 1 && (
              <div className="mx-2 mt-1 flex items-center justify-between rounded-md bg-primary/10 px-2 py-1 text-[11px] text-primary">
                <span>{t("comp.selectedCount", { n: items.length })}</span>
                <button title={t("comp.clearSelection")} onClick={() => selectComponents([])} className="hover:text-foreground">
                  <X className="size-3" />
                </button>
              </div>
            )}
            <div className="ml-3 flex flex-col border-l border-border pl-1.5">{rows}</div>
          </div>
        )}
      </div>
      {movable.length > 0 && (
        <div className="border-b border-border px-3 py-3">
          <h3 className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-subtle">
            {movable.length === 1 ? t("comp.sizeAndSpacing", { name: movable[0].name }) : t("comp.sizeAndSpacingMany", { n: movable.length })}
          </h3>
          <SizeControls clip={clip} items={movable} />
        </div>
      )}
      {clip.current >= 0 && (
        <div className="border-b border-border px-3 py-3">
          <AskBox clip={clip} targets={items} onClear={() => selectComponents([])} />
        </div>
      )}
      <SelectionMenu clip={clip} at={menuAt} onClose={() => setMenuAt(null)} />
    </div>
  );
}
