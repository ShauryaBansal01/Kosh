import { describe, expect, test } from "vitest";
import { decide, DEFAULT_HURDLE_BPS, type ScheduleInput } from "./decide";
import { dualClock } from "./payables";
import type { StatutoryVendor } from "../../domain/statutory";

const utc = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const micro: StatutoryVendor = {
  msmeStatus: true,
  msmeCategory: "MICRO",
  hasWrittenAgreement: false,
};
const notCovered: StatutoryVendor = {
  msmeStatus: false,
  msmeCategory: "NONE",
  hasWrittenAgreement: false,
};

const input = (over: Partial<ScheduleInput> = {}): ScheduleInput => ({
  payableId: "pay-1",
  amountPaise: 10_00_000,
  invoiceDate: utc("2026-06-01"),
  clock: dualClock({
    invoiceId: "inv1",
    vendorId: "v1",
    invoiceDate: utc("2026-06-01"),
    creditDays: 60,
    creditBasis: "INVOICE_DATE",
    totalPaise: 10_00_000,
    acceptanceDate: null,
    vendor: notCovered,
  }),
  offer: null,
  hurdleBps: DEFAULT_HURDLE_BPS,
  ...over,
});

describe("dualClock", () => {
  test("the statutory clock runs from acceptance, not from the invoice", () => {
    // Goods accepted 1 June, invoiced three weeks late. The deadline does not move.
    const clock = dualClock({
      invoiceId: "inv1",
      vendorId: "v1",
      invoiceDate: utc("2026-06-22"),
      creditDays: 60,
    creditBasis: "INVOICE_DATE",
      totalPaise: 1_000,
      acceptanceDate: utc("2026-06-01"),
      vendor: micro,
    });

    expect(clock.statutoryDueDate).toEqual(utc("2026-06-16"));
    expect(clock.creditDueDate).toEqual(utc("2026-08-21"));
  });

  test("the earlier of the two governs", () => {
    const clock = dualClock({
      invoiceId: "inv1",
      vendorId: "v1",
      invoiceDate: utc("2026-06-01"),
      creditDays: 60,
    creditBasis: "INVOICE_DATE",
      totalPaise: 1_000,
      acceptanceDate: utc("2026-06-01"),
      vendor: micro,
    });
    expect(clock.latestLegalPayDate).toEqual(clock.statutoryDueDate);
    expect(clock.statutoryBinds).toBe(true);
  });

  test("a vendor outside the regime is governed by the credit term alone", () => {
    const clock = dualClock({
      invoiceId: "inv1",
      vendorId: "v1",
      invoiceDate: utc("2026-06-01"),
      creditDays: 30,
    creditBasis: "INVOICE_DATE",
      totalPaise: 1_000,
      acceptanceDate: utc("2026-06-01"),
      vendor: notCovered,
    });
    expect(clock.statutoryDueDate).toBeNull();
    expect(clock.latestLegalPayDate).toEqual(utc("2026-07-01"));
    expect(clock.statutoryBinds).toBe(false);
  });

  test("no goods receipt means the statutory clock never started", () => {
    const clock = dualClock({
      invoiceId: "inv1",
      vendorId: "v1",
      invoiceDate: utc("2026-06-01"),
      creditDays: 30,
    creditBasis: "INVOICE_DATE",
      totalPaise: 1_000,
      acceptanceDate: null,
      vendor: micro,
    });
    expect(clock.statutoryDueDate).toBeNull();
  });
});

describe("decide · no offer", () => {
  test("pays at the credit term", () => {
    const decision = decide(input());
    expect(decision.payDate).toEqual(utc("2026-07-31"));
    expect(decision.discountCapturedPaise).toBe(0);
  });
});

describe("decide · yield", () => {
  const offer = { discountBps: 200, payWithinDays: 10, expiresOn: utc("2026-06-11") };

  test("takes an offer that beats the hurdle", () => {
    const decision = decide(input({ offer }));
    expect(decision.payDate).toEqual(utc("2026-06-11"));
    expect(decision.discountCapturedPaise).toBe(20_000);
    expect(decision.offerAprBps).toBeGreaterThan(DEFAULT_HURDLE_BPS);
  });

  test("declines one that does not", () => {
    // 0.25% for 10 days early annualises well under 12%.
    const decision = decide(input({ offer: { ...offer, discountBps: 25 } }));
    expect(decision.discountCapturedPaise).toBe(0);
    expect(decision.payDate).toEqual(utc("2026-07-31"));
    expect(decision.reason).toMatch(/below the 1200bps hurdle/);
  });

  test("a vendor-specific hurdle changes the answer on the same offer", () => {
    const cheap = decide(input({ offer, hurdleBps: 500 }));
    const dear = decide(input({ offer, hurdleBps: 9_000 }));
    expect(cheap.discountCapturedPaise).toBeGreaterThan(0);
    expect(dear.discountCapturedPaise).toBe(0);
  });

  test("an offer window no earlier than the credit term buys nothing", () => {
    const decision = decide(input({ offer: { ...offer, payWithinDays: 90 } }));
    expect(decision.discountCapturedPaise).toBe(0);
    expect(decision.reason).toMatch(/nothing bought/);
  });
});

describe("decide · compliance overrides yield", () => {
  const clock = dualClock({
    invoiceId: "inv1",
    vendorId: "v1",
    invoiceDate: utc("2026-06-01"),
    creditDays: 60,
    creditBasis: "INVOICE_DATE",
    totalPaise: 10_00_000,
    acceptanceDate: utc("2026-06-01"),
    vendor: micro, // statutory due 16 June
  });

  test("a rich offer is forfeited when taking it would breach the statutory date", () => {
    // 3% for paying on 25 June — a huge APR, and illegal.
    const decision = decide(
      input({
        clock,
        offer: { discountBps: 300, payWithinDays: 24, expiresOn: utc("2026-06-25") },
      }),
    );

    expect(decision.forfeitedForCompliance).toBe(true);
    expect(decision.discountCapturedPaise).toBe(0);
    expect(decision.payDate).toEqual(utc("2026-06-16"));
    expect(decision.offerAprBps).toBeGreaterThan(DEFAULT_HURDLE_BPS);
  });

  test("what was surrendered is recorded — compliance is not free", () => {
    const decision = decide(
      input({
        clock,
        offer: { discountBps: 300, payWithinDays: 24, expiresOn: utc("2026-06-25") },
      }),
    );
    expect(decision.discountForfeitedPaise).toBe(30_000);
  });

  test("an offer inside the statutory window is still taken", () => {
    const decision = decide(
      input({
        clock,
        offer: { discountBps: 300, payWithinDays: 10, expiresOn: utc("2026-06-11") },
      }),
    );
    expect(decision.forfeitedForCompliance).toBe(false);
    expect(decision.payDate).toEqual(utc("2026-06-11"));
    expect(decision.discountCapturedPaise).toBe(30_000);
  });

  test("the scheduler never picks a date past the statutory one, at any APR", () => {
    for (const discountBps of [100, 500, 1_500, 5_000]) {
      const decision = decide(
        input({ clock, offer: { discountBps, payWithinDays: 40, expiresOn: utc("2026-07-11") } }),
      );
      // This clock is determined, so a null pay date here would itself be the bug.
      expect.soft(decision.payDate, `${discountBps}bps`).not.toBeNull();
      expect
        .soft(decision.payDate?.getTime(), `${discountBps}bps`)
        .toBeLessThanOrEqual(clock.statutoryDueDate!.getTime());
    }
  });
});
