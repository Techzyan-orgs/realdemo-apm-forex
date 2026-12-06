/** Fresh e2e database: drop + recreate the schema, then seed (with demo orders). Run by the Playwright webServer command. */
import { execSync } from "node:child_process";
import { rmSync } from "node:fs";

const env = { ...process.env };
rmSync(env.STORAGE_DIR ?? "./storage-apb_forex_e2e", { recursive: true, force: true });
execSync("npx prisma db push --force-reset --skip-generate", { env, stdio: "inherit" });
execSync("npx tsx prisma/seed.ts --demo", { env: { ...env, NODE_USE_ENV_PROXY: "1" }, stdio: "inherit" });
