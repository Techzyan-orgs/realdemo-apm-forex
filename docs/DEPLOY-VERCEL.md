# Deploying the demo to Vercel + Neon

Demo setup: Neon Postgres (Singapore), Vercel functions in `sin1` (next to the database),
Vercel Blob for KYC documents and uploaded banners. The admin dashboard polls every 12 s.

## 1. Neon (database)
1. Create a project at neon.tech, region **AWS Asia Pacific (Singapore) `ap-southeast-1`**.
2. On the dashboard, Connect → copy two connection strings:
   - **Pooled** (host contains `-pooler`) → `DATABASE_URL`
   - **Direct** (toggle pooling off) → `DIRECT_URL`
3. Append `&connect_timeout=15` to both (they already end in `?sslmode=require`), so a sleeping
   compute has time to wake.

## 2. Vercel (app)
1. New Project → import `Techzyan-orgs/realdemo-apm-forex`. Framework: Next.js (auto).
   The build command comes from `package.json` (`vercel-build`):
   `prisma generate && prisma migrate deploy && next build`, so every deploy applies migrations.
2. Function region: `vercel.json` pins **`sin1`** (Singapore, same city as Neon). `bom1` (Mumbai) is
   closer to users but every page makes several database round trips, so staying next to Neon is faster overall.
3. Storage tab → Create → **Blob** → connect it to the project. This adds `BLOB_READ_WRITE_TOKEN`.
4. Settings → Environment Variables (Production): everything in `.env.example`, at least:

   | Variable | Value |
   |---|---|
   | `DATABASE_URL`, `DIRECT_URL` | from Neon (step 1) |
   | `ORDER_TOKEN_SECRET`, `ADMIN_SESSION_SECRET`, `CRON_SECRET` | each `openssl rand -hex 32` |
   | `ADMIN_AUTH_ENABLED` | `true` |
   | `ADMIN_EMAIL`, `ADMIN_PASSWORD` | the demo owner login (strong password) |
   | `NEXT_PUBLIC_SITE_URL` | the Vercel URL, e.g. `https://apb-forex-demo.vercel.app` |
   | `NEXT_PUBLIC_*` contact values | as in `.env.example` |
   | `SHOW_SAMPLE_REVIEWS` | `true` (otherwise the reviews section is empty) |
   | `PAYMENT_PROVIDER` | `mock` |
   | `OTP_PROVIDER` | `demo` (shows the code on screen, sends no SMS; also the default when unset) or `startmessaging` (real SMS, see "Real SMS codes") |
   | `STARTMESSAGING_API_KEY` | only with `startmessaging`: the key from their dashboard, marked **Sensitive** |
   | `OTP_DAILY_LIMIT` | only with `startmessaging`: most SMS in 24 hours, over all customers. `500` when unset |
   | `SAVED_DETAILS` | `on` for the demo with made-up customers. **`off` before real customers use the site, unless real SMS is connected** (see below) |

   `NEXT_PUBLIC_*` values are baked in at build time: redeploy after changing them.
5. Deploy. The first build creates the tables in Neon.

## 3. Seed the Neon database (once, from your Mac)
Seeds currencies + live rates, settings, the store, business details, banners and sample reviews.
Values set on the command line win over `.env`, so this does not touch your local database:

```bash
DATABASE_URL="<neon pooled url>" DIRECT_URL="<neon direct url>" npm run db:seed
```

(`npm run db:seed:demo` also adds 6 demo orders across statuses, handy for showing the admin.)

## 4. Smoke test (on the deployed URL)
1. Home page loads: rates, banners, reviews (labelled samples), store map, footer with licence/CIN/GSTIN.
2. Admin: open `/admin` → redirected to login → sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD`.
3. Keep `/admin` open in one window. In another (or a phone): place a Store Pickup order with
   "Skip and place order", entering the demo code shown on screen → it appears on the dashboard within ~12 s and the sound plays.
4. Place a Courier order with full KYC and photo uploads → open it in admin → document previews load
   (served from Blob through the guarded route) → approve KYC → mock payment → dispatch.
5. Request a callback from the site → it shows in the Callbacks panel within ~12 s.
6. Admin → Business details: change and save a value → footer shows it; change it back.
7. Download the KYC dossier PDF and the CSV export from Order History.

## Real SMS codes (StartMessaging)
1. At https://app.startmessaging.com: create the account, verify the mobile number and submit the business
   details. **Their API refuses every message until the account is approved (they say 1-2 business days),
   and no order can be placed without a code, so do not switch over before that.**
2. Add money to the wallet (Rs 0.25 per delivered code) and create an API key. It is shown once.
3. In Vercel → Settings → Environment Variables, for **Production**: `OTP_PROVIDER` = `startmessaging`,
   `STARTMESSAGING_API_KEY` = the key (Sensitive), `OTP_DAILY_LIMIT` = `500`. Enter the key only here, never
   in a chat or a file. If the key has an IP allow list, leave it empty: Vercel's addresses change.
4. Redeploy. The build stops with a message if the key is missing. Preview deployments: leave
   `OTP_PROVIDER` as `demo` there, or they spend money too.
5. Test with your own phone: Track Order or a small order. The SMS reads "Your OTP is … Powered by Start
   Messaging"; the text cannot be changed.
6. If codes do not arrive, look for `[otp]` in Vercel → Logs: `403` account not approved, `401` wrong key,
   `INSUFFICIENT_BALANCE` empty wallet, `OTP_DAILY_LIMIT reached`. To go back, set `OTP_PROVIDER` = `demo` and
   `SAVED_DETAILS` = `off`, then redeploy.

Limits: 30 seconds between codes, 5 codes per number and 20 per IP address in an hour, and the daily total.
StartMessaging itself allows 3 codes to one number in 5 minutes.

## Known demo limitations
- **Login lockout and rate limits are kept in memory per server instance.** On Vercel, several
  instances can run at once, so the "5 failed logins → 15 min lock" is weaker than locally.
  Fine for a demo; move to a shared store (e.g. Upstash Redis) before production.
- **Mobile verification in demo mode:** with `OTP_PROVIDER=demo` the code is shown on screen, so it does
  not prove who owns the number: anyone who knows an order ID and its number can open that order (name,
  delivery address, payment). Connect real SMS (above) before real customers use the site.
  (Codes, attempts and send limits are kept in Postgres, so they do hold across instances.)
- **Saved details of returning customers (`SAVED_DETAILS`):** after an OTP, the KYC form can be filled from
  the last order on that number, and the payment page offers the saved address and masked PAN. In demo
  OTP mode the code is on screen, so **anyone who knows a number can open that customer's name, address,
  passport dates and more**. That is acceptable only with made-up customers. Before real customers use the
  site, set `SAVED_DETAILS=off` or connect a real SMS provider.
- **Polling, not push:** the dashboard checks every 12 s (`NEXT_PUBLIC_ADMIN_POLL_MS`) and keeps
  Neon awake while the admin tab is open. Add Pusher/Ably later if instant updates are needed.
- **Uploads:** Vercel caps a request at 4.5 MB. Photos are shrunk in the browser (~1600 px JPEG)
  and again on the server; a KYC submission is limited to 4 MB of documents in total.
- **Preview deployments** use the same env vars, so they run migrations against the same Neon
  database. Use a separate Neon branch for previews if you start using them.
