/**
 * PDFs become pictures in the browser: the file itself and its password never leave the customer's device.
 * pdf.js is loaded only when somebody picks a PDF, from this site (public/pdfjs-<version>, copied from the
 * package; tests/unit/pdfPages.test.ts notices when they differ). WebAssembly stays off, so the security
 * headers need no exception; the plain JavaScript decoders for scanned pages are used instead.
 */
import { COMPLIANCE } from "@/config/compliance";
import { canvasToFile, PrepareError } from "@/lib/prepareImage";

export const PDFJS_VERSION = "5.7.284";
const BASE = `/pdfjs-${PDFJS_VERSION}/`;
const OPEN_TIMEOUT_MS = 30_000;
const PAGE_TIMEOUT_MS = 40_000;

const INSTEAD = "Take a photo or a screenshot of each page and add those.";
export const PDF_ERRORS = {
  damaged: `This PDF is damaged and cannot be opened. ${INSTEAD}`,
  browser: `This browser cannot open PDFs. ${INSTEAD}`,
  slow: `This PDF takes too long to open. ${INSTEAD}`,
  empty: `This PDF shows only empty pages here. ${INSTEAD}`,
  page: `A page of this PDF cannot be shown. ${INSTEAD}`,
};

export type OpenPdf = {
  pages: number;
  /** small picture for choosing a page; the caller shows and drops it */
  thumbnail: (page: number, width: number) => Promise<HTMLCanvasElement>;
  /** null: the page is empty, or its picture is of a kind that pdf.js cannot draw */
  toFile: (page: number, name: string) => Promise<File | null>;
  close: () => void;
};
export type PdfResult = { ok: true; pdf: OpenPdf } | { ok: false; reason: "PASSWORD" | "WRONG_PASSWORD" };

const inTime = <T>(p: Promise<T>, ms: number): Promise<T> => {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<never>((_, no) => (t = setTimeout(() => no(new PrepareError(PDF_ERRORS.slow)), ms)))]).finally(() => clearTimeout(t));
};

/** "ticket.pdf", page 2 of 3 -> "ticket - page 2 of 3.pdf" (canvasToFile gives it the final extension) */
export const pageName = (name: string, page: number, pages: number) => (pages > 1 ? `${name.replace(/\.pdf$/i, "")} - page ${page} of ${pages}.pdf` : name);

/** Pages that may be taken from one PDF, given how many files the document type can still hold. */
export const pagesAllowed = (room: number) => Math.min(COMPLIANCE.uploads.pdfMaxPages, room);

/** One colour from edge to edge. */
function isBlank(canvas: HTMLCanvasElement) {
  const px = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
  let lo = 255;
  let hi = 0;
  for (let i = 1; i < px.length; i += 4) {
    if (px[i] < lo) lo = px[i];
    if (px[i] > hi) hi = px[i];
    if (hi - lo > 24) return false;
  }
  return true;
}

export async function openPdf(file: File, password?: string): Promise<PdfResult> {
  let pdfjs: typeof import("pdfjs-dist/legacy/build/pdf.mjs");
  try {
    pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  } catch {
    throw new PrepareError(PDF_ERRORS.browser);
  }
  pdfjs.GlobalWorkerOptions.workerSrc = `${BASE}pdf.worker.min.mjs`;
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    password,
    standardFontDataUrl: `${BASE}standard_fonts/`,
    wasmUrl: `${BASE}wasm/`,
    useWasm: false,
    enableXfa: false,
    verbosity: 0,
  });
  let doc: Awaited<typeof task.promise>;
  try {
    doc = await inTime(task.promise, OPEN_TIMEOUT_MS);
  } catch (e) {
    void task.destroy().catch(() => {});
    if (e instanceof PrepareError) throw e;
    const { name, code } = e as { name?: string; code?: number };
    if (name === "PasswordException") return { ok: false, reason: code === pdfjs.PasswordResponses.INCORRECT_PASSWORD ? "WRONG_PASSWORD" : "PASSWORD" };
    throw new PrepareError(/InvalidPDF|FormatError|UnknownErrorException/.test(name ?? "") ? PDF_ERRORS.damaged : PDF_ERRORS.browser);
  }

  const draw = async (n: number, scaleFor: (w: number, h: number) => number) => {
    const page = await doc.getPage(n);
    const size = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: scaleFor(size.width, size.height) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const render = page.render({ canvas, viewport, background: "#ffffff" });
    try {
      await inTime(render.promise, PAGE_TIMEOUT_MS);
    } catch (e) {
      render.cancel();
      throw e instanceof PrepareError ? e : new PrepareError(PDF_ERRORS.page);
    }
    page.cleanup();
    return canvas;
  };
  return {
    ok: true,
    pdf: {
      pages: doc.numPages,
      thumbnail: (n, width) => draw(n, (w) => width / w),
      toFile: async (n, name) => {
        const canvas = await draw(n, (w, h) => COMPLIANCE.uploads.imageEdge / Math.max(w, h));
        return isBlank(canvas) ? null : canvasToFile(canvas, pageName(name, n, doc.numPages));
      },
      close: () => void task.destroy().catch(() => {}),
    },
  };
}
