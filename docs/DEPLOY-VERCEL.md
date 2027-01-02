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
   | `ORDER_TOKEN_SECRET`, `ADMIN_SESSION_SECRET` | each `openssl rand -hex 32` |
   | `ADMIN_AUTH_ENABLED` | `true` |
   | `ADMIN_EMAIL`, `ADMIN_PASSWORD` | the demo owner login (strong password) |
   | `NEXT_PUBLIC_SITE_URL` | the public address: `https://www.apbforex.com` (see "Search engines"). A slash at the end does no harm |
   | `NEXT_PUBLIC_STORE_HOURS` | empty until the client gives the real hours (see "Opening hours") |
   | other `NEXT_PUBLIC_*` contact values | as in `.env.example` |
   | `PAYMENT_PROVIDER` | `upi`, or leave it as it is: on Vercel `mock` and an empty value also mean `upi` (see "Payment by UPI") |
   | `OTP_PROVIDER` | `off`, or leave it as it is: on Vercel `demo` and an empty value also mean `off` (no codes, see "Real customers before real SMS"). `startmessaging` sends real SMS (see "Switching to real SMS") |
   | `STARTMESSAGING_API_KEY` | only with `startmessaging`: the key from their dashboard, marked **Sensitive** |
   | `OTP_DAILY_LIMIT` | only with `startmessaging`: most SMS in 24 hours, over all customers. `500` when unset |
   | `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | empty, or both for the bot check at checkout (see "Bot check at checkout") |
   | `SAVED_DETAILS` | `on` or `off`. Counts only with real SMS, otherwise always closed |
   | `TRACK_ORDER_DETAILS` | `on` (also when unset): Track Order opens an order after a code. Counts only with real SMS, otherwise status only |
   | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | empty, or all three for KYC documents on Cloudinary (see "KYC documents on Cloudinary") |

   `NEXT_PUBLIC_*` values are baked in at build time: redeploy after changing them.
5. Deploy. The first build creates the tables in Neon.

## 3. Seed the Neon database (once, from your Mac)
Seeds currencies + live rates, settings, the store, business details and banners.
Values set on the command line win over `.env`, so this does not touch your local database:

```bash
DATABASE_URL="<neon pooled url>" DIRECT_URL="<neon direct url>" npm run db:seed
```

(`npm run db:seed:demo` also adds 6 demo orders across statuses, handy for showing the admin.)

## 4. Smoke test (on the deployed URL)
1. Home page loads: rates, banners, Google reviews, store map, footer with licence/CIN/GSTIN.
2. Admin: open `/admin` → redirected to login → sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD`.
3. Keep `/admin` open in one window. In another (or a phone): place a Store Pickup order with
   "Skip and place order" → it appears on the dashboard within ~12 s and the sound plays.
4. Place a Courier order with full KYC and photo uploads → open it in admin → document previews load
   (served from Blob through the guarded route) → approve KYC → pay (see
   "Payment by UPI"; to test without money, press Done without paying, then "not received" in the admin).
5. Request a callback from the site → it shows in the Callbacks panel within ~12 s.
6. Admin → Business details: change and save a value → footer shows it; change it back.
7. Download the KYC dossier PDF and the CSV export from Order History.

## Opening hours
`NEXT_PUBLIC_STORE_HOURS` is the only source. The `hours` column of the store in the database is not shown. Empty, or
with the word "placeholder" in it: the site shows no hours at all. Redeploy after changing it.

The text is shown as written. Google (structured data) and the dashboard's night pause can read it only in this form, in
24-hour time; with any other text the hours are still shown, but Google gets none and the dashboard never pauses:

- `Mon-Sun 09:00-21:00`
- `Mon-Fri 10:00-19:00, Sat 10:00-14:00` (days that are not named are closed)
- `Mon-Sat 10:00-13:00, Mon-Sat 15:00-19:00` (a break)
- Not read: `10am to 7pm`, `Open daily`, `Mon-Sat 10:00-19:00, Sun closed`

