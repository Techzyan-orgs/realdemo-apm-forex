/** Currencies added and edited by staff: checks, feed rate, banknote image, and the writes with their audit log. */
import { Prisma } from "@prisma/client";
import sharp from "sharp";
import { COMPLIANCE } from "@/config/compliance";
import { HOME_CURRENCY, isBundledImage, isIsoCurrency, isoCountry } from "@/data/isoCurrencies";
import { audit } from "@/lib/audit";
import { prisma, num } from "@/lib/db";
import { deriveRates } from "@/lib/pricing";
import { defaultRateProvider, getCurrencies, type CurrencyDTO, type RateProvider } from "@/lib/rates";
import type { CurrencyCreate, CurrencyDetails } from "@/lib/currencySchemas";
import { getSettings } from "@/lib/settings";
import { sniffMime, storage } from "@/lib/storage";

export class CurrencyError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: Record<string, string>,
  ) {
    super(message);
  }
}
type By = { actor: string; ip?: string };

/** The USD rate turns every order into dollars for the RBI limits: without that row no quote works at all. */
const REQUIRED = "USD";

/** hasOrders: a currency in any order can only be disabled, not deleted */
export type AdminCurrencyDTO = CurrencyDTO & { hasOrders: boolean; deletable: boolean };

export async function listAdminCurrencies(): Promise<AdminCurrencyDTO[]> {
  const [currencies, used] = await Promise.all([getCurrencies({ includeDisabled: true }), prisma.orderLine.groupBy({ by: ["currency"] })]);
  const inOrders = new Set(used.map((u) => u.currency));
  return currencies.map((c) => ({ ...c, hasOrders: inOrders.has(c.code), deletable: !inOrders.has(c.code) && c.code !== REQUIRED }));
}

/* ------------------------------------------------------------------ rates */

export type FeedRate =
  | { status: "available"; refRate: number; buyRate: number; sellRate: number }
  /** the feed has it, but rates are kept to 4 decimals and one unit is worth too little for that */
  | { status: "too_small"; refRate: number }
  | { status: "missing" }
  | { status: "unreachable" };

/** VND, the smallest of the seeded currencies, is rounded by up to 1.5% */
const MAX_ROUNDING = 0.02;

export async function feedRate(code: string, provider: RateProvider = defaultRateProvider()): Promise<FeedRate> {
  let ref: number | undefined;
  try {
    ref = (await provider.fetchInrPerUnit([code]))[code];
  } catch {
    return { status: "unreachable" };
  }
  if (!ref) return { status: "missing" };
  const s = await getSettings();
  const r = deriveRates(ref, s.buyMarginPercent, s.sellMarginPercent);
  const exact = [ref * (1 - s.buyMarginPercent / 100), ref * (1 + s.sellMarginPercent / 100)];
  if ([r.buyRate, r.sellRate].some((rate, i) => Math.abs(rate - exact[i]) > exact[i] * MAX_ROUNDING)) return { status: "too_small", refRate: ref };
  return { status: "available", ...r };
}

export const needsManual = (code: string, feed: FeedRate): string | null =>
  feed.status === "missing"
    ? `The rate feed has no ${code}. Enter the buy and sell rates yourself.`
    : feed.status === "unreachable"
      ? "The rate feed cannot be reached right now. Enter the buy and sell rates yourself, or try again later."
      : feed.status === "too_small"
        ? `One ${code} is worth so little that a rate with 4 decimals is not exact enough. Enter the buy and sell rates yourself.`
        : null;

/** Reference rate of a currency with rates typed by staff: the feed's, or without one the middle of the two. */
export const manualRef = (feed: FeedRate, buy: number, sell: number) =>
  feed.status === "available" || feed.status === "too_small" ? feed.refRate : Math.round(((buy + sell) / 2) * 1e8) / 1e8;

/* ------------------------------------------------------------------ image */

export type CurrencyImage = { ok: true; webp: Buffer } | { ok: false; message: string };

