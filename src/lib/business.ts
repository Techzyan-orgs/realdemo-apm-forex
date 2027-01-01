/**
 * Legal identifiers (RBI licence no., CIN, GSTIN). Stored in the business_profile row (id 1) and
 * edited from /admin/business; the defaults below are used until that row exists.
 */
import { cache } from "react";
import { z } from "zod";
import { prisma } from "@/lib/db";

export type BusinessDetails = {
  rbiLicenceNo: string;
  cin: string;
  gstin: string;
  updatedAt: string | null;
  updatedBy: string | null;
};

export const BUSINESS_DEFAULTS = {
  rbiLicenceNo: "FE.KOL.MC/04-2022",
  cin: "U65929WB2020PTC241372",
  gstin: "19AAUCA4725D1ZH",
} as const;

/** Standard formats - used only for an "is this a typo?" hint in the admin, never to block a save. */
export const CIN_RE = /^[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}$/;
export const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const id = (label: string) =>
  z
    .string()
    .trim()
    .toUpperCase()
    .min(4, `${label} is required`)
    .max(40, `${label} is too long`)
    .regex(/^[A-Z0-9./\- ]+$/, `${label} may contain only letters, digits, . / - and spaces`);

export const businessUpdateSchema = z.object({
  rbi_licence_no: id("RBI licence no."),
  cin: id("CIN"),
  gstin: id("GSTIN"),
});

export const getBusinessDetails = cache(async (): Promise<BusinessDetails> => {
  let row: Awaited<ReturnType<typeof prisma.businessProfile.findUnique>> = null;
  try {
    row = await prisma.businessProfile.findUnique({ where: { id: 1 } });
  } catch {
    // table missing (migration not applied) - fall back to the defaults rather than break every page
  }
  if (!row) return { ...BUSINESS_DEFAULTS, updatedAt: null, updatedBy: null };
  return {
    rbiLicenceNo: row.rbiLicenceNo,
    cin: row.cin,
    gstin: row.gstin,
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy,
  };
});
