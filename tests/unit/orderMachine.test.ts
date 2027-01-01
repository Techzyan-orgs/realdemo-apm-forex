import { describe, expect, it } from "vitest";
import { canPayOnline, canSubmitKyc, documentsAtDoor, toMachineOrder, transition, type Action, type MachineOrder } from "@/lib/orderMachine";

const base: MachineOrder = {
  side: "BUY", status: "KYC_SUBMITTED", fulfilment: "COURIER", paymentStatus: "NOT_DUE", kycStatus: "SUBMITTED",
  originalsSighted: false, dispatched: false, travelMissing: false, addressMissing: false, payerMismatch: false, balanceInr: 0, refundDueInr: 0, refundSent: false, paymentStarted: false, paymentReport: null,
  paymentAttempt: 1, totalInr: 1000, unverifiedPayment: false, references: [], extraPayments: [],
};
const handOver = { type: "HAND_OVER" as const, originalsSighted: true, inPerson: true, cashAtStoreAllowed: true };
const dispatch = { type: "DISPATCH" as const, courierName: "BlueDart", awb: "AWB123" };
const pay = { type: "MARK_PAID" as const, amountInr: 1000, payerName: "Asha Verma" };
const code = (o: MachineOrder, a: Action) => {
  const r = transition(o, a);
  return r.ok ? `ok:${r.status}/${r.kycStatus}/${r.paymentStatus}` : r.code;
};

/** Every state a BUY order can be in, with payment and dispatch before or after KYC. */
const STATES = {
  placed: { status: "PLACED", kycStatus: "NOT_SUBMITTED", paymentStatus: "NOT_DUE" },
  placedPaid: { status: "PLACED", kycStatus: "NOT_SUBMITTED", paymentStatus: "PAID" },
  submitted: { status: "KYC_SUBMITTED", kycStatus: "SUBMITTED", paymentStatus: "NOT_DUE" },
  submittedPaid: { status: "KYC_SUBMITTED", kycStatus: "SUBMITTED", paymentStatus: "PAID" },
  rejected: { status: "KYC_REJECTED", kycStatus: "REJECTED", paymentStatus: "NOT_DUE" },
  rejectedPaid: { status: "KYC_REJECTED", kycStatus: "REJECTED", paymentStatus: "PAID" },
  approved: { status: "PAYMENT_PENDING", kycStatus: "APPROVED", paymentStatus: "PENDING" },
  approvedPaid: { status: "PAID", kycStatus: "APPROVED", paymentStatus: "PAID" },
  dispatched: { status: "DISPATCHED", kycStatus: "APPROVED", paymentStatus: "PAID" },
  dispatchedNoKyc: { status: "DISPATCHED", kycStatus: "NOT_SUBMITTED", paymentStatus: "PAID" },
  dispatchedSubmitted: { status: "DISPATCHED", kycStatus: "SUBMITTED", paymentStatus: "PAID" },
  dispatchedRejected: { status: "DISPATCHED", kycStatus: "REJECTED", paymentStatus: "PAID" },
  handedOver: { status: "HANDED_OVER", kycStatus: "APPROVED", paymentStatus: "PAID" },
  cancelled: { status: "CANCELLED", kycStatus: "SUBMITTED", paymentStatus: "NOT_DUE" },
} satisfies Record<string, Partial<MachineOrder>>;
type State = keyof typeof STATES;

const ACTIONS = {
  submit: { type: "SUBMIT_KYC" },
  approve: { type: "APPROVE_KYC" },
  reject: { type: "REJECT_KYC", reason: "Blurry" },
  pay,
  dispatch,
  handOver,
  cancel: { type: "CANCEL" },
} satisfies Record<string, Action>;

