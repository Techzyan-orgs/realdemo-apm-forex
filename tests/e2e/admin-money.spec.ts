import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { createDevOrder, gotoAdmin } from "./admin-helpers";
import { orderKey } from "./checkout-helpers";

/** Paid before KYC approval, name mismatch, open balance and cancellation, as staff handle them. */

const prisma = new PrismaClient();
test.afterAll(() => prisma.$disconnect());

/** a submitted courier order, paid online by `payer` with `short` INR less than its total */
async function paidOrder(page: Page, name: string, payer = name, short = 0) {
  const o = await createDevOrder(page.request, { name, amount: 350 });
  await prisma.order.update({
    where: { id: o.id },
    data: { paymentStatus: "PAID", paymentMode: "ONLINE", paidAt: new Date(), payerName: payer, payerMatchesApplicant: payer === name, amountPaidInr: o.order.totalInr - short },
  });
  return o;
}
const approve = async (page: Page, id: string) => expect((await page.request.post(`/api/admin/orders/${id}/kyc/approve`, { data: {} })).ok()).toBeTruthy();

test("paid with KYC pending: dispatch is offered only after approval", async ({ page }) => {
  const o = await paidOrder(page, "Early Payer");
  await gotoAdmin(page);
  const row = page.locator(`tr[data-order-ref="${o.ref}"]`);
  await expect(row.getByText("Paid, KYC pending")).toBeVisible();
  await expect(row.getByText("Dispatch after KYC approval")).toBeVisible();
  await expect(row.getByRole("button", { name: "Mark Dispatched" })).toHaveCount(0);
  await approve(page, o.id);
  await expect(row.getByRole("button", { name: "Mark Dispatched" })).toBeVisible();
  await expect(row.getByText("Paid, KYC pending")).toHaveCount(0);
});

