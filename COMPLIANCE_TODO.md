# Compliance TODO - to be signed off by the compliance officer / CA before go-live

Every item below is implemented with the stated default and is configurable in
`src/config/compliance.ts` (or the admin Settings strip where noted).

| Rule | Default implemented | Where to change | Question for compliance officer |
|---|---|---|---|
| A1 Licence scope | `LICENCE_TYPE=FFMC`; all purposes enabled, AD2-scope purposes tagged `requiresLicence: "AD2"` | `src/data/purposes.ts` (`enabled`), `NEXT_PUBLIC_RBI_LICENCE_TYPE` | Confirm which purposes the licence permits (Education/Employment/Medical/Emigration are normally AD Cat-II). |
| ELIG-2 Nepal/Bhutan | NP, BT excluded from destinations | `COMPLIANCE.excludedDestinations` | Confirm exclusion list. |
| ELIG-3 Purchase window | Travel within 60 days of order date | `COMPLIANCE.maxDaysBeforeTravel` | Confirm the 60-day window. |
| CAP-1 USD equivalence | USD equivalent is computed at the day's **reference (mid)** rate: `sum(forex x ref / USD ref)` instead of the spec's literal `gross_inr / USD ref` (which includes our margin and would make an exact USD 3,000 purchase read as ~USD 3,045). | `src/lib/pricing.ts` | Confirm the reference rate basis for the cap. |
| SELL-4 Surrender | Informational note: surrender within 180 days, retain up to USD 2,000 | `COMPLIANCE.sell` | Confirm wording. |
| TAX-2 TCS | Nil up to INR 10,00,000 per PAN per FY; 20% travel/other, 2% education/medical, 0% education loan. Base = gross INR of the order. | Settings (`tcs_threshold_inr`, `tcs_rates`) | Confirm FY 2026-27 rates and the TCS base. |
| AML-1 Flags & retention | 5-year retention, no hard deletes; flags: total > high-value threshold, repeat PAN/passport/mobile within 30 days, within 5% under the USD cap or INR 50,000 cash limit | `COMPLIANCE.aml`, Settings `high_value_threshold_inr` | Confirm escalation thresholds and STR workflow. |
| KYC-1 / PAY-2 Payment before KYC | Customers may pay online before KYC (a PAN is mandatory then). A payer name that differs from the KYC is accepted and flagged; hand-over always waits for KYC approval and staff confirmation of the payer. | `src/lib/orderMachine.ts`, `src/lib/payIdentity.ts` | Confirm that taking payment before KYC, and accepting a differing payer name subject to a staff check, is permitted. |
| KYC-1 / KYC-2 Courier door check | A fully paid courier order may be dispatched **without online KYC** (never one whose KYC is under review or rejected). The courier checks the originals at the door and collects photocopies; staff record this as KYC and approve it, and only then is the order marked handed over. If the check fails, staff cancel the order and it becomes "Refund due". | `src/lib/orderMachine.ts` (`DISPATCH`, `documentsAtDoor`), `src/lib/staffKyc.ts` | Confirm that a courier may check original documents and collect copies on the licence holder's behalf, who may do it (own staff or a third party), and that currency may travel before KYC approval. |
| KYC-1 Saved details of returning customers | After an OTP on the order's mobile number, a new KYC can be filled from that number's latest KYC that was not rejected. PAN, passport and account numbers stay masked. Documents of the latest **approved** KYC can be reused without a new upload: passport (if not expired), PAN card, photo, address proof; tickets, visa and trip letters only for the same trip. Changing the PAN, the address or any passport detail (number, issue and expiry date, place of issue, date of birth) needs the matching documents again. Another name counts as another traveller on the same phone: then no saved number, detail or document is used. After a rejection, another name must enter the PAN and passport number again: the same numbers count as a corrected name, any other number as another traveller, who uploads every document. Name changes are in the order history with both names. Every reused KYC is still reviewed by staff, and all declarations and consents are given afresh. **In demo OTP mode the code is on screen, so anyone who knows a number can open that customer's details: `SAVED_DETAILS` must be `off`, or real SMS connected, before real customers use the site.** | `SAVED_DETAILS`, `src/lib/savedRules.ts`, `src/lib/savedDetails.ts` | Confirm that documents may be reused for a new order, for how long (no limit now, except that customers are asked to check an address proof older than two months), and that the consent text covers it. |
| SELL fulfilment | SELL orders are Store Pickup only (customer brings notes to the counter) | `src/lib/schemas.ts` / KYC page | Confirm whether doorstep buy-back is offered. |
| SMS provider | With `OTP_PROVIDER=startmessaging`, the customer's mobile number and a one-time code go to StartMessaging (startmessaging.com). Named in the Privacy Policy. The SMS goes out under their sender and fixed text ("Powered by Start Messaging"). | `src/lib/otpProvider.ts`, `/privacy` | Confirm the data-processing terms with StartMessaging and the wording in the policy. |
| Track Order | An order ID and mobile number show the status only. The order's pages need a code sent to that number (not a real check while `OTP_PROVIDER=demo`: then set `TRACK_ORDER_DETAILS=off`, status only). Links given right after ordering stay valid. | `/api/track`, `/api/track/open` | - |

## Texts the client still has to supply

The pages now use neutral wording ("please contact the store") and promise nothing beyond what the site does.
None of the legal texts has been approved by the client's lawyer or compliance officer yet.

| Page | Needed |
|---|---|
| `/terms` | Cancellation and refund terms: until when a customer can cancel, charges if any, how and by when a refund is paid. Approval of the whole page. |
| `/grievance` | Name of the grievance officer (`NEXT_PUBLIC_GRIEVANCE_OFFICER`), a direct phone or email if different, the time to acknowledge and to resolve a complaint, and the escalation contact. |
| `/privacy` | Approval of the whole page. |
| Form A2 / LRS declaration (`src/components/checkout/FormA2Declaration.tsx`) | Approval of the wording that customers accept. |
| `/about` | A photo of the store. |