const ILLEGAL = "ILLEGAL_TRANSITION";
const T = "TERMINAL";
/* state:          submit                               approve                              reject                                pay                                   dispatch             hand-over             cancel */
const COURIER: Record<State, [string, string, string, string, string, string, string]> = {
  placed:        ["ok:KYC_SUBMITTED/SUBMITTED/NOT_DUE", ILLEGAL,                             ILLEGAL,                              "ok:PLACED/NOT_SUBMITTED/PAID",       "NOT_PAID",         "KYC_NOT_APPROVED", "ok:CANCELLED/NOT_SUBMITTED/NOT_DUE"],
  placedPaid:    ["ok:KYC_SUBMITTED/SUBMITTED/PAID",    ILLEGAL,                             ILLEGAL,                              "ALREADY_PAID",                       "ok:DISPATCHED/NOT_SUBMITTED/PAID", "KYC_NOT_APPROVED", "ok:CANCELLED/NOT_SUBMITTED/PAID"],
  submitted:     [ILLEGAL,                              "ok:PAYMENT_PENDING/APPROVED/PENDING", "ok:KYC_REJECTED/REJECTED/NOT_DUE", "ok:KYC_SUBMITTED/SUBMITTED/PAID",    "KYC_NOT_APPROVED", "KYC_NOT_APPROVED", "ok:CANCELLED/SUBMITTED/NOT_DUE"],
  submittedPaid: [ILLEGAL,                              "ok:PAID/APPROVED/PAID",             "ok:KYC_REJECTED/REJECTED/PAID",      "ALREADY_PAID",                       "KYC_NOT_APPROVED", "KYC_NOT_APPROVED", "ok:CANCELLED/SUBMITTED/PAID"],
  rejected:      ["ok:KYC_SUBMITTED/SUBMITTED/NOT_DUE", ILLEGAL,                             ILLEGAL,                              "KYC_REJECTED",                       "KYC_NOT_APPROVED", "KYC_NOT_APPROVED", "ok:CANCELLED/REJECTED/NOT_DUE"],
  rejectedPaid:  ["ok:KYC_SUBMITTED/SUBMITTED/PAID",    ILLEGAL,                             ILLEGAL,                              "ALREADY_PAID",                       "KYC_NOT_APPROVED", "KYC_NOT_APPROVED", "ok:CANCELLED/REJECTED/PAID"],
  approved:      [ILLEGAL,                              ILLEGAL,                             ILLEGAL,                              "ok:PAID/APPROVED/PAID",              "NOT_PAID",         "NOT_DISPATCHED",   "ok:CANCELLED/APPROVED/PENDING"],
  approvedPaid:  [ILLEGAL,                              ILLEGAL,                             ILLEGAL,                              "ALREADY_PAID",                       "ok:DISPATCHED/APPROVED/PAID", "NOT_DISPATCHED", "ok:CANCELLED/APPROVED/PAID"],
  dispatched:    [ILLEGAL,                              ILLEGAL,                             ILLEGAL,                              "ALREADY_PAID",                       ILLEGAL,            "ok:HANDED_OVER/APPROVED/PAID", "ok:CANCELLED/APPROVED/PAID"],
  dispatchedNoKyc:     ["ok:DISPATCHED/SUBMITTED/PAID", ILLEGAL,                       ILLEGAL,                        "ALREADY_PAID", ILLEGAL, "KYC_NOT_APPROVED", "ok:CANCELLED/NOT_SUBMITTED/PAID"],
  dispatchedSubmitted: [ILLEGAL,                        "ok:DISPATCHED/APPROVED/PAID", "ok:DISPATCHED/REJECTED/PAID",  "ALREADY_PAID", ILLEGAL, "KYC_NOT_APPROVED", "ok:CANCELLED/SUBMITTED/PAID"],
  dispatchedRejected:  ["ok:DISPATCHED/SUBMITTED/PAID", ILLEGAL,                       ILLEGAL,                        "ALREADY_PAID", ILLEGAL, "KYC_NOT_APPROVED", "ok:CANCELLED/REJECTED/PAID"],
  handedOver:    [T, T, T, T, T, T, T],
  cancelled:     [T, T, T, T, T, T, T],
};

describe("transition table (courier BUY, payment and KYC in either order)", () => {
  for (const s of Object.keys(STATES) as State[])
    (Object.keys(ACTIONS) as (keyof typeof ACTIONS)[]).forEach((a, i) =>
      it(`${s} + ${a}`, () => expect(code({ ...base, ...STATES[s] }, ACTIONS[a])).toBe(COURIER[s][i])),
    );
});

