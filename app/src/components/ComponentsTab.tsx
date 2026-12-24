import { ArrowRight, BarChart3, Camera, ChevronDown, ChevronRight, CircleDot, Code2, Folder, Gauge, GitCompare, Globe, Grid3x3, Hexagon, List, MessageSquare, Milestone, MousePointerClick, Move, Network, PieChart, Rows3, RotateCcw, Shapes, Sigma, Square, Table, Terminal, Type, TrendingUp, Workflow, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AskBox } from "@/components/AskBox";
import { ComponentProps } from "@/components/ComponentProps";
import { SelectionMenu } from "@/components/SelectionMenu";
import { Label } from "@/components/ui/form";
import { InfoTip } from "@/components/ui/info-tip";
import { useT } from "@/i18n";
import { effectiveOrder, readOrder, type Move as LayerMove } from "@/lib/style";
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
  code: Code2,
  diff: GitCompare,
  terminal: Terminal,
  browser: Globe,
  stat: Gauge,
  callout: MessageSquare,
  timeline: Milestone,
  flow: Workflow,
  pie: PieChart,
  camera: Camera,
};

const nameOf = (list: ComponentInfo[], id?: string) => list.find((c) => c.id === id)?.name ?? id ?? "?";

/**
 * Size multiplier and edge margin of the selected items (components and groups). Live in the
 * viewer, saved on release. With several items selected the field shows the first one's value and
 * setting it applies the value to every item.
 */
