import { guardAdmin } from "@/lib/adminGuard";
import { clientIp, json } from "@/lib/api";
import { createCurrency, listAdminCurrencies } from "@/lib/adminCurrencies";
import { currencyRouteError, readCurrencyForm } from "@/lib/currencyForm";
import { currencyCreateSchema } from "@/lib/currencySchemas";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  return json({ currencies: await listAdminCurrencies() });
}

/** Multipart: data (JSON, currencyCreateSchema) + file (optional banknote image). Starts disabled. */
export async function POST(req: Request) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  try {
    const { data, file } = await readCurrencyForm(req, currencyCreateSchema);
    const code = await createCurrency(data, file, { actor: g.admin.name, ip: clientIp(req) });
    return json({ code, currencies: await listAdminCurrencies() }, { status: 201 });
  } catch (e) {
    return currencyRouteError(e);
  }
}
