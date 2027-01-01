import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { OWN_ACCOUNT } from "@/config/ownAccount";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
const { UpiPayment } = await import("@/components/checkout/UpiPayment");

const render = (p: object) =>
  renderToStaticMarkup(createElement(UpiPayment, {
    orderRef: "APB-270101-0001", token: "t", amountInr: 47000, attempt: 1, payerName: "Asha Verma", kycName: "", editHref: "/edit", closedNote: null, report: null,
    upi: { upiId: "a@b", payeeName: "Shop", link: "upi://pay", qr: { size: 25, path: "M4 4h1v1h-1z" } }, ...p,
  })).replaceAll("&#x27;", "'");

it("the own-account rule stands above the QR code and the UPI link, and names the traveller", () => {
  const html = render({});
  const at = (s: string) => (expect(html).toContain(s), html.indexOf(s));
  expect(at(OWN_ACCOUNT.heading)).toBeLessThan(at(OWN_ACCOUNT.body));
  expect(at(OWN_ACCOUNT.body)).toBeLessThan(Math.min(at('data-testid="upi-qr"'), at('data-testid="upi-open"')));
  expect(html).toMatch(/upi-traveller">Asha Verma</);
  expect(html).not.toContain("upi-name-differs");
  // still there after "not received", when the customer may pay again
  expect(render({ report: { state: "NOT_FOUND", reportedAt: "x", amountInr: null, totalChanged: false, reference: null } })).toContain(OWN_ACCOUNT.heading);
});

it("the KYC name wins, and another payer name gets a warning instead of a block", () => {
  expect(render({ kycName: "asha  verma" })).not.toContain("upi-name-differs");
  const html = render({ kycName: "Ravi Kumar" });
  expect(html).toMatch(/upi-traveller">Ravi Kumar</);
  expect(html).toContain(OWN_ACCOUNT.nameDiffers);
  expect(html).toContain("upi-qr");
});

it("shows the total to type, asks for no amount, and never claims one that the customer did not state", () => {
  const html = render({});
  expect(html).toMatch(/upi-type-amount">₹47,000</);
  expect(html).toContain('data-testid="upi-copy-amount"');
  expect(html).not.toMatch(/amount and the order ID are filled in|Which amount|extra-amount/);
  const report = (r: object) => render({ report: { reportedAt: "1 January", amountInr: null, totalChanged: false, reference: null, ...r } });
  const checking = report({ state: "CHECKING" });
  expect(checking).toContain("that you paid by UPI.");
  expect(checking).not.toMatch(/₹|upi-total-changed/);
  expect(report({ state: "CHECKING", totalChanged: true })).toMatch(/upi-total-changed[^]*₹47,000/);
  expect(report({ state: "NOT_FOUND" })).toContain("We could not find your payment</p>");
  // reported before this change: that amount was stated
  expect(report({ state: "CHECKING", amountInr: 46000 })).toMatch(/you paid<strong class="num"> ₹46,000<\/strong> by UPI/);
});

it("promises nothing about a refund, and never says that somebody else can pay", () => {
  expect(Object.values(OWN_ACCOUNT).join(" ")).not.toMatch(/refund|returned|or card|still pay/i);
});
