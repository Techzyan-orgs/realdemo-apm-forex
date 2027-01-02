import { COMPLIANCE } from "@/config/compliance";
import { DocsByPurpose } from "@/components/forex/DocsByPurpose";
import { Faq } from "@/components/forex/Faq";
import { LimitCard } from "@/components/forex/LimitCard";
import { PageHero } from "@/components/forex/PageHero";
import { JsonLd } from "@/components/seo/JsonLd";
import { RateTable } from "@/components/rates/RateTable";
import { countryName } from "@/data/countries";
import { currencyLinks, getPageRows } from "@/lib/currencyPages";
import { formatInr } from "@/lib/format";
import { breadcrumbJsonLd } from "@/lib/jsonLd";
import { pageMeta } from "@/lib/pageMeta";
import { getCurrencies } from "@/lib/rates";
import { getSettings } from "@/lib/settings";
import { SUPPORT_PHONES } from "@/lib/site";

export const dynamic = "force-dynamic";

export const metadata = pageMeta({
  title: "Buy Forex Online in Kolkata",
  description:
    "Buy foreign currency notes at today's rates with GST shown upfront. Online KYC, doorstep delivery or store pickup from APB Forex Pvt. Ltd., Dum Dum.",
  path: "/buy-forex",
});

const usd = (n: number) => `USD ${n.toLocaleString("en-IN")}`;

export default async function BuyForexPage() {
  const [currencies, settings, pages] = await Promise.all([getCurrencies(), getSettings(), getPageRows()]);
  const cap = COMPLIANCE.cap;
  const special = Object.entries(cap.countryCapsUsd)
    .map(([iso, v]) => `${countryName(iso)} ${usd(v)}`)
    .join(", ");
  const full = cap.fullEntitlementCountries.map((c) => countryName(c)).filter(Boolean);

  const faq = [
    {
      q: "Do I need a PAN?",
      a: `Yes. Every order on this website needs the traveller's PAN, also if you send your documents later. If you do not have a PAN, for example as an NRI or foreign national, you cannot order online: please call the store on ${SUPPORT_PHONES.join(" or ")}.`,
    },
    {
      q: "When are rates locked?",
      a: "Rates shown are indicative. Your rate is locked when you pay online or when you pay at the counter.",
    },
    {
      q: "How is GST calculated?",
      a: "GST is 0.18% of the currency amount up to ₹1,00,000, with a minimum of ₹45. Lower rates apply to the part above ₹1,00,000, as set by CGST Rule 32(2)(b). For example, GST on ₹50,000 of currency is ₹90. No GST is added on the service charge. Your quote always shows GST as a separate line.",
    },
    {
      q: "Do I need to show my original passport?",
      a: "Yes. Keep your original passport (and visa and ticket where applicable) ready: the courier or our counter staff checks it at hand-over. If you did not upload your documents online, keep photocopies ready too; we collect them. Forex is handed only to the traveller in person.",
    },
    {
      q: "Can someone else buy forex for me?",
      a: "No. Forex is sold only on the traveller's own application and identification - one order is for one traveller.",
    },
    {
      q: "Is TCS charged?",
      a: `Tax collected at source applies only when your total foreign exchange/remittances this financial year exceed ${formatInr(settings.tcsThresholdInr, 0)}. If it applies, the quote shows a separate TCS line which you can claim against your income tax.`,
    },
    {
      q: "Can I travel to Nepal or Bhutan with forex from you?",
      a: "Foreign exchange is not released for travel to Nepal or Bhutan; Indian Rupees are accepted there.",
    },
  ];

  return (
    <main>
      <JsonLd data={breadcrumbJsonLd([{ name: "Buy forex", path: "/buy-forex" }])} />
      <PageHero
        eyebrow="Buy forex"
        title="Buy foreign currency in Kolkata, ready for your trip"
        intro="Choose your currency and amount and pay online. Upload your documents for online KYC, or show the originals and photocopies when your order reaches your door or at our Dum Dum store."
        side="BUY"
        currencies={currencies.map((c) => ({ code: c.code, name: c.name, countries: c.countries, buyRate: c.buyRate, sellRate: c.sellRate }))}
      />
      <div className="mx-auto grid max-w-7xl grid-cols-1 gap-16 px-4 py-16 sm:px-6">
        <RateTable currencies={currencies} side="BUY" updatedAt={settings.ratesUpdatedAt} links={currencyLinks(pages)} />

        <section aria-labelledby="docs-title">
          <h2 id="docs-title" className="font-display text-2xl font-bold tracking-tight sm:text-3xl">
            Documents you need
          </h2>
          <p className="mt-2 max-w-2xl text-ink-muted">Pick your purpose of travel to see the checklist.</p>
          <div className="mt-6">
            <DocsByPurpose />
          </div>
        </section>

        <section aria-labelledby="limits-title">
          <h2 id="limits-title" className="font-display text-2xl font-bold tracking-tight sm:text-3xl">
            RBI limits, explained
          </h2>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            <LimitCard rule="CAP-1" title="Cash (currency notes) per trip" value={usd(cap.defaultCapUsd)}>
              Per traveller per visit, or equivalent in other currencies. Exceptions: {special}; up to the full entitlement for {full.join(", ")}, and
              for Haj/Umrah pilgrims.
            </LimitCard>
            <LimitCard rule="PAY-1" title="Paying in cash" value={formatInr(COMPLIANCE.pay.cashAcceptanceLimitInr, 0)}>
              Maximum rupee cash we can accept, aggregated over purchases for the same trip ({COMPLIANCE.pay.aggregationWindowDays} days). Above
              this, pay by card, UPI, bank transfer or cheque/DD from your own account.
            </LimitCard>
            <LimitCard rule="ELIG-3" title="When you can buy" value={`${COMPLIANCE.maxDaysBeforeTravel} days`}>
              Buy forex within {COMPLIANCE.maxDaysBeforeTravel} days of your departure date. A confirmed ticket is required.
            </LimitCard>
          </div>
          <p className="mt-4 text-xs text-ink-muted">
            Overall LRS entitlement: {usd(COMPLIANCE.lrsLimitUsd)} per resident individual per financial year (April-March) across all purposes.
          </p>
        </section>

        <Faq items={faq} />
      </div>
    </main>
  );
}
