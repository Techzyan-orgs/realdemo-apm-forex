"use client";
import { useState } from "react";
import { Loader2, Save } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { useToast } from "@/components/ui/Toast";
import { CIN_RE, GSTIN_RE, type BusinessDetails } from "@/lib/business";

type Key = "rbi_licence_no" | "cin" | "gstin";
const FIELDS: { key: Key; label: string; hint: string; check?: (v: string) => string | undefined }[] = [
  { key: "rbi_licence_no", label: "RBI licence no.", hint: "Shown in the footer, on the About and Terms pages and on encashment certificates." },
  {
    key: "cin",
    label: "CIN (Corporate Identity Number)",
    hint: "21 characters, e.g. U65929WB2020PTC241372.",
    check: (v) => (CIN_RE.test(v) ? undefined : "This doesn't look like a standard 21-character CIN - please double-check."),
  },
  {
    key: "gstin",
    label: "GSTIN",
    hint: "15 characters: state code + PAN + entity no. + Z + check digit.",
    check: (v) => (GSTIN_RE.test(v) ? undefined : `This doesn't look like a standard 15-character GSTIN (it has ${v.length}) - please double-check.`),
  },
];

const toForm = (b: BusinessDetails): Record<Key, string> => ({ rbi_licence_no: b.rbiLicenceNo, cin: b.cin, gstin: b.gstin });

export function BusinessDetailsForm({ initial }: { initial: BusinessDetails }) {
  const toast = useToast();
  const [saved, setSaved] = useState(initial);
  const [values, setValues] = useState(toForm(initial));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(values) !== JSON.stringify(toForm(saved));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    const res = await fetch("/api/admin/business", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(values),
    }).catch(() => null);
    setBusy(false);
    const body = await res?.json().catch(() => null);
    if (!res?.ok) {
      setErrors(body?.error?.fields ?? {});
      return toast({ title: "Not saved", description: body?.error?.message ?? "Could not reach the server.", tone: "danger" });
    }
    setSaved(body.business);
    setValues(toForm(body.business));
    toast({ title: "Business details saved", description: "The public site now shows the new values.", tone: "success" });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-5 rounded-2xl border border-line bg-surface p-6" noValidate>
      {FIELDS.map((f) => {
        const v = values[f.key].trim().toUpperCase();
        const warn = v && f.check ? f.check(v) : undefined;
        return (
          <Field key={f.key} label={f.label} required error={errors[f.key]} hint={warn ? <span className="text-warn">{warn}</span> : f.hint}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                name={f.key}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                value={values[f.key]}
                onChange={(e) => setValues((s) => ({ ...s, [f.key]: e.target.value.toUpperCase() }))}
                autoComplete="off"
                spellCheck={false}
                className="font-mono uppercase"
                data-testid={`business-${f.key}`}
              />
            )}
          </Field>
        );
      })}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <p className="text-xs text-ink-muted">
          {saved.updatedAt
            ? `Last updated ${new Date(saved.updatedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}${saved.updatedBy ? ` by ${saved.updatedBy}` : ""}`
            : "Showing the built-in defaults - not saved yet."}
        </p>
        <Button type="submit" disabled={busy || !dirty} data-testid="business-save">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save changes
        </Button>
      </div>
    </form>
  );
}
