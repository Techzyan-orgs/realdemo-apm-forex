"use client";
import { useRouter } from "next/navigation";
import { StaffKycEntry } from "@/components/checkout/StaffKycEntry";
import { useToast } from "@/components/ui/Toast";

/**
 * Counter KYC form on the KYC page. Saving re-reads the order from the server, so the recorded
 * details show and "Approve KYC" becomes available without a reload. The refresh also removes
 * this form, so the confirmation is a toast.
 */
export function CounterKycEntry({ orderId, orderRef }: { orderId: string; orderRef: string }) {
  const router = useRouter();
  const toast = useToast();
  return (
    <StaffKycEntry
      orderId={orderId}
      onSaved={() => {
        toast({ title: `KYC recorded at the counter - ${orderRef}`, description: "Review the details, then approve.", tone: "success" });
        router.refresh();
      }}
    />
  );
}
