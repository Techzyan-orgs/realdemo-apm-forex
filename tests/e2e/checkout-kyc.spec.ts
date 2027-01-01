import { expect, test } from "@playwright/test";
import { confirmOtp, day, fillBuyKyc, goToCheckout, gotoHarness, jpegFixture, upload } from "./checkout-helpers";

test("Courier order: optional-KYC banner, cannot submit without documents, then submits", async ({ page }) => {
  await goToCheckout(page, "COURIER", { currency: "USD", amount: "400", mobile: "9811112222" });
  await expect(page.getByTestId("notice-courier")).toContainText("the courier checks them at your door");
  await expect(page.getByTestId("kyc-submit")).toHaveText(/Submit KYC & Place Order/);

  await fillBuyKyc(page);
  await page.getByTestId("kyc-submit").click();
  await expect(page.getByTestId("kyc-incomplete")).toBeVisible();
  await expect(page.getByTestId("doc-PASSPORT_FRONT")).toContainText("This document is required");
  await expect(page.getByTestId("doc-PHOTO")).toContainText("This document is required");
  await expect(page).toHaveURL(/\/checkout\/kyc/);

  await upload(page, ["PASSPORT_FRONT", "PASSPORT_BACK", "PAN_CARD", "AIR_TICKET", "ADDRESS_PROOF", "PHOTO", "OTHER"]);
  await expect(page.getByTestId("doc-OTHER")).toHaveAttribute("data-required", "false");

  // tickets: up to 5 files, each removable; a long name does not widen the page
  const jpg = await jpegFixture();
  const file = (name: string) => ({ name, mimeType: "image/jpeg", buffer: jpg });
  await page.getByTestId("doc-input-AIR_TICKET").setInputFiles([file(`${"WhatsApp Image 2026-12-30 at 10.45.12 PM ".repeat(3)}.jpeg`), file("transit.jpg")]);
  await expect(page.getByTestId("doc-AIR_TICKET")).toContainText("3 of 5 files");
  await page.getByRole("button", { name: /^Remove transit\.jpg/ }).click();
  await expect(page.getByTestId("doc-AIR_TICKET")).toContainText("2 of 5 files");
  await page.getByTestId("doc-input-OTHER").setInputFiles([1, 2, 3, 4, 5].map((n) => file(`${n}.jpg`)));
  await expect(page.getByTestId("doc-OTHER")).toContainText("Only 5 files can be added here. The others were left out.");
  await expect(page.getByTestId("kyc-incomplete")).toHaveCount(0);
  await page.getByTestId("kyc-submit").click();
  await confirmOtp(page);
  await page.waitForURL(/\/order\/APB-\d{6}-\d{4}\?t=/);
  await expect(page.getByTestId("order-ref")).toHaveText(/APB-\d{6}-\d{4}/);
  await expect(page.getByTestId("timeline")).toContainText("KYC submitted");
  await expect(page.getByTestId("pay-now")).toBeVisible(); // payment does not wait for approval

  // draft cleared after submit
  const draft = await page.evaluate(() => sessionStorage.getItem("apm-order-draft"));
  expect(JSON.parse(draft ?? "{}").state?.lines ?? []).toHaveLength(0);
});

