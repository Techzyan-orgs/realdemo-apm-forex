import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { Logo } from "@/components/Logo";
import { cn } from "@/lib/format";

type Tab = "live" | "history" | "banners" | "business";
const TABS: { key: Tab; label: string; href: string; newTab: boolean }[] = [
  { key: "live", label: "Live Orders", href: "/admin", newTab: false },
  { key: "history", label: "Order History", href: "/admin/history", newTab: true },
  { key: "banners", label: "Banners", href: "/admin/banners", newTab: true },
  { key: "business", label: "Business details", href: "/admin/business", newTab: true },
];

/** Left-aligned title + tab bar. Live Orders opens in the same tab; the other sections open new tabs. */
export function AdminHeader({ active, title, right, children }: { active?: Tab; title: string; right?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-6 gap-y-2 px-3 pt-4 sm:px-6">
        <div className="mr-auto flex items-center gap-3">
          {/* the drawing has empty space on its right */}
          <Logo className="-mr-4 h-8 shrink-0" />
          <h1 className="font-display text-lg font-semibold text-ink">{title}</h1>
        </div>
        {right}
      </div>
      {children}
      <nav aria-label="Admin sections" className="mx-auto flex max-w-[1600px] overflow-x-auto px-3 sm:gap-1 sm:px-6">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={t.href}
            {...(t.newTab && active !== t.key ? { target: "_blank", rel: "noopener" } : {})}
            aria-current={active === t.key ? "page" : undefined}
            className={cn(
              "inline-flex items-center shrink-0 gap-1 border-b-2 px-1.5 py-2.5 text-xs whitespace-nowrap sm:gap-1.5 sm:px-3 sm:text-sm font-medium transition-colors",
              active === t.key ? "border-accent text-accent" : "border-transparent text-ink-muted hover:text-ink",
            )}
          >
            {t.label}
            {t.newTab && active !== t.key && (
              <>
                {/* no room for the icon on a phone */}
                <ExternalLink className="hidden h-3 w-3 sm:block" aria-hidden="true" />
                <span className="sr-only">(opens in a new tab)</span>
              </>
            )}
          </Link>
        ))}
      </nav>
    </header>
  );
}
