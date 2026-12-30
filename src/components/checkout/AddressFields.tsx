"use client";
import { useState } from "react";
import { Field, Input } from "@/components/ui/Field";
import { ADDRESS_BE_THERE, ADDRESS_WHY, addressErrors, type AddressErrors, type AddressInput } from "@/lib/deliveryAddress";

type Key = keyof AddressInput;
const FIELDS: { k: Key; label: string; autoComplete: string; wide?: boolean; optional?: boolean }[] = [
  { k: "address_line1", label: "Address line 1", autoComplete: "address-line1", wide: true },
  { k: "address_line2", label: "Address line 2", autoComplete: "address-line2", wide: true, optional: true },
  { k: "city", label: "City", autoComplete: "address-level2" },
  { k: "state", label: "State", autoComplete: "address-level1" },
  { k: "pincode", label: "PIN code", autoComplete: "postal-code" },
];

/** Delivery address of a courier order without KYC: payment page, or order page when already paid. */
export function AddressFields({ value, onChange, showAll, serverErrors, note }: { value: AddressInput; note?: string; onChange: (v: AddressInput) => void; /** after a submit */ showAll?: boolean; serverErrors?: AddressErrors }) {
  const [touched, setTouched] = useState<Partial<Record<Key, boolean>>>({});
  const errors = addressErrors(value);
  return (
    <fieldset className="min-w-0 rounded-2xl border border-line p-4" data-testid="delivery-address">
      <legend className="px-1 text-sm font-semibold text-ink">Delivery address</legend>
      <p className="text-sm text-ink-muted">
        <span className="font-medium text-ink">{ADDRESS_WHY}</span> {ADDRESS_BE_THERE}
      </p>
      {note && (
        <p role="status" className="mt-2 rounded-xl bg-accent-soft p-2.5 text-sm text-ink" data-testid="address-saved">
          {note}
        </p>
      )}
      <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
        {FIELDS.map((f) => (
          <Field
            key={f.k}
            label={f.label}
            required={!f.optional}
            optional={f.optional}
            error={serverErrors?.[f.k] ?? (showAll || touched[f.k] || (f.k === "pincode" && value.pincode?.length === 6) ? errors[f.k] : undefined)}
            className={f.wide ? "min-w-0 sm:col-span-2" : "min-w-0"}
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                autoComplete={f.autoComplete}
                inputMode={f.k === "pincode" ? "numeric" : undefined}
                maxLength={f.k === "pincode" ? 6 : 200}
                value={value[f.k] ?? ""}
                onChange={(e) => onChange({ ...value, [f.k]: f.k === "pincode" ? e.target.value.replace(/\D/g, "") : e.target.value })}
                onBlur={() => setTouched((t) => ({ ...t, [f.k]: true }))}
                data-testid={`address-${f.k.replace(/_/g, "-")}`}
              />
            )}
          </Field>
        ))}
      </div>
    </fieldset>
  );
}