describe("courier documents checked at the door", () => {
  const atDoor: MachineOrder = { ...base, ...STATES.placedPaid };
  it("the event says so, and only for an order that never had a KYC", () => {
    expect(transition(atDoor, dispatch)).toMatchObject({ message: "Dispatched via BlueDart (AWB AWB123) - documents to be checked at the door" });
    expect(transition({ ...base, ...STATES.approvedPaid }, dispatch)).toMatchObject({ message: "Dispatched via BlueDart (AWB AWB123)" });
  });
  it("dispatch still needs everything else", () => {
    expect(code({ ...atDoor, travelMissing: true }, dispatch)).toBe("TRAVEL_DETAILS_MISSING");
    expect(code({ ...base, ...STATES.approvedPaid, travelMissing: true }, dispatch)).toBe("TRAVEL_DETAILS_MISSING");
    for (const s of ["placedPaid", "approvedPaid"] as const) {
      const r = transition({ ...base, ...STATES[s], addressMissing: true }, dispatch);
      expect(r).toMatchObject({ ok: false, code: "ADDRESS_MISSING", message: expect.stringContaining("no delivery address") });
    }
    expect(code({ ...atDoor, balanceInr: 1 }, dispatch)).toBe("BALANCE_DUE");
    expect(code({ ...atDoor, payerMismatch: true }, dispatch)).toBe("PAYER_MISMATCH");
    expect(code({ ...atDoor, paymentStatus: "PENDING" }, dispatch)).toBe("NOT_PAID");
    expect(code(atDoor, { ...dispatch, courierName: "" })).toBe("COURIER_DETAILS_REQUIRED");
  });
  it("whole path: dispatch, record, approve, hand over; a rejection can be corrected on the way", () => {
    let o = atDoor;
    const run = (a: Action) => {
      const r = transition(o, a);
      if (!r.ok) throw new Error(r.code);
      o = { ...o, status: r.status, kycStatus: r.kycStatus, paymentStatus: r.paymentStatus, dispatched: o.dispatched || a.type === "DISPATCH" };
    };
    for (const a of [dispatch, ACTIONS.submit, ACTIONS.reject, ACTIONS.submit, ACTIONS.approve]) {
      run(a);
      expect(o.status).toBe("DISPATCHED");
    }
    run(handOver);
    expect([o.status, o.kycStatus]).toEqual(["HANDED_OVER", "APPROVED"]);
  });
  it("a balance or a name mismatch found at the door blocks hand-over, and the balance can be settled there", () => {
    const checked: MachineOrder = { ...base, ...STATES.dispatched };
    expect(code({ ...checked, balanceInr: 500 }, handOver)).toBe("BALANCE_DUE");
    expect(code({ ...checked, payerMismatch: true }, handOver)).toBe("PAYER_MISMATCH");
    expect(code({ ...checked, balanceInr: 500 }, { type: "SETTLE_BALANCE" })).toBe("ok:DISPATCHED/APPROVED/PAID");
    expect(code({ ...base, ...STATES.dispatchedSubmitted, balanceInr: 500 }, { type: "SETTLE_BALANCE" })).toBe("ok:DISPATCHED/SUBMITTED/PAID");
  });
  it("a failed check is cancelled with a refund due", () => {
    for (const s of ["dispatchedNoKyc", "dispatchedSubmitted", "dispatchedRejected"] as const)
      expect(transition({ ...base, ...STATES[s] }, { type: "CANCEL", reason: "Documents did not match" })).toMatchObject({ status: "CANCELLED", refundDue: true });
  });
  it("documentsAtDoor and canSubmitKyc for every state", () => {
    const states = (f: (o: MachineOrder) => boolean, o: Partial<MachineOrder> = {}) => (Object.keys(STATES) as State[]).filter((s) => f({ ...base, ...STATES[s], ...o }));
    expect(states(documentsAtDoor)).toEqual(["placedPaid", "dispatchedNoKyc"]);
    expect(states(documentsAtDoor, { fulfilment: "STORE_PICKUP" })).toEqual([]);
    expect(states(documentsAtDoor, { side: "SELL" })).toEqual([]);
    expect(states(canSubmitKyc)).toEqual(["placed", "placedPaid", "rejected", "rejectedPaid", "dispatchedNoKyc", "dispatchedRejected"]);
  });
  it("travel details count as missing only when the order was loaded without a departure date", () => {
    const row = { paymentReference: null, extraPayments: [], side: "BUY", status: "PLACED", paymentStatus: "PAID", paymentMode: "ONLINE", payerName: null, payerMatchesApplicant: false, totalInr: 1, amountPaidInr: 1, refundDueAt: null, fulfilment: "COURIER", dispatchedAt: null, kyc: null };
    expect(toMachineOrder({ ...row, travelDate: null }).travelMissing).toBe(true);
    expect(toMachineOrder({ ...row, travelDate: new Date() }).travelMissing).toBe(false);
    expect(toMachineOrder(row).travelMissing).toBe(false);
    expect(toMachineOrder({ ...row, side: "SELL", travelDate: null }).travelMissing).toBe(false);

    // the address likewise, and only for Courier
    const kyc = { status: "NOT_SUBMITTED", fullName: null, originalsSighted: false };
    const full = { addressLine1: "12 Road", addressLine2: null, city: "Kolkata", state: "WB", pincode: "700028" };
    const missing = (a: object, o: object = {}) => toMachineOrder({ ...row, ...o, kyc: { ...kyc, ...a } }).addressMissing;
    expect([missing(full), missing({}), missing({ ...full, addressLine1: null }), missing({ ...full, pincode: " " })]).toEqual([false, false, true, true]);
    expect(missing({ ...full, addressLine1: null }, { fulfilment: "STORE_PICKUP" })).toBe(false);
  });
});

