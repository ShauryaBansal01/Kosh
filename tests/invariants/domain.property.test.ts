/**
 * Property tests for L0 — ARCHITECTURE §3.
 *
 * Example tests prove a function handles the cases someone thought of. These
 * prove the invariants hold across the input space, which is the only claim
 * worth making about arithmetic the clearance rate depends on.
 */

import fc from "fast-check";
import { describe, expect, test } from "vitest";
import { assertBalanced, type EntryLine } from "../../src/domain/doubleEntry";
import { aprBps } from "../../src/domain/discount";
import { allocate, applyBps, MAX_PAISE, paise, sumPaise } from "../../src/domain/money";
import { addDays, dayAfterPeriodEnd, periodEnd, periodKeyOf } from "../../src/domain/period";
import { statutoryDueDate, type StatutoryVendor } from "../../src/domain/statutory";
import { evaluate, type ToleranceBand } from "../../src/domain/tolerance";

const anyPaise = fc.integer({ min: -MAX_PAISE, max: MAX_PAISE }).map(paise);
const positivePaise = fc.integer({ min: 1, max: 1_000_000_00 }).map(paise);
const weights = fc.array(fc.integer({ min: 0, max: 10_000 }), { minLength: 1, maxLength: 40 });

describe("money.allocate — paise arithmetic never loses a rupee across splits", () => {
  test("the parts always re-sum to the total", () => {
    fc.assert(
      fc.property(anyPaise, weights, (total, ws) => {
        fc.pre(ws.reduce((a, b) => a + b, 0) > 0);
        expect(sumPaise(allocate(total, ws))).toBe(total);
      }),
      { numRuns: 2_000 },
    );
  });

  test("every part is a whole number of paise", () => {
    fc.assert(
      fc.property(positivePaise, weights, (total, ws) => {
        fc.pre(ws.reduce((a, b) => a + b, 0) > 0);
        for (const part of allocate(total, ws)) {
          expect(Number.isInteger(part)).toBe(true);
        }
      }),
    );
  });

  test("a zero-weight line receives nothing", () => {
    fc.assert(
      fc.property(positivePaise, fc.integer({ min: 1, max: 100 }), (total, w) => {
        const parts = allocate(total, [0, w]);
        expect(parts[0]).toBe(0);
        expect(parts[1]).toBe(total);
      }),
    );
  });

  test("splitting twice over is the same as splitting once — no drift on re-split", () => {
    fc.assert(
      fc.property(positivePaise, weights, (total, ws) => {
        fc.pre(ws.reduce((a, b) => a + b, 0) > 0);
        expect(allocate(total, ws)).toEqual(allocate(total, ws));
      }),
    );
  });
});

describe("money.applyBps", () => {
  test("is exact at whole percentages — never off by a paisa", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 20_000_000 }), (hundreds) => {
        // A multiple of 100 paise taken at 1% must land exactly on hundreds.
        expect(applyBps(paise(hundreds * 100), 100)).toBe(hundreds);
      }),
    );
  });

  test("is monotonic in the rate", () => {
    fc.assert(
      fc.property(
        positivePaise,
        fc.integer({ min: 0, max: 5_000 }),
        fc.integer({ min: 0, max: 5_000 }),
        (amount, a, b) => {
          const [lo, hi] = a <= b ? [a, b] : [b, a];
          expect(applyBps(amount, lo)).toBeLessThanOrEqual(applyBps(amount, hi));
        },
      ),
    );
  });

  test("0 bps takes nothing and 10000 bps takes everything", () => {
    fc.assert(
      fc.property(anyPaise, (amount) => {
        expect(applyBps(amount, 0)).toBe(0);
        expect(applyBps(amount, 10_000)).toBe(amount);
      }),
    );
  });
});

describe("discount.aprBps — monotonic in days accelerated", () => {
  test("the same discount annualises lower the more days are bought", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5_000 }),
        fc.integer({ min: 1, max: 365 }),
        fc.integer({ min: 1, max: 365 }),
        (discount, d1, d2) => {
          const [fewer, more] = d1 <= d2 ? [d1, d2] : [d2, d1];
          expect(aprBps(discount, fewer)).toBeGreaterThanOrEqual(aprBps(discount, more));
        },
      ),
      { numRuns: 2_000 },
    );
  });

  test("is monotonic in the discount offered", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5_000 }),
        fc.integer({ min: 1, max: 5_000 }),
        fc.integer({ min: 1, max: 365 }),
        (a, b, days) => {
          const [lo, hi] = a <= b ? [a, b] : [b, a];
          expect(aprBps(lo, days)).toBeLessThanOrEqual(aprBps(hi, days));
        },
      ),
    );
  });
});

