import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { orderKey } from "./checkout-helpers";

/**
 * Online payment for an order whose KYC is approved (seeded demo order "Demo Customer Three",
 * PAYMENT_PENDING, store pickup). The KYC already has a PAN, so it is shown
 * masked and only the name is asked. Covers Track -> Pay now -> name check -> mock payment.
 */
test("approved order: Pay now -> PAN shown masked, name compared -> mock payment marks PAID", async ({ page }) => {
  const prisma = new PrismaClient();
  const order = await prisma.order.findFirstOrThrow({ where: { status: "PAYMENT_PENDING", customerName: "Demo Customer Three" } });
  await prisma.$disconnect();

  const track = await page.request.post("/api/track", { data: { ref: order.ref, mobile: order.mobile } });
  expect(track.ok()).toBeTruthy();
  const { order: status, ...rest } = await track.json();
  expect(rest).toEqual({}); // no key to the order without a code
  const token = await orderKey(page, order.ref, order.mobile);
  expect(status.canPay).toBe(true);
  expect(JSON.stringify(status)).not.toContain("Demo Customer Three"); // never returns KYC data

  // warm the dev server's on-demand compilation so HMR reloads don't race the navigation
  await page.request.get(`/order/${order.ref}/pay?t=${token}`);
  await page.goto(`/order/${order.ref}?t=${token}`, { waitUntil: "networkidle" });
  const href = await page.getByTestId("pay-now").getAttribute("href");
  expect(href).toBe(`/order/${order.ref}/pay?t=${token}`);
  // navigate directly: avoids dev-server on-demand compile reloads racing a client-side transition
  await page.goto(href!);
  await expect(page.getByTestId("pay-form")).toBeVisible();

  await expect(page.getByTestId("pay-pan-on-file")).toHaveValue(/^[A-Z]{2}X{6}[0-9A-Z]{2}$/);
  expect(await page.content()).not.toContain(order.pan!); // the full PAN never reaches the browser
  await expect(page.getByTestId("pay-pan")).toHaveCount(0);
  await expect(page.getByTestId("pay-submit")).toBeDisabled();

  // a different name is allowed but flagged
  await page.getByLabel("Full name as per PAN").fill("Someone Else");
  await expect(page.getByTestId("pay-name-differs")).toBeVisible();
  await expect(page.getByTestId("pay-submit")).toBeEnabled();

  await page.getByLabel("Full name as per PAN").fill("demo customer three");
  await page.getByTestId("pay-confirm").check();
  await page.getByTestId("pay-submit").click();
  await page.waitForURL(new RegExp(`/order/${order.ref}\\?t=`));
  await expect(page.getByTestId("timeline")).toContainText("Payment received");
  await expect(page.getByTestId("pay-now")).toHaveCount(0);
});

test("no PAN on file: a resident is asked for it, an NRI is not", async ({ page }) => {
  const prisma = new PrismaClient();
  const paid = await prisma.order.findFirstOrThrow({ where: { customerName: "Demo Customer Three" }, include: { kyc: true } });
  const reopen = (residentialStatus: string) =>
    prisma.order.update({
      where: { id: paid.id },
      data: { status: "PAYMENT_PENDING", paymentStatus: "PENDING", paidAt: null, pan: null, kyc: { update: { pan: null, residentialStatus } } },
    });
  const token = await orderKey(page, paid.ref, paid.mobile);
  const url = `/order/${paid.ref}/pay?t=${token}`;

  await reopen("Resident Indian");
  const noPan = await page.request.post(`/api/orders/${paid.ref}/pay`, { data: { token, payer_name: "Demo Customer Three", payer_confirmed: true } });
  expect(noPan.status()).toBe(422);
  expect((await noPan.json()).error.fields.pan).toContain("required");

  await page.goto(url);
  await expect(page.getByTestId("pay-name")).toHaveCount(0); // the name is asked only once the PAN is in
  await page.getByTestId("pay-pan").fill("abcde1234");
  await page.getByTestId("pay-pan").blur();
  await expect(page.getByText("PAN must look like ABCDE1234F")).toBeVisible();
  await page.getByTestId("pay-pan").fill("abcde1234f");
  await page.getByTestId("pay-name").fill("Demo Customer Three");
  await page.getByTestId("pay-confirm").check();
  await page.getByTestId("pay-submit").click();
  await page.waitForURL(new RegExp(`/order/${paid.ref}\\?t=`));
  const saved = await prisma.order.findUniqueOrThrow({ where: { id: paid.id }, include: { kyc: true } });
  expect([saved.pan, saved.kyc?.pan]).toEqual(["ABCDE1234F", "ABCDE1234F"]);

  await reopen("NRI / PIO / OCI");
  await page.goto(url);
  await expect(page.getByTestId("pay-pan")).toHaveCount(0);
  await page.getByTestId("pay-name").fill("Demo Customer Three");
  await page.getByTestId("pay-confirm").check();
  await page.getByTestId("pay-submit").click();
  await page.waitForURL(new RegExp(`/order/${paid.ref}\\?t=`));
  await expect(page.getByTestId("timeline")).toContainText("Payment received");
  await prisma.$disconnect();
});

test("a payer name that differs from the KYC is accepted, and blocks hand-over until staff confirm it", async ({ page }) => {
  const prisma = new PrismaClient();
  const o = await prisma.order.findFirstOrThrow({ where: { customerName: "Demo Customer Three" } });
  await prisma.order.update({ where: { id: o.id }, data: { status: "PAYMENT_PENDING", paymentStatus: "PENDING", paymentMode: null, paidAt: null, kyc: { update: { residentialStatus: "NRI / PIO / OCI" } } } });
  const token = await orderKey(page, o.ref, o.mobile);
  const paid = await page.request.post(`/api/orders/${o.ref}/pay`, { data: { token, payer_name: "Someone Else", payer_confirmed: true } });
  expect(paid.ok()).toBeTruthy();
  await page.goto(`/order/${o.ref}?t=${token}`);
  await expect(page.getByTestId("order-notices")).toContainText("different from the name on your KYC");

  const handOver = { originals_sighted: true, in_person: true };
  const refused = await page.request.post(`/api/admin/orders/${o.id}/hand-over`, { data: handOver });
  expect((await refused.json()).error.rule_id).toBe("PAY-2");
  expect((await page.request.patch(`/api/admin/orders/${o.id}`, { data: { payer_matches_applicant: true } })).ok()).toBeTruthy();
  expect((await page.request.post(`/api/admin/orders/${o.id}/hand-over`, { data: handOver })).ok()).toBeTruthy();
  await prisma.$disconnect();
});
