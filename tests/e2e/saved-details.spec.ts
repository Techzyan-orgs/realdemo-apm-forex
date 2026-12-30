import { expect, test, type Page } from "@playwright/test";
import { confirmOtp, day, fillBuyKyc, goToCheckout, upload } from "./checkout-helpers";

/** Returning customers: details and documents of an earlier order, only after an OTP. */
const f = (page: Page, name: string) => page.locator(`[name="${name}"]`);

async function unlock(page: Page) {
  await page.getByTestId("saved-unlock").click();
  await expect(page.getByTestId("otp-demo")).toBeVisible();
  await page.getByTestId("otp-input").fill((await page.getByTestId("otp-demo-code").textContent())!.trim());
  await page.getByTestId("otp-verify").click();
}

test("a new number: same button, nothing found after the OTP; the server refuses a lookup without it", async ({ page }) => {
  await goToCheckout(page, "COURIER", { currency: "USD", amount: "200", mobile: "9877770001" });
  await expect(page.getByTestId("saved-details")).toContainText("Ordered with us before?");
  const refused = await page.request.post("/api/saved-details", { data: { mobile: "9877770001", otp: "x".repeat(40) } });
  expect(refused.status()).toBe(403);
  await unlock(page);
  await expect(page.getByTestId("saved-note")).toContainText("no saved details");
  await expect(page.getByTestId("saved-unlock")).toHaveCount(0);
});

test("returning customer: everything reused with one OTP, then a change asks only for the matching documents", async ({ page }) => {
  const mobile = "9877770002";
  await goToCheckout(page, "COURIER", { currency: "USD", amount: "200", mobile });
  await fillBuyKyc(page);
  await upload(page, ["PASSPORT_FRONT", "PASSPORT_BACK", "PAN_CARD", "AIR_TICKET", "ADDRESS_PROOF", "PHOTO"]);
  await page.getByTestId("kyc-submit").click();
  await confirmOtp(page);
  await page.waitForURL(/\/order\/APB-/);
  const ref = (await page.getByTestId("order-ref").textContent())!.trim();
  const live = await (await page.request.get(`/api/admin/orders?scope=live&q=${ref}`)).json();
  const id = live.orders.find((o: { ref: string }) => o.ref === ref).id;
  expect((await page.request.post(`/api/admin/orders/${id}/kyc/approve`, { data: {} })).ok()).toBeTruthy();

  await goToCheckout(page, "COURIER", { currency: "USD", amount: "100", mobile });
  await unlock(page);
  await expect(page.getByTestId("saved-filled")).toBeVisible();
  await expect(f(page, "full_name")).toHaveValue("Asha Verma");
  await expect(page.getByTestId("kyc-pan-on-file")).toHaveValue("ABXXXXXX4F");
  expect(await page.content()).not.toMatch(/ABCDE1234F|Z1234567/);
  for (const empty of ["travel_date", "source_of_funds", "declaration_name"]) await expect(f(page, empty)).toHaveValue("");
  await expect(page.getByTestId("doc-saved-PASSPORT_FRONT")).toContainText("On file, uploaded on");
  await expect(page.getByTestId("doc-saved-AIR_TICKET")).toHaveCount(0); // no trip chosen yet

  // changes, one at a time
  await f(page, "address_line1").fill("9 New Road");
  await expect(page.getByTestId("doc-again-ADDRESS_PROOF")).toContainText("the address is different");
  await f(page, "address_line1").fill("12 Example Road");
  await page.getByTestId("kyc-passport-number-change").click();
  await f(page, "passport_number").fill("Y7654321");
  await expect(page.getByTestId("doc-again-PASSPORT_FRONT")).toContainText("the passport details are different");
  await page.getByTestId("kyc-passport-number-keep").click();
  await f(page, "passport_expiry_date").fill("2033-01-01");
  await expect(page.getByTestId("doc-again-PASSPORT_BACK")).toContainText("the passport details are different");
  await f(page, "passport_expiry_date").fill("2032-01-01");
  await f(page, "full_name").fill("Ravi Kumar");
  await expect(page.getByTestId("saved-name-changed")).toBeVisible();
  await expect(page.getByTestId("doc-again-PHOTO")).toBeVisible();
  // the other traveller's numbers and details are gone, and asked for afresh
  await expect(page.getByTestId("kyc-pan-on-file")).toHaveCount(0);
  await expect(page.getByTestId("kyc-passport-number-on-file")).toHaveCount(0);
  for (const k of ["pan", "passport_number", "email", "date_of_birth", "passport_expiry_date", "address_line1"]) await expect(f(page, k)).toHaveValue("");
  // numbers typed for the other name stay on the page when the saved name comes back, never behind a mask
  await f(page, "pan").pressSequentially("PQRST5678K");
  await f(page, "full_name").fill("asha verma");
  await expect(f(page, "pan")).toHaveValue("PQRST5678K");
  await expect(page.getByTestId("kyc-pan-on-file")).toHaveCount(0);
  await page.getByTestId("kyc-pan-keep").click();
  await expect(page.getByTestId("kyc-pan-on-file")).toHaveValue("ABXXXXXX4F");
  await expect(f(page, "email")).toHaveValue("asha@example.com");

  // same trip: the ticket is reused too, and the code entered above places the order
  await f(page, "travel_date").fill(day(20));
  await expect(page.getByTestId("doc-saved-AIR_TICKET")).toBeVisible();
  await f(page, "ticket_pnr_or_number").fill("PNR123");
  await f(page, "visa_status").selectOption("Visa not required");
  await f(page, "source_of_funds").selectOption("Salary / Savings");
  for (const c of ["lrs_declaration", "self_use", "privacy_consent"]) await f(page, c).check();
  await f(page, "declaration_name").fill("Asha Verma");
  await page.getByTestId("kyc-submit").click();
  await page.waitForURL((u) => /\/order\/APB-/.test(u.pathname) && !u.pathname.includes(ref));
  await expect(page.getByTestId("timeline")).toContainText("KYC submitted");
});

