/**
 * Browser side of KYC uploads: every picked photo (often 3-12 MB) and every PDF page becomes one small WebP
 * of about 30-200 KB, the file that is finally stored. Rules and quality: COMPLIANCE.uploads.
 * Safari cannot write WebP, so there a high-quality JPEG is sent and the server makes the only small copy.
 */
import { COMPLIANCE } from "@/config/compliance";

const U = COMPLIANCE.uploads;
/** All documents in one submission together (Vercel rejects request bodies over 4.5 MB). */
export const MAX_TOTAL_UPLOAD_BYTES = 4 * 1024 * 1024;
const FALLBACK_JPEG_QUALITY = 0.92;

/** `message` is for the customer and always names a way on. */
export class PrepareError extends Error {}

export function pickedFileError(f: File): string | null {
  const okType = U.kycMimes.includes(f.type) || (!f.type && /\.(jpe?g|png|webp|pdf)$/i.test(f.name));
  if (!okType) return "Upload a JPG, PNG, WEBP or PDF file";
  return f.size > U.pickedMaxBytes ? "This file is larger than 50 MB. Take a photo of the page instead." : null;
}

export const isPdf = (f: File) => f.type === "application/pdf" || (!f.type && /\.pdf$/i.test(f.name));

const stem = (name: string) => name.replace(/\.[^.]+$/, "") || "photo";

type Picture = { source: CanvasImageSource; width: number; height: number; close: () => void };

async function open(file: File): Promise<Picture> {
  if (typeof createImageBitmap === "function") {
    try {
      const b = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: b, width: b.width, height: b.height, close: () => b.close() };
    } catch {
      // older browsers do not know the option, or this type: an <img> may still open it
    }
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
  return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
}

const toBlob = (c: HTMLCanvasElement, type: string, quality: number) => new Promise<Blob | null>((r) => c.toBlob(r, type, quality));

/** The canvas as the final file. Empties the canvas, as phones have little memory for them. */
export async function canvasToFile(canvas: HTMLCanvasElement, name: string): Promise<File> {
  let blob = await toBlob(canvas, "image/webp", U.webpQuality / 100);
  // a browser that cannot write WebP quietly gives a PNG
  if (blob?.type !== "image/webp") blob = await toBlob(canvas, "image/jpeg", FALLBACK_JPEG_QUALITY);
  canvas.width = canvas.height = 0;
  if (!blob) throw new Error("canvas");
  return new File([blob], `${stem(name)}.${blob.type === "image/webp" ? "webp" : "jpg"}`, { type: blob.type, lastModified: Date.now() });
}

export async function prepareImage(file: File): Promise<File> {
  let p: Picture | null = null;
  try {
    p = await open(file);
    const edge = Math.max(p.width, p.height);
    if (!edge) throw new Error("empty");
    // already small, for example from WhatsApp: compressing it again would only cost quality
    if (edge <= U.imageEdge && file.size <= U.keepJpegBytes && /^image\/(jpeg|webp)$/.test(file.type)) return file;
    const scale = Math.min(1, U.imageEdge / edge);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(p.width * scale));
    canvas.height = Math.max(1, Math.round(p.height * scale));
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("canvas");
    ctx.fillStyle = "#fff"; // PNG transparency -> white, not black
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(p.source, 0, 0, canvas.width, canvas.height);
    return await canvasToFile(canvas, file.name);
  } catch {
    throw new PrepareError("This photo could not be opened. Take a new photo of the page, or a screenshot of it, and add that.");
  } finally {
    p?.close();
  }
}
