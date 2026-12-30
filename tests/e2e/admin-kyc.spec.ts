import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { createDevOrder, gotoAdmin, pdfText } from "./admin-helpers";
import { day, fillBuyKyc, upload } from "./checkout-helpers";

const prisma = new PrismaClient();
test.afterAll(() => prisma.$disconnect());

test.describe("Admin KYC review", () => {
  test("approve on the KYC page moves an unpaid order to payment pending", async ({ page, request }) => {
    const o = await createDevOrder(request, { name: "Approve Me", amount: 400 });
    await page.goto(`/admin/orders/${o.id}/kyc`);
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("order-ref")).toHaveText(o.ref);
    await expect(page.getByTestId("compliance-checklist").locator('[data-rule="CAP-1"]')).toHaveAttribute("data-status", "pass");
    await page.getByRole("button", { name: "Approve KYC" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Confirm approval" }).click();
    await expect(page.getByText("Payment pending").first()).toBeVisible();
    const detail = await (await request.get(`/api/admin/orders/${o.id}`)).json();
    expect(detail.order.status).toBe("PAYMENT_PENDING");
    expect(detail.order.kyc.status).toBe("APPROVED");
  });

  test("KYC entered at the counter can be approved without reloading the page", async ({ page, request }) => {
    const o = await createDevOrder(request, { fulfilment: "STORE_PICKUP", kyc: "NOT_SUBMITTED", amount: 400 });
    await page.goto(`/admin/orders/${o.id}/kyc`);
    await expect(page.getByTestId("staff-kyc-entry")).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve KYC" })).toBeDisabled();
    await page.locator('[name="pickup_date"]').fill(day(2));
    await fillBuyKyc(page, "Counter Person");
    await upload(page, ["PASSPORT_FRONT", "PASSPORT_BACK", "AIR_TICKET"]);
    await page.getByRole("button", { name: "Save KYC (recorded at counter)" }).click();
    await expect(page.getByTestId("customer-name")).toHaveText("Counter Person");
    await expect(page.getByTestId("staff-kyc-entry")).toHaveCount(0);
    await page.getByRole("button", { name: "Approve KYC" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Confirm approval" }).click();
    await expect(page.getByText("Payment pending").first()).toBeVisible();
  });

  test("courier order checked at the door: dispatched without KYC, recorded, approved and handed over", async ({ page, request }) => {
    const o = await createDevOrder(request, { fulfilment: "COURIER", kyc: "NOT_SUBMITTED", amount: 400 });
    const address = { addressLine1: "12 Lake Road", city: "Kolkata", state: "West Bengal", pincode: "700029" };
    await prisma.order.update({
      where: { id: o.id },
      data: {
        travelDate: new Date(`${day(20)}T00:00:00Z`), paymentStatus: "PAID", paymentMode: "ONLINE", paidAt: new Date(), payerName: "Door Person", amountPaidInr: o.order.totalInr,
        kyc: { upsert: { create: address, update: address } },
      },
    });
    await gotoAdmin(page);
    const row = page.locator(`tr[data-order-ref="${o.ref}"]`);
    await expect(row.getByText("Documents at door")).toBeVisible();
    await row.getByRole("button", { name: "Mark Dispatched" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg).toContainText("12 Lake Road, Kolkata, West Bengal 700029");
    await expect(dlg).toContainText("hand over only to the traveller");
    await dlg.getByLabel("Courier name").fill("BlueDart");
    await dlg.getByLabel("AWB / tracking number").fill("AWB123");
    await dlg.getByRole("button", { name: "Mark dispatched" }).click();
    await expect(row.getByRole("link", { name: /^Record door check/ })).toBeVisible();

    await page.goto(`/admin/orders/${o.id}/kyc`);
    await page.waitForLoadState("networkidle");
    const door = page.getByTestId("door-check");
    await expect(door.getByRole("button", { name: "Record door check" })).toBeDisabled();
    for (const box of await door.getByRole("checkbox").all()) await box.check();
    await door.getByRole("button", { name: "Record door check" }).click();
    await expect(page.locator('[name="address_line1"]')).toHaveValue("12 Lake Road");
    await fillBuyKyc(page, "Door Person");
    await upload(page, ["PASSPORT_FRONT", "PASSPORT_BACK", "AIR_TICKET", "ADDRESS_PROOF", "PHOTO"]);
    await page.getByRole("button", { name: "Save KYC (door check)" }).click();
    await page.getByRole("button", { name: "Approve KYC" }).click();
    await dlg.getByRole("button", { name: "Confirm approval" }).click();
    await expect(page.getByText(/^Approved /).first()).toBeVisible();

    await gotoAdmin(page);
    await row.getByRole("button", { name: "Handed Over" }).click();
    for (const box of await dlg.getByRole("checkbox").all()) await box.check();
    await dlg.getByRole("button", { name: "Confirm hand-over" }).click();
    await expect(row).toHaveCount(0, { timeout: 3000 });
  });

  test("reject requires a reason", async ({ page, request }) => {
    const o = await createDevOrder(request, { name: "Reject Me", amount: 400 });
    await page.goto(`/admin/orders/${o.id}/kyc`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Reject / Request re-upload" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByRole("button", { name: "Reject KYC" })).toBeDisabled();
    await dlg.getByLabel("Reason").fill("Passport photo page is blurred");
    await dlg.getByRole("button", { name: "Reject KYC" }).click();
    await expect(page.getByText("Rejected: Passport photo page is blurred", { exact: true })).toBeVisible();
  });

  test("each document downloads individually; dossier PDF has name + order ID; ZIP downloads", async ({ page, request }) => {
    const o = await createDevOrder(request, { name: "Docs Person", withDocuments: true, amount: 600 });
    await page.goto(`/admin/orders/${o.id}/kyc`);
    await page.waitForLoadState("networkidle");
    const buttons = page.getByRole("link", { name: /^Download Passport|^Download Confirmed ticket/ });
    await expect(buttons).toHaveCount(3);
    for (let i = 0; i < 3; i++) {
      const [dl] = await Promise.all([page.waitForEvent("download"), buttons.nth(i).click()]);
      expect(dl.suggestedFilename()).toContain(o.ref);
      expect((await dl.failure()) ?? null).toBeNull();
    }

    const [pdfDl] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download all details (PDF)" }).click()]);
    expect(pdfDl.suggestedFilename()).toBe(`${o.ref}-dossier.pdf`);
    const pdf = await request.get(`/api/admin/orders/${o.id}/dossier.pdf`);
    expect(pdf.headers()["content-type"]).toBe("application/pdf");
    const text = pdfText(await pdf.body());
    expect(text).toContain("Docs Person");
    expect(text).toContain(o.ref);

    const zip = await request.get(`/api/admin/orders/${o.id}/documents.zip`);
    expect(zip.headers()["content-type"]).toBe("application/zip");
    expect((await zip.body()).subarray(0, 2).toString()).toBe("PK");

    // documents are never cached and are attachment by default
    const detail = await (await request.get(`/api/admin/orders/${o.id}`)).json();
    const doc = await request.get(`/api/admin/orders/${o.id}/documents/${detail.order.documents[0].id}`);
    expect(doc.headers()["cache-control"]).toContain("no-store");
    expect(doc.headers()["content-disposition"]).toMatch(/^attachment/);
  });

  test("SELL dossier includes an encashment certificate", async ({ request }) => {
    const o = await createDevOrder(request, { side: "SELL", fulfilment: "STORE_PICKUP", currency: "GBP", amount: 200, name: "Seller Person" });
    const text = pdfText(await (await request.get(`/api/admin/orders/${o.id}/dossier.pdf`)).body());
    expect(text).toContain("Encashment Certificate");
  });
});
