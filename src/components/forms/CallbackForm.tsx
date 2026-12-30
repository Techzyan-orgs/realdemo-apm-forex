"use client";
import { CheckCircle2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Field, Input, inputClass } from "@/components/ui/Field";
import { cn } from "@/lib/format";
import { dialCountry } from "@/data/dialCodes";
import { splitPasted, toE164 } from "@/lib/phone";
import { DialCodePicker } from "./DialCodePicker";

type Props = {
  source?: "CALLBACK" | "CONTACT_FORM" | "CAP_EXCEEDED";
  defaultNote?: string;
  showPreferredTime?: boolean;
  noteLabel?: string;
  submitLabel?: string;
  onDone?: () => void;
  className?: string;
};

type Errors = Partial<Record<"name" | "mobile" | "note" | "_", string>>;

/** Shared form for Request a Call (modal) and the Contact enquiry form. Creates a CallbackRequest. */
export function CallbackForm({ source = "CALLBACK", defaultNote = "", showPreferredTime = true, noteLabel = "Anything we should know?", submitLabel = "Request a call", onDone, className }: Props) {
  const [name, setName] = useState("");
  const [country, setCountry] = useState(() => dialCountry("IN"));
  const [mobile, setMobile] = useState("");
  const phone = toE164(country.dial, mobile);
  const [time, setTime] = useState("");
  const [note, setNote] = useState(defaultNote);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const errs: Errors = {};
    if (name.trim().length < 2) errs.name = "Enter your name";
    if (!phone.ok) errs.mobile = phone.message;
    if (source === "CONTACT_FORM" && note.trim().length < 3) errs.note = "Tell us briefly how we can help";
    setErrors(errs);
    if (!phone.ok || Object.keys(errs).length) return;
    setBusy(true);
    try {
      const res = await fetch("/api/callbacks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), mobile: phone.e164, preferred_time: time || undefined, note: note.trim() || undefined, source }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: { message?: string; fields?: Record<string, string> } } | null;
        setErrors({ ...(j?.error?.fields ?? {}), _: j?.error?.message ?? "Something went wrong. Please try again." });
        return;
      }
      setDone(true);
    } catch {
      setErrors({ _: "Network error. Please try again." });
    } finally {
      setBusy(false);
    }
  }

  if (done)
    return (
      <div role="status" className={cn("flex flex-col items-center gap-3 py-6 text-center", className)}>
        <CheckCircle2 className="h-10 w-10 text-success" aria-hidden="true" />
        <p className="font-display text-lg font-semibold">Thank you, {name.split(" ")[0]}.</p>
        <p className="max-w-xs text-sm text-ink-muted">A member of our team will call you on{" "}
          <span className="num whitespace-nowrap">
            +{country.dial} {phone.ok ? phone.e164.slice(country.dial.length + 1) : mobile}
          </span>{" "}
          during store hours.</p>
        {onDone && (
          <Button variant="secondary" onClick={onDone} className="mt-2">
            Close
          </Button>
        )}
      </div>
    );

  return (
    <form onSubmit={submit} noValidate className={cn("grid grid-cols-1 gap-4", className)}>
      <Field label="Your name" required error={errors.name}>
        {({ id, describedBy, invalid }) => (
          <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
        )}
      </Field>
      <Field label="Mobile number" required error={errors.mobile}>
        {({ id, describedBy, invalid }) => (
          <div className={cn(inputClass, "flex items-center px-0! focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20", invalid && "border-danger")}>
            <DialCodePicker value={country} onChange={setCountry} />
            <input
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              type="tel"
              autoComplete="tel"
              maxLength={24}
              className="h-full min-w-0 flex-1 rounded-r-xl bg-transparent px-3 outline-none"
              value={mobile}
              onChange={(e) => {
                // a full number (pasted or auto-filled) brings its own country code
                const full = splitPasted(e.target.value, country);
                if (full) setCountry(full.country);
                setMobile(full ? full.rest : e.target.value.replace(/[^\d\s()+-]/g, ""));
              }}
              data-testid="callback-mobile"
            />
          </div>
        )}
      </Field>
      {showPreferredTime && (
        <Field label="Preferred time" optional>
          {({ id }) => (
            <select id={id} className={inputClass} value={time} onChange={(e) => setTime(e.target.value)}>
              <option value="">Any time</option>
              <option>Morning (10am - 1pm)</option>
              <option>Afternoon (1pm - 4pm)</option>
              <option>Evening (4pm - 7pm)</option>
            </select>
          )}
        </Field>
      )}
      <Field label={noteLabel} optional={source !== "CONTACT_FORM"} required={source === "CONTACT_FORM"} error={errors.note}>
        {({ id, describedBy, invalid }) => (
          <textarea
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            rows={3}
            maxLength={500}
            className={cn(inputClass, "h-auto py-2.5")}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        )}
      </Field>
      <p aria-live="assertive" className={cn("text-sm text-danger", !errors._ && "sr-only")}>
        {errors._ ?? ""}
      </p>
      <Button type="submit" size="lg" disabled={busy}>
        {busy ? "Sending…" : submitLabel}
      </Button>
      <p className="text-xs text-ink-muted">
        We use your number only to call you back. See our{" "}
        <a href="/privacy" className="underline underline-offset-2">
          privacy policy
        </a>
        .
      </p>
    </form>
  );
}