## Search engines
1. Set `NEXT_PUBLIC_SITE_URL` = `https://www.apbforex.com` for **Production** and redeploy. Canonical addresses, the
   sitemap, `robots.txt`, share previews and customer links all use it.
2. From then on, public pages opened on the old `realdemo-apm-forex.vercel.app` address redirect for good (308) to the
   same page on the new one. Orders, checkout, admin and the API stay where they are, so old customer links and staff
   sessions go on working. While the setting still names the old address, nothing redirects.
3. Google Search Console: a **Domain** property is verified in the DNS and needs nothing here. For a **URL prefix**
   property choose "HTML tag", put its code (or the whole tag) in `GOOGLE_SITE_VERIFICATION` and redeploy. Then submit
   `https://www.apbforex.com/sitemap.xml`.

Preview deployments send `noindex`, so search engines leave them out. Every enabled currency that can be bought for
travel has a page such as `/buy-forex/us-dollar`, made from its name in the admin. Disabling or deleting the currency removes the page and its
line in the sitemap; renaming it changes the address (the old address still works if it was the currency's usual name).
The share picture is `public/share.png`, made by `scripts/build-share-image.ts`.

## Real customers before real SMS
Nothing to set: on Vercel, `OTP_PROVIDER` = `demo` (or empty) means **codes are off**. Customers place the order
without a code and no code is ever shown. The order timeline in the admin says "Mobile number not verified (no code
was sent)", so **staff should call the number before they hand over or send anything**.

While codes are off, the site also keeps closed what only the owner of a number may see, whatever `SAVED_DETAILS`
and `TRACK_ORDER_DETAILS` say: saved details are not offered, and Track Order shows the status only. Customers use
the order page that opened when they ordered (it asks them to bookmark it). If they lose it, staff open the order in
the admin and use **Copy customer link**, which can also send it on WhatsApp. Send it only to the mobile number on
the order: anyone with the link can open that page. The link uses `NEXT_PUBLIC_SITE_URL`, so that must be the real
public address.

**Check it after the deploy:** place an order with "Skip and place order": no code window may open. If one does,
set `OTP_PROVIDER` = `off` and redeploy.

Limits: 5 orders per number and 30 per internet address in an hour. Use the bot check below as well: without codes
it is what stops scripts from placing orders.

## Payment by UPI
Nothing to set: on Vercel, `PAYMENT_PROVIDER` = `mock` (or empty) means **UPI**. The customer sees the order
total and a QR code with the order ID but **no amount**, types the amount in their UPI app, pays and presses **Done**. **Done does not mark the order paid.** Staff
look for the payment in the shop's UPI app and then record it as received (amount and reference as shown there), or as
not received. Done does not ask how much they paid, so staff see "amount not stated" beside the order total. Type the
amount that really arrived; the box is never filled in. Less than the total leaves a balance due, which blocks the
hand-over; more leaves an excess to return.

- **Release it together with the admin buttons** for "payment received" and "not received". Without them nobody can
  mark a UPI order paid.
- **Database:** the release adds six empty columns to `orders` (`20270101120000_payment_report`). The version
  before it keeps working with them.
- **Before customers use it, make one small real payment.** Place a small order, pay from a phone in the way customers
  will (scan the code from a computer, and use "Open UPI app" and a saved QR code on the phone), press Done and record
  it in the admin. Check that the payee name is right, that the app lets you type the amount, and that the order ID can be
  seen in the shop's app. Test the three ways in more than one app (for example Google Pay, PhonePe, Paytm, BHIM): the
  UPI linking specification allows a link without an amount, but apps do not all follow it, and some may refuse one that
  has `tr` or `mc`. If the payment is refused, or needs a different payee, change `src/config/upi.ts`: `merchantCode: null` leaves
  out `mc`, `sendReference: false` leaves out `tr`. Then test again.