/** JPG/PNG/WEBP by its content. Always stored as a new WebP, so nothing else in the file survives. */
export async function prepareCurrencyImage(buf: Buffer): Promise<CurrencyImage> {
  const u = COMPLIANCE.uploads;
  if (buf.length > u.currencyMaxBytes) return { ok: false, message: `Image is larger than ${u.currencyMaxBytes / 1024 / 1024} MB.` };
  const sniff = sniffMime(buf);
  if (!sniff || !u.bannerMimes.includes(sniff.mime)) return { ok: false, message: "Only JPG, PNG or WEBP images are accepted." };
  try {
    const image = sharp(buf, { limitInputPixels: u.maxPixels });
    const meta = await image.metadata();
    if (Math.max(meta.width ?? 0, meta.height ?? 0) < u.currencyMinEdge) return { ok: false, message: `The image is too small: its longer side must be at least ${u.currencyMinEdge} pixels.` };
    const webp = await image
      .rotate()
      .resize({ width: u.currencyImageEdge, height: u.currencyImageEdge, fit: "inside", withoutEnlargement: true })
      .webp({ quality: u.currencyWebpQuality, smartSubsample: true, effort: 5 })
      .toBuffer();
    return { ok: true, webp };
  } catch {
    return { ok: false, message: "The image could not be read." };
  }
}

/** Runs the write with the uploaded image in place; if the write fails, the file just stored is removed again. */
async function withImage<T>(file: Buffer | null, chosen: string | undefined, write: (imagePath: string | undefined) => Promise<T>): Promise<T> {
  if (!file) return write(chosen);
  const image = await prepareCurrencyImage(file);
  if (!image.ok) throw new CurrencyError(422, "INVALID_IMAGE", image.message, { file: image.message });
  const { key } = await storage().put(image.webp, "webp", "currencies");
  try {
    return await write(`/media/${key}`);
  } catch (e) {
    await storage().discard(key).catch(() => {});
    throw e;
  }
}

/* ------------------------------------------------------------------ writes */

/** Put `code` at a place in the list (1 = first; none = last) and number the others around it. */
async function place(tx: Prisma.TransactionClient, code: string, position: number | undefined) {
  const rows = await tx.currency.findMany({ select: { code: true, sort: true }, orderBy: [{ sort: "asc" }, { code: "asc" }] });
  const order = rows.filter((r) => r.code !== code);
  order.splice(position === undefined ? order.length : position - 1, 0, rows.find((r) => r.code === code)!);
  for (const [sort, r] of order.entries()) if (r.sort !== sort) await tx.currency.update({ where: { code: r.code }, data: { sort } });
}

const withNames = (iso2: string[]) => [...new Set(iso2)].map((c) => ({ iso2: c, name: isoCountry(c)!.name })).sort((a, b) => a.name.localeCompare(b.name, "en"));
const checkChosenImage = (path: string | undefined, current = "") => {
  if (path && path !== current && !isBundledImage(path)) throw new CurrencyError(400, "VALIDATION", "Choose one of the images shown.", { image_path: "Unknown image" });
};
const existsError = (code: string) => new CurrencyError(409, "EXISTS", `${code} is already in the list.`, { code: "Already in the list" });

