import { COMPLIANCE } from "@/config/compliance";
import { pageMeta } from "@/lib/pageMeta";
import { breadcrumbJsonLd } from "@/lib/jsonLd";
import { JsonLd } from "@/components/seo/JsonLd";
import { LegalPage } from "@/components/legal/LegalPage";
import { otpOn, otpProviderName } from "@/lib/otpEnv";
import { savedDetailsEnabled } from "@/lib/savedDetails";
import { SITE } from "@/lib/site";
import { cloudinaryKeys } from "@/lib/storageEnv";
import { turnstileKeys } from "@/lib/turnstileEnv";

export const metadata = pageMeta({
  title: "Privacy Policy",
  description: "What personal data APB Forex Pvt. Ltd. collects when you buy or sell foreign currency online, why, how long it is kept, and your rights.",
  path: "/privacy",
});

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" updated="1 January 2027">
      <JsonLd data={breadcrumbJsonLd([{ name: "Privacy Policy", path: "/privacy" }])} />
      <p>
        This policy explains how {SITE.legalName} (&quot;we&quot;) collects and processes personal data when you use this website to buy or sell
        foreign currency, in line with the Digital Personal Data Protection Act, 2023 (DPDP Act) and RBI KYC / AML requirements.
      </p>
      <h2>What we collect</h2>
      <ul>
        <li>Identity and contact details: name, date of birth, nationality, mobile, email, address.</li>
        <li>Your PAN, with every order, also if you send your KYC documents later.</li>
        <li>KYC data required by RBI rules: passport details, travel details, declarations, document copies and photograph.</li>
        <li>Transaction data: currencies, amounts, payments and payout details.</li>
        <li>Technical data: IP address and browser user agent recorded with your declarations.</li>
      </ul>
      <h2>Why we process it</h2>
      <ul>
        <li>To verify your identity and comply with RBI, FEMA, PMLA and tax obligations.</li>
        <li>To process, deliver and support your order.</li>
        {savedDetailsEnabled() && <li>To fill in the form for your next order, if you ask for it and verify your mobile number.</li>}
        {otpProviderName() === "startmessaging" && <li>To protect your order: when you look it up in Track Order, its details open only after a code sent to your mobile number.</li>}
        <li>To respond to callback and enquiry requests you make.</li>
      </ul>
      <h2>Consent</h2>
      <p>We process the PAN you give with your order to handle that order and to meet legal obligations. We process KYC data on the basis of your consent given on the KYC page and to meet legal obligations. You may withdraw consent for future processing; records we must retain by law are kept as described below.</p>
      <h2>Retention</h2>
      <p>Transaction and identification records are preserved for at least {COMPLIANCE.aml.retentionYears} years as required by anti-money-laundering rules.</p>
      <h2>Security</h2>
      {cloudinaryKeys() ? (
        <p>
          KYC documents are stored outside the public website, in a private area at our storage provider, Cloudinary (cloudinary.com), whose servers may be outside
          India. They have no public address, are opened only by authorised staff through our own website, and are never shared with anyone else except with regulators
          or as required by law.
        </p>
      ) : (
        <p>KYC documents are stored outside the public website, are accessible only to authorised staff, and are never shared except with regulators or as required by law.</p>
      )}
      {otpProviderName() === "startmessaging" && (
        <>
          <h2>SMS codes</h2>
          <p>
            To verify your mobile number we send a code by SMS through our SMS provider, StartMessaging (startmessaging.com). They receive your mobile number and the
            code, and nothing else about you or your order.
          </p>
        </>
      )}
      {turnstileKeys() && (
        <>
          <h2>Security check</h2>
          <p>
            {otpOn() ? "Before we send a code at checkout" : "When you place an order"}, Cloudflare Turnstile checks that the request comes from a person and not from a program. Cloudflare receives your IP
            address and technical details of your browser, not your mobile number or your order. See Cloudflare&apos;s{" "}
            <a href="https://www.cloudflare.com/turnstile-privacy-policy/" target="_blank" rel="noopener noreferrer" className="text-accent underline">
              Turnstile privacy addendum
            </a>
            .
          </p>
        </>
      )}
      <h2>Your rights</h2>
      <p>You may request access to or correction of your personal data, or raise a grievance with our Grievance Officer: {SITE.grievanceOfficer ? `${SITE.grievanceOfficer}, ` : ""}{SITE.email}.</p>
    </LegalPage>
  );
}
