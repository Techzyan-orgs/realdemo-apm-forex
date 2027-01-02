import { Benefits } from "@/components/benefits/Benefits";
import { Contact } from "@/components/contact/Contact";
import { Hero } from "@/components/hero/Hero";
import { HowItWorks } from "@/components/how-it-works/HowItWorks";
import { Reviews } from "@/components/reviews/Reviews";
import { StoreLocator } from "@/components/stores/StoreLocator";
import { JsonLd } from "@/components/seo/JsonLd";
import { businessJsonLd, websiteJsonLd } from "@/lib/jsonLd";
import { pageMeta } from "@/lib/pageMeta";
import { getCurrencies } from "@/lib/rates";
import { getStores } from "@/lib/stores";

export const dynamic = "force-dynamic";

export const metadata = pageMeta({
  title: "Buy & Sell Foreign Currency in Kolkata | APB Forex",
  fullTitle: true,
  description:
    "Order foreign currency notes online from an RBI-authorised money changer in Dum Dum, Kolkata. Today's rates, GST shown upfront, doorstep delivery or store pickup.",
  path: "/",
});

export default async function Home() {
  const [stores, currencies] = await Promise.all([getStores(), getCurrencies()]);
  return (
    <main>
      <JsonLd data={businessJsonLd(stores[0])} />
      <JsonLd data={websiteJsonLd()} />
      <Hero currencies={currencies} />
      <HowItWorks />
      <Benefits currencyCount={currencies.length} />
      <Reviews />
      <StoreLocator stores={stores} />
      <Contact />
    </main>
  );
}
