import { LANGS, useLang, type Lang } from "@/i18n";
import { cn } from "@/lib/utils";

/** Simple inline-SVG flags (3:2). Drawn here so there are no image files and no CSP changes. */
function Flag({ lang }: { lang: Lang }) {
  const common = { viewBox: "0 0 30 20", className: "h-full w-full", preserveAspectRatio: "xMidYMid slice" as const };
  switch (lang) {
    case "en": // United States
      return (
        <svg {...common}>
          <rect width="30" height="20" fill="#fff" />
          <rect y="0.000" width="30" height="1.538" fill="#B22234" /><rect y="3.077" width="30" height="1.538" fill="#B22234" /><rect y="6.154" width="30" height="1.538" fill="#B22234" /><rect y="9.231" width="30" height="1.538" fill="#B22234" /><rect y="12.308" width="30" height="1.538" fill="#B22234" /><rect y="15.385" width="30" height="1.538" fill="#B22234" /><rect y="18.462" width="30" height="1.538" fill="#B22234" />
          <rect width="12.5" height="10.77" fill="#3C3B6E" />
          <circle cx="1.20" cy="1.20" r="0.38" fill="#fff" /><circle cx="3.30" cy="1.20" r="0.38" fill="#fff" /><circle cx="5.40" cy="1.20" r="0.38" fill="#fff" /><circle cx="7.50" cy="1.20" r="0.38" fill="#fff" /><circle cx="9.60" cy="1.20" r="0.38" fill="#fff" /><circle cx="2.25" cy="2.75" r="0.38" fill="#fff" /><circle cx="4.35" cy="2.75" r="0.38" fill="#fff" /><circle cx="6.45" cy="2.75" r="0.38" fill="#fff" /><circle cx="8.55" cy="2.75" r="0.38" fill="#fff" /><circle cx="1.20" cy="4.30" r="0.38" fill="#fff" /><circle cx="3.30" cy="4.30" r="0.38" fill="#fff" /><circle cx="5.40" cy="4.30" r="0.38" fill="#fff" /><circle cx="7.50" cy="4.30" r="0.38" fill="#fff" /><circle cx="9.60" cy="4.30" r="0.38" fill="#fff" /><circle cx="2.25" cy="5.85" r="0.38" fill="#fff" /><circle cx="4.35" cy="5.85" r="0.38" fill="#fff" /><circle cx="6.45" cy="5.85" r="0.38" fill="#fff" /><circle cx="8.55" cy="5.85" r="0.38" fill="#fff" /><circle cx="1.20" cy="7.40" r="0.38" fill="#fff" /><circle cx="3.30" cy="7.40" r="0.38" fill="#fff" /><circle cx="5.40" cy="7.40" r="0.38" fill="#fff" /><circle cx="7.50" cy="7.40" r="0.38" fill="#fff" /><circle cx="9.60" cy="7.40" r="0.38" fill="#fff" /><circle cx="2.25" cy="8.95" r="0.38" fill="#fff" /><circle cx="4.35" cy="8.95" r="0.38" fill="#fff" /><circle cx="6.45" cy="8.95" r="0.38" fill="#fff" /><circle cx="8.55" cy="8.95" r="0.38" fill="#fff" />
        </svg>
      );
    case "es":
      return (
        <svg {...common}>
          <rect width="30" height="20" fill="#AA151B" />
          <rect y="5" width="30" height="10" fill="#F1BF00" />
        </svg>
      );
    case "ru":
      return (
        <svg {...common}>
          <rect width="30" height="20" fill="#fff" />
          <rect y="6.67" width="30" height="6.67" fill="#0039A6" />
          <rect y="13.33" width="30" height="6.67" fill="#D52B1E" />
        </svg>
      );
    case "uk":
      return (
        <svg {...common}>
          <rect width="30" height="10" fill="#0057B7" />
          <rect y="10" width="30" height="10" fill="#FFD700" />
        </svg>
      );
  }
}

/** A row of rounded flag buttons; the selected language gets a ring. */
export function LanguagePicker({ className, size = "md" }: { className?: string; size?: "sm" | "md" }) {
  const lang = useLang((s) => s.lang);
  const setLang = useLang((s) => s.setLang);
  return (
    <div role="radiogroup" className={cn("flex items-center gap-2", className)}>
      {LANGS.map((l) => {
        const selected = l.id === lang;
        return (
          <button
            key={l.id}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={l.name}
            title={l.name}
            onClick={() => setLang(l.id)}
            className={cn(
              "overflow-hidden rounded-lg border-2 border-transparent opacity-70 outline-none transition hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/60",
              size === "md" ? "h-8 w-12" : "h-6 w-9",
              selected && "border-primary opacity-100",
            )}
          >
            <Flag lang={l.id} />
          </button>
        );
      })}
    </div>
  );
}