describe("store pickup", () => {
  const store = (s: State): MachineOrder => ({ ...base, fulfilment: "STORE_PICKUP", ...STATES[s] });
  const counter = { ...handOver, paymentMode: "CARD_OR_UPI_AT_STORE" as const };
  it("hands over only after KYC approval, whether or not it is already paid", () => {
    for (const s of ["placed", "placedPaid", "submitted", "submittedPaid", "rejected", "rejectedPaid"] as const) expect(code(store(s), counter)).toBe("KYC_NOT_APPROVED");
    expect(code(store("approvedPaid"), handOver)).toBe("ok:HANDED_OVER/APPROVED/PAID");
    expect(code(store("approved"), counter)).toBe("ok:HANDED_OVER/APPROVED/PAID");
  });
  it("paid online while the counter dialog was open: refuses a second payment, whatever the mode", () => {
    for (const paymentMode of ["CASH_AT_STORE", "CARD_OR_UPI_AT_STORE", "CHEQUE_DD"] as const) {
      const r = transition(store("approvedPaid"), { ...handOver, paymentMode });
      expect(r).toMatchObject({ ok: false, code: "ALREADY_PAID", message: expect.stringMatching(/already paid online.*not take any payment/i) });
    }
    // said first even if something else also blocks the release
    expect(code({ ...store("approvedPaid"), payerMismatch: true }, counter)).toBe("ALREADY_PAID");
  });
  it("is never dispatched", () => {
    for (const s of ["placedPaid", "submittedPaid", "approvedPaid"] as const) expect(code(store(s), dispatch)).toBe(ILLEGAL);
  });
  it("counter KYC approval keeps an online payment", () => {
    expect(code(store("placed"), { type: "APPROVE_KYC", staffEntered: true })).toBe("ok:PAYMENT_PENDING/APPROVED/PENDING");
    expect(code(store("placedPaid"), { type: "APPROVE_KYC", staffEntered: true })).toBe("ok:PAID/APPROVED/PAID");
  });
  it("unpaid hand-over respects PAY-1", () => {
    expect(code(store("approved"), handOver)).toBe("PAYMENT_MODE_REQUIRED");
    const cash = transition(store("approved"), { ...handOver, paymentMode: "CASH_AT_STORE", cashAtStoreAllowed: false });
    expect(!cash.ok && cash.ruleId).toBe("PAY-1");
  });
});

describe("release guards on a paid, approved order", () => {
  const ready: MachineOrder = { ...base, ...STATES.approvedPaid };
  const guards: [Partial<MachineOrder>, string][] = [
    [{ payerMismatch: true }, "PAYER_MISMATCH"],
    [{ balanceInr: 500 }, "BALANCE_DUE"],
    [{ balanceInr: -500 }, "EXCESS_PAID"],
  ];
  for (const [g, expected] of guards)
    it(`${expected} blocks dispatch and hand-over`, () => {
      expect(code({ ...ready, ...g }, dispatch)).toBe(expected);
      expect(code({ ...ready, ...g, fulfilment: "STORE_PICKUP" }, handOver)).toBe(expected);
      expect(code({ ...ready, ...g, status: "DISPATCHED" }, handOver)).toBe(expected);
    });
  it("KYC is checked even if the status claims PAID", () => {
    for (const kycStatus of ["NOT_SUBMITTED", "SUBMITTED", "REJECTED"] as const) expect(code({ ...ready, kycStatus }, dispatch)).toBe("KYC_NOT_APPROVED");
  });
  it("settling the balance needs a paid order with a balance and changes no status", () => {
    const settle = { type: "SETTLE_BALANCE" as const };
    expect(code({ ...ready, balanceInr: 500 }, settle)).toBe("ok:PAID/APPROVED/PAID");
    expect(code({ ...base, ...STATES.submittedPaid, balanceInr: -500 }, settle)).toBe("ok:KYC_SUBMITTED/SUBMITTED/PAID");
    expect(code(ready, settle)).toBe("NO_BALANCE");
    expect(code({ ...base, ...STATES.approved }, settle)).toBe("NO_BALANCE");
  });
  it("needs the KYC-2 ticks and courier details", () => {
    const out = { ...ready, status: "DISPATCHED" as const };
    expect(code(out, { ...handOver, originalsSighted: false })).toBe("ORIGINALS_NOT_SIGHTED");
    expect(code(out, { ...handOver, inPerson: false })).toBe("NOT_IN_PERSON");
    expect(code(ready, { ...dispatch, awb: " " })).toBe("COURIER_DETAILS_REQUIRED");
  });
});

