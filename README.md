# APM Forex - APM Tours & Travels Forex Portal

Customer-facing forex ordering site (buy/sell foreign currency **notes** against INR) with an
RBI/FEMA-aligned KYC checkout, plus a real-time admin console for KYC approval, hand-over,
order history, daily GST/service-charge settings and hero banners.

The full product spec lives in [`docs/spec.json`](docs/spec.json). Compliance assumptions that
need sign-off are tracked in [`COMPLIANCE_TODO.md`](COMPLIANCE_TODO.md).

> **Admin login:** set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env`, then restart.
> With `ADMIN_AUTH_ENABLED=false` the admin is open and shows a red "Auth disabled - do not deploy
> publicly" bar - local development only. See [Admin login](#admin-login).

## Stack

Next.js 16 (App Router, TypeScript strict) · Tailwind CSS 4 · Prisma 6 (SQLite in dev, Postgres-compatible
schema) · zod 4 · react-hook-form · zustand · Radix primitives · pdf-lib · @dnd-kit · framer-motion ·
vitest · Playwright.

## Setup

Requires Node 22+.

```bash
npm install
```

```bash
cp .env.example .env
```

Set `ORDER_TOKEN_SECRET` in `.env` to a random value (`openssl rand -hex 32`), then:

```bash
npm run db:migrate
```

```bash
npm run db:seed -- --demo
```

```bash
npm run assets:fetch
```

```bash
npm run dev
```

- Site: http://localhost:3000 · Admin: http://localhost:3000/admin
- `db:seed` creates settings, the 30 currencies (rates from the feed, or approximate fallbacks if
  offline), the Dum Dum store, 4 hero banners and 8 clearly-labelled **placeholder** reviews.
  `--demo` adds 6 demo orders for admin UI work.
- `assets:fetch` downloads free-licence hero banners (Unsplash) and flags (flagcdn) into `/public`
  and looks for licensed banknote photos on Wikimedia Commons (credits in `public/*/CREDITS.json`).
  Where no suitably licensed current-series photo is found it generates a designed tile (flag,
  symbol, code, name); the committed currency images are all designed tiles for now. The generated
  assets are committed, so this is only needed to refresh them.
- Admin-uploaded banners are stored through the `StorageProvider` and served from `/media/banners/...`
  (files added to `/public` at runtime are not served by `next start`).

## Scripts

| Script | What it does |
|---|---|
| `dev`, `build`, `start` | Next.js |
| `lint`, `typecheck` | ESLint, `tsc --noEmit` |
| `test` | vitest unit tests (`tests/unit`) - pricing, compliance, order state machine, ... |
| `test:e2e` | Playwright (`tests/e2e`). Spins up its own dev server on port 3210 with a fresh `prisma/e2e.db` (reset + seeded with `--demo`), warms every route first (`tests/e2e/warmup.ts`). Uses dev-only helpers (`/dev/calculator-harness`, `POST /api/admin/dev/orders`) that return 404 in production |
| `db:migrate`, `db:deploy`, `db:seed` | Prisma |
| `assets:fetch` | Download/optimise images into `/public` |
| `reviews:sync` | Pull Google reviews into the `Review` table (needs `GOOGLE_PLACES_API_KEY`) |

## Environment variables

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | `file:./dev.db` (SQLite) or a Postgres URL (change `provider` in `prisma/schema.prisma`) |
| `STORAGE_DIR` | KYC/banner uploads, outside `/public`, git-ignored (`./storage`) |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | KYC documents on Cloudinary: all three or none |
| `KYC_STORAGE` | `blob`: new documents go to Vercel Blob (locally the disk) again; Cloudinary files stay readable |
| `ORDER_TOKEN_SECRET` | HMAC secret (32+ chars) for order access tokens |
| `ADMIN_AUTH_ENABLED` | `true` requires the owner login for `/admin`; `false` = open admin (local development only) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Owner login for `/admin` (plain password in `.env`: demo setup) |
| `ADMIN_SESSION_SECRET` | Optional key for signing the session cookie; derived from `ADMIN_PASSWORD` + `ORDER_TOKEN_SECRET` when empty |
| `NEXT_PUBLIC_SITE_URL` | Canonical site URL |
| `NEXT_PUBLIC_WHATSAPP_NUMBER`, `NEXT_PUBLIC_SUPPORT_PHONE`, `NEXT_PUBLIC_SUPPORT_EMAIL`, `NEXT_PUBLIC_STORE_HOURS`, `NEXT_PUBLIC_GRIEVANCE_OFFICER` | Contact details (placeholders until supplied by the owner) |
| `NEXT_PUBLIC_RBI_LICENCE_TYPE`, `NEXT_PUBLIC_RBI_LICENCE_NO` | Shown in the footer (DISC-1) |
| `GOOGLE_PLACES_API_KEY`, `GOOGLE_PLACE_ID` | Reviews sync (optional in dev) |
| `CRON_SECRET` | If set, required as a bearer token by the reviews cron route |
| `RATES_FEED_URL` | Reference rate feed (default `https://open.er-api.com/v6/latest/INR`) |
| `PAYMENT_PROVIDER` | `upi`: customers pay by UPI and staff mark the order paid. `mock` (default): local work only, marks the order paid without a payment; **on a live server it means `upi`**. `razorpay`: stub |
| `OTP_PROVIDER` | `off`: no codes, orders are placed without one. `demo` (default): local work only, the code is shown on screen; **on Vercel it means `off`**. `startmessaging`: real SMS; needs the next two |
| `STARTMESSAGING_API_KEY` | Secret key of the SMS account. Missing with `startmessaging`: the build stops |
| `OTP_DAILY_LIMIT` | Most SMS in any 24 hours over all customers (default 500) |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Cloudflare Turnstile at checkout, before a code is sent or, with codes off, when the order is placed: both or neither (then no check) |
| `SAVED_DETAILS` | `on` (default): returning customers can fill the KYC from their last order after an OTP. Always closed while codes are off |
| `TRACK_ORDER_DETAILS` | `on` (default): Track Order opens an order after a code. `off`: status only. Always status only while codes are off |

## Architecture notes

- **Money maths** only happens on the server in `src/lib/pricing.ts` (pure, unit-tested). The UI
  shows quotes from `POST /api/quote`; `POST /api/orders` re-prices and re-checks everything.
  Orders store a full quote + settings snapshot, so later settings changes never alter them.
- **Compliance numbers** live in `src/config/compliance.ts`; admin-editable values (GST rate,
  service charge, margins, high-value threshold, TCS) live in the `Settings` table.
  Rule checks are in `src/lib/compliance.ts`, each tagged with its spec rule id (CAP-1, PAY-1 ...).
- **Order lifecycle**: every status change goes through `src/lib/orderMachine.ts`, which writes an
  `OrderEvent` + `AuditLog` row and publishes a realtime event.
- **Payment and KYC in either order**: a customer can pay online right after ordering, before KYC
  (this replaces "KYC before payment" in `docs/spec.json`). `status` follows the KYC until it is
  approved; `status = PAID` always means KYC approved *and* paid. Hand-over requires both, plus no
  unconfirmed payer-name mismatch and no open balance. A paid courier order whose KYC was never
  submitted may also be dispatched (`documentsAtDoor`): the courier checks the documents at the door,
  staff record them with the staff KYC entry and approve it. From dispatch on, `status` stays
  `DISPATCHED` and only `kyc.status` moves. Every order has a PAN, checked before anything is stored
  (`orderPanError`), also with "Skip"; older orders without one still give it at payment. An order placed with "Skip"
  gives its travel details on the
  payment page (`src/lib/travelDetails.ts`), and for Courier the delivery address
  (`src/lib/deliveryAddress.ts`), without which an order cannot be dispatched. An order already paid
  without one takes it on the order page. `src/lib/paymentFacts.ts` derives the
  mismatch, balance (TCS changed by KYC after payment) "refund due" (cancelled after payment)
  and "refund sent" (staff returned the money themselves and recorded it with `REFUND_SENT`).
- **Realtime**: in-process EventEmitter (`src/lib/realtime.ts`) streamed to the admin via SSE at
  `GET /api/admin/stream`. This is single-process; for multiple instances swap the bus for
  Redis/Postgres LISTEN-NOTIFY.
- **Files**: `StorageProvider` (`src/lib/storage.ts`), local disk by default. KYC files are only
  readable through guarded admin routes; type is checked by magic bytes; sha256 recorded. Tickets,
  address proof and "other" take up to 5 files each; re-submitting a type replaces all its files (the
  earlier ones are kept as superseded).
- **Record retention (AML-1)**: there are no hard-delete endpoints for orders, KYC or documents.
- **Rates**: `RateProvider` interface (`src/lib/rates.ts`) with the open.er-api.com default;
  customer rates = reference x (1 ± margin%). Admin can refresh or override per currency.
- Next.js 16 renamed `middleware.ts` to `proxy.ts`; the admin guard is applied in `src/proxy.ts`.

## Known gaps

- No Lighthouse/axe audit has been run yet (spec definition of done asks for 90+ mobile Performance
  and Accessibility). Responsive checks were done visually at 1440, 1024 and 360 px.
- Realtime is in-process (single Node instance).
- The Track Order rate limit and other limits key on `X-Forwarded-For`; deploy behind a proxy that
  sets it, otherwise clients can spoof it.

## Admin login

A single owner account protects `/admin` and `/api/admin/*`.

- **Set or change the login:** edit `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env` and restart the app.
  This demo keeps the password in plain text in `.env`; before a real deployment, keep it in the
  host's secret store (or switch to a hashed password).
- **Sessions:** a signed, HTTP-only, `SameSite=Lax` cookie valid for 12 hours (`Secure` in production).
  The cookie never contains the password. Changing the password (or `ADMIN_SESSION_SECRET`) signs out
  every session.
- **Lockout:** 5 failed attempts from one IP lock that IP out for 15 minutes (in-memory, per process).
- **Audit:** sign-ins, failed attempts and sign-outs are written to `AuditLog`; admin actions are
  recorded as `Owner (<email>)`.
- **How it fits:** `src/lib/adminAuth.ts` (config, sessions, lockout), `src/lib/adminGuard.ts`
  (`requireAdmin`, called by `src/proxy.ts` for every admin request and again by each admin route),
  `/admin/login` (page) and `/api/admin/auth/login|logout`.
- Fails closed: if `ADMIN_AUTH_ENABLED=true` but `ADMIN_EMAIL` or `ADMIN_PASSWORD` is empty, nobody can sign in.

## Payment by UPI

`/order/[ref]/pay` first asks what is missing (travel, address, payer name, and the PAN on older orders), then shows a QR code made for this
order: the payee in `src/config/upi.ts` and the order ID, **without an amount**: the page shows the total and the customer types it
in their UPI app. The site cannot see the bank account, so
**"Done" never marks an order paid**. It only records the customer's word. It does not ask how much they paid, so
`paymentReport.amountInr` is null ("amount not stated") and nothing may show an amount as paid until staff have typed what
arrived. Reports from before this change, and "Done" from tabs opened before it, still carry the amount their page showed.

- `POST /api/orders/[ref]/pay` saves the payer name (`paymentReportName`) and answers `SHOW_UPI`.
- `POST /api/orders/[ref]/pay/report` ("Done", with an optional 12-digit UPI reference) runs `REPORT_PAYMENT`. Pressing
  it again changes nothing, except that a reference can be added or corrected.
- The rule that the traveller pays from their own bank account is shown above the QR code; all its wording is in
  `src/config/ownAccount.ts`. A different name is not blocked (spellings differ), but staff must confirm it.
- Staff run `PAYMENT_RECEIVED` (amount and reference as in their UPI app; works without a report, and on a cancelled
  order, which then shows a refund due) or `PAYMENT_NOT_RECEIVED` (the customer is told, and can report again).
- On a paid order, `REPORT_PAYMENT` reports **another** payment (`paymentReport.extra`). Staff answer with
  `EXTRA_PAYMENT_RECEIVED` (a row in `extra_payments`, to be returned; also possible without a report) or
  `PAYMENT_NOT_RECEIVED`, and record the return with `EXTRA_PAYMENT_RETURNED`. The order's own payment never changes.
- `paymentAttempt` counts the tries. It goes into the payment ID (`tr`), and shows that "Done" in an old tab is about a
  payment that staff have already answered.
- A simulated payment (reference `mock_...`) on a live server is `paymentFacts().unverifiedPayment`: it blocks release
  (`SIMULATED_PAYMENT`) until `PAYMENT_RECEIVED`, or money taken at the counter, replaces it.
- All of these are in `src/lib/orderMachine.ts`, each with an order event and an audit row. `paymentFacts()` gives the open
  report as `paymentReport`, and `orderActions()` says which buttons to offer.
- `paymentStatus` keeps its meaning: `PENDING` is "documents approved, payment due", not "reported".
- `tests/unit/paymentDb.test.ts` runs simultaneous actions on a real local database. It is skipped unless
  `TEST_DATABASE_URL` is set, and removes what it writes.
- The live rule is `isLive()` in `src/lib/liveServer.ts`, shared with the OTP setting.

## Plugging in a real payment provider

`src/lib/payments.ts` defines `PaymentProvider` (`start()` + `verifyWebhook()`), with the `UpiProvider` above, a
`MockProvider` (marks the order PAID immediately, refuses to run on a live server) and a `RazorpayProvider` stub.
To go live: implement `RazorpayProvider.start()` (create a Razorpay order, return its checkout
details), verify `X-Razorpay-Signature` in `verifyWebhook()`, record payer name/account for
PAY-2 reconciliation, and set `PAYMENT_PROVIDER=razorpay`. The webhook endpoint is
`POST /api/payments/webhook`.

## Mobile verification (OTP)

**Codes can be off** (`otpOn()` in `src/lib/otpEnv.ts`): with `OTP_PROVIDER=off`, and always on Vercel unless real
SMS is set. The server decides, never the browser. `POST /api/orders` then needs no proof, `/api/otp/*` refuse,
the order gets a `mobile.not_verified` event (never proof of anything, `src/lib/mobileVerified.ts`), and saved
details (`savedDetailsEnabled()`) and opening orders from Track Order (`trackOpensOrders()`) are closed. The bot
check moves to `POST /api/orders` (see below). The rest of this section is about codes being on.

An order is created only after its mobile number is verified: `POST /api/otp/send` -> `POST /api/otp/verify`
-> `POST /api/orders` with the returned proof, which is used up in the same transaction as the order.
Rules are in `src/lib/otpRules.ts` (limits in `COMPLIANCE.otp`), storage in the `otp_challenges` table.
`src/lib/otpProvider.ts` delivers it: `demo` (shown on screen) or `startmessaging` (SMS). A provider only
delivers our own code; hashing, expiry, attempts, limits and the single-use proof are the same for both, and
only `demo` ever returns the code to the browser. There is no fall back from SMS to demo.

StartMessaging: one request is tried up to three times with the same `X-Idempotency-Key` (the challenge id),
so a timeout never sends a second SMS; without any answer the code stays valid and the customer is told that
it may take longer. A refused message uses up neither one of the customer's codes nor the daily total. What
went wrong (account not approved, wrong key, empty wallet, limits) is in the server log under `[otp]`, without
the code, the number or the key.

**Bot check (Cloudflare Turnstile), when both keys are set.** *Codes off:* each try to place an order solves a
fresh check (`useOrderCheck.tsx`, action `place-order`), and `POST /api/orders` has the token confirmed before it
prices, stores or creates anything. *Codes on:* the checkout page (placing the order, and "Fill in
my saved details" there) solves a check before every code; `POST /api/otp/send` has the token confirmed by
Cloudflare (`src/lib/turnstile.ts`: success, action `order-otp`, and the host name of our own request) before a
code is made. The other pages show no check. They send `order_ref`, and the server skips the check only if that
order exists with this very number, so a script cannot skip it by claiming another purpose. If Cloudflare does not
answer our server, a request with a token is let through and `[turnstile] ... let through` is logged; the limits
per number, per address and per day still hold. Without a token the answer is always no.

**Order limits**, with or without codes: 5 orders per number and 30 per address in an hour, counted in Postgres
(`COMPLIANCE.orderLimits`; of the address only a keyed hash is kept, with the `order.created` event), and 30
tries per address in 10 minutes in memory.

**Track Order** (`POST /api/track`) returns the status only. The order's own pages need the token that
`POST /api/track/open` returns for a proof of the order's mobile number; the links given right after ordering
keep working.

## KYC files

The **browser** makes the final file (`src/lib/prepareImage.ts`): one WebP per photo or PDF page, longest edge
1600 px, quality 60, about 30-200 KB. Size rules are in `COMPLIANCE.uploads`. The **server**
(`src/lib/documentImage.ts`) checks type and limits, decodes the picture to prove that it is complete, and cuts
off all metadata (EXIF, GPS) without compressing again. Only what the browser could not finish, such as the
JPEG that Safari sends, is compressed there, once. Small JPEGs (WhatsApp, up to 200 KB) are kept.

**PDFs** never reach the server. `src/lib/pdfPages.ts` draws the pages with pdf.js, which is loaded only when a
PDF is picked, from `public/pdfjs-<version>/`. Each page is a file of its own and counts towards the limit of
the document type; with more pages than fit (at most 4 per PDF) the customer chooses. A password is asked and
used in the browser only. **Updating pdfjs-dist:** copy `legacy/build/pdf.worker.min.mjs`, `standard_fonts/`,
`wasm/*_nowasm_fallback.js` and the licences into a folder with the new version, and change `PDFJS_VERSION`.
A unit test fails until they match.

**Where they are kept.** `storage()` (`src/lib/storage.ts`) decides by setting for new files and by the key for
stored ones: `kyc/...` and `banners/...` are on Vercel Blob (locally on disk), `apb-forex/kyc/<order ID>/...` is on
Cloudinary (`src/lib/cloudinary.ts`). On Cloudinary they are `authenticated`: no address works without a
signature, and a signed delivery address would never expire on the free plan, so none is ever made. The server
fetches a file for the admin routes with the API's download link, valid for one minute.

`withStoredDocuments()` stores files *before* the order transaction and takes them away again if the order fails.
The order ID is therefore taken before the upload; a failed order leaves a gap in the numbers. If the database
connection breaks while saving, the files stay (the order may exist) and `[storage] ... kept` is logged.

**Which files are still in use** (for the planned archive): `kyc_documents.storage_key` is the only link to a
file, and several rows, also of different orders, may name one key. A file is unused only when *no* row names
it; it may be archived only when the retention time has passed for *every* order whose row names it, so for the
newest one. The folder does not tell: a shared file stays in the folder of its first order. Deleting must first
mark the rows in the database (saved details and the check for identical files must skip marked rows) and only
then delete the file, or a new order could start to use it in between. Files without any row are leftovers of a
crash: compare the list under `apb-forex/kyc/` with the keys, leaving out files younger than a day.

## Saved details of returning customers

After an OTP, `POST /api/saved-details` returns the latest KYC on that mobile number that was not rejected
(numbers masked) and the documents of the latest approved one (type, name and date only). The browser sends
back `saved = {version, reuse: [document types]}`; the server looks everything up again by the verified
number, applies `src/lib/savedRules.ts`, and validates the form like any other KYC. Several travellers can
share a number, so a form (or payment) under another name gets no saved number, detail or document. The proof is used up with
the order (or the late KYC). Only orders placed with a verified number are searched, so seeded and dev orders
are not found. Every order keeps its own copy of the typed details. **Files are shared, never copied:** a
reused document is a new `kyc_documents` row with the same `storage_key` and `reused_from_id` pointing to the
original; an upload identical to a file already on that number (same SHA-256) is stored once. For this reason
`StorageProvider` has no delete, and must not get one without a check for other records of the same key.

## Whose KYC is it?

`src/lib/identity.ts` is the only place that decides which stored numbers, documents and links go with the
name on a form; checkout, late KYC, re-submission, staff entry and payment all ask it. The same name keeps
what was left alone. Another name keeps nothing silently: after a rejection the PAN and passport number must
be entered again; the same numbers mean a corrected name (documents stay), any other number means another
traveller (every document again, no link to an earlier order). The form's side is `src/lib/kycFormState.ts`:
a masked number is shown only while nothing is typed, so the page always shows exactly what is sent.
`tests/unit/identity.test.ts` runs whole sequences through both.

## Reviews

Real reviews come from the Google Places API (New) via `npm run reviews:sync` (also a daily cron
route). Without an API key the site shows 8 cards marked "Placeholder review - development only".
In production placeholder reviews are never rendered; reviews are never fabricated.
