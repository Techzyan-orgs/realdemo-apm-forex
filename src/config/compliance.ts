/**
 * Every compliance number lives here (or in the Settings table where marked
 * admin_editable). Never hard-code these limits inside components or routes.
 * Rule ids reference docs/spec.json -> compliance.rules.
 *
 * DISCLAIMER: Derived from RBI Master Direction - Money Changing Activities,
 * RBI FAQ "Miscellaneous forex facilities", KYC/AML circulars for Authorised
 * Persons, CGST Rule 32(2)(b) and Finance Act 2026 TCS rates. The licence
 * holder's compliance officer / CA must sign off before go-live.
 */

export type LicenceType = "FFMC" | "AD2";

export const LICENCE_TYPE: LicenceType =
  (process.env.NEXT_PUBLIC_RBI_LICENCE_TYPE as LicenceType | undefined) ?? "FFMC";

export const COMPLIANCE = {
  /** ELIG-2: no forex released for these destinations (verify_with_compliance_officer). */
  excludedDestinations: ["NP", "BT"] as readonly string[],

  /** ELIG-3: forex may be bought only close to travel (verify_with_compliance_officer). */
  maxDaysBeforeTravel: 60,

  /** CAP-1: currency-note cap per traveller per visit. */
  cap: {
    defaultCapUsd: 3000,
    countryCapsUsd: { IQ: 5000, LY: 5000 } as Record<string, number>,
    fullEntitlementCountries: ["IR", "RU", "AM", "AZ", "BY", "KZ", "KG", "MD", "TJ", "TM", "UZ"] as readonly string[],
    hajUmrahPurposeUsesFullEntitlement: true,
    hajUmrahPurposeCode: "PILGRIMAGE",
  },

  /** CAP-2: LRS overall entitlement per resident individual per FY (Apr-Mar). */
  lrsLimitUsd: 250000,

  /** PAY-1: rupee cash acceptance for forex sale. */
  pay: {
    cashAcceptanceLimitInr: 50000,
    aggregationWindowDays: 30,
  },

  /** SELL-1: INR cash payout when the exchange buys forex from a customer. */
  sell: {
    cashPayoutLimitResidentUsd: 1000,
    cashPayoutLimitNonResidentUsd: 3000,
    /** SELL-2: ID copy must be retained at/above this INR value. */
    idCopyThresholdInr: 50000,
    /** SELL-3: CDF required above this USD equivalent in notes. */
    cdfRequiredAboveUsd: 5000,
    /** SELL-4: informational (verify_with_compliance_officer). */
    surrenderWithinDays: 180,
    residentRetainLimitUsd: 2000,
  },

  /** KYC field thresholds. */
  kyc: {
    minAgeYears: 18,
    /** SELL: PAN required when INR value >= this. */
    sellPanThresholdInr: 50000,
    /** a reused address proof older than this many months: the customer is asked to check it */
    addressProofMonths: 2,
  },

  /** AML-1 (verify_with_compliance_officer). */
  aml: {
    retentionYears: 5,
    repeatWindowDays: 30,
    /** order within this % under a limit is flagged as possible structuring */
    nearLimitPercent: 5,
  },

  /** Uploads (kyc.upload_rules / admin banners). */
  uploads: {
    /** one document as stored; the storage provider's preset has the same limit */
    finalMaxBytes: 2 * 1024 * 1024,
    /** what a customer may pick: large phone photos and scans are made small in the browser */
    pickedMaxBytes: 50 * 1024 * 1024,
    /**
     * Longest edge and WebP quality of a stored page. Chosen by tests with made-up documents: down to
     * quality 30 the passport lines and the PAN stay readable, also from a distant, soft or dark photo.
     * 60 leaves a margin, at about half the size of the former JPEG.
     */
    imageEdge: 1600,
    webpQuality: 60,
    /** already this small (and not larger than imageEdge): kept as it is, not compressed again */
    keepWebpBytes: 1024 * 1024,
    keepJpegBytes: 200 * 1024,
    /** width x height that will still be opened */
    maxPixels: 120_000_000,
    /** pages taken from one PDF */
    pdfMaxPages: 4,
    /** files (a PDF page is one file) of one type in one submission (tickets, address proof, other); every other type takes one */
    kycMaxFilesPerType: 5,
    kycMimes: ["image/jpeg", "image/png", "image/webp", "application/pdf"] as readonly string[],
    bannerMaxBytes: 4 * 1024 * 1024,
    bannerMimes: ["image/jpeg", "image/png", "image/webp"] as readonly string[],
    bannerAspect: 16 / 9,
    bannerAspectTolerance: 0.01,
    bannerMinWidth: 1600,
    bannerMinHeight: 900,
    /** banknote pictures: same types as banners. 90 keeps the fine lines and print of a note clean */
    currencyMaxBytes: 4 * 1024 * 1024,
    currencyMinEdge: 300,
    currencyImageEdge: 800,
    currencyWebpQuality: 90,
  },

  /** Mobile OTP before an order is placed (counted in Postgres, so it holds across instances). */
  otp: {
    digits: 6,
    ttlMs: 5 * 60 * 1000,
    resendWaitMs: 30 * 1000,
    maxWrongAttempts: 5,
    /** a verified mobile must be used for an order within this time (room to fix form errors) */
    verifiedWindowMs: 15 * 60 * 1000,
    /** codes sent per rolling hour */
    capWindowMs: 60 * 60 * 1000,
    maxPerMobile: 5,
    maxPerIp: 20,
  },

  /** Orders really placed, counted in Postgres, so this holds across instances. */
  orderLimits: {
    windowMs: 60 * 60 * 1000,
    maxPerMobile: 5,
    /** many customers can share the address of a shop or a mobile network */
    maxPerIp: 30,
  },

  /** Rate limits (in-memory token bucket). */
  rateLimits: {
    track: { capacity: 5, windowMs: 10 * 60 * 1000 },
    /** opening an order after the OTP, which has its own limits in Postgres */
    trackOpen: { capacity: 10, windowMs: 10 * 60 * 1000 },
    /** codes for the number of an existing order: how often an order ID may be tried */
    otpForOrder: { capacity: 10, windowMs: 10 * 60 * 1000 },
    /** tries to place an order, also those refused for a form error: a shop or mobile network shares one address */
    orders: { capacity: 30, windowMs: 10 * 60 * 1000 },
    /** late or repeated KYC */
    lateKyc: { capacity: 20, windowMs: 10 * 60 * 1000 },
    /** opening saved details; the OTP before it has its own limits in Postgres */
    savedDetails: { capacity: 10, windowMs: 10 * 60 * 1000 },
    /** "Done" on the payment page, per order: each new report is work for staff */
    paymentReport: { capacity: 10, windowMs: 10 * 60 * 1000 },
    callbacks: { capacity: 5, windowMs: 10 * 60 * 1000 },
    quote: { capacity: 120, windowMs: 60 * 1000 },
  },
} as const;