test("dispatch after the departure date: allowed once staff confirm the trip", async ({ page }) => {
  const o = await paidOrder(page, "Late Traveller");
  await approve(page, o.id);
  await prisma.order.update({ where: { id: o.id }, data: { travelDate: new Date(Date.now() - 3 * 86400000) } });
  await gotoAdmin(page);
  const row = page.locator(`tr[data-order-ref="${o.ref}"]`);
  await expect(row.getByText("Departure date passed")).toBeVisible();
  await row.getByRole("button", { name: "Mark Dispatched" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Courier name").fill("BlueDart");
  await dlg.getByLabel("AWB / tracking number").fill("AWB123");
  await expect(dlg.getByRole("button", { name: "Mark dispatched" })).toBeDisabled();
  await dlg.getByRole("checkbox").check();
  await dlg.getByRole("button", { name: "Mark dispatched" }).click();
  await expect(row.getByText("Dispatched", { exact: true })).toBeVisible();
  await prisma.auditLog.findFirstOrThrow({ where: { entityId: o.id, action: "order.trip_confirmed" } });
});

test("name mismatch: both names are shown and staff confirm the payer once", async ({ page }) => {
  const o = await paidOrder(page, "Asha Verma", "Ravi Kumar");
  await approve(page, o.id);
  await gotoAdmin(page);
  const row = page.locator(`tr[data-order-ref="${o.ref}"]`);
  await expect(row.getByText("Name mismatch")).toBeVisible();
  await expect(row.getByText("Dispatch after the payer is confirmed")).toBeVisible();
  await row.getByRole("button", { name: "Confirm same person" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByText("Ravi Kumar")).toBeVisible();
  await dlg.getByText("Asha Verma").click(); // a click in the dialog must not toggle the row behind it
  await expect(page.locator(`tr[data-drawer-for="${o.ref}"]`)).toHaveCount(0);
  await dlg.getByRole("button", { name: "Yes, same person" }).click();
  await expect(row.getByRole("button", { name: "Mark Dispatched" })).toBeVisible();
  const log = await prisma.auditLog.findFirstOrThrow({ where: { entityId: o.id, action: "order.payer_matches_applicant" } });
  expect(log.after).toEqual({ payerMatchesApplicant: true });
});

for (const [what, short, button, done] of [
  ["balance due", 1500, "Settle balance", "Balance of INR 1,500 received (ref. UPI 4411)"],
  ["overpayment", -900, "Settle excess", "Excess of INR 900 returned to the customer (ref. UPI 4411)"],
] as const)
  test(`${what}: settled with a reference`, async ({ page }) => {
    const o = await paidOrder(page, "Balance Person", "Balance Person", short);
    await approve(page, o.id);
    await gotoAdmin(page);
    const row = page.locator(`tr[data-order-ref="${o.ref}"]`);
    await expect(row.getByText(short > 0 ? "Balance due ₹1,500" : "Overpaid ₹900")).toBeVisible();
    await row.getByRole("button", { name: button }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Reference").fill("UPI 4411");
    await expect(dlg.getByRole("button", { name: "Mark as settled" })).toBeDisabled(); // needs the tick too
    await dlg.getByRole("checkbox").check();
    await dlg.getByRole("button", { name: "Mark as settled" }).click();
    await expect(row.getByRole("button", { name: "Mark Dispatched" })).toBeVisible();
    await row.getByRole("button", { name: `Details for order ${o.ref}` }).click();
    await expect(page.getByRole("region", { name: `Details for order ${o.ref}` }).getByText(done)).toBeVisible();
  });

test("cancelling a paid order makes it refund due; staff record the refund and the customer sees it", async ({ page }) => {
  const o = await paidOrder(page, "Cancel Person");
  await gotoAdmin(page);
  const row = page.locator(`tr[data-order-ref="${o.ref}"]`);
  await row.getByRole("button", { name: `Details for order ${o.ref}` }).click();
  await page.getByRole("button", { name: "Cancel this order…" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg).toContainText("Refund due");
  await expect(dlg).toContainText("does not send the money back");
  await expect(dlg.getByRole("button", { name: "Cancel order" })).toBeDisabled();
  await dlg.getByLabel("Reason").fill("Trip called off");
  await dlg.getByRole("button", { name: "Cancel order" }).click();
  await expect(row).toHaveCount(0);

  await page.goto("/admin/history");
  await page.waitForLoadState("networkidle");
  await page.getByRole("group", { name: "Quick status" }).getByRole("button", { name: "Refund due" }).click();
  await expect(page).toHaveURL(/chip=refund/);
  const found = page.locator("tbody tr", { has: page.locator(`[data-ref="${o.ref}"]`) });
  await expect(found.getByText(/^Refund due ₹/)).toBeVisible();

  await found.getByRole("button", { name: "Mark refund as sent" }).click();
  await expect(dlg).toContainText("The app does not send the money.");
  await expect(dlg).toContainText("Cancel Person");
  await dlg.getByLabel("Bank reference (UTR)").fill("UTR778899");
  await expect(dlg.getByRole("button", { name: "Mark refund as sent" })).toBeDisabled(); // needs the tick too
  await dlg.getByRole("checkbox").check();
  await dlg.getByRole("button", { name: "Mark refund as sent" }).click();
  await expect(found).toHaveCount(0);

  await page.getByRole("group", { name: "Quick status" }).getByRole("button", { name: "Refund sent" }).click();
  await expect(found.getByText(/^Refund sent ₹/)).toBeVisible();
  await expect(found.getByRole("button", { name: "Mark refund as sent" })).toHaveCount(0);

  const { mobile } = await prisma.order.findUniqueOrThrow({ where: { id: o.id } });
  const token = await orderKey(page, o.ref, mobile);
  await page.goto(`/order/${o.ref}?t=${token}`);
  await expect(page.getByText(/^Refund sent: ₹/)).toBeVisible();
  await expect(page.getByTestId("refund-reference")).toContainText("UTR778899");
});

test("hand-over dialog left open while the customer pays online: refused clearly, then handed over without a payment mode", async ({ page }) => {
  const o = await createDevOrder(page.request, { name: "Race Payer", amount: 350, fulfilment: "STORE_PICKUP" });
  await approve(page, o.id);
  await gotoAdmin(page);
  const row = page.locator(`tr[data-order-ref="${o.ref}"]`);
  await row.getByRole("button", { name: "Handed Over" }).click();
  const dlg = page.getByRole("dialog");
  for (const box of await dlg.getByRole("checkbox").all()) await box.check();
  await dlg.getByLabel("Payment received at store").selectOption("CARD_OR_UPI_AT_STORE");
  await prisma.order.update({
    where: { id: o.id },
    data: { status: "PAID", paymentStatus: "PAID", paymentMode: "ONLINE", paidAt: new Date(), payerName: "Race Payer", payerMatchesApplicant: true, amountPaidInr: o.order.totalInr },
  });
  await dlg.getByRole("button", { name: "Confirm hand-over" }).click();
  await expect(dlg.getByText("already paid online")).toBeVisible();
  await expect(dlg.getByRole("button", { name: "Confirm hand-over" })).toHaveCount(0);
  await dlg.getByText("Close", { exact: true }).last().click();

  await expect(row.getByText("Payment pending")).toHaveCount(0);
  await row.getByRole("button", { name: "Handed Over" }).click();
  await expect(dlg.getByText("Payment already received from")).toBeVisible();
  await expect(dlg.getByLabel("Payment received at store")).toHaveCount(0);
  for (const box of await dlg.getByRole("checkbox").all()) await box.check();
  await dlg.getByRole("button", { name: "Confirm hand-over" }).click();
  await expect(row).toHaveCount(0, { timeout: 3000 });
});
