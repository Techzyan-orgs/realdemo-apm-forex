import { describe, expect, it, vi } from "vitest";
import { DOCUMENT_CODES, documentLabel, requiredDocuments, type KycContext } from "@/lib/compliance";
import { parseKycDraft, typedDetails } from "@/lib/kycDraft";
import { readDocuments } from "@/lib/kycIntake";

/** the picture itself is tested in documentImage.test.ts */
vi.mock("@/lib/documentImage", () => ({ finishDocumentImage: async (data: Buffer) => ({ data, mime: "image/webp", ext: "webp" }) }));

describe("Other document", () => {
  it("is a known, labelled document that is never required", () => {
    expect(DOCUMENT_CODES).toContain("OTHER");
    expect(documentLabel("OTHER")).toBe("Other document");
    const base: KycContext = { side: "BUY", fulfilment: "COURIER", purpose: "LEISURE", residency: "RESIDENT", grossInr: 1_000_000, usdEquivalent: 9000, visaStatus: "Visa held", addressDiffersFromPassport: true };
    for (const side of ["BUY", "SELL"] as const)
      for (const fulfilment of ["COURIER", "STORE_PICKUP"] as const)
        for (const purpose of ["LEISURE", "BUSINESS", "EDUCATION", "EMPLOYMENT", "MEDICAL"])
          for (const residency of ["RESIDENT", "NRI", "FOREIGN"] as const)
            expect(requiredDocuments({ ...base, side, fulfilment, purpose, residency })).not.toContain("OTHER");
  });
  it("is accepted by the server intake", async () => {
    const fd = new FormData();
    fd.set("doc_OTHER", new File(["RIFF0000WEBP test"], "letter.webp", { type: "image/webp" }));
    expect((await readDocuments(fd)).map((f) => f.code)).toEqual(["OTHER"]);
  });
});

describe("details typed before skipping KYC", () => {
  it("keeps typed details but never declarations, consent, the mobile or the PAN (both are on the order)", () => {
    const kept = typedDetails({
      full_name: "Asha Verma",
      pan: "ABCDE1234F",
      email: "",
      address_differs_from_passport: false,
      mobile: "9811112222",
      lrs_declaration: true,
      self_use: true,
      privacy_consent: true,
      declaration_name: "Asha Verma",
    });
    expect(kept).toEqual({ full_name: "Asha Verma" });
  });
  it("ignores missing or malformed storage", () => {
    expect(parseKycDraft(null)).toBeNull();
    expect(parseKycDraft("{oops")).toBeNull();
    expect(parseKycDraft("[1]")).toBeNull();
    expect(parseKycDraft('{"city":"Kolkata","privacy_consent":true}')).toEqual({ city: "Kolkata" });
  });
});
