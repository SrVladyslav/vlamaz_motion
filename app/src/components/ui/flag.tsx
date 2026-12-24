import type { Lang } from "@/i18n";
import { cn } from "@/lib/utils";

/**
 * Flags of the app's languages, drawn as SVG. Emoji flags are not used: Windows has no flag emoji
 * (it shows the two letters instead), and this app runs there.
 * English uses the UK flag. A flag stands for a language here, not for a country.
 */
const ART: Record<Lang, React.ReactNode> = {
  en: (
    <>
      <rect width="60" height="40" fill="#012169" />
      <path d="M0 0 60 40M60 0 0 40" stroke="#fff" strokeWidth="8" />
      <path d="M0 0 60 40M60 0 0 40" stroke="#C8102E" strokeWidth="3" />
      <path d="M30 0v40M0 20h60" stroke="#fff" strokeWidth="12" />
      <path d="M30 0v40M0 20h60" stroke="#C8102E" strokeWidth="7" />
    </>
  ),
  es: (
    <>
      <rect width="60" height="40" fill="#AA151B" />
      <rect y="10" width="60" height="20" fill="#F1BF00" />
    </>
  ),
  ru: (
    <>
      <rect width="60" height="40" fill="#fff" />
      <rect y="13.34" width="60" height="13.33" fill="#0039A6" />
      <rect y="26.67" width="60" height="13.33" fill="#D52B1E" />
    </>
  ),
  uk: (
    <>
      <rect width="60" height="20" fill="#0057B7" />
      <rect y="20" width="60" height="20" fill="#FFD700" />
    </>
  ),
};

export function Flag({ lang, name, className }: { lang: Lang; /** What it is called (read out and shown on hover). */ name: string; className?: string }) {
  return (
    <svg viewBox="0 0 60 40" role="img" aria-label={name} className={cn("inline-block h-3.5 w-[21px] shrink-0 overflow-hidden rounded-[3px] ring-1 ring-white/15", className)}>
      <title>{name}</title>
      {ART[lang]}
    </svg>
  );
}
