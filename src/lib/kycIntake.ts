/**
 * Server-side KYC intake shared by POST /api/orders, POST /api/orders/[ref]/kyc and
 * POST /api/admin/orders/[id]/kyc: parse multipart, zod-validate, contextual requiredness,
 * magic-byte/size checks, storage put + sha256. Never logs KYC field values.
 */
import { Prisma } from "@prisma/client";
import { COMPLIANCE } from "@/config/compliance";
import { DOCUMENT_CODES, maxFilesFor, shortDocumentLabel, type DocumentCode } from "@/lib/compliance";
import { hasErrors, validateKyc, validateSkip, type KycErrors, type KycOptions, type KycValues, type ValidationCtx } from "@/lib/kycValidation";
import { declarationsSchema, kycFieldsSchema } from "@/lib/schemas";
import { prisma } from "@/lib/db";
import { finishDocumentImage } from "@/lib/documentImage";
import { TransitionError } from "@/lib/orderMachine";
import { sanitizeFilename, sha256, sniffMime, storage, StorageUnavailable } from "@/lib/storage";
import { MAX_TOTAL_UPLOAD_BYTES } from "@/lib/prepareImage";

export class IntakeError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: Record<string, string>,
    public ruleId?: string,
  ) {
    super(message);
  }
}

export type IncomingFile = { code: DocumentCode; name: string; data: Buffer; mime: string; ext: string };
export type StoredDoc = { type: DocumentCode; originalFilename: string; mime: string; sizeBytes: number; storageKey: string; sha256: string };

/** Multipart field name for a document: `doc_<CODE>`, repeated for each file of that type */
export const docFieldName = (code: string) => `doc_${code}`;

export function parseJsonField<T = unknown>(form: FormData, name: string): T {
  const raw = form.get(name);
  if (typeof raw !== "string") throw new IntakeError(400, "VALIDATION", `Missing ${name}`);
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new IntakeError(400, "VALIDATION", `Malformed ${name}`);
  }
}

