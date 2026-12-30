/**
 * Builds the browser and phone icons from the logo symbol: src/app/favicon.ico, icon.svg, apple-icon.png.
 * The outline is thickened a little at small sizes, where the thin strokes would fade; the shape stays.
 */
import { writeFileSync } from "node:fs";
import sharp from "sharp";
import { GANESHA_BOX as B, GANESHA_PATH } from "../src/components/ganesha";

/** square view around the symbol; `margin` in drawing units */
const view = (margin: number) => {
  const side = B.height + margin * 2;
  return `${B.x + B.width / 2 - side / 2} ${B.y - margin} ${side} ${side}`;
};
const svg = (o: { size?: number; margin: number; weight: number; color: string; bg?: string; style?: string }) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view(o.margin)}"${o.size ? ` width="${o.size}" height="${o.size}"` : ""}>${o.style ?? ""}` +
  (o.bg ? `<rect x="-500" y="-500" width="2000" height="2000" fill="${o.bg}"/>` : "") +
  `<path d="${GANESHA_PATH}" ${o.style ? "" : `fill="${o.color}" stroke="${o.color}" `}stroke-width="${o.weight}" stroke-linejoin="round"/></svg>`;

/** favicon.ico cannot adapt to the tab colour, so it uses a mid teal that shows on light and dark tabs */
const ICO = "#14998D";

async function main() {
  const images = await Promise.all(
    [[16, 8], [32, 5], [48, 2]].map(async ([size, weight]) => ({ size, png: await sharp(Buffer.from(svg({ size, margin: 5, weight, color: ICO }))).png().toBuffer() })),
  );
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, png }, i) => {
    const at = 6 + 16 * i;
    head.writeUInt8(size, at);
    head.writeUInt8(size, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(png.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  writeFileSync("src/app/favicon.ico", Buffer.concat([head, ...images.map((i) => i.png)]));

  const style = "<style>path{fill:#0F766E;stroke:#0F766E}@media (prefers-color-scheme:dark){path{fill:#3FBFAE;stroke:#3FBFAE}}</style>";
  writeFileSync("src/app/icon.svg", svg({ margin: 5, weight: 5, color: "", style }));

  // iOS paints transparent icons black, so this one has the plain white background
  await sharp(Buffer.from(svg({ size: 180, margin: 58, weight: 0, color: "#0F766E", bg: "#ffffff" }))).flatten({ background: "#ffffff" }).png().toFile("src/app/apple-icon.png");
}

void main();
