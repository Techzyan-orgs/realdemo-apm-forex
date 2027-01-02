import { Benefits } from "@/components/benefits/Benefits";
import { Contact } from "@/components/contact/Contact";
import { Hero } from "@/components/hero/Hero";
import { HowItWorks } from "@/components/how-it-works/HowItWorks";
import { Reviews } from "@/components/reviews/Reviews";
import { StoreLocator } from "@/components/stores/StoreLocator";
import { getCurrencies } from "@/lib/rates";
import { getStores } from "@/lib/stores";

export const dynamic = "force-dynamic";

export default async function Home() {
  const [stores, currencies] = await Promise.all([getStores(), getCurrencies()]);
  return (
    <main>
      <Hero />
      <HowItWorks />
      <Benefits currencyCount={currencies.length} />
      <Reviews />
      <StoreLocator stores={stores} />
      <Contact />
    </main>
  );
}