/** Defaults for the admin-editable Settings singleton (data_model.Settings, TAX-1, TAX-2). */
export type GstSlab = {
  /** inclusive upper bound of gross INR for this slab; null = no upper bound */
  upTo: number | null;
  /** fixed base INR for the slab */
  base: number;
  /** percent applied to (gross - over) */
  percent: number;
  /** amount above which percent applies */
  over: number;
  /** minimum taxable value in this slab */
  min?: number;
  /** maximum taxable value in this slab */
  max?: number;
};

export const DEFAULT_SETTINGS = {
  /** percent of the currency amount itself (= 18% GST on a 1% taxable value) */
  gstRatePercent: 0.18,
  /** TAX-1 CGST Rule 32(2)(b) deemed value of money-changing service */
  gstSlabs: [
    { upTo: 100000, base: 0, percent: 1, over: 0, min: 250 },
    { upTo: 1000000, base: 1000, percent: 0.5, over: 100000 },
    { upTo: null, base: 5500, percent: 0.1, over: 1000000, max: 60000 },
  ] as GstSlab[],
  serviceChargeType: "FLAT" as "FLAT" | "PERCENT",
  serviceChargeValue: 0,
  buyMarginPercent: 1.5,
  sellMarginPercent: 1.5,
  highValueThresholdInr: 200000,
  /** TAX-2 (verify_with_compliance_officer) */
  tcsThresholdInr: 1000000,
  tcsRates: { default: 20, EDUCATION: 2, MEDICAL: 2, EDUCATION_LOAN: 0 } as Record<string, number>,
};