export function SizeControls({ clip, items, parts = ["size", "margin"] }: { clip: Clip; items: ComponentInfo[]; parts?: ("size" | "margin")[] }) {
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

  const showSize = parts.includes("size");
  const showMargin = parts.includes("margin");
  const both = showSize && showMargin;

  return (
    <div className="flex flex-col gap-2.5">
      {showSize && <div className="flex flex-col gap-1">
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
      </div>}
      {showMargin && !items.some((x) => x.local) && (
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
      {items.some((x) => (showSize && x.scale !== 1) || (showMargin && x.margin > 0)) && (
        <button
          className="self-start text-[11px] text-primary underline-offset-2 hover:underline"
          onClick={() => {
            commit();
            const ns = showSize ? 1 : scale;
            const nm = showMargin ? 0 : margin;
            setScale(ns);
            setMargin(nm);
            live({ scale: ns, margin: nm });
            save({ scale: ns, margin: nm });
          }}
        >
          {both ? t("comp.resetSize") : showSize ? t("comp.resetScale") : t("comp.resetMargin")}
        </button>
      )}
    </div>
  );
}

/** Same parent (the same group or figure, or the top level). */
const sameParent = (a: ComponentInfo | undefined, b: ComponentInfo | undefined) => (a?.group ?? null) === (b?.group ?? null);

/**
 * Tree of the clip's components, front layer first (like the layers of Figma). A click selects one (and highlights
 * it in the viewer), Ctrl+click adds or removes it, right-click opens Group / Ungroup and the layer order. Dragging
 * a row up or down changes what is in front of what. A selected row (or one inside a selected group) has an arrow
 * that opens its properties.
 */
export function ComponentsTab({ clip }: { clip: Clip }) {
  const t = useT();
  const list = useStore((s) => s.componentsByClip[clip.id]) ?? [];
  const selectedIds = useStore((s) => s.selectedComponentIds);
  const { selectComponent, selectComponents, toggleComponent, setLayout, moveLayer } = useStore.getState();
  const items = selectedIds.map((id) => list.find((c) => c.id === id)).filter((c): c is ComponentInfo => !!c);
  const movable = items.filter((c) => c.movable);
  const layout = ((clip.props as Record<string, unknown> | null)?._layout ?? {}) as LayoutOffsets;
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const rowEls = useRef(new Map<string, HTMLElement>());
  const justDragged = useRef(false);

  // back to front, every component of the clip
  const eff = effectiveOrder(list, readOrder(clip.props));
  const rank = new Map(eff.map((id, i) => [id, i]));
  // the camera slot has no layer of its own: its video is always on top
  const place = (c: ComponentInfo) => (c.type === "camera" ? Infinity : rank.get(c.id) ?? 0);
  const front = (a: ComponentInfo, b: ComponentInfo) => place(b) - place(a);

  const reset = (id: string) => {
    const { [id]: _drop, ...rest } = layout;
    void _drop;
    setLayout(clip.id, rest);
    useStore.getState().frameCommand?.({ type: "nudge", id, dx: 0, dy: 0, scale: 1, margin: 0 });
  };

  const isSel = (id: string) => selectedIds.includes(id);
  const click = (e: React.MouseEvent, id: string) => {
    if (justDragged.current) return;
    if (e.ctrlKey || e.metaKey) return toggleComponent(id);
    selectComponent(selectedIds.length === 1 && isSel(id) ? null : id);
  };
  const context = (e: React.MouseEvent, id: string) => {
    e.preventDefault();
    if (!isSel(id)) selectComponent(id);
    setMenuAt({ x: e.clientX, y: e.clientY });
  };

  // ---- layer order: drag a row among its siblings
  const [dnd, setDnd] = useState<{ id: string; over: string | null; pos: "above" | "below" } | null>(null);
  const startDrag = (e: React.PointerEvent, c: ComponentInfo) => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || c.type === "camera") return;
    if ((e.target as HTMLElement).closest("[data-nodrag]")) return;
    const sx = e.clientX;
    const sy = e.clientY;
    const sibs = list.filter((x) => x.id !== c.id && sameParent(x, c));
    let active = false;
    let hit: { id: string; pos: "above" | "below" } | null = null;
    const move = (ev: PointerEvent) => {
      if (!active) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
        active = true;
      }
      let best: { id: string; d: number; pos: "above" | "below" } | null = null;
      for (const x of sibs) {
        const r = rowEls.current.get(x.id)?.getBoundingClientRect();
        if (!r) continue;
        const mid = (r.top + r.bottom) / 2;
        const d = Math.abs(ev.clientY - mid);
        if (!best || d < best.d) best = { id: x.id, d, pos: ev.clientY < mid ? "above" : "below" };
      }
      hit = best ? { id: best.id, pos: best.pos } : null;
      setDnd({ id: c.id, over: hit?.id ?? null, pos: hit?.pos ?? "above" });
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (active) {
        justDragged.current = true;
        setTimeout(() => (justDragged.current = false), 0);
        if (hit) {
          // the row shown above a sibling is in front of it, which is a higher place in the back-to-front order
          const arr = eff.filter((id) => id !== c.id && sibs.some((x) => x.id === id));
          const at = arr.indexOf(hit.id);
          moveLayer(clip.id, c.id, hit.pos === "above" ? at + 1 : at);
        }
      }
      setDnd(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  // Ctrl+] / Ctrl+[ step the selection forward / backward, with Shift to the very front / back
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || (e.key !== "]" && e.key !== "[" && e.key !== "}" && e.key !== "{")) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return;
      const st = useStore.getState();
      const ids = st.selectedComponentIds;
      if (!ids.length || st.selectedClipId !== clip.id) return;
      e.preventDefault();
      const fwd = e.key === "]" || e.key === "}";
      const to: LayerMove = e.shiftKey ? (fwd ? "front" : "back") : fwd ? "forward" : "backward";
      // the one that leads goes first, so a selection moves together
      const lead = [...ids].sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0));
      if (fwd) lead.reverse();
      for (const id of lead) st.moveLayer(clip.id, id, to);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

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
    const hasProps = c.type === "group" || !!c.caps?.length || c.movable;
    const eligible = (sel || viaGroup) && hasProps;
    const isOpen = eligible && open.has(c.id);
    const toggleOpen = () => setOpen((o) => (o.has(c.id) ? new Set([...o].filter((x) => x !== c.id)) : new Set(o).add(c.id)));
    const dropHere = dnd?.over === c.id;
    return (
      <div key={c.id} className="flex flex-col">
        <div
          ref={(el) => {
            if (el) rowEls.current.set(c.id, el);
            else rowEls.current.delete(c.id);
          }}
          onPointerDown={(e) => startDrag(e, c)}
          className={cn("group relative flex select-none items-center", dnd?.id === c.id && "opacity-40")}
        >
          {dropHere && <div className={cn("pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded bg-primary", dnd?.pos === "above" ? "-top-px" : "-bottom-px")} />}
          {isParent && (
            <button
              data-nodrag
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
              <span className="block truncate font-medium">{c.type === "camera" ? t("comp.cameraName") : c.name}</span>
              <span className="block truncate text-[10px] text-subtle">
                {c.type === "group" ? t("comp.groupOf", { n: c.members?.length ?? 0 }) : isParent ? t("comp.figureOf", { n: c.members?.length ?? 0 }) : c.type === "link" ? `${nameOf(list, c.from)} → ${nameOf(list, c.to)}` : c.type === "camera" ? t("comp.cameraSlot") : c.text || c.type}
              </span>
            </span>
            {moved && <Move className="size-3 shrink-0 text-cyan" aria-label={t("comp.moved")} />}
          </button>
          {moved && (
            <button data-nodrag title={t("comp.resetPos")} onClick={() => reset(c.id)} className="p-1 text-subtle opacity-0 hover:text-foreground group-hover:opacity-100">
              <RotateCcw className="size-3" />
            </button>
          )}
          {eligible && (
            <button
              data-nodrag
              aria-expanded={isOpen}
              title={isOpen ? t("comp.collapse") : t("comp.expand")}
              aria-label={isOpen ? t("comp.collapse") : t("comp.expand")}
              onClick={toggleOpen}
              className="rounded-md p-1 text-primary hover:bg-white/10"
            >
              <ChevronDown className={cn("size-4 transition-transform duration-200", isOpen && "rotate-180")} />
            </button>
          )}
        </div>
        {eligible && (
          <div className={cn("grid transition-[grid-template-rows] duration-200 ease-out", isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
            <div className="min-h-0 overflow-hidden" style={{ visibility: isOpen ? "visible" : "hidden", transition: `visibility 0s linear ${isOpen ? 0 : 200}ms` }}>
              <div className="my-1.5 ml-1 rounded-lg border border-border bg-panel/50 p-2.5">
                <ComponentProps
                  clip={clip}
                  item={c}
                  size={<SizeControls clip={clip} items={[c]} parts={["size"]} />}
                  margin={<SizeControls clip={clip} items={[c]} parts={["margin"]} />}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  // A group or a figure has its members under it (a figure can sit inside a group, so this nests). Front layer first.
  const node = (c: ComponentInfo): React.ReactNode => {
    const kids = (c.members ?? []).map((m) => list.find((x) => x.id === m)).filter((m): m is ComponentInfo => !!m).sort(front);
    if (!kids.length) return row(c);
    return (
      <div key={c.id} className="flex flex-col">
        {row(c)}
        {!collapsed.has(c.id) && <div className="ml-4 flex flex-col border-l border-border pl-1.5">{kids.map(node)}</div>}
      </div>
    );
  };
  const top = list.filter((c) => !c.group || !list.some((x) => x.id === c.group)).sort(front);
  const rows = top.map(node);
  const total = list.filter((c) => c.type !== "group" && !c.local).length;

  return (
    <div className="flex flex-col">
      <div className="border-b border-border px-3 py-3">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-subtle">{t("comp.title")}</h3>
          <InfoTip label={t("comp.info")}>
            {t("comp.multiHint")} {t("comp.layersHint")}
          </InfoTip>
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
      {movable.length > 1 && (
        <div className="border-b border-border px-3 py-3">
          <h3 className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-subtle">{t("comp.sizeAndSpacingMany", { n: movable.length })}</h3>
          <SizeControls clip={clip} items={movable} />
        </div>
      )}
      {clip.current >= 0 && (
        <div className="border-b border-border px-3 py-3">
          <AskBox clip={clip} targets={items.filter((c) => c.type !== "camera")} onClear={() => selectComponents([])} />
        </div>
      )}
      <SelectionMenu clip={clip} at={menuAt} onClose={() => setMenuAt(null)} />
    </div>
  );
}
