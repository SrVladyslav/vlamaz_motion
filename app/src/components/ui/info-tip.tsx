import { Info } from "lucide-react";
import type { ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

/** A small "i" button that shows `children` in a popup on hover or keyboard focus. `label` names the button for screen readers. */
export function InfoTip({ children, label }: { children: ReactNode; label: string }) {
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" aria-label={label} className="shrink-0 rounded-md p-0.5 text-subtle transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:outline-none">
            <Info className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" align="end">
          {children}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
