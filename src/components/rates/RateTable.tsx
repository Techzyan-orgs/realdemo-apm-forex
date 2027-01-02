"use client";
import Image from "next/image";
import Link from "next/link";
import { CurrencyImage } from "@/components/calculator/CurrencyImage";
import { Flag } from "@/components/ui/Flag";
import { buttonClass } from "@/components/ui/Button";
import { formatDateTime, formatRate } from "@/lib/format";
import { SITE } from "@/lib/site";
import { useStartOrder } from "./useStartOrder";

type Row = { code: string; name: string; symbol: string; flag: string | null; imagePath: string; buyRate: number; sellRate: number; };

/**
 * Live rate table. BUY shows today's sell rate (what the customer pays per unit);
 * SELL shows the buy-back rate. The row button adds the currency to the draft and opens the calculator.
 */
export function RateTable({ currencies, side, updatedAt, links }: { currencies: Row[]; side: "BUY" | "SELL"; updatedAt: string | null; /** code to the page of that currency */ links: Record<string, string> }) {
  const add = useStartOrder(side);
  const name = (c: Row) =>
    links[c.code] ? (
      <Link href={`${links[c.code]}${side === "SELL" ? "#sell-back" : ""}`} prefetch={false} className="underline-offset-4 hover:text-accent hover:underline">
        {c.name}
      </Link>
    ) : (
      c.name
    );

  return (
    <div className="relative overflow-hidden rounded-[20px] border border-line bg-surface">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-5 py-4">
        <h2 className="font-display text-xl font-semibold">{side === "BUY" ? "Today's rates to buy" : "Today's buy-back rates"}</h2>
        <p className="text-xs text-ink-muted">
          {updatedAt ? <>Updated {formatDateTime(updatedAt)} · </> : null}
          {SITE.ratesDisclaimer}
        </p>
      </div>
      <table className="w-full text-left text-sm">
        <caption className="sr-only">{side === "BUY" ? "Rates at which you buy foreign currency (INR per unit)" : "Rates at which we buy your foreign currency (INR per unit)"}</caption>
        <thead className="bg-bg text-xs uppercase tracking-wide text-ink-muted">
          <tr>
            <th scope="col" className="px-3 py-3 font-medium sm:px-5">
              Currency
            </th>
            <th scope="col" className="hidden px-3 py-3 font-medium sm:table-cell">
              Name
            </th>
            <th scope="col" className="px-1 py-3 text-right font-medium sm:px-3">
              {side === "BUY" ? "You pay (₹ / unit)" : "You get (₹ / unit)"}
            </th>
            <th scope="col" className="px-3 py-3 text-right font-medium sm:px-5">
              <span className="sr-only">Action</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {currencies.map((c) => (
            <tr key={c.code} className="transition-colors hover:bg-bg/60">
              <td className="px-3 py-3 sm:px-5">
                <div className="flex items-center gap-2.5 sm:gap-3">
                  {c.imagePath.startsWith("/currencies/") ? (
                    <Image src={c.imagePath} alt="" width={60} height={40} className="hidden h-8 w-12 shrink-0 min-[350px]:block sm:h-10 sm:w-[60px] rounded-md object-cover ring-1 ring-line" />
                  ) : (
                    // uploaded in the admin (served by a route, not by the image optimiser), or no picture
                    <span className="hidden h-8 w-12 shrink-0 overflow-hidden rounded-md ring-1 ring-line min-[350px]:block sm:h-10 sm:w-[60px]">
                      <CurrencyImage code={c.code} src={c.imagePath} symbol={c.symbol} size="sm" className="h-full w-full" />
                    </span>
                  )}
                  <div>
                    <div className="flex items-center gap-1.5 font-semibold">
                      {c.flag && <Flag iso2={c.flag} />}
                      {c.code}
                    </div>
                    <div className="text-xs text-ink-muted sm:hidden">{name(c)}</div>
                  </div>
                </div>
              </td>
              <td className="hidden px-3 py-3 text-ink-muted sm:table-cell">{name(c)}</td>
              <td className="num px-1 py-3 text-right text-base font-semibold sm:px-3">{formatRate(side === "BUY" ? c.sellRate : c.buyRate)}</td>
              <td className="px-3 py-3 text-right sm:px-5">
                <button type="button" className={buttonClass(side === "BUY" ? "primary" : "secondary", "sm")} onClick={() => add(c.code)} aria-label={`${side === "BUY" ? "Buy" : "Sell"} ${c.name}`}>
                  {side === "BUY" ? "Buy" : "Sell"}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
