import { defineConfig, devices } from "@playwright/test";

/**
 * E2E runs against its own Postgres database (on the docker-compose server) and port, so it never
 * touches the dev database. Override with E2E_PORT / E2E_DB when running several suites side by side.
 */
const PORT = Number(process.env.E2E_PORT ?? 3210);
const DB = process.env.E2E_DB ?? "apb_forex_e2e";
const PG = process.env.E2E_PG ?? "postgresql://apb:apb@localhost:5432";
const env = {
  DATABASE_URL: `${PG}/${DB}`,
  DIRECT_URL: `${PG}/${DB}`,
  BLOB_READ_WRITE_TOKEN: "", // e2e uploads go to local disk
  STORAGE_DIR: `./storage-${DB.replace(/\W/g, "")}`,
  // nested under .next so the dev file-watcher ignores it (a sibling .next-* dir causes reload loops)
  NEXT_DIST_DIR: `.next/e2e-${PORT}`,
  DISABLE_RATE_LIMIT: "false",
  OTP_PROVIDER: "demo", // the code is read from the screen (confirmOtp)
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: "", // no bot check
  TURNSTILE_SECRET_KEY: "",
  // the dashboard polls; poll fast so "new order appears" assertions stay quick
  NEXT_PUBLIC_ADMIN_POLL_MS: "1000",
  // the existing suites drive /admin directly; owner login is covered by tests/unit/adminAuth.test.ts
  ADMIN_AUTH_ENABLED: "false",
  NEXT_PUBLIC_SITE_URL: `http://localhost:${PORT}`,
};
for (const [k, v] of Object.entries(env)) process.env[k] = v;

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  globalSetup: "./tests/e2e/warmup.ts",
  use: { baseURL: `http://localhost:${PORT}`, trace: "off", ...devices["Desktop Chrome"] },
  webServer: {
    command: `npx tsx tests/e2e/reset-db.ts && npx next dev -p ${PORT}`,
    url: `http://localhost:${PORT}/api/currencies`,
    reuseExistingServer: false,
    timeout: 180_000,
    env,
  },
});
