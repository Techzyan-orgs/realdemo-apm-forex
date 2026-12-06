import type { Metadata } from "next";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { BusinessDetailsForm } from "@/components/admin/BusinessDetailsForm";
import { getBusinessDetails } from "@/lib/business";

export const metadata: Metadata = { title: "Business details" };
export const dynamic = "force-dynamic";

export default async function BusinessPage() {
  const business = await getBusinessDetails();
  return (
    <>
      <AdminHeader active="business" title="Business details" />
      <main className="mx-auto max-w-2xl px-6 py-5">
        <p className="mb-4 text-sm text-ink-muted">
          Legal identifiers shown in the website footer, on the About and Terms pages and on PDF certificates. Changes go live as soon as you save.
        </p>
        <BusinessDetailsForm initial={business} />
      </main>
    </>
  );
}
