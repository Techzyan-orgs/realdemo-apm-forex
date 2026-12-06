/**
 * Browser-side downscale of photos before upload: phone photos (3-8 MB) become ~200-400 KB JPEGs.
 * Keeps KYC submissions under Vercel's 4.5 MB request-body limit. PDFs and anything that fails
 * to decode are returned unchanged; the server still validates and re-compresses.
 */
export const MAX_IMAGE_EDGE = 1600;
/** All documents in one submission together (Vercel rejects request bodies over 4.5 MB). */
export const MAX_TOTAL_UPLOAD_BYTES = 4 * 1024 * 1024;

export async function shrinkImage(file: File, maxEdge = MAX_IMAGE_EDGE, quality = 0.8): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || typeof createImageBitmap !== "function") return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size <= 500_000) {
      bmp.close();
      return file;
    }
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bmp.close();
      return file;
    }
    ctx.fillStyle = "#fff"; // PNG transparency -> white, not black
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, "") || "photo"}.jpg`, { type: "image/jpeg", lastModified: Date.now() });
  } catch {
    return file;
  }
}
