import { CheckCircle2 } from "lucide-react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { CurrencyImage } from "@/components/calculator/CurrencyImage";
import { Faq } from "@/components/forex/Faq";
import { LimitCard } from "@/components/forex/LimitCard";
import { PageHero } from "@/components/forex/PageHero";
import { StartOrderButton } from "@/components/rates/StartOrderButton";
import { JsonLd } from "@/components/seo/JsonLd";
import { Flag } from "@/components/ui/Flag";
import { COMPLIANCE } from "@/config/compliance";
import { cashCapUsd, documentLabel, requiredDocuments } from "@/lib/compliance";
import { currencyLinks, currencyPath, exampleAmounts, findCurrencyPage, getPageRows, roughly, travelCountries } from "@/lib/currencyPages";
import { formatDateTime, formatInr, formatNumber, formatRate } from "@/lib/format";
import { breadcrumbJsonLd } from "@/lib/jsonLd";
import { pageMeta } from "@/lib/pageMeta";
import { computeQuote } from "@/lib/pricing";
import { getCurrencies, getRateRows } from "@/lib/rates";
import { getSettings } from "@/lib/settings";
import { SITE } from "@/lib/site";

// rates are read on every visit, as in the rate tables: never from a cache
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ currency: string }> };

const usd = (n: number) => `USD ${n.toLocaleString("en-IN")}`;
const list = (names: string[]) => new Intl.ListFormat("en-GB").format(names);

/** once per request, for the metadata and the page */
const load = cache(async (asked: string) => {
  const [pages, currencies] = await Promise.all([getPageRows(), getCurrencies()]);
  const found = findCurrencyPage(pages, asked);
  const c = found && currencies.find((x) => x.code === found.code);
  return c ? { c, slug: found.slug, currencies, links: currencyLinks(pages) } : null;
});

/** where it is used, in a few words */
const places = (names: string[]) => (names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more countries` : list(names));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = await load((await params).currency);
  if (!page) return {};
  const { c, slug } = page;
  return pageMeta({
    title: `Buy ${c.name} (${c.code}) in Kolkata`,
    description: `Today's ${c.code} to INR rate for ${c.name} notes, for travel to ${places(travelCountries(c).map((k) => k.name))}. Limits, documents, delivery or pickup in Dum Dum.`,
    path: currencyPath(slug),
  });
}

