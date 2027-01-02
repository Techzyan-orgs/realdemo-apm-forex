/** The admin currency form as sent by the browser: multipart with `data` (JSON) and an optional `file`. */
import { ZodError, type ZodType } from "zod";
import { CurrencyError } from "@/lib/adminCurrencies";
import { apiError, validationError } from "@/lib/api";

export async function readCurrencyForm<T>(req: Request, schema: ZodType<T>): Promise<{ data: T; file: Buffer | null }> {
  const form = await req.formData().catch(() => null);
  if (!form) throw new CurrencyError(400, "VALIDATION", "Expected multipart form data.");
  let raw: unknown = null;
  try {
    raw = JSON.parse(String(form.get("data")));
  } catch {
    // null fails the schema below
  }
  const data = schema.parse(raw);
  const file = form.get("file");
  return { data, file: file instanceof File && file.size > 0 ? Buffer.from(await file.arrayBuffer()) : null };
}

export function currencyRouteError(e: unknown) {
  if (e instanceof ZodError) return validationError(e);
  if (e instanceof CurrencyError) return apiError(e.status, e.code, e.message, { fields: e.fields });
  throw e;
}
