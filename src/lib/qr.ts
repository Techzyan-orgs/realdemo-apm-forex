/** A QR code as one SVG path, made on the server so that the library is not sent to the browser. */
import qrcode from "qrcode-generator";

/** `size` counts modules, with the quiet zone of 4 that the standard asks for. */
export type QrShape = { size: number; path: string };
const QUIET = 4;

export function qrShape(text: string): QrShape {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let path = "";
  for (let row = 0; row < n; row++)
    for (let col = 0; col < n; col++) {
      if (!qr.isDark(row, col)) continue;
      const start = col;
      while (col + 1 < n && qr.isDark(row, col + 1)) col++;
      const w = col - start + 1;
      path += `M${start + QUIET} ${row + QUIET}h${w}v1h-${w}z`;
    }
  return { size: n + 2 * QUIET, path };
}