export default async function CurrencyPage({ params }: Props) {
  const { currency: asked } = await params;
  const page = await load(asked);
  if (!page) notFound();
  const { c, slug, currencies, links } = page;
  // the code, other capitals, or the usual name after a rename. Not permanent: staff may change the name back
  if (asked !== slug) redirect(currencyPath(slug));

  const [settings, rateRows] = await Promise.all([getSettings(), getRateRows()]);
  const countries = travelCountries(c);
  const names = countries.map((k) => k.name);
  const s = COMPLIANCE.sell;

  /** the same sums as the order itself */
  const quote = (amount: number) => computeQuote({ side: "BUY", purpose: "LEISURE", lines: [{ currency: c.code, forexAmount: amount }] }, rateRows, settings);
  const usdRef = rateRows.find((r) => r.code === "USD")?.refRate ?? 0;
  const examples = usdRef > 0 && c.sellRate > 0 ? exampleAmounts(c.sellRate).map((amount) => ({ amount, ...quote(amount) })) : [];
  /** a limit in US dollars, in this currency; rounded down */
  const inOwn = (limit: number) => (c.code === "USD" || !(usdRef > 0) || !(c.refRate > 0) ? "" : ` (about ${c.code} ${formatNumber(roughly((limit * usdRef) / c.refRate))} today)`);

  // the note limit depends on the country, so countries of one currency can differ
  const caps = new Map<number | null, string[]>();
  for (const k of countries) caps.set(cashCapUsd(k.iso2, "LEISURE"), [...(caps.get(cashCapUsd(k.iso2, "LEISURE")) ?? []), k.name]);
  const [main, ...others] = [...caps].sort((a, b) => b[1].length - a[1].length);
  const capText = (cap: number | null) => (cap === null ? `your full yearly entitlement of ${usd(COMPLIANCE.lrsLimitUsd)}` : `${usd(cap)}${inOwn(cap)}`);
  const otherCaps = others.map(([cap, where]) => `For ${list(where)} it is ${capText(cap)}.`);

  const docs = requiredDocuments({ side: "BUY", fulfilment: "STORE_PICKUP", purpose: "LEISURE", residency: "RESIDENT", grossInr: 0, usdEquivalent: 0, visaStatus: "Visa held" });
  const sample = examples[Math.min(1, examples.length - 1)];

  const faq = [
    ...(sample
      ? [
          {
            q: `How much is ${formatNumber(sample.amount)} ${c.code} in rupees?`,
            a: `At today's rate of ₹${formatRate(c.sellRate)}, ${c.code} ${formatNumber(sample.amount)} costs ${formatInr(sample.grossInr, 0)}. With GST${sample.serviceChargeInr > 0 ? " and the service charge" : ""} you pay ${formatInr(sample.totalInr, 0)}. The rate is locked only when you pay.`,
          },
        ]
      : []),
    {
      q: `How much ${c.name} can I buy in notes for one trip?`,
      a: `Up to ${capText(main[0])} per traveller${names.length > 3 ? "" : ` for a trip to ${list(names)}`}, counting the notes of all currencies you buy for the trip. ${otherCaps.join(" ")}`.trim(),
    },
    { q: `When can I buy ${c.name}?`, a: `Within ${COMPLIANCE.maxDaysBeforeTravel} days of your departure date, with a confirmed ticket.` },
    {
      q: `What can I do with ${c.name} left over after the trip?`,
      a: `You can sell it back to us at the store in Dum Dum. Today we pay ₹${formatRate(c.buyRate)} for 1 ${c.code}. Unspent foreign exchange should be surrendered within ${s.surrenderWithinDays} days of your return; you may keep up to ${usd(s.residentRetainLimitUsd)}${inOwn(s.residentRetainLimitUsd)} in notes for future trips.`,
    },
  ];

  const h2 = "font-display text-2xl font-bold tracking-tight sm:text-3xl";
  const start = countries.find((k) => k.iso2 === c.flag) ?? countries[0];

  return (
    <main>
      <JsonLd
        data={breadcrumbJsonLd([
          { name: "Buy forex", path: "/buy-forex" },
          { name: c.name, path: currencyPath(slug) },
        ])}
      />
      <PageHero
        eyebrow={
          <nav aria-label="Breadcrumb">
            <Link href="/buy-forex" className="hover:underline">
              Buy forex
            </Link>{" "}
            <span aria-hidden="true">/</span> <span aria-current="page">{c.name}</span>
          </nav>
        }
        title={`Buy ${c.name} (${c.code}) in Kolkata`}
        intro={`${c.name} notes for your trip to ${places(names)}: order online, then get them at your door or at our Dum Dum store.`}
        side="BUY"
        currencies={currencies.map((x) => ({ code: x.code, name: x.name, countries: x.countries, buyRate: x.buyRate, sellRate: x.sellRate }))}
        startWith={{ iso2: start.iso2, currency: c.code }}
      />
      <div className="mx-auto grid max-w-7xl grid-cols-1 gap-16 px-4 py-16 sm:px-6">
        <section aria-labelledby="rate-title" className="grid gap-6 md:grid-cols-2">
          <div className="rounded-[20px] border border-line bg-surface p-5 sm:p-6">
            <h2 id="rate-title" className="flex items-center gap-2 font-display text-xl font-semibold">
              {c.flag && <Flag iso2={c.flag} />}
              {c.code} to INR today
            </h2>
            <p className="num mt-4 font-display text-4xl font-bold text-accent" data-testid="currency-rate">
              ₹{formatRate(c.sellRate)}
            </p>
            <p className="mt-1 text-sm text-ink-muted">for 1 {c.code} when you buy</p>
            <p className="mt-3 text-xs leading-5 text-ink-muted">
              {settings.ratesUpdatedAt ? <>Updated {formatDateTime(settings.ratesUpdatedAt)}. </> : null}
              {SITE.ratesDisclaimer}
            </p>
            <div className="mt-5">
              <StartOrderButton code={c.code} side="BUY">
                Buy {c.name}
              </StartOrderButton>
            </div>
          </div>
          <div className="relative min-h-52 overflow-hidden rounded-[20px] border border-line bg-surface">
            {c.imagePath.startsWith("/currencies/") ? (
              <Image src={c.imagePath} alt={`${c.name} banknotes`} fill sizes="(min-width: 1280px) 620px, (min-width: 768px) 50vw, 100vw" className="object-cover" />
            ) : (
              <CurrencyImage code={c.code} src={c.imagePath} symbol={c.symbol} alt={`${c.name} banknotes`} className="absolute inset-0 h-full w-full" />
            )}
          </div>
        </section>

        {examples.length > 0 && (
          <section aria-labelledby="examples-title">
            <h2 id="examples-title" className={h2}>
              What {c.name} costs in rupees
            </h2>
            <p className="mt-2 max-w-2xl text-ink-muted">
              At today&apos;s rate, for a holiday. Delivery to your door is not included; your own quote shows every charge on its own line.
            </p>
            <div className="mt-6 overflow-hidden rounded-[20px] border border-line bg-surface">
              <table className="num w-full text-sm">
                <thead className="bg-bg text-xs uppercase tracking-wide text-ink-muted">
                  <tr>
                    <th scope="col" className="px-3 py-3 text-left font-medium sm:px-5">You get</th>
                    <th scope="col" className="px-3 py-3 text-right font-medium sm:px-5">Currency</th>
                    <th scope="col" className="px-3 py-3 text-right font-medium sm:px-5">{examples.some((e) => e.serviceChargeInr > 0) ? "With GST and service charge" : "With GST"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {examples.map((e) => (
                    <tr key={e.amount}>
                      <th scope="row" className="px-3 py-3 text-left font-semibold sm:px-5">{c.code} {formatNumber(e.amount)}</th>
                      <td className="px-3 py-3 text-right text-ink-muted sm:px-5">{formatInr(e.grossInr, 0)}</td>
                      <td className="px-3 py-3 text-right font-semibold sm:px-5">{formatInr(e.totalInr, 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        <section aria-labelledby="where-title">
          <h2 id="where-title" className={h2}>
            Where {c.name} is used
          </h2>
          <ul className="mt-6 flex flex-wrap gap-2">
            {countries.map((k) => (
              <li key={k.iso2} className="flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-sm">
                <Flag iso2={k.iso2} />
                {k.name}
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="rules-title">
          <h2 id="rules-title" className={h2}>
            Limits and documents
          </h2>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            <LimitCard rule="CAP-1" title="Notes per trip" value={main[0] === null ? "Full entitlement" : usd(main[0])}>
              {main[0] === null ? <>Up to {capText(null)}, per traveller.</> : <>Per traveller, in all currencies together{inOwn(main[0])}.</>} {otherCaps.join(" ")}
              {countries.some((k) => k.iso2 === "SA") && " Haj and Umrah pilgrims may take up to their full entitlement in notes."}
            </LimitCard>
            <LimitCard rule="PAY-1" title="Paying in cash" value={formatInr(COMPLIANCE.pay.cashAcceptanceLimitInr, 0)}>
              The most rupee cash we can accept for one trip
              {c.sellRate > 0 && <>, which is about {c.code} {formatNumber(roughly(COMPLIANCE.pay.cashAcceptanceLimitInr / c.sellRate))} before charges</>}. Above this, pay by UPI, card or bank transfer from your own account.
            </LimitCard>
            <div className="rounded-[20px] border border-line bg-surface p-5">
              <h3 className="text-sm font-semibold">For a holiday you need</h3>
              <ul className="mt-3 grid gap-2 text-sm text-ink-muted">
                {docs.map((d) => (
                  <li key={d} className="flex gap-2.5">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                    <span>
                      {documentLabel(d)}
                      {d === "VISA" && " (if a visa is required)"}
                    </span>
                  </li>
                ))}
              </ul>
              <Link href="/buy-forex#docs-title" className="mt-3 inline-block text-sm font-medium text-accent underline-offset-4 hover:underline">
                Documents for other purposes
              </Link>
            </div>
          </div>
        </section>

        <section id="sell-back" aria-labelledby="sell-title" className="rounded-[20px] border border-line bg-accent-soft/60 p-5 sm:p-8">
          <h2 id="sell-title" className={h2}>
            Sell {c.name} back to us
          </h2>
          <p className="mt-3 max-w-2xl leading-7">
            We pay <strong className="num">₹{formatRate(c.buyRate)}</strong> for 1 {c.code} today. Place the order online and bring the notes and your original ID to our store in Dum Dum. Residents can take up to {usd(s.cashPayoutLimitResidentUsd)}
            {inOwn(s.cashPayoutLimitResidentUsd)} in rupee cash; more is paid to your bank account.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-4">
            <StartOrderButton code={c.code} side="SELL">
              Sell {c.name}
            </StartOrderButton>
            <Link href="/sell-forex" className="text-sm font-medium text-accent underline-offset-4 hover:underline">
              How selling works
            </Link>
          </div>
        </section>

        <Faq items={faq} title={`${c.name}: common questions`} />

        <nav aria-labelledby="others-title">
          <h2 id="others-title" className="font-display text-xl font-semibold">
            Other currencies
          </h2>
          <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm">
            {currencies
              .filter((x) => x.code !== c.code && links[x.code])
              .map((x) => (
                <li key={x.code}>
                  <Link href={links[x.code]} prefetch={false} className="text-ink-muted underline-offset-4 hover:text-accent hover:underline">
                    {x.name}
                  </Link>
                </li>
              ))}
          </ul>
        </nav>
      </div>
    </main>
  );
}
