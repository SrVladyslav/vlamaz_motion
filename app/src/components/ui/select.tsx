import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

export interface Option {
  value: string;
  label: string;
}

/**
 * A select driven by an options array, in the Vlamaz style: a rounded-xl field on the panel colour
 * with the small `label` above the value inside it (like the Vlamaz web form), and a list on the same
 * colour where the highlighted row turns light and the selected one carries a gold check.
 */
export function Select({
  value,
  onValueChange,
  options,
  placeholder,
  className,
  disabled,
  label,
}: {
  value: string | null | undefined;
  onValueChange: (v: string) => void;
  options: Option[];
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  /** Small caption inside the field, above the value. Without it the field is a single compact line. */
  label?: React.ReactNode;
}) {
  return (
    <SelectPrimitive.Root value={value ?? undefined} onValueChange={onValueChange} disabled={disabled}>
      <SelectPrimitive.Trigger
        className={cn(
          "group flex w-full items-center justify-between gap-2 rounded-xl border-2 border-input bg-panel px-3.5 text-left outline-none transition-colors hover:border-white/25 focus-visible:border-primary/70 focus-visible:ring-1 focus-visible:ring-primary/70 data-[state=open]:border-primary/70 disabled:cursor-not-allowed disabled:opacity-50",
          label ? "h-11" : "h-10",
          className,
        )}
      >
        <span className="flex min-w-0 flex-col items-start">
          {label && <span className="text-[10px] font-medium leading-tight text-subtle">{label}</span>}
          <span className="max-w-full truncate text-[13px] font-medium leading-tight text-foreground group-data-[placeholder]:text-subtle">
            <SelectPrimitive.Value placeholder={placeholder ?? "Select…"} />
          </span>
        </span>
        <SelectPrimitive.Icon asChild>
          <ChevronDown className="size-3.5 shrink-0 text-subtle transition-transform duration-200 group-data-[state=open]:rotate-180" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={4}
          className="z-[60] max-h-72 w-[var(--radix-select-trigger-width)] min-w-32 overflow-hidden rounded-xl border border-input bg-panel p-1 shadow-xl"
        >
          <SelectPrimitive.Viewport>
            {options.map((o) => (
              <SelectPrimitive.Item
                key={o.value}
                value={o.value}
                className="relative flex w-full cursor-pointer select-none items-center justify-between gap-2 rounded-lg px-3 py-2 text-[13px] text-foreground outline-none transition-colors data-[disabled]:pointer-events-none data-[highlighted]:bg-foreground data-[highlighted]:text-background data-[disabled]:opacity-50"
              >
                <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator>
                  <Check className="size-3.5 text-primary" />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
