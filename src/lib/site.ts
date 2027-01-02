import { siteUrl } from "@/lib/siteUrl";

export const officerName = (v: string | undefined): string | null => (v?.trim() && !/placeholder/i.test(v) ? v.trim() : null);
/** "" while the client has not named them: no hours are shown anywhere then. A "(placeholder)" setting counts as not set. */
export const storeHours = (v: string | undefined): string => (v?.trim() && !/placeholder/i.test(v) ? v.trim() : "");

/**
 * Public business details. Contact values can be overridden from env. The RBI licence no., CIN and
 * GSTIN are edited from /admin/business (see src/lib/business.ts), not here.
 */
export const SITE = {
  name: "APB Forex",
  legalName: "APB Forex Pvt. Ltd.",
  tagline: "RBI-authorised money changer in Dum Dum, Kolkata",
  address: "Airport 1 No Gate, 68, Ramkrishna Rd, Italgacha, Rajbari, Dum Dum, Kolkata, West Bengal 700079",
  mapsUrl: "https://maps.app.goo.gl/P8dLSWNJXf89t2RH8",
  url: siteUrl(),
  whatsappNumber: process.env.NEXT_PUBLIC_WHATSAPP_NUMBER ?? "916290811859",
  phone: process.env.NEXT_PUBLIC_SUPPORT_PHONE ?? "+91 83358 42778",
  phone2: process.env.NEXT_PUBLIC_SUPPORT_PHONE_2 ?? "+91 74396 28490",
  email: process.env.NEXT_PUBLIC_SUPPORT_EMAIL ?? "contact@apbforex.com",
  /** the only source of opening hours (not stores.hours); "" means show none */
  hours: storeHours(process.env.NEXT_PUBLIC_STORE_HOURS),
  /** null until the client names one; an old "(placeholder)" setting counts as not named */
  grievanceOfficer: officerName(process.env.NEXT_PUBLIC_GRIEVANCE_OFFICER),
  licenceType: process.env.NEXT_PUBLIC_RBI_LICENCE_TYPE ?? "FFMC",
  ratesDisclaimer: "Rates are indicative and are locked only on payment / at the counter.",
};

export const whatsappUrl = (text = "Hi APB Forex, I would like to know today's forex rates.") =>
  `https://wa.me/${SITE.whatsappNumber.replace(/\D/g, "")}?text=${encodeURIComponent(text)}`;

/** tel: link only when the env value looks like a real number */
export const telHref = (phone: string = SITE.phone) => {
  const digits = phone.replace(/[^\d+]/g, "");
  return digits.replace(/\D/g, "").length >= 8 ? `tel:${digits}` : undefined;
};
export const mailHref = (email: string = SITE.email) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? `mailto:${email}` : undefined);

/** Both support numbers, without empties or duplicates. */
export const SUPPORT_PHONES = [...new Set([SITE.phone, SITE.phone2].map((p) => p.trim()).filter(Boolean))];