describe("cancel and refund", () => {
  it("a paid order becomes refund due, an unpaid one does not", () => {
    for (const s of ["placedPaid", "submittedPaid", "rejectedPaid", "approvedPaid"] as const)
      expect(transition({ ...base, ...STATES[s] }, { type: "CANCEL", reason: "KYC failed" })).toMatchObject({ status: "CANCELLED", refundDue: true, message: "Cancelled: KYC failed - refund due" });
    for (const s of ["placed", "submitted", "rejected", "approved"] as const) expect(transition({ ...base, ...STATES[s] }, { type: "CANCEL" })).not.toHaveProperty("refundDue");
  });
  it("REFUND_SENT: only on a cancelled order with a refund due, once, with a reference", () => {
    const send = { type: "REFUND_SENT" as const, reference: " UTR123456 " };
    const due: MachineOrder = { ...base, ...STATES.cancelled, paymentStatus: "PAID", refundDueInr: 47604 };
    expect(transition(due, send)).toMatchObject({ ok: true, status: "CANCELLED", paymentStatus: "PAID", eventType: "payment.refund_sent", message: "Refund of INR 47,604 sent (reference UTR123456)" });
    for (const reference of ["", "   ", "abc", "x".repeat(61)]) expect(code(due, { ...send, reference })).toBe("REFERENCE_REQUIRED");
    expect(code({ ...due, refundDueInr: 0, refundSent: true }, send)).toBe("REFUND_ALREADY_SENT");
    expect(code({ ...base, ...STATES.cancelled }, send)).toBe("NO_REFUND_DUE");
    for (const s of Object.keys(STATES) as State[]) if (s !== "cancelled") expect(code({ ...base, ...STATES[s] }, send)).toBe("NO_REFUND_DUE");
    // nothing else opens up on a cancelled order
    expect(code(due, { type: "SETTLE_BALANCE" })).toBe("TERMINAL");
  });
  it("money the provider reports late is recorded: rejected KYC stays paid, cancelled becomes refund due", () => {
    expect(code({ ...base, ...STATES.rejected }, { ...pay, received: true })).toBe("ok:KYC_REJECTED/REJECTED/PAID");
    expect(transition({ ...base, ...STATES.cancelled }, { ...pay, received: true })).toMatchObject({ status: "CANCELLED", paymentStatus: "PAID", refundDue: true });
    expect(code({ ...base, ...STATES.cancelled }, pay)).toBe("TERMINAL");
  });
});

describe("canPayOnline", () => {
  it("before and after KYC, but not when rejected, paid or closed", () => {
    const can = (Object.keys(STATES) as State[]).filter((s) => canPayOnline({ ...base, ...STATES[s] }));
    expect(can).toEqual(["placed", "submitted", "approved"]);
    expect(canPayOnline({ ...base, ...STATES.placed, side: "SELL" })).toBe(false);
  });
});

describe("SELL and rejection", () => {
  const sell: MachineOrder = { ...base, side: "SELL", fulfilment: "STORE_PICKUP", status: "KYC_APPROVED", kycStatus: "APPROVED" };
  it("takes no payment and respects the SELL-1 cash payout limit", () => {
    expect(code(sell, pay)).toBe(ILLEGAL);
    expect(code(sell, { ...handOver, paymentMode: "CASH_PAYOUT", cashPayoutAllowed: false })).toBe("CASH_PAYOUT_LIMIT");
    expect(code(sell, { ...handOver, paymentMode: "BANK_TRANSFER_PAYOUT" })).toBe("ok:HANDED_OVER/APPROVED/PAID");
    expect(code({ ...sell, status: "KYC_SUBMITTED", kycStatus: "SUBMITTED" }, { type: "APPROVE_KYC" })).toBe("ok:KYC_APPROVED/APPROVED/NOT_DUE");
  });
  it("rejecting needs a reason", () => expect(code(base, { type: "REJECT_KYC", reason: " " })).toBe("REASON_REQUIRED"));
});
