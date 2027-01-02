import { pageMeta } from "@/lib/pageMeta";
import { breadcrumbJsonLd } from "@/lib/jsonLd";
import { JsonLd } from "@/components/seo/JsonLd";
import { LegalPage } from "@/components/legal/LegalPage";
import { OWN_ACCOUNT } from "@/config/ownAccount";
import { getBusinessDetails } from "@/lib/business";
import { SITE, SUPPORT_PHONES } from "@/lib/site";

export const metadata = pageMeta({
  title: "Terms of Service",
  description: "The terms for ordering foreign currency from APB Forex Pvt. Ltd. online: eligibility, rates, payment, delivery, pickup and cancellation.",
  path: "/terms",
});

export default async function TermsPage() {
  const biz = await getBusinessDetails();
  return (
    <LegalPage title="Terms of Service" updated="1 January 2027">
      <JsonLd data={breadcrumbJsonLd([{ name: "Terms of Service", path: "/terms" }])} />
      <p>
        These terms govern orders placed with {SITE.legalName}, an RBI-authorised money changer ({SITE.licenceType}, licence no. {biz.rbiLicenceNo}; CIN {biz.cin}; GSTIN {biz.gstin}),
        through this website.
      </p>
      <h2>Rates</h2>
      <p>{SITE.ratesDisclaimer} GST, any service fee and TCS (where applicable) are shown before you place an order.</p>
      <h2>Eligibility and KYC</h2>
      <ul>
        <li>Forex is sold only to the traveller, for their own use, against their own identification.</li>
        <li>A PAN is needed to place any order on this website, also by NRIs and foreign nationals. If you do not have one, please call the store: {SUPPORT_PHONES.join(" or ")}.</li>
        <li>Orders are subject to KYC and the limits prescribed by RBI. You can pay online before or after sending your documents.</li>
        <li>Everyone can upload documents for online KYC. For Store Pickup you may instead bring the originals and photocopies to the store. For Courier you may instead keep the originals and photocopies ready: the courier checks them at your door and collects the photocopies before handing over the order.</li>
        <li>Original documents must be shown at hand-over; forex is handed only to the applicant in person. If the documents are missing or do not match, the order is not handed over.</li>
      </ul>
      <h2>Payments</h2>
      <p>{OWN_ACCOUNT.terms} A UPI payment made on this website counts as received once we have checked it in our account. If your KYC changes the tax (TCS) on an order you have already paid, the difference is settled before hand-over. Cash is accepted only within RBI limits.</p>
      <h2>Cancellations</h2>
      <p>If we cancel an order you have paid for, for example because your documents could not be approved, a refund is arranged. To cancel an order, or to ask about a refund, please contact the store: {SUPPORT_PHONES.join(" or ")}, {SITE.email}.</p>
      <h2>Governing law</h2>
      <p>These terms are governed by the laws of India; courts at Kolkata have jurisdiction.</p>
    </LegalPage>
  );
}
