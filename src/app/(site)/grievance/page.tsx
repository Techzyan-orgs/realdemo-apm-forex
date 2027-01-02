import { pageMeta } from "@/lib/pageMeta";
import { breadcrumbJsonLd } from "@/lib/jsonLd";
import { JsonLd } from "@/components/seo/JsonLd";
import { LegalPage } from "@/components/legal/LegalPage";
import { SITE, SUPPORT_PHONES } from "@/lib/site";

export const metadata = pageMeta({
  title: "Grievance Redressal",
  description: "How to raise a complaint with APB Forex Pvt. Ltd., Dum Dum, Kolkata: whom to contact, by phone, email or at the store.",
  path: "/grievance",
});

export default function GrievancePage() {
  return (
    <LegalPage title="Grievance Redressal" updated="31 December 2026">
      <JsonLd data={breadcrumbJsonLd([{ name: "Grievance Redressal", path: "/grievance" }])} />
      <p>We aim to resolve every concern quickly and fairly. If you are unhappy with our service, please contact us.</p>
      <h2>Grievance Officer</h2>
      <ul>
        <li>{SITE.grievanceOfficer ? `Name: ${SITE.grievanceOfficer}` : "Please ask for the grievance officer when you call, write or visit."}</li>
        <li>Email: {SITE.email}</li>
        <li>Phone: {SUPPORT_PHONES.join(" / ")}</li>
        <li>Address: {SITE.address}</li>
        {SITE.hours && <li>Hours: {SITE.hours}</li>}
      </ul>
      <h2>Process</h2>
      <ul>
        <li>Share your order ID, registered mobile number and a short description of the issue.</li>
        <li>To ask about the progress of a complaint, please contact the store.</li>
        <li>If you are not satisfied with our response, you may escalate as provided under RBI&apos;s grievance redress framework. Please ask the store for the details.</li>
      </ul>
    </LegalPage>
  );
}
