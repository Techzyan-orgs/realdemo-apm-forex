import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { COMPLIANCE } from "@/config/compliance";
import { bareJpeg, bareWebp, finishDocumentImage } from "@/lib/documentImage";

const U = COMPLIANCE.uploads;
const noise = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: "#888", noise: { type: "gaussian", mean: 128, sigma: 20 } } });
const SECRET = "GPS-22.6420N-88.4312E";
const tagged = { IFD0: { ImageDescription: SECRET, Make: "TestCam" } };
const pixels = (b: Buffer) => sharp(b).raw().toBuffer();

describe("the server's last step for a document picture", () => {
  it("keeps the browser's WebP: same pixels, not compressed twice, but without metadata", async () => {
    const sent = await noise(1600, 1100).webp({ quality: U.webpQuality }).withExif(tagged).toBuffer();
    expect(sent.toString("latin1")).toContain(SECRET);
    const out = (await finishDocumentImage(sent, "image/webp"))!;
    expect(out).toMatchObject({ mime: "image/webp", ext: "webp" });
    expect(out.data.toString("latin1")).not.toContain(SECRET);
    expect(out.data.length).toBeLessThan(sent.length);
    expect((await pixels(out.data)).equals(await pixels(sent))).toBe(true);
  });
  it("keeps a small JPEG (WhatsApp) the same way", async () => {
    const sent = await noise(900, 600).blur(3).jpeg({ quality: 70 }).withExif(tagged).toBuffer();
    expect(sent.length).toBeLessThan(U.keepJpegBytes);
    const out = (await finishDocumentImage(Buffer.concat([sent, Buffer.from(`appended ${SECRET}`)]), "image/jpeg"))!;
    expect(out).toMatchObject({ mime: "image/jpeg", ext: "jpg" });
    expect(out.data.toString("latin1")).not.toContain(SECRET);
    expect((await pixels(out.data)).equals(await pixels(sent))).toBe(true);
  });
  it("makes everything else one WebP of at most 1600 px: big photos, PNG, turned photos", async () => {
    const big = (await finishDocumentImage(await noise(4000, 3000).jpeg().withExif(tagged).toBuffer(), "image/jpeg"))!;
    expect(big.mime).toBe("image/webp");
    expect(await sharp(big.data).metadata()).toMatchObject({ width: 1600, height: 1200, format: "webp" });
    expect(big.data.toString("latin1")).not.toContain(SECRET);
    const turned = (await finishDocumentImage(await noise(300, 200).jpeg().withMetadata({ orientation: 6 }).toBuffer(), "image/jpeg"))!;
    expect(await sharp(turned.data).metadata()).toMatchObject({ width: 200, height: 300 });
    const clear = await sharp({ create: { width: 50, height: 50, channels: 4, background: "#00000000" } }).webp().toBuffer();
    const [r, g, b] = await pixels((await finishDocumentImage(clear, "image/webp"))!.data);
    expect(Math.min(r, g, b)).toBeGreaterThan(250); // transparent becomes white, not black
  });
  it("never enlarges", async () => {
    expect((await sharp((await finishDocumentImage(await noise(800, 600).png().toBuffer(), "image/png"))!.data).metadata()).width).toBe(800);
  });
  it("refuses damaged, cut off and other files", async () => {
    const good = await noise(400, 300).webp().toBuffer();
    const jpeg = await noise(400, 300).jpeg().toBuffer();
    for (const [b, mime] of [[good.subarray(0, good.length >> 1), "image/webp"], [jpeg.subarray(0, jpeg.length >> 1), "image/jpeg"], [Buffer.from("no picture"), "image/jpeg"], [Buffer.from("%PDF-1.4"), "application/pdf"]] as const)
      expect(await finishDocumentImage(b, mime)).toBeNull();
  });
  it("the metadata cutters give up on anything unusual instead of guessing", async () => {
    const webp = await noise(40, 30).webp().toBuffer();
    expect(bareWebp(webp)!.length % 2).toBe(0);
    for (const b of [Buffer.alloc(0), Buffer.from("RIFF"), webp.subarray(0, 30), Buffer.concat([webp.subarray(0, 12), Buffer.from("VP8 \xff\xff\xff\x7f", "latin1")])]) expect(bareWebp(b)).toBeNull();
    for (const b of [Buffer.alloc(0), Buffer.from([0xff, 0xd8]), Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 1])]) expect(bareJpeg(b)).toBeNull();
    const progressive = await noise(300, 200).jpeg({ progressive: true }).toBuffer();
    expect((await pixels(bareJpeg(progressive)!)).equals(await pixels(progressive))).toBe(true);
  });
});
