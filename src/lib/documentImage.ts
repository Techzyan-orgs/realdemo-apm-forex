/**
 * The server's part in making small KYC files. The browser makes the final WebP (src/lib/prepareImage.ts),
 * so a file that is already small is NOT compressed a second time here: it is decoded to prove that it is a
 * whole picture, and everything but the picture (EXIF, GPS, anything appended) is cut off without touching
 * the pixels. Everything else, such as the JPEG that Safari sends, is resized and compressed here, once.
 */
import sharp from "sharp";
import { COMPLIANCE } from "@/config/compliance";

const U = COMPLIANCE.uploads;

export type FinalImage = { data: Buffer; mime: "image/webp" | "image/jpeg"; ext: "webp" | "jpg" };

/** Null: not a picture, damaged or cut off. */
export async function finishDocumentImage(data: Buffer, mime: string): Promise<FinalImage | null> {
  if (!/^image\/(jpeg|png|webp)$/.test(mime)) return null;
  const input = { failOn: "truncated" as const, limitInputPixels: U.maxPixels };
  try {
    const meta = await sharp(data, input).metadata();
    const small = Math.max(meta.width, meta.height) <= U.imageEdge && (meta.orientation ?? 1) === 1 && (meta.pages ?? 1) === 1;
    if (small && mime === "image/webp" && data.length <= U.keepWebpBytes) {
      const bare = bareWebp(data);
      if (bare && (await decodes(bare))) return { data: bare, mime, ext: "webp" };
    }
    if (small && mime === "image/jpeg" && data.length <= U.keepJpegBytes) {
      const bare = bareJpeg(data);
      if (bare && (await decodes(bare))) return { data: bare, mime, ext: "jpg" };
    }
    const out = await sharp(data, input)
      .rotate()
      .resize({ width: U.imageEdge, height: U.imageEdge, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .webp({ quality: U.webpQuality, smartSubsample: true })
      .toBuffer();
    return out.length <= U.finalMaxBytes ? { data: out, mime: "image/webp", ext: "webp" } : null;
  } catch {
    return null;
  }
}

const decodes = (b: Buffer) => sharp(b, { failOn: "truncated", limitInputPixels: U.maxPixels }).stats().then(() => true, () => false);

/** A WebP with its one picture and nothing else; null if it is transparent, animated or malformed. */
export function bareWebp(b: Buffer): Buffer | null {
  if (b.length < 20 || b.toString("latin1", 0, 4) !== "RIFF" || b.toString("latin1", 8, 12) !== "WEBP") return null;
  const end = Math.min(b.length, 8 + b.readUInt32LE(4));
  let picture: Buffer | null = null;
  for (let i = 12; i + 8 <= end; ) {
    const type = b.toString("latin1", i, i + 4);
    const next = i + 8 + b.readUInt32LE(i + 4) + (b.readUInt32LE(i + 4) % 2);
    if (next > end + 1) return null;
    if (type === "ALPH" || type === "ANIM" || type === "ANMF") return null;
    if (type === "VP8 " || type === "VP8L") {
      if (picture) return null;
      picture = b.subarray(i, next);
    }
    i = next;
  }
  if (!picture) return null;
  if (picture.length % 2) picture = Buffer.concat([picture, Buffer.alloc(1)]);
  const head = Buffer.from("RIFF\0\0\0\0WEBP", "latin1");
  head.writeUInt32LE(4 + picture.length, 4);
  return Buffer.concat([head, picture]);
}

/** A JPEG without comments and application data (Adobe's colour marker stays), cut at its end marker. */
export function bareJpeg(b: Buffer): Buffer | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  const parts: Buffer[] = [b.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= b.length + 2) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; } // fill byte
    if (m === 0xd9) return Buffer.concat([...parts, b.subarray(i, i + 2)]);
    if (i + 4 > b.length) return null;
    let next = i + 2 + b.readUInt16BE(i + 2);
    if (next > b.length) return null;
    if (m === 0xda) while (next + 1 < b.length && !(b[next] === 0xff && b[next + 1] !== 0 && (b[next + 1] < 0xd0 || b[next + 1] > 0xd7))) next++; // the scan itself
    const drop = m === 0xfe || (m >= 0xe0 && m <= 0xef && m !== 0xe0 && m !== 0xee);
    if (!drop) parts.push(b.subarray(i, next));
    i = next;
  }
  return null; // no end marker
}
