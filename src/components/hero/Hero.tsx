import { HeroCarousel } from "@/components/hero/HeroCarousel";
import { OrderWidget } from "@/components/hero/OrderWidget";
import { getActiveBanners } from "@/lib/banners";
import type { CurrencyDTO } from "@/lib/rates";

/** Landing hero: banner carousel with the order widget floating over its bottom edge. */
export async function Hero({ currencies }: { currencies: CurrencyDTO[] }) {
  const banners = await getActiveBanners();
  return (
    <section id="hero" data-hero className="relative">
      {/* the slides hold what staff typed, and there may be none */}
      <h1 className="sr-only">Buy and sell foreign currency in Kolkata with APB Forex</h1>
      <HeroCarousel banners={banners} />
      <div className="relative z-10 mx-auto -mt-10 max-w-7xl px-4 sm:-mt-16 sm:px-6 lg:-mt-[68px]">
        <OrderWidget
          currencies={currencies.map((c) => ({
            code: c.code,
            name: c.name,
            countries: c.countries,
            buyRate: c.buyRate,
            sellRate: c.sellRate,
          }))}
        />
      </div>
    </section>
  );
}