- **Banks and apps limit UPI amounts**, and the limits differ. The page tells customers to call or to pay at the store
  if their app refuses. They should not split a payment.
- **Orders paid online before UPI:** with `mock` the site marked them paid without any money. Their payment reference
  starts with `mock_`. The live site no longer lets staff dispatch or hand over such an order (error
  `SIMULATED_PAYMENT`) until they record the real payment, which replaces the simulated one; the old reference stays in
  the order's events and the audit log. Cancelling one shows no refund due. Before the release, list them and check
  each one against the bank account:
  `SELECT ref, status, customer_name, total_inr FROM orders WHERE payment_reference LIKE 'mock\_%' ORDER BY created_at;`
  In local work simulated payments still count as paid. To see the live behaviour there, start the site with
  `VERCEL_ENV=preview`.

### Another payment on a paid order, and changed amounts
- **Database:** `20270102090000_extra_payment` adds a table, `extra_payments`, and two columns to `orders`, and moves
  orders whose UPI report was already answered on to their next payment ID. The version before it keeps working.
- **Release it together with the admin buttons** for an extra payment ("received", "returned"). Without them staff see
  the customer's report but can only answer "not received".
- **A customer who paid twice** can report the second payment on the payment page. The order stays paid and its own
  payment is not changed. Staff record the extra money as received, which makes it an amount to return, and later record
  the return with its reference. The site returns no money itself, and tells the customer only that the team will contact
  them. Extra money does not stop the hand-over of a paid order.
- **Payment ID:** each try after "not received" has a new one in the QR code (`tr`: APB2701010001, then
  APB2701010001T2), because some UPI apps refuse one they have seen. The order ID in the note stays the same, so search
  the UPI app by the note.
- **If a total changes while the customer pays**, the page shows the new amount with a warning. The order's history says
  what the total was when the customer pressed Done; record what really arrived.
- **A missing balance paid by UPI:** record it with **Settle balance**. If the customer reported that payment, tick that it
  is the one, which also closes the report. Otherwise the report stays open. A balance can also be settled after the
  hand-over; on a cancelled order only the refund settles money.

## A PAN for every order
Nothing to set. Every order, Buy or Sell, needs a PAN before it is placed, also with "Skip and place order" and also from
NRIs and foreign nationals; those without one are asked to call the store. Orders placed before this release without a PAN
give it at payment as before. A customer who has the checkout open during the release, and presses Skip, is asked to
reload the page. The PAN is now also known before the KYC, so repeat orders by the same PAN are flagged at once and skipped
orders count towards the cash limit per PAN.

## Switching to real SMS (StartMessaging)
1. **Approval received.** At https://app.startmessaging.com: create the account, verify the mobile number and
   submit the business details. Their API refuses every message until the account is approved (they say 1-2
   business days), and with SMS on no order can be placed without a code, so do not switch before that.
2. **Money in the wallet** (Rs 0.25 per delivered code), then create an API key. It is shown once. If it has
   an IP allow list, leave that empty: Vercel's addresses change.
3. **Key in Vercel** → Settings → Environment Variables, for Production: `STARTMESSAGING_API_KEY`, marked
   Sensitive. Enter it only here, never in a chat or a file.
4. **Switch:** `OTP_PROVIDER` = `startmessaging`, then redeploy. If the key is missing the build stops with a
   message and the old version stays online. Do not set it for Preview, or that spends money too.
   `OTP_DAILY_LIMIT` is optional: most SMS in 24 hours, 500 when unset.
5. **Send one real code to your own phone:** place a small order and cancel it in the admin. The SMS reads
   "Your OTP is … Powered by Start Messaging"; the text cannot be changed. The order timeline must say
   "Mobile number verified by OTP".
   The bot check, if it is set up, moves back to before the code by itself.
6. **Saved details and Track Order** open with the switch, unless `SAVED_DETAILS` or `TRACK_ORDER_DETAILS` is `off`.
   To test step 5 first, set both to `off` before step 4, then to `on` and redeploy. Orders placed without an SMS
   never open saved details: those customers can use them from their first order after the switch.

