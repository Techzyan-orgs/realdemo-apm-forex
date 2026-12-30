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
| SELL fulfilment | SELL orders are Store Pickup only (customer brings notes to the counter) | `src/lib/schemas.ts` / KYC page | Confirm whether doorstep buy-back is offered. |
