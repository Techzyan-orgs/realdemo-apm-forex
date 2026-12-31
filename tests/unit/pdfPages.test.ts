import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { pageName, pagesAllowed, PDF_ERRORS, PDFJS_VERSION } from "@/lib/pdfPages";
import { pickedFileError } from "@/lib/prepareImage";

const root = path.resolve(import.meta.dirname, "../..");
const pkg = path.join(root, "node_modules/pdfjs-dist");
const ours = path.join(root, `public/pdfjs-${PDFJS_VERSION}`);

describe("pdf.js on our own site", () => {
  it("is the installed version: after an update, copy the files into a folder with the new number", () => {
    expect(JSON.parse(readFileSync(path.join(pkg, "package.json"), "utf8")).version).toBe(PDFJS_VERSION);
    const same = (mine: string, theirs: string) => expect(readFileSync(path.join(ours, mine)).equals(readFileSync(path.join(pkg, theirs))), mine).toBe(true);
    same("pdf.worker.min.mjs", "legacy/build/pdf.worker.min.mjs");
    for (const dir of ["standard_fonts", "wasm"]) for (const f of readdirSync(path.join(ours, dir))) same(`${dir}/${f}`, `${dir}/${f}`);
  });
});

describe("rules", () => {
  it("at most 4 pages of one PDF, and never more than the type can still hold", () => {
    expect([1, 2, 4, 5].map(pagesAllowed)).toEqual([1, 2, 4, 4]);
  });
  it("names say which page it is", () => {
    expect(pageName("ticket.pdf", 2, 3)).toBe("ticket - page 2 of 3.pdf");
    expect(pageName("pan.pdf", 1, 1)).toBe("pan.pdf");
  });
  it("every message names a way on", () => {
    for (const m of Object.values(PDF_ERRORS)) expect(m).toMatch(/photo or a screenshot/);
  });
  it("large phone photos are accepted, Word and others are not", () => {
    const f = (name: string, type: string, size = 1) => Object.defineProperty(new File(["x"], name, { type }), "size", { value: size });
    expect(pickedFileError(f("IMG_1.jpg", "image/jpeg", 14 * 1024 * 1024))).toBeNull();
    expect(pickedFileError(f("scan.pdf", "application/pdf", 9 * 1024 * 1024))).toBeNull();
    expect(pickedFileError(f("scan.PDF", ""))).toBeNull();
    for (const [n, t] of [["letter.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"], ["letter.doc", "application/msword"], ["x.svg", "image/svg+xml"], ["trick.pdf", "text/html"], ["noext", ""]]) expect(pickedFileError(f(n, t))).toMatch(/JPG, PNG, WEBP or PDF/);
    expect(pickedFileError(f("IMG_1.jpg", "image/jpeg", 60 * 1024 * 1024))).toMatch(/50 MB/);
  });
});