**No code arrives?** Look for `[otp]` in Vercel → Logs: `403` account not approved, `401` wrong key,
`INSUFFICIENT_BALANCE` empty wallet, `OTP_DAILY_LIMIT reached`.

**Switching back:** `OTP_PROVIDER` = `off`, then redeploy. The rest closes by itself, and the key can stay.

Limits: 30 seconds between codes, 5 codes per number and 20 per IP address in an hour, and the daily total.
StartMessaging itself allows 3 codes to one number in 5 minutes.

## Bot check at checkout (Cloudflare Turnstile)
Stops scripts from placing orders, and with real SMS from using up the SMS money. Free, and the domain does **not**
have to move to Cloudflare: no DNS or proxy change. Customers see it only on the checkout page: when they place the
order, or, once real SMS is on, before a code is sent.

**In Cloudflare:**
1. https://dash.cloudflare.com: create an account or sign in, then open **Turnstile** → **Add widget**.
2. Name `apb-forex-checkout`; region **Rest of World** (cannot be changed later); mode **Managed**; pre-clearance
   off.
3. Hostnames: every address customers really use, without `https://` and without a path: the site's own domain
   (its subdomains such as `www` are included) and, if it is in use, the `....vercel.app` address of the project.
   Not `localhost`, and not `vercel.app` alone.
4. Create, then keep the page with the **site key** and the **secret key** open.

**In Vercel** → Settings → Environment Variables, for **Production** only:
1. `NEXT_PUBLIC_TURNSTILE_SITE_KEY` = the site key.
2. `TURNSTILE_SECRET_KEY` = the secret key, marked **Sensitive**. Enter it only here, never in a chat or a file.
3. Redeploy. With only one of the two the build stops with a message and the old version stays online.

**Check it:** place a small order from a phone: "Quick security check…" shows for a moment, then the
order page opens (with real SMS: the code comes).
Cancel the order in the admin. In Cloudflare → Turnstile → the widget, the numbers for solved and validated go up.
Then open Track Order: no check there. Leave Preview without the keys, as its addresses are not on the list.

**Customers cannot get past it?** Message "error 110200": this address is missing in the widget's hostnames. "Error
1101.." or "4000..": wrong or disabled site key. Vercel → Logs, search `[turnstile]`: `invalid-input-secret` wrong
secret key; `another host name` the site was opened under another address; `let through` Cloudflare did not
answer. An ad blocker can stop the check; the message says so and names the store's phone.

**Switching off:** delete **both** variables and redeploy.

## KYC documents on Cloudinary
Why: Vercel's free Blob storage allows about 2,000 uploads a month and 1 GB, then blocks access for 30 days.

**Prepare in Cloudinary** (free plan):
1. Settings → API Keys: create a key named `apb-forex-vercel`.
2. Settings → Upload → Upload presets → Add: name `apb-forex-kyc`, mode **Signed**.
   Type `jpg,webp` in the field **Allowed formats**. The field **Format** must stay **empty**: it is another
   setting, and with a value there every upload can fail.
   **No transformations** of any kind (incoming or eager), no moderation, no backup: the site refuses a file that
   comes back changed. If there is no field for a size limit, leave it; the site allows 2 MB per file itself.
3. Settings → Security: leave everything that makes files public switched off.

