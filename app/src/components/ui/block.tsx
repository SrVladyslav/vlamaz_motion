/** A titled, framed section of the Settings dialog. */
export function Block({ title, desc, children, actions }: { title: string; desc?: string; children: React.ReactNode; actions?: React.ReactNode }) {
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
