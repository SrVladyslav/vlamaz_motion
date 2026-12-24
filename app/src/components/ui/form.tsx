import * as LabelPrimitive from "@radix-ui/react-label";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import * as React from "react";
import { cn } from "@/lib/utils";
import { useDictate } from "@/lib/useDictate";
import { MicButton, Recorder } from "@/components/ui/dictation";

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      "h-10 w-full min-w-0 rounded-xl border-2 border-input bg-panel px-3.5 text-[13px] text-foreground outline-none transition-colors placeholder:text-subtle focus-visible:border-primary/70 focus-visible:ring-1 focus-visible:ring-primary/70 disabled:opacity-50",
      className,
    )}
    {...props}
  />
));
Input.displayName = "Input";

type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
  /** Shown inside the field, bottom left (a word count, for example). */
  counter?: React.ReactNode;
  /** Adds a microphone button, bottom right, that types what you say (needs the speech engine and a model). */
  dictation?: boolean;
};

const TEXTAREA_CLASS =
  "block min-h-16 w-full resize-none bg-panel text-[13px] leading-relaxed text-foreground outline-none transition-colors placeholder:text-subtle disabled:opacity-50 rounded-xl border-2 border-input px-3.5 py-3 focus-visible:border-primary/70 focus-visible:ring-1 focus-visible:ring-primary/70";

const setRef = <T,>(ref: React.ForwardedRef<T>, el: T | null) => {
  if (typeof ref === "function") ref(el);
  else if (ref) ref.current = el;
};

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, counter, dictation = false, ...props }, ref) => {
    if (counter == null && !dictation) {
      return <textarea ref={ref} className={cn(TEXTAREA_CLASS, className)} {...props} />;
    }
    return (
      <FootedTextarea ref={ref} className={className} counter={counter} dictation={dictation} {...props} />
    );
  },
);

/** A textarea with a footer row inside it: the counter on the left, the microphone on the right. */
const FootedTextarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, counter, dictation = false, onSelect, ...props }, ref) => {
    const inner = React.useRef<HTMLTextAreaElement | null>(null);
    const d = useDictate(inner, dictation);
    const showMic = dictation && d.available;
    return (
      <div className="relative">
        <textarea
          ref={(el) => {
            inner.current = el;
            setRef(ref, el);
          }}
          className={cn(TEXTAREA_CLASS, className, "pb-8")}
          onSelect={(e) => {
            d.rememberCaret(e.currentTarget.selectionStart);
            onSelect?.(e);
          }}
          {...props}
        />
        <div className="pointer-events-none absolute inset-x-[2px] bottom-[2px] flex h-7 items-center gap-2 rounded-b-[10px] bg-panel pl-3 pr-1.5">
          {d.recording ? (
            <Recorder d={d} />
          ) : (
            <span className="min-w-0 truncate text-[11px] text-subtle">{counter}</span>
          )}
          {showMic && <MicButton d={d} disabled={props.disabled} />}
        </div>
      </div>
    );
  },
);
FootedTextarea.displayName = "FootedTextarea";
Textarea.displayName = "Textarea";

export const Label = React.forwardRef<
  React.ElementRef<typeof LabelPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof LabelPrimitive.Root>
>(({ className, ...props }, ref) => (
  <LabelPrimitive.Root
    ref={ref}
    className={cn(
      "text-[11px] font-medium uppercase tracking-wider text-subtle",
      className,
    )}
    {...props}
  />
));
Label.displayName = "Label";

export const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitive.Root
    ref={ref}
    className={cn(
      "peer inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent bg-muted transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=checked]:bg-primary disabled:cursor-not-allowed disabled:opacity-45",
      className,
    )}
    {...props}
  >
    <SwitchPrimitive.Thumb className="pointer-events-none block size-4 rounded-full bg-foreground shadow transition-transform data-[state=checked]:translate-x-[17px] data-[state=checked]:bg-primary-foreground data-[state=unchecked]:translate-x-0.5" />
  </SwitchPrimitive.Root>
));
Switch.displayName = "Switch";

/** A segmented two-or-more choice, like shadcn's toggle group. */
export function Segmented<T extends string | number>({
  value,
  onChange,
  options,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: React.ReactNode }[];
  className?: string;
}) {
  return (
    <div
      className={cn(
        "inline-flex w-full border-input bg-panel p-0.5",
        "rounded-xl border-2",
        className,
      )}
    >
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          onClick={() => onChange(o.value)}
          className={cn(
            "h-6 flex-1 rounded-lg px-2 text-xs font-medium transition-colors",
            o.value === value
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Badge({
  className,
  tone = "default",
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & {
  tone?: "default" | "primary" | "success" | "danger" | "cyan";
}) {
  const tones = {
    default: "border-input text-muted-foreground",
    primary: "border-primary/50 bg-primary/10 text-primary",
    success: "border-success/40 bg-success/10 text-success",
    danger: "border-destructive/40 bg-destructive/10 text-destructive",
    cyan: "border-cyan/40 bg-cyan/10 text-cyan",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium leading-none",
        tones[tone],
        className,
      )}
      {...props}
    />
  );
}
