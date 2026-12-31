import { Info } from "lucide-react";
import { SITE, SUPPORT_PHONES } from "@/lib/site";

/** Static legal page shell. The wording still needs the client's sign-off: see COMPLIANCE_TODO.md. */
export function LegalPage({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto max-w-3xl px-4 py-14 sm:px-6 sm:py-20">
      <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">{title}</h1>
      <p className="mt-2 text-sm text-ink-muted">Last updated: {updated}</p>
      <div className="mt-8 space-y-6 text-[15px] leading-7 text-ink/85 [&_h2]:mt-10 [&_h2]:font-display [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-ink [&_li]:ml-5 [&_li]:list-disc [&_ul]:space-y-1.5">
        {children}
      </div>
      <div role="note" className="mt-12 flex items-start gap-3 rounded-2xl border border-line bg-accent-soft px-4 py-3 text-sm text-ink" data-testid="legal-contact">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
        <p>
          We may update this page. If anything is unclear, please contact the store before you order: {SUPPORT_PHONES.join(" or ")}, {SITE.email}.
        </p>
      </div>
    </main>
  );
}
