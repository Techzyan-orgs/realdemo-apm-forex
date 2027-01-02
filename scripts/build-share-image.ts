/**
 * Builds public/share.png (1200x630), the picture shown when a link to the site is shared.
 * The words become shapes in the site's own typeface, which Next.js downloads during a build:
 * run `npx next build` first, then `npx tsx scripts/build-share-image.ts`.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { GANESHA_BOX as B, GANESHA_PATH } from "../src/components/ganesha";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const openFont = require("next/dist/compiled/@next/font/dist/fontkit").default;
const dir = path.join(process.env.NEXT_DIST_DIR ?? ".next", "static/media");
const file = readdirSync(dir)
  .filter((f) => f.endsWith(".woff2"))
  .map((f) => readFileSync(path.join(dir, f)))
  .find((f) => openFont(f).fullName.includes("Jakarta") && openFont(f).hasGlyphForCodePoint(107) && openFont(f).hasGlyphForCodePoint(44));
if (!file) throw new Error(`No Plus Jakarta Sans in ${dir}: run a build first`);

type Point = { x: number; y: number; copy(): Point };
const blank = (like: Point) => Object.assign(like.copy(), { x: 0, y: 0, endContour: true });
/** The font holds all weights, and fontkit cannot set one on a .woff2 by itself: this moves the points of each glyph. */
function atWeight(weight: number) {
  const source = openFont(file);
  source.variationCoords = [weight];
  const weights = source._variationProcessor;
  const f = openFont(file);
  f.glyphForCodePoint(65).path.toSVG(); // unpacks all glyphs
  f._transformedGlyphs.forEach((g: { points?: Point[] }, id: number) => {
    if (g.points?.length) weights.transformPoints(id, [...g.points, ...Array.from({ length: 4 }, () => blank(g.points![0]))]);
  });
  f._glyphs = {};
  return { f, wider: (id: number): number => weights.getAdvanceAdjustment(id, f.HVAR) };
}

function text(words: string, x: number, y: number, size: number, weight: number, color: string) {
  const { f, wider } = atWeight(weight);
  const k = size / f.unitsPerEm;
  const run = f.layout(words);
  let at = 0;
  const shapes = run.glyphs.map((g: { id: number; path: { toSVG(): string } }, i: number) => {
    const p = `<path transform="translate(${at} 0)" d="${g.path.toSVG()}"/>`;
    at += run.positions[i].xAdvance + wider(g.id);
    return p;
  });
  if (x + at * k > 1140) throw new Error(`Too long: ${words}`);
  return `<g fill="${color}" transform="translate(${x} ${y}) scale(${k} ${-k})">${shapes.join("")}</g>`;
}

const mark = 300 / B.height;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e6f4f1"/><stop offset="1" stop-color="#fafaf7"/></linearGradient></defs>
<rect width="1200" height="630" fill="url(#g)"/>
<g fill="none" stroke="#0f766e"><circle cx="1000" cy="250" r="250" stroke-opacity=".12"/><circle cx="1000" cy="250" r="330" stroke-opacity=".08"/><circle cx="1000" cy="250" r="410" stroke-opacity=".05"/></g>
<g fill="#0f766e" transform="translate(${1000 - (B.x + B.width / 2) * mark} ${100 - B.y * mark}) scale(${mark})"><path d="${GANESHA_PATH}"/></g>
${text("APB Forex", 80, 140, 44, 800, "#0f766e")}
${text("Buy and sell", 80, 290, 78, 800, "#0e1726")}
${text("foreign currency", 80, 380, 78, 800, "#0e1726")}
${text("in Kolkata", 80, 470, 78, 800, "#0e1726")}
${text("RBI-authorised money changer in Dum Dum", 80, 560, 30, 600, "#5b6474")}
</svg>`;

void sharp(Buffer.from(svg)).png({ palette: true, quality: 90 }).toFile("public/share.png").then((i) => console.log(i.width, i.height, i.size));