/** New currencies start disabled: staff check the rates and the picture, then enable them. */
export async function createCurrency(v: CurrencyCreate, file: Buffer | null, by: By, provider?: RateProvider): Promise<string> {
  const { code } = v;
  if (code === HOME_CURRENCY) throw new CurrencyError(400, "VALIDATION", "INR is the currency customers pay in. It cannot be added.", { code: "INR cannot be added" });
  if (!isIsoCurrency(code)) throw new CurrencyError(400, "VALIDATION", `${code} is not a currency code in use.`, { code: "Not a currency code in use" });
  if (await prisma.currency.findUnique({ where: { code } })) throw existsError(code);
  checkChosenImage(v.image_path);

  const feed = await feedRate(code, provider);
  const manual = needsManual(code, feed);
  let rates: { refRate: number; buyRate: number; sellRate: number };
  if (v.manual_override) {
    const { buy_rate: buy, sell_rate: sell } = v;
    if (!buy || !sell)
      throw new CurrencyError(400, "VALIDATION", "Enter the buy and the sell rate.", { ...(buy ? {} : { buy_rate: "Enter the buy rate" }), ...(sell ? {} : { sell_rate: "Enter the sell rate" }) });
    if (buy >= sell) throw new CurrencyError(400, "VALIDATION", "Buy rate must be lower than sell rate.", { buy_rate: "Must be below sell rate" });
    rates = { refRate: manualRef(feed, buy, sell), buyRate: buy, sellRate: sell };
  } else if (feed.status !== "available") throw new CurrencyError(422, "MANUAL_RATES_NEEDED", manual!, { buy_rate: "Enter the buy rate", sell_rate: "Enter the sell rate" });
  else rates = { refRate: feed.refRate, buyRate: feed.buyRate, sellRate: feed.sellRate };

  return withImage(file, v.image_path, async (imagePath) => {
    const data = { code, name: v.name, symbol: v.symbol, countries: withNames(v.countries), flag: v.flag, imagePath: imagePath ?? "", ...rates, manualOverride: v.manual_override, enabled: false };
    try {
      await prisma.$transaction(async (tx) => {
        const last = await tx.currency.aggregate({ _max: { sort: true } });
        await tx.currency.create({ data: { ...data, sort: (last._max.sort ?? -1) + 1 } });
        if (v.position !== undefined) await place(tx, code, v.position);
        await audit(tx, { actor: by.actor, action: "currency.create", entity: "Currency", entityId: code, after: data, ip: by.ip });
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw existsError(code);
      throw e;
    }
    return code;
  });
}

export async function updateCurrencyDetails(code: string, v: CurrencyDetails, file: Buffer | null, by: By) {
  const c = await prisma.currency.findUnique({ where: { code } });
  if (!c) throw new CurrencyError(404, "NOT_FOUND", "Unknown currency");
  checkChosenImage(v.image_path, c.imagePath);
  await withImage(file, v.image_path, async (imagePath) => {
    const data = { name: v.name, symbol: v.symbol, countries: withNames(v.countries), flag: v.flag, imagePath: imagePath ?? c.imagePath };
    await prisma.$transaction(async (tx) => {
      await tx.currency.update({ where: { code }, data });
      if (v.position !== undefined) await place(tx, code, v.position);
      const { sort } = await tx.currency.findUniqueOrThrow({ where: { code }, select: { sort: true } });
      await audit(tx, {
        actor: by.actor, action: "currency.edit", entity: "Currency", entityId: code,
        before: { name: c.name, symbol: c.symbol, countries: c.countries, flag: c.flag, imagePath: c.imagePath, sort: c.sort }, after: { ...data, sort }, ip: by.ip,
      });
    });
  });
}

/** Only a currency that no order uses, checked at the moment of deleting. Uploaded images stay stored. */
export async function deleteCurrency(code: string, by: By) {
  if (code === REQUIRED) throw new CurrencyError(409, "REQUIRED", "USD cannot be deleted: its rate is used for the limits on every order. You can disable it.");
  await prisma.$transaction(async (tx) => {
    const c = await tx.currency.findUnique({ where: { code } });
    if (!c) throw new CurrencyError(404, "NOT_FOUND", "Unknown currency");
    // checked and deleted in one statement
    const deleted = await tx.$executeRaw`DELETE FROM "currencies" WHERE "code" = ${code} AND NOT EXISTS (SELECT 1 FROM "order_lines" WHERE "currency" = ${code})`;
    if (!deleted) throw new CurrencyError(409, "IN_USE", `Orders use ${code}, so it cannot be deleted. You can disable it: customers then no longer see it.`);
    await audit(tx, {
      actor: by.actor, action: "currency.delete", entity: "Currency", entityId: code,
      before: { name: c.name, symbol: c.symbol, countries: c.countries, flag: c.flag, imagePath: c.imagePath, refRate: num(c.refRate), buyRate: num(c.buyRate), sellRate: num(c.sellRate), manualOverride: c.manualOverride, enabled: c.enabled, sort: c.sort },
      ip: by.ip,
    });
  });
}