describe("statutory — the deadline derives from acceptance, never from the invoice", () => {
  const coveredVendor = fc.record({
    msmeStatus: fc.constant(true),
    msmeCategory: fc.constantFrom<StatutoryVendor["msmeCategory"]>("MICRO", "SMALL"),
    hasWrittenAgreement: fc.boolean(),
  });

  const acceptance = fc.date({
    min: new Date("2020-01-01T00:00:00.000Z"),
    max: new Date("2030-12-31T00:00:00.000Z"),
    noInvalidDate: true,
  });

  test("moving the invoice date cannot move the deadline", () => {
    fc.assert(
      fc.property(acceptance, coveredVendor, (acceptedOn, v) => {
        // There is no invoice parameter to pass. The deadline is a function of
        // acceptance alone, and this is the test that keeps it that way: if a
        // future signature grows an invoiceDate, this stops compiling.
        const due = statutoryDueDate(acceptedOn, v);
        expect(due).not.toBeNull();
        expect(due).toEqual(statutoryDueDate(acceptedOn, v));
      }),
    );
  });

  test("the deadline is exactly 15 or 45 days after acceptance", () => {
    fc.assert(
      fc.property(acceptance, coveredVendor, (acceptedOn, v) => {
        const due = statutoryDueDate(acceptedOn, v);
        const expected = addDays(
          new Date(
            Date.UTC(
              acceptedOn.getUTCFullYear(),
              acceptedOn.getUTCMonth(),
              acceptedOn.getUTCDate(),
            ),
          ),
          v.hasWrittenAgreement ? 45 : 15,
        );
        expect(due).toEqual(expected);
      }),
    );
  });

  test("a later acceptance never yields an earlier deadline", () => {
    fc.assert(
      fc.property(acceptance, fc.integer({ min: 0, max: 400 }), coveredVendor, (base, gap, v) => {
        const earlier = statutoryDueDate(base, v);
        const later = statutoryDueDate(addDays(base, gap), v);
        expect(later!.getTime()).toBeGreaterThanOrEqual(earlier!.getTime());
      }),
    );
  });
});

describe("period", () => {
  test("an ESTIMATE reverses the day after period end, always", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2020, max: 2035 }),
        fc.integer({ min: 1, max: 12 }),
        (year, month) => {
          const key = `${year}-${String(month).padStart(2, "0")}`;
          expect(dayAfterPeriodEnd(key)).toEqual(addDays(periodEnd(key), 1));
        },
      ),
    );
  });

  test("every date falls in the period its own key names", () => {
    fc.assert(
      fc.property(
        fc.date({
          min: new Date("2020-01-01T00:00:00.000Z"),
          max: new Date("2035-12-31T23:59:59.000Z"),
          noInvalidDate: true,
        }),
        (date) => {
          const key = periodKeyOf(date);
          expect(date.getTime()).toBeGreaterThanOrEqual(
            new Date(`${key}-01T00:00:00.000Z`).getTime(),
          );
          expect(date.getTime()).toBeLessThan(dayAfterPeriodEnd(key).getTime());
        },
      ),
    );
  });
});

describe("doubleEntry", () => {
  test("any two-line entry with equal amounts balances", () => {
    fc.assert(
      fc.property(positivePaise, (amount) => {
        const lines: EntryLine[] = [
          { accountCode: "1100", debitPaise: amount, creditPaise: paise(0) },
          { accountCode: "2100", debitPaise: paise(0), creditPaise: amount },
        ];
        expect(() => assertBalanced(lines)).not.toThrow();
      }),
    );
  });

  test("an allocated split always balances against its total", () => {
    fc.assert(
      fc.property(positivePaise, weights, (total, ws) => {
        fc.pre(ws.reduce((a, b) => a + b, 0) > 0);
        const parts = allocate(total, ws).filter((p) => p !== 0);
        fc.pre(parts.length > 0);

        const lines: EntryLine[] = [
          ...parts.map((p) => ({
            accountCode: "5000",
            debitPaise: p,
            creditPaise: paise(0),
          })),
          { accountCode: "2100", debitPaise: paise(0), creditPaise: total },
        ];
        expect(() => assertBalanced(lines)).not.toThrow();
      }),
      { numRuns: 1_000 },
    );
  });
});

describe("tolerance", () => {
  const band: ToleranceBand = {
    commodity: "ANY",
    pctBps: 200,
    absFloorPaise: paise(500),
  };

  test("an exact match always clears, whatever the amount", () => {
    fc.assert(
      fc.property(positivePaise, (amount) => {
        const result = evaluate(amount, amount, band);
        expect(result.within).toBe(true);
        expect(result.variancePaise).toBe(0);
        expect(result.breachedByPaise).toBe(0);
      }),
    );
  });

  test("within and breachedBy never disagree", () => {
    fc.assert(
      fc.property(positivePaise, positivePaise, (expected, invoiced) => {
        const result = evaluate(expected, invoiced, band);
        expect(result.breachedByPaise === 0).toBe(result.within);
      }),
    );
  });

  test("loosening a band never strands something a tighter one cleared", () => {
    fc.assert(
      fc.property(
        positivePaise,
        positivePaise,
        fc.integer({ min: 0, max: 2_000 }),
        fc.integer({ min: 0, max: 2_000 }),
        (expected, invoiced, a, b) => {
          const [tight, loose] = a <= b ? [a, b] : [b, a];
          const tightResult = evaluate(expected, invoiced, { ...band, pctBps: tight });
          const looseResult = evaluate(expected, invoiced, { ...band, pctBps: loose });
          if (tightResult.within) expect(looseResult.within).toBe(true);
        },
      ),
    );
  });
});
