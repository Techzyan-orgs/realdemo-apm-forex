import { guardAdmin } from "@/lib/adminGuard";
import { feedRate, needsManual } from "@/lib/adminCurrencies";
import { json, validationError } from "@/lib/api";
import { currencyCodeSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

/** GET ?code=JPY -> what the rate feed has for a currency that is about to be added, with today's margins. */
export async function GET(req: Request) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  const code = currencyCodeSchema.safeParse(new URL(req.url).searchParams.get("code"));
  if (!code.success) return validationError(code.error);
  const feed = await feedRate(code.data);
  return json({ feed, message: needsManual(code.data, feed) });
}
