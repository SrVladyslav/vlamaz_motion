import { Loader2, Mic, Square } from "lucide-react";
import { useT } from "@/i18n";
import type { DictateState } from "@/lib/useDictate";
import { cn } from "@/lib/utils";

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** While recording: a red dot with the elapsed time, and a waveform that scrolls in from the right, like a voice message. */
export function Recorder({ d }: { d: DictateState }) {
  return (
    <>
      <span className="flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums text-primary">
        <span className="size-2 animate-pulse rounded-full bg-primary" />
        {clock(d.seconds)}
        {d.busy && <Loader2 className="size-3 animate-spin text-subtle" />}
      </span>
      <div className="flex h-5 min-w-0 flex-1 items-center justify-end gap-[2px] overflow-hidden" aria-hidden>
        {d.levels.map((l, i) => (
          <span
            key={i}
            className="w-[2px] shrink-0 rounded-full bg-primary/80"
            style={{ height: `${Math.round(3 + Math.min(1, l) * 17)}px` }}
          />
        ))}
      </div>
    </>
  );
}

export function MicButton({ d, disabled }: { d: DictateState; disabled?: boolean }) {
  const t = useT();
  const waiting = d.starting || (d.busy && !d.recording);
  return (
    <button
      type="button"
      title={d.recording ? t("dictate.stop") : waiting ? t("dictate.working") : t("dictate.start")}
      aria-label={d.recording ? t("dictate.stop") : t("dictate.start")}
      aria-pressed={d.recording}
      disabled={disabled || waiting}
      // keep the caret and focus in the text field
      onMouseDown={(e) => e.preventDefault()}
      onClick={d.toggle}
      className={cn(
        "pointer-events-auto ml-auto flex size-6 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-60",
        d.recording
          ? "bg-primary text-primary-foreground hover:bg-primary/85"
          : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      {waiting ? <Loader2 className="size-3.5 animate-spin" /> : d.recording ? <Square className="size-3 fill-current" /> : <Mic className="size-3.5" />}
    </button>
  );
}
