import { describe, expect, test } from "vitest";
import { clockFrom, dualClock, type PayableSource } from "../../src/services/scheduling/payables";
import { decide } from "../../src/services/scheduling/decide";

/**
 * Gate 11. The credit term runs from whichever clock the vendor's contract names,
 * and when that clock has not started there is no due date to invent.
 *
 * The statutory clock is deliberately not part of this choice — it always runs
 * from acceptance. That asymmetry is what lets an INVOICE_DATE vendor owe money
 * by law before they owe it by contract, which is the reason two clocks exist.
 */

const utc = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const source = (over: Partial<PayableSource> = {}): PayableSource => ({
  invoiceId: "inv1",
  vendorId: "v1",
  invoiceDate: utc("2026-07-01"),
  creditDays: 30,
  creditBasis: "INVOICE_DATE",
  totalPaise: 100_000,
  acceptanceDate: utc("2026-06-10"),
  vendor: { msmeStatus: false, msmeCategory: "NONE", hasWrittenAgreement: true },
  ...over,
});

describe("which clock the credit term runs from", () => {
  test("INVOICE_DATE counts from the invoice and ignores the receipt", () => {
    const early = dualClock(source({ acceptanceDate: utc("2026-06-01") }));
    const late = dualClock(source({ acceptanceDate: utc("2026-06-25") }));
    expect(early.creditDueDate).toEqual(utc("2026-07-31"));
    expect(late.creditDueDate).toEqual(utc("2026-07-31"));
  });

  test("GRN_ACCEPTANCE counts from the receipt and ignores the invoice", () => {
    const basis = { creditBasis: "GRN_ACCEPTANCE" } as const;
    const early = dualClock(source({ ...basis, invoiceDate: utc("2026-07-01") }));
    const late = dualClock(source({ ...basis, invoiceDate: utc("2026-07-20") }));
    // Acceptance is 10 June in both, so both land on 10 July.
    expect(early.creditDueDate).toEqual(utc("2026-07-10"));
    expect(late.creditDueDate).toEqual(utc("2026-07-10"));
  });

  test("two vendors on identical terms differ only by basis", () => {
    // The pair the generator plants deliberately: same 30 days, different clocks,
    // three weeks apart. Invisible unless the data contains both.
    const invoiceBasis = dualClock(source());
    const grnBasis = dualClock(source({ creditBasis: "GRN_ACCEPTANCE" }));
    expect(invoiceBasis.creditDueDate).toEqual(utc("2026-07-31"));
    expect(grnBasis.creditDueDate).toEqual(utc("2026-07-10"));
  });

  test("the statutory clock is unmoved by the basis", () => {
    const msme = { msmeStatus: true, msmeCategory: "MICRO", hasWrittenAgreement: true } as const;
    const a = dualClock(source({ vendor: msme }));
    const b = dualClock(source({ vendor: msme, creditBasis: "GRN_ACCEPTANCE" }));
    expect(a.statutoryDueDate).toEqual(b.statutoryDueDate);
  });
});

describe("an undetermined credit term", () => {
  const undetermined = source({ creditBasis: "GRN_ACCEPTANCE", acceptanceDate: null });

  test("has no due date rather than a defaulted one", () => {
    const clock = dualClock(undetermined);
    expect(clock.creditDueDate).toBeNull();
    // The bug this exists to prevent: silently falling back to the invoice date,
    // which would be 31 July and would look like a perfectly good plan.
    expect(clock.creditDueDate).not.toEqual(utc("2026-07-31"));
  });

  test("takes the statutory clock down with it, because both run from acceptance", () => {
    const clock = dualClock(undetermined);
    expect(clock.statutoryDueDate).toBeNull();
    expect(clock.latestLegalPayDate).toBeNull();
    expect(clock.statutoryBinds).toBe(false);
  });

  test("an INVOICE_DATE vendor with no receipt still has a credit term", () => {
    // Only the statutory clock needs acceptance here. The contract does not.
    const clock = dualClock(source({ acceptanceDate: null }));
    expect(clock.creditDueDate).toEqual(utc("2026-07-31"));
    expect(clock.statutoryDueDate).toBeNull();
  });

  test("the scheduler refuses it instead of guessing a date", () => {
    const decision = decide({
      payableId: "pay-inv1",
      amountPaise: 100_000,
      invoiceDate: utc("2026-07-01"),
      clock: dualClock(undetermined),
      offer: { discountBps: 200, payWithinDays: 10, expiresOn: utc("2026-07-20") },
      hurdleBps: 1_200,
    });

    expect(decision.payDate).toBeNull();
    expect(decision.baselinePayDate).toBeNull();
    expect(decision.reason).toContain("undetermined");
    // A discount cannot be taken against a term that has not started, however
    // attractive the APR — there is no baseline to measure "early" against.
    expect(decision.discountCapturedPaise).toBe(0);
  });

  test("the clock read back from the database matches the one written", () => {
    // schedulePayables rebuilds the clock from two stored columns. It used to do
    // that with its own copy of the logic, which is one edit from two answers.
    const fromInvoice = dualClock(undetermined);
    const fromDatabase = clockFrom(fromInvoice.creditDueDate, fromInvoice.statutoryDueDate);
    expect(fromDatabase).toEqual(fromInvoice);

    const determined = dualClock(source());
    expect(clockFrom(determined.creditDueDate, determined.statutoryDueDate)).toEqual(determined);
  });
});
