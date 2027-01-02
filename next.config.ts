import path from "node:path";
import type { NextConfig } from "next";
import { checkOtpEnv } from "./src/lib/otpEnv";
import { isPreview, oldHostRedirects } from "./src/lib/searchRules";
import { checkStorageEnv } from "./src/lib/storageEnv";
import { turnstileKeys } from "./src/lib/turnstileEnv";

// wrong or missing SMS, storage and bot check settings stop the build (and `next dev`) here, instead of failing for customers
checkOtpEnv();
checkStorageEnv();
// Cloudflare names these two directives; needed site-wide, as the checkout is reached without a new page load
const turnstile = turnstileKeys() ? " https://challenges.cloudflare.com" : "";

const isDev = process.env.NODE_ENV !== "production";

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}${turnstile}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://lh3.googleusercontent.com https://flagcdn.com",
  "font-src 'self' data:",
  "connect-src 'self'" + (isDev ? " ws: wss:" : ""),
  `frame-src 'self' https://www.google.com https://maps.google.com${turnstile}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const nextConfig: NextConfig = {
  // Cache Components is off: this app is mostly per-request data (rates, orders, KYC).
  cacheComponents: false,
  // hide the floating "N" dev-tools indicator in `next dev` (build / runtime errors still show)
  devIndicators: false,
  // separate build dirs let several dev servers run side by side (e2e / parallel work)
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  serverExternalPackages: ["sharp", "@prisma/client"],
  // optional cap on build workers for low-memory machines (e.g. NEXT_BUILD_CPUS=2); unset on Vercel
  ...(process.env.NEXT_BUILD_CPUS ? { experimental: { cpus: Number(process.env.NEXT_BUILD_CPUS) } } : {}),
  turbopack: {
    // pin the root: git worktrees nested under the repo would otherwise make Turbopack pick the
    // outer lockfile and watch sibling checkouts (their builds trigger endless reloads here)
    root: path.resolve(__dirname),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  images: {
    remotePatterns: [{ protocol: "https", hostname: "lh3.googleusercontent.com" }],
  },
  // public pages of the old vercel.app address -> the same page on NEXT_PUBLIC_SITE_URL
  redirects: async () => oldHostRedirects(process.env),
  async headers() {
    return [
      // previews are copies of the site: out of search altogether
      ...(isPreview(process.env) ? [{ source: "/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] }] : []),
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
      {
        // the version is in the folder name, so these never change
        source: "/:dir(pdfjs-[\\d.]+)/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        source: "/(admin|order|checkout)/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        // admin KYC review embeds PDF documents in a same-origin <iframe> preview
        source: "/api/admin/orders/:id/documents/:docId",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
        ],
      },
    ];
  },
};

export default nextConfig;
