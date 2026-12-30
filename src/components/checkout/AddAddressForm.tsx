"use client";
import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { addressErrors, type AddressErrors, type AddressInput } from "@/lib/deliveryAddress";
import { AddressFields } from "./AddressFields";

/** Order page: a courier order that is already paid but has no delivery address. Nothing is paid here. */
export function AddAddressForm({ orderRef, token }: { orderRef: string; token: string }) {
  const router = useRouter();
  const [address, setAddress] = useState<AddressInput>({});
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ message: string; fields?: AddressErrors } | null>(null);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    setErr(null);
    if (Object.keys(addressErrors(address)).length) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/orders/${orderRef}/address`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token, ...address }) });
      const j = await res.json().catch(() => null);
      if (!res.ok) return setErr({ message: j?.error?.message ?? "Could not save the address.", fields: j?.error?.fields });
      router.refresh(); // the order page then shows the address instead of this form
    } catch {
      setErr({ message: "Network error - please try again." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} noValidate className="mt-4 space-y-3" data-testid="add-address">
      <AddressFields value={address} onChange={setAddress} showAll={tried} serverErrors={err?.fields} />
      {err && (
        <p role="alert" className="text-sm text-danger">
          {err.message}
        </p>
      )}
      <Button type="submit" disabled={busy} data-testid="address-save">
        {busy && <Loader2 className="h-4 w-4 animate-spin" />} Save address
      </Button>
    </form>
  );
}