test("Store pickup: Optional notice, fulfilment switch toggles notices/markers, Skip creates a PLACED order", async ({ page }) => {
  await goToCheckout(page, "STORE_PICKUP", { currency: "THB", amount: "5000", mobile: "9822223333", country: "TH" });
  await expect(page.getByTestId("notice-store")).toContainText("Optional");
  await expect(page.getByTestId("notice-courier")).toHaveCount(0);
  await expect(page.getByTestId("doc-PHOTO")).toHaveCount(0);
  await expect(page.getByTestId("doc-ADDRESS_PROOF")).toHaveAttribute("data-required", "false");

  await page.getByTestId("switch-COURIER").click();
  await expect(page.getByTestId("notice-courier")).toBeVisible();
  await expect(page.getByTestId("notice-store")).toHaveCount(0);
  await expect(page.getByTestId("doc-PHOTO")).toHaveAttribute("data-required", "true");
  await expect(page.getByTestId("doc-ADDRESS_PROOF")).toHaveAttribute("data-required", "true");

  // data entered is preserved across switches
  await page.locator('[name="full_name"]').fill("Ravi Kumar");
  await page.getByTestId("switch-STORE_PICKUP").click();
  await expect(page.locator('[name="full_name"]')).toHaveValue("Ravi Kumar");
  await expect(page.getByTestId("notice-store")).toBeVisible();

  // skip needs the PAN and the pickup slot, but no travel details
  await page.getByTestId("skip-banner").click();
  await expect(page).toHaveURL(/\/checkout\/kyc/);
  await expect(page.getByTestId("order-pan")).toContainText("Enter your PAN to place the order");
  await expect(page.getByTestId("order-no-pan")).toContainText("you cannot order online without one");
  await page.locator('[name="pan"]').fill("ABCDE1234F");
  await page.locator('[name="pickup_date"]').fill(day(3));
  await page.getByTestId("skip-banner").click();
  await confirmOtp(page);
  await page.waitForURL(/\/order\/APB-/);
  await expect(page.getByTestId("timeline")).toContainText("Documents: online or at the store");
  await expect(page.getByTestId("next-step")).toContainText("bring the originals and photocopies to the store");
  await expect(page.getByTestId("reupload-kyc")).toBeVisible();

  // departure before the booked pickup is refused
  await page.goto((await page.getByTestId("pay-now").getAttribute("href"))!);
  await expect(page.getByTestId("delivery-address")).toHaveCount(0); // Courier only
  await page.getByTestId("pay-travel-date").fill(day(1));
  await expect(page.getByTestId("pay-travel")).toContainText("Your pickup is booked for");
});

test("Courier order: Skip lists the documents still needed and keeps typed details for late KYC", async ({ page }) => {
  await goToCheckout(page, "COURIER", { currency: "USD", amount: "300", mobile: "9844446666" });
  await expect(page.getByTestId("documents-later-list")).toContainText("Address proof");
  await page.locator('[name="travel_date"]').fill(day(12));
  await page.locator('[name="full_name"]').fill("Asha Verma");
  await page.locator('[name="pan"]').fill("abcde1234f");
  await page.getByTestId("skip-banner").click();
  await confirmOtp(page);
  await page.waitForURL(/\/order\/APB-/);
  await expect(page.getByTestId("timeline")).toContainText("Documents: online or at your door");
  await expect(page.getByTestId("next-step")).toContainText("the courier checks them at your door");
  await expect(page.getByTestId("documents-later-list")).toContainText("Recent photograph");

  // pay before KYC: travel details first (kept from checkout); the PAN is the one given with the order
  const orderUrl = page.url();
  await page.goto((await page.getByTestId("pay-now").getAttribute("href"))!);
  await expect(page.getByTestId("pay-travel")).toContainText("United States");
  await expect(page.getByTestId("pay-travel-date")).toHaveValue(day(12));
  await page.getByTestId("pay-return-date").fill(day(20));
  await expect(page.getByTestId("delivery-address")).toContainText("We need this address to deliver your forex");
  await page.getByTestId("address-address-line1").fill("5 Lake View");
  await page.getByTestId("address-city").fill("Kolkata");
  await page.getByTestId("address-state").fill("West Bengal");
  await page.getByTestId("address-pincode").fill("700064");
  await expect(page.getByTestId("pay-pan")).toHaveCount(0);
  await expect(page.getByTestId("pay-pan-on-file")).toHaveValue("ABXXXXXX4F");
  await page.getByTestId("pay-name").fill("Asha Verma");
  await page.getByTestId("pay-confirm").check();
  await page.getByTestId("pay-submit").click();
  await page.waitForURL(orderUrl);
  await expect(page.getByTestId("timeline")).toContainText("Payment received");
  await expect(page.getByTestId("next-step")).toContainText("Payment received. Upload your documents");
  await expect(page.getByTestId("pay-now")).toHaveCount(0);
  await expect(page.getByTestId("deliver-to")).toHaveText("5 Lake View, Kolkata, West Bengal 700064");

  await page.goto((await page.getByTestId("reupload-kyc").getAttribute("href"))!);
  await expect(page.getByTestId("kyc-restored")).toBeVisible();
  await expect(page.locator('[name="full_name"]')).toHaveValue("Asha Verma");
  await expect(page.locator('[name="return_date"]')).toHaveValue(day(20)); // given at payment
  await expect(page.locator('[name="address_line1"]')).toHaveValue("5 Lake View");
  await expect(page.getByTestId("kyc-pan-on-file")).toHaveValue("ABXXXXXX4F");
});

