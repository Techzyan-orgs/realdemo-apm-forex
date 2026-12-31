import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  prettier,
  globalIgnores([".claude/**", ".next*/**", "out/**", "build/**", "next-env.d.ts", "storage/**", "storage-*/**", "playwright-report/**", "test-results/**", "docs/**", "public/pdfjs-*/**"]),
]);