/** Parse + zod-validate KYC fields and declarations from the `kyc` JSON part. */
export function parseKycValues(raw: unknown): KycValues {
  const obj = Object.fromEntries(
    Object.entries((raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>).filter(([, v]) => v !== "" && v !== null),
  );
  const f = kycFieldsSchema.safeParse(obj);
  const d = declarationsSchema.safeParse(obj);
  if (!f.success || !d.success) {
    const fields: Record<string, string> = {};
    for (const issue of [...(f.error?.issues ?? []), ...(d.error?.issues ?? [])]) fields[issue.path.join(".")] ??= issue.message;
    throw new IntakeError(400, "VALIDATION", "Please check the highlighted fields.", fields);
  }
  return { ...f.data, ...d.data } as KycValues;
}

/**
 * Read and verify uploaded documents and make each one the small picture that will be stored. Does not store
 * them. PDFs never get here: the browser sends their pages as pictures.
 */
export async function readDocuments(form: FormData): Promise<IncomingFile[]> {
  const out: IncomingFile[] = [];
  const errors: Record<string, string> = {};
  for (const code of DOCUMENT_CODES) {
    const given = form.getAll(docFieldName(code)).filter((v): v is File => typeof v !== "string" && v.size > 0);
    const max = maxFilesFor(code);
    if (given.length > max) {
      errors[`doc.${code}`] = max === 1 ? `Upload one file only for ${shortDocumentLabel(code)}` : `Upload up to ${max} files for ${shortDocumentLabel(code)}`;
      continue;
    }
    for (const file of given) {
      const which = given.length > 1 ? `${file.name}: ` : "";
      const data = Buffer.from(await file.arrayBuffer());
      const sniff = sniffMime(data);
      if (!sniff || !COMPLIANCE.uploads.kycMimes.includes(sniff.mime)) {
        errors[`doc.${code}`] ??= `${which}Upload a JPG, PNG, WEBP or PDF file`;
        continue;
      }
      if (sniff.mime === "application/pdf") {
        errors[`doc.${code}`] ??= `${which}This PDF could not be turned into pictures. Reload the page and add it again, or take a photo of the page.`;
        continue;
      }
      out.push({ code, name: sanitizeFilename(file.name || `${code}.${sniff.ext}`), data, mime: sniff.mime, ext: sniff.ext });
    }
  }
  if (Object.keys(errors).length) throw new IntakeError(400, "VALIDATION", "Some documents could not be accepted.", errors);
  if (out.reduce((n, f) => n + f.data.length, 0) > MAX_TOTAL_UPLOAD_BYTES)
    throw new IntakeError(413, "VALIDATION", "Your documents are larger than 4 MB in total. Please remove pages that are not needed.");
  for (const f of out) {
    const final = await finishDocumentImage(f.data, f.mime);
    if (!final) errors[`doc.${f.code}`] ??= `${f.name}: This picture is damaged or incomplete. Please take a new photo.`;
    else Object.assign(f, final, { name: `${f.name.replace(/\.[^.]+$/, "")}.${final.ext}` });
  }
  if (Object.keys(errors).length) throw new IntakeError(400, "VALIDATION", "Some documents could not be accepted.", errors);
  return out;
}

const STORE_AT_ONCE = 4;

/**
 * Store the uploaded files, then run `save`, which writes the records. Uploading happens before the database
 * transaction, so a slow storage service never holds one open. If the upload or `save` fails, the files
 * stored here are taken away again.
 *
 * A file identical to one already on file for this mobile number, or picked twice in this form, is stored
 * once: the new record points to the same stored file, which stays in the folder of its first order.
 */
export async function withStoredDocuments<T>(files: IncomingFile[], o: { mobile: string; ref: string; /** another way on, told when storing fails */ wayOn?: string }, save: (stored: StoredDoc[]) => Promise<T>): Promise<T> {
  const fresh: string[] = [];
  let stored: StoredDoc[];
  try {
    stored = await storeDocuments(files, o, fresh);
  } catch (e) {
    await discardUnused(fresh);
    if (!(e instanceof StorageUnavailable)) console.error(`[storage] a document could not be stored: ${e instanceof Error ? e.name : "unknown"}`);
    throw new IntakeError(503, "STORAGE_UNAVAILABLE", `We could not save your documents just now. Everything you entered and your files are still here. Please try again in a few minutes.${o.wayOn ? ` ${o.wayOn}` : ""}`);
  }
  try {
    return await save(stored);
  } catch (e) {
    if (surelyRolledBack(e)) await discardUnused(fresh);
    else if (fresh.length) console.error(`[storage] ${fresh.length} files of ${o.ref} kept: it is not certain that the order failed`);
    throw e;
  }
}

/** `fresh` receives the keys of the files that this call really stored, also when it fails half way. */
async function storeDocuments(files: IncomingFile[], o: { mobile: string; ref: string }, fresh: string[]): Promise<StoredDoc[]> {
  if (!files.length) return [];
  const s = storage();
  const hashes = files.map((f) => sha256(f.data));
  const keys = new Map<string, string>();
  for (const hash of new Set(hashes)) {
    const same = await prisma.kycDocument.findFirst({ where: { sha256: hash, kyc: { order: { mobile: o.mobile } } }, orderBy: { createdAt: "asc" }, select: { storageKey: true } });
    if (same) keys.set(hash, same.storageKey);
  }
  const todo = [...new Set(hashes)].filter((h) => !keys.has(h));
  let failed: unknown = null;
  // a few at a time; after a failure no new upload starts, and the running ones are waited for so that none is forgotten
  await Promise.all(
    Array.from({ length: STORE_AT_ONCE }, async () => {
      for (let hash = todo.shift(); hash && !failed; hash = todo.shift()) {
        const f = files[hashes.indexOf(hash)];
        try {
          const { key } = await s.put(f.data, f.ext, "kyc", o.ref);
          fresh.push(key);
          keys.set(hash, key);
        } catch (e) {
          failed ??= e;
        }
      }
    }),
  );
  if (failed) throw failed;
  return files.map((f, i) => ({ type: f.code, originalFilename: f.name, mime: f.mime, sizeBytes: f.data.length, storageKey: keys.get(hashes[i])!, sha256: hashes[i] }));
}

/** False for a lost connection or a timeout: the database may have saved the records all the same. */
const surelyRolledBack = (e: unknown) =>
  e instanceof IntakeError || e instanceof TransitionError || (e instanceof Prisma.PrismaClientKnownRequestError && /^P2/.test(e.code) && e.code !== "P2028");

/** Take away files stored a moment ago, unless a record names them. When in doubt they stay. */
async function discardUnused(keys: string[]) {
  for (const key of keys) {
    try {
      if ((await prisma.kycDocument.count({ where: { storageKey: key } })) === 0) await storage().discard(key);
    } catch {
      console.error("[storage] a file of a failed submission could not be taken away");
    }
  }
}

export function toFieldErrors(e: KycErrors): Record<string, string> {
  const out = { ...e.fields };
  for (const [k, v] of Object.entries(e.docs)) out[`doc.${k}`] = v as string;
  return out;
}

export function assertKycValid(v: KycValues, ctx: ValidationCtx, docsPresent: Set<string>, opts: KycOptions = {}) {
  const e = validateKyc(v, ctx, docsPresent, opts);
  if (hasErrors(e)) throw new IntakeError(400, "VALIDATION", "Please complete the required KYC fields and documents.", toFieldErrors(e));
}

export function assertSkipValid(v: KycValues, ctx: ValidationCtx) {
  const e = validateSkip(v, ctx);
  if (Object.keys(e).length) throw new IntakeError(400, "VALIDATION", "Please complete the pickup details.", e);
}

const d = (s?: string) => (s ? new Date(`${s}T00:00:00.000Z`) : null);

/** Map validated values to KycRecord columns (for create or update). */
export function kycRecordData(
  v: KycValues,
  /** recordedAt: where staff took the details down */
  meta: { ip: string; userAgent: string; now: Date; enteredBy: "CUSTOMER" | "STAFF"; recordedAt?: "counter" | "door"; withDeclarations: boolean },
) {
  const recordedAt = meta.recordedAt === "door" ? "recorded at the door" : "recorded at counter";
  const data = {
    enteredBy: meta.enteredBy,
    fullName: v.full_name ?? null,
    dateOfBirth: d(v.date_of_birth),
    gender: v.gender ?? null,
    nationality: v.nationality ?? null,
    residentialStatus: v.residential_status ?? null,
    mobile: v.mobile ?? null,
    email: v.email ?? null,
    pan: v.pan?.toUpperCase() ?? null,
    passportNumber: v.passport_number?.toUpperCase() ?? null,
    passportIssueDate: d(v.passport_issue_date),
    passportExpiryDate: d(v.passport_expiry_date),
    passportPlaceOfIssue: v.passport_place_of_issue ?? null,
    addressLine1: v.address_line1 ?? null,
    addressLine2: v.address_line2 ?? null,
    city: v.city ?? null,
    state: v.state ?? null,
    pincode: v.pincode ?? null,
    addressDiffersFromPassport: !!v.address_differs_from_passport,
    destinationCountry: v.destination_country ?? null,
    travelDate: d(v.travel_date),
    returnDate: d(v.return_date ?? v.sell_return_date),
    ticketPnrOrNumber: v.ticket_pnr_or_number ?? null,
    visaStatus: v.visa_status ?? null,
    occupation: v.occupation ?? null,
    sourceOfFunds: v.source_of_funds ?? null,
    priorLrsInr: Number(v.prior_lrs_inr ?? 0) || 0,
    fundedByEducationLoan: !!v.funded_by_education_loan,
    payoutMode: v.payout_mode ?? null,
    payoutBankAccountName: v.payout_bank_account_name ?? null,
    payoutAccountNumber: v.payout_account_number ?? null,
    payoutIfsc: v.payout_ifsc?.toUpperCase() ?? null,
    submittedAt: meta.now,
    ...(meta.withDeclarations
      ? {
          declarationName: v.declaration_name ?? null,
          declarationAt: meta.now,
          declarationIp: meta.enteredBy === "STAFF" ? `${recordedAt} (${meta.ip})` : meta.ip,
          declarationUserAgent: meta.enteredBy === "STAFF" ? recordedAt : meta.userAgent.slice(0, 300),
          selfUseDeclaredAt: v.self_use ? meta.now : null,
          privacyConsentAt: v.privacy_consent ? meta.now : null,
        }
      : {}),
  } satisfies Prisma.KycRecordUncheckedUpdateInput;
  return data;
}

/** Build the zod-free FormData for the client (used by KycForm). */
export const MULTIPART_PARTS = { draft: "draft", kyc: "kyc", mode: "mode", token: "token" } as const;