test("sent again after a rejection: a corrected name keeps the documents, another traveller starts afresh", async ({ page }) => {
  await goToCheckout(page, "COURIER", { currency: "USD", amount: "150", mobile: "9877770003" });
  await fillBuyKyc(page);
  await upload(page, ["PASSPORT_FRONT", "PASSPORT_BACK", "PAN_CARD", "AIR_TICKET", "ADDRESS_PROOF", "PHOTO"]);
  await page.getByTestId("kyc-submit").click();
  await confirmOtp(page);
  await page.waitForURL(/\/order\/APB-/);
  const orderUrl = page.url();
  const ref = (await page.getByTestId("order-ref").textContent())!.trim();
  const live = await (await page.request.get(`/api/admin/orders?scope=live&q=${ref}`)).json();
  const id = live.orders.find((o: { ref: string }) => o.ref === ref).id;
  expect((await page.request.post(`/api/admin/orders/${id}/kyc/reject`, { data: { reason: "Name is misspelled" } })).ok()).toBeTruthy();

  await page.goto(orderUrl);
  await page.goto((await page.getByTestId("reupload-kyc").getAttribute("href"))!);
  await f(page, "full_name").fill("Asha K Verma");
  await expect(page.getByTestId("kyc-name-differs")).toContainText("enter the PAN and passport number again");
  await expect(page.getByTestId("kyc-pan-on-file")).toHaveCount(0);
  await f(page, "pan").fill("PQRST5678K"); // somebody else's
  await expect(page.getByTestId("kyc-name-differs")).toContainText("another traveller");
  await expect(page.getByTestId("doc-again-PASSPORT_FRONT")).toBeVisible();
  await expect(f(page, "email")).toHaveValue("");
  await f(page, "pan").fill("ABCDE1234F"); // the same person after all
  await f(page, "passport_number").fill("Z1234567");
  await expect(page.getByTestId("kyc-name-differs")).toContainText("corrected name");
  await expect(f(page, "email")).toHaveValue("asha@example.com");
  for (const c of ["lrs_declaration", "self_use", "privacy_consent"]) await f(page, c).check();
  await f(page, "declaration_name").fill("Asha K Verma");
  await page.getByTestId("kyc-submit").click();
  await page.waitForURL((u) => u.pathname === `/order/${ref}`);
  await expect(page.getByTestId("timeline")).toContainText("KYC submitted");
});

test("clearing the saved details keeps what the customer typed", async ({ page }) => {
  await goToCheckout(page, "COURIER", { currency: "USD", amount: "100", mobile: "9877770002" });
  await f(page, "email").fill("typed@example.com");
  await unlock(page);
  await page.getByTestId("saved-clear").click();
  await expect(f(page, "full_name")).toHaveValue("");
  await expect(f(page, "email")).toHaveValue("typed@example.com");
  await expect(page.getByTestId("doc-saved-PASSPORT_FRONT")).toHaveCount(0);
});
