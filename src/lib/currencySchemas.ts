/** Admin currency form. Apart from schemas.ts, so that the country data is not sent to customers. */
import { z } from "zod";
import { ISO_COUNTRIES, isFlag, isoCountry } from "@/data/isoCurrencies";

/** What staff can change of a currency besides its rates. image_path: one of the site's pictures, "" for none, left out to keep it */
export const currencyDetailsSchema = z.object({
  name: z.string().trim().min(2, "Enter the currency name").max(60),
  symbol: z.string().trim().min(1, "Enter the symbol").max(8, "At most 8 characters"),
  countries: z.array(z.string().refine((c) => !!isoCountry(c), "Unknown country")).min(1, "Choose at least one country").max(ISO_COUNTRIES.length),
  flag: z.string().refine(isFlag, "Choose a flag from the list"),
  image_path: z.string().max(200).optional(),
  position: z.number().int().min(1, "1 is the first place").max(999).optional(),
});
const newRateSchema = z
  .number("Enter a number")
  .min(0.0001, "At least 0.0001")
  .max(1_000_000)
  .refine((n) => Math.abs(n * 1e4 - Math.round(n * 1e4)) < 1e-6, "At most 4 decimals");
export const currencyCreateSchema = currencyDetailsSchema.extend({
  code: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "3 letters, for example JPY"),
  manual_override: z.boolean(),
  buy_rate: newRateSchema.optional(),
  sell_rate: newRateSchema.optional(),
});
export type CurrencyDetails = z.infer<typeof currencyDetailsSchema>;
export type CurrencyCreate = z.infer<typeof currencyCreateSchema>;