test("OTP: a wrong code or a closed dialog places nothing and keeps the form; the server refuses an unverified order", async ({ page }) => {
  await goToCheckout(page, "COURIER", { currency: "USD", amount: "250", mobile: "9855556666" });
  await page.locator('[name="full_name"]').fill("Asha Verma");
  await page.locator('[name="pan"]').fill("ABCDE1234F");
  await upload(page, ["PASSPORT_FRONT"]);

  const refused = page.waitForResponse("**/api/otp/verify");
  await page.getByTestId("skip-banner").click();
  const code = (await page.getByTestId("otp-demo-code").textContent())!.trim();
  await page.getByTestId("otp-input").fill(code === "000000" ? "111111" : "000000");
  await page.getByTestId("otp-verify").click();
  expect((await refused).status()).toBe(422);
  await expect(page.getByTestId("otp-dialog")).toContainText("4 attempts left");
  await page.getByRole("button", { name: "Close" }).click();

  await expect(page).toHaveURL(/\/checkout\/kyc/);
  await expect(page.locator('[name="full_name"]')).toHaveValue("Asha Verma");
  await expect(page.getByTestId("doc-PASSPORT_FRONT")).toContainText("PASSPORT_FRONT.jpg");

  const direct = await page.request.post("/api/orders", {
    multipart: {
      draft: JSON.stringify({ side: "BUY", purpose: "LEISURE", destination_country: "US", mobile: "9855556666", fulfilment: "COURIER", lines: [{ currency: "USD", forex_amount: 250 }] }),
      kyc: JSON.stringify({}),
      mode: "SKIP",
    },
  });
  expect(direct.status()).toBe(403);
  expect((await direct.json()).error.code).toBe("OTP_REQUIRED");

  // the same code still works after reopening
  await page.getByTestId("skip-banner").click();
  await confirmOtp(page);
  await page.waitForURL(/\/order\/APB-/);
});

test("Track Order: wrong mobile -> generic not-found; correct mobile -> timeline", async ({ page }) => {
  await goToCheckout(page, "STORE_PICKUP", { currency: "GBP", amount: "100", mobile: "9833334444", country: "GB" });
  await page.locator('[name="pan"]').fill("ABCDE1234F");
  await page.locator('[name="pickup_date"]').fill(day(2));
  await page.getByTestId("skip-place-order").click();
  await confirmOtp(page);
  await page.waitForURL(/\/order\/APB-/);
  const ref = (await page.getByTestId("order-ref").textContent())!.trim();

  await gotoHarness(page);
  await page.locator("#main").getByRole("button", { name: "Track Order" }).click();
  await page.getByTestId("track-ref").fill(ref);
  await page.getByTestId("track-mobile").fill("9000000000");
  await page.getByTestId("track-submit").click();
  await expect(page.getByTestId("track-error")).toHaveText("We couldn't find an order with that Order ID and mobile number.");

  await page.getByTestId("track-ref").fill("APB-000000-9999");
  await page.getByTestId("track-mobile").fill("9833334444");
  await page.getByTestId("track-submit").click();
  await expect(page.getByTestId("track-error")).toHaveText("We couldn't find an order with that Order ID and mobile number.");

  await page.getByTestId("track-ref").fill(ref);
  await page.getByTestId("track-submit").click();
  await expect(page.getByTestId("track-result")).toBeVisible();
  await expect(page.getByTestId("timeline")).toContainText("Order placed");

  await page.getByTestId("track-details").click();
  await expect(page.getByTestId("otp-dialog")).toBeVisible(); // nothing opens before the code
  await confirmOtp(page);
  await page.waitForURL(new RegExp(`/order/${ref}\\?t=`));
});

test("order page requires the signed token", async ({ page, request }) => {
  const res = await request.post("/api/track", { data: { ref: "APB-000000-0001", mobile: "9876543210" } });
  expect(res.status()).toBe(404);
  await page.goto("/order/APB-000000-0001?t=bogus");
  await expect(page.getByTestId("order-locked")).toBeVisible();
});

test("typed PAN and passport number are not sent anywhere before the order is placed", async ({ page }) => {
  const bodies: string[] = [];
  page.on("request", (r) => bodies.push(`${r.url()} ${r.postData() ?? ""}`));
  await goToCheckout(page, "COURIER", { currency: "USD", amount: "350", mobile: "9866667777" });
  await fillBuyKyc(page);
  await page.waitForResponse("**/api/quote"); // the live total still updates
  await page.waitForTimeout(1000);
  expect(bodies.filter((b) => /ABCDE1234F|Z1234567/i.test(b))).toEqual([]);
});
