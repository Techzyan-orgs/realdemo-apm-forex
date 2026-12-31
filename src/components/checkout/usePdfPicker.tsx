"use client";
/**
 * Asks what only the customer knows about a picked PDF: its password, and which pages to use when it has
 * more than fit. `pick()` opens the dialog only when needed and resolves with one picture per page, or null
 * if the customer closes it.
 */
import { Check, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { cn } from "@/lib/format";
import { openPdf, pagesAllowed, PDF_ERRORS, type OpenPdf } from "@/lib/pdfPages";
import { PrepareError } from "@/lib/prepareImage";

/** pages offered in the dialog; the useful ones of a ticket or bill come first */
const MAX_SHOWN = 20;

type Ask = { step: "password"; wrong: boolean; name: string } | { step: "pages"; pdf: OpenPdf; max: number; name: string };

function Thumb({ pdf, page, on, disabled, onToggle }: { pdf: OpenPdf; page: number; on: boolean; disabled: boolean; onToggle: () => void }) {
  const box = useRef<HTMLSpanElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  useEffect(() => {
    let live = true;
    pdf.thumbnail(page, 220).then(
      (c) => {
        if (!live) return;
        c.className = "h-full w-full object-contain";
        box.current?.replaceChildren(c);
        setState("ready");
      },
      () => live && setState("failed"),
    );
    return () => {
      live = false;
    };
  }, [pdf, page]);
  return (
    <button type="button" role="checkbox" aria-checked={on} aria-label={`Page ${page}`} disabled={disabled && !on} onClick={onToggle} data-testid={`pdf-page-${page}`}
      className={cn("relative rounded-xl border-2 bg-white p-1.5 text-left transition disabled:opacity-45", on ? "border-accent" : "border-line hover:border-ink/30")}>
      <span className="relative block aspect-[3/4] w-full overflow-hidden">
        <span ref={box} className="absolute inset-0" />
        {state !== "ready" && <span className="absolute inset-0 grid place-items-center text-xs text-ink-muted">{state === "loading" ? <Loader2 className="h-4 w-4 animate-spin" /> : "No preview"}</span>}
      </span>
      <span className="mt-1 block text-center text-xs font-medium text-ink">Page {page}</span>
      {on && (
        <span className="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full bg-accent text-accent-ink">
          <Check className="h-4 w-4" aria-hidden="true" />
        </span>
      )}
    </button>
  );
}

export function usePdfPicker(label: string) {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [password, setPassword] = useState("");
  const [chosen, setChosen] = useState<number[]>([]);
  const answer = useRef<((v: string | number[] | null) => void) | null>(null);
  const reply = (v: string | number[] | null) => {
    setAsk(null);
    answer.current?.(v);
    answer.current = null;
  };
  const question = <T,>(a: Ask) =>
    new Promise<T | null>((resolve) => {
      answer.current = resolve as (v: string | number[] | null) => void;
      setPassword("");
      setChosen([]);
      setAsk(a);
    });
  // the form went away (order placed, page left): do not leave the PDF open
  useEffect(() => () => answer.current?.(null), []);

  const pick = async (file: File, room: number): Promise<File[] | null> => {
    let opened = await openPdf(file);
    while (!opened.ok) {
      const given = await question<string>({ step: "password", wrong: opened.reason === "WRONG_PASSWORD", name: file.name });
      if (given === null) return null;
      opened = await openPdf(file, given);
    }
    const { pdf } = opened;
    try {
      const max = pagesAllowed(room);
      const pages = pdf.pages <= max ? Array.from({ length: pdf.pages }, (_, i) => i + 1) : await question<number[]>({ step: "pages", pdf, max, name: file.name });
      if (!pages?.length) return null;
      const out: File[] = [];
      for (const n of pages) {
        const made = await pdf.toFile(n, file.name);
        if (made) out.push(made);
      }
      if (!out.length) throw new PrepareError(PDF_ERRORS.empty);
      return out;
    } finally {
      pdf.close();
    }
  };

  const pages = ask?.step === "pages" ? ask : null;
  const toggle = (n: number) => setChosen((c) => (c.includes(n) ? c.filter((x) => x !== n) : pages!.max === 1 ? [n] : [...c, n].sort((a, b) => a - b)));

  const dialog = (
    <Modal open={!!ask} onOpenChange={(o) => !o && reply(null)} onInteractOutside={(e) => e.preventDefault()} mobileSheet={!!pages} size={pages ? "lg" : "sm"}
      title={ask?.step === "password" ? "This PDF is locked" : "Choose the pages to send"}
      description={ask ? `${label}: ${ask.name}` : undefined}>
      {ask?.step === "password" && (
        <form className="space-y-4 px-5 py-5" data-testid="pdf-password-dialog" noValidate
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation(); // not the KYC form around it
            if (password) reply(password);
          }}>
          <Field label="Password of the PDF" required error={ask.wrong ? "That password is not correct. Please try again." : undefined} hint="The password stays on your device.">
            {({ id, describedBy, invalid }) => (
              <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} data-testid="pdf-password" />
            )}
          </Field>
          <Button type="submit" size="lg" className="w-full" disabled={!password} data-testid="pdf-unlock">
            Open the PDF
          </Button>
          <p className="text-sm text-ink-muted">For an e-Aadhaar it is the first 4 letters of your name in capitals, then your year of birth, such as ANIT1990.</p>
          <p className="text-sm text-ink-muted">No password? Close this and add a photo or a screenshot of each page instead.</p>
        </form>
      )}
      {pages && (
        <div className="px-5 py-5" data-testid="pdf-pages-dialog">
          <p className="text-sm text-ink">
            This PDF has {pages.pdf.pages} pages. {pages.max === 1 ? "One page can be sent here: choose the one that shows the document." : `Up to ${pages.max} pages can be sent here: choose the ones that matter.`}
          </p>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {Array.from({ length: Math.min(pages.pdf.pages, MAX_SHOWN) }, (_, i) => i + 1).map((n) => (
              <Thumb key={n} pdf={pages.pdf} page={n} on={chosen.includes(n)} disabled={pages.max > 1 && chosen.length >= pages.max} onToggle={() => toggle(n)} />
            ))}
          </div>
          {pages.pdf.pages > MAX_SHOWN && <p className="mt-3 text-sm text-ink-muted">Only the first {MAX_SHOWN} pages are shown. For a later page, add a photo or a screenshot of it.</p>}
          <div className="sticky bottom-0 -mx-5 -mb-5 mt-4 border-t border-line bg-surface px-5 py-4 sm:rounded-b-[20px]">
            <Button size="lg" className="w-full" disabled={!chosen.length} onClick={() => reply(chosen)} data-testid="pdf-use-pages">
              {chosen.length ? `Use ${chosen.length} ${chosen.length === 1 ? "page" : "pages"}` : "Choose a page"}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
  return { pick, dialog };
}