**Switch:**
1. In Vercel → Settings → Environment Variables, for Production: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`
   and `CLOUDINARY_API_SECRET` (Sensitive). Enter them only here, never in a chat or a file. **Keep
   `BLOB_READ_WRITE_TOKEN`**: banners and all earlier documents stay there.
2. Redeploy. The build stops with a message if one of the three is missing. Leave Preview without them.

**Check the first real upload** (use a made-up document, not a real one):
1. Place a small order with KYC and one photo per document, then open it in the admin: every picture must show.
2. In Cloudinary → Media Library the folder `apb-forex/kyc/<order ID>` holds the files, each with access
   **Authenticated** and the tag `apb-forex`.
3. Copy the address of one file from the Media Library, remove the part `s--…--/`, and open it in a private
   window: it must be refused.
4. Open an order from before the switch: its documents must still show. Download the ZIP of both orders.
5. Cancel the test order.

**Customers see "We could not save your documents just now"?** Vercel → Logs, search `[storage]`: `401` wrong key,
secret or cloud name, or the account is disabled; `Upload preset not found` the preset has another name; `not
private` or `changed by the preset` the preset has settings it should not have; `400 Invalid extension
in transformation` check in Cloudinary that the preset's **Format** field is empty and that it has no incoming or
eager transformations (this setting lives in Cloudinary, so no redeploy is needed); `420` or `5xx` trouble at
Cloudinary. Customers keep their form and files and can also place the order without documents.

**Switching back:** `KYC_STORAGE` = `blob`, then redeploy. **Leave the three keys in place**, or the documents on
Cloudinary cannot be opened. To use Cloudinary again, remove `KYC_STORAGE`.

**Limits of the free plan:** 25 credits in any 30 days; 1 credit = 1 GB stored or 1 GB sent (the download link
counts double). With 20 customers a day, storage grows by about 0.6 GB a month. Cloudinary writes an e-mail at
90 %. An account that stays over its limit is disabled (no uploads, later no viewing) and may lose its files
after 90 days, so archive old files or upgrade in time. The data is kept in the USA; other regions need an
Enterprise plan.

## Known demo limitations
- **Login lockout and rate limits are kept in memory per server instance.** On Vercel, several
  instances can run at once, so the "5 failed logins → 15 min lock" is weaker than locally.
  Fine for a demo; move to a shared store (e.g. Upstash Redis) before production.
- **Mobile numbers are not verified until real SMS is on** (see "Real customers before real SMS").
  (Codes, attempts, send limits and the hourly order limits are kept in Postgres, so they do hold across instances.)
- **Saved details of returning customers (`SAVED_DETAILS`):** after an OTP, the KYC form can be filled from
  the last order on that number, and the payment page offers the saved address and masked PAN. Closed until
  real SMS is on. Locally in demo mode the code is on screen, so never use real customers' data there.
- **Neon running hours: about 400 a month on the Free plan** (100 CU-hours at the smallest size, 0.25 CU).
  When they are used up, Neon suspends the database, and with it the whole site, until the next month or an upgrade.
  - The dashboard checks every 12 s (`NEXT_PUBLIC_ADMIN_POLL_MS`), which keeps Neon awake. Open from 09:00 to 23:00
    every day it uses **about 420 to 434 hours a month by itself**, more than the limit.
  - **Staff should close the dashboard when nobody is watching it.** Several open tabs count once. A tab in the
    background pauses only outside `NEXT_PUBLIC_STORE_HOURS` (23:00-09:00 while that is empty); a tab in front never pauses.
  - **Hours used:** Neon Console → the project → **Overview** → **Usage** panel → **Compute** (up to an hour late).
    It is in CU-hours: times 4 gives running hours at 0.25 CU. Keep autoscaling at 0.25 CU, a larger size uses
    them faster. Check it weekly; well over 25 CU-hours after a week is too much. **Billing** → **Change plan** upgrades.
  - Data transfer (5 GB a month) is small: a check reads only what changed.
- **Polling, not push:** new orders appear within about 12 s. Add Pusher/Ably later if instant updates are needed.
- **Uploads:** Vercel caps a request at 4.5 MB. The browser turns photos and PDF
  pages into WebP pictures of at most 1600 px, about 30-200 KB each; a KYC submission is limited to 4 MB of
  documents in total. Documents of earlier orders stay as they are (JPEG, PDF).
- **Preview deployments** use the same env vars, so they run migrations against the same Neon
  database. Use a separate Neon branch for previews if you start using them.
