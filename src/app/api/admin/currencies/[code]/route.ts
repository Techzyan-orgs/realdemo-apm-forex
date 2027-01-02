import { deleteCurrency, feedRate, listAdminCurrencies, manualRef, needsManual, updateCurrencyDetails } from "@/lib/adminCurrencies";
import { guardAdmin } from "@/lib/adminGuard";
import { apiError, clientIp, json, validationError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { currencyRouteError, readCurrencyForm } from "@/lib/currencyForm";
import { currencyDetailsSchema } from "@/lib/currencySchemas";
import { prisma, num } from "@/lib/db";
import { deriveRates } from "@/lib/pricing";
import { currencyUpdateSchema } from "@/lib/schemas";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ code: string }> };
const codeOf = async (ctx: Ctx) => (await ctx.params).code.toUpperCase();

/** Name, symbol, countries, flag, image and place in the list. Multipart: data (JSON, currencyDetailsSchema) + file (optional). */
export async function PATCH(req: Request, ctx: Ctx) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  try {
    const { data, file } = await readCurrencyForm(req, currencyDetailsSchema);
    await updateCurrencyDetails(await codeOf(ctx), data, file, { actor: g.admin.name, ip: clientIp(req) });
    return json({ currencies: await listAdminCurrencies() });
  } catch (e) {
    return currencyRouteError(e);
  }
}

export async function DELETE(req: Request, ctx: Ctx) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  try {
    await deleteCurrency(await codeOf(ctx), { actor: g.admin.name, ip: clientIp(req) });
    return json({ currencies: await listAdminCurrencies() });
  } catch (e) {
    return currencyRouteError(e);
  }
}

/**
 * Per-currency manual override of buy/sell rates (A3), and on/off for customers. Turning the override off
 * takes the rate from the feed again, so it is refused when the feed does not have the currency or cannot be reached.
 */
export async function PUT(req: Request, ctx: Ctx) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  const code = await codeOf(ctx);
  const parsed = currencyUpdateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const c = await prisma.currency.findUnique({ where: { code } });
  if (!c) return apiError(404, "NOT_FOUND", "Unknown currency");
  const v = parsed.data;
  const override = v.manual_override ?? c.manualOverride;
  let data: Record<string, unknown> = { manualOverride: override, ...(v.enabled !== undefined ? { enabled: v.enabled } : {}) };
  if (override) {
    const buy = v.buy_rate ?? num(c.buyRate);
    const sell = v.sell_rate ?? num(c.sellRate);
    if (buy >= sell) return apiError(400, "VALIDATION", "Buy rate must be lower than sell rate.", { fields: { buy_rate: "Must be below sell rate" } });
    data = { ...data, buyRate: buy, sellRate: sell };
    if (buy !== num(c.buyRate) || sell !== num(c.sellRate)) {
      // the reference rate counts for the USD limits. Without a feed rate it follows the typed rates
      const feed = await feedRate(c.code);
      const wasMiddle = num(c.refRate) === manualRef({ status: "missing" }, num(c.buyRate), num(c.sellRate));
      if (feed.status !== "unreachable" || wasMiddle) data.refRate = manualRef(feed, buy, sell);
    }
  } else if (c.manualOverride) {
    const feed = await feedRate(c.code);
    if (feed.status !== "available") return apiError(422, "MANUAL_RATES_NEEDED", `${c.code} stays on manual rates. ${needsManual(c.code, feed)}`);
    data = { ...data, refRate: feed.refRate, buyRate: feed.buyRate, sellRate: feed.sellRate };
  } else {
    const s = await getSettings();
    const r = deriveRates(num(c.refRate), s.buyMarginPercent, s.sellMarginPercent);
    data = { ...data, buyRate: r.buyRate, sellRate: r.sellRate };
  }
  await prisma.$transaction(async (tx) => {
    await tx.currency.update({ where: { code: c.code }, data });
    await audit(tx, {
      actor: g.admin.name, action: v.enabled === undefined || v.enabled === c.enabled ? "currency.update" : v.enabled ? "currency.enable" : "currency.disable", entity: "Currency", entityId: c.code,
      before: { refRate: num(c.refRate), buyRate: num(c.buyRate), sellRate: num(c.sellRate), manualOverride: c.manualOverride, enabled: c.enabled },
      after: data, ip: clientIp(req),
    });
  });
  const currency = (await listAdminCurrencies()).find((x) => x.code === c.code);
  return json({ currency });
}
