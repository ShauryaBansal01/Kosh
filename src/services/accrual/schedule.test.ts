import { describe, expect, test } from "vitest";
import { amortisationSchedule, contractDays, slicesDue, type PrepaidContract } from "./schedule";
import { computeSweep } from "./sweep";
import { sumPaise } from "../../domain/money";

const utc = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const contract = (over: Partial<PrepaidContract> = {}): PrepaidContract => ({
  id: "pre001",
  description: "Godown insurance",
  vendorId: null,
  expenseCode: "6000",
  totalPaise: 4_80_000_00,
  startDate: utc("2026-06-01"),
  endDate: utc("2026-06-30"),
  ...over,
});

describe("contractDays", () => {
  test("counts both ends — 1 to 30 June is 30 days", () => {
    expect(contractDays(contract())).toBe(30);
  });

  test("a single-day contract is one day, not zero", () => {
    expect(contractDays(contract({ endDate: utc("2026-06-01") }))).toBe(1);
  });

  test("refuses a contract that ends before it starts", () => {
    expect(() => contractDays(contract({ endDate: utc("2026-05-01") }))).toThrow(
      /ends before it starts/,
    );
  });
});

describe("amortisationSchedule", () => {
  test("the slices re-sum to the total exactly", () => {
    expect(sumPaise(amortisationSchedule(contract()).map((s) => s.amountPaise))).toBe(
      4_80_000_00,
    );
  });

  test("nothing is left stranded when the total does not divide evenly", () => {
    // 100001 paise over 30 days is 3333.36... a day. A naive daily rate leaves a
    // stub in account 1200 that never clears.
    const parts = amortisationSchedule(contract({ totalPaise: 100_001 }));
    expect(sumPaise(parts.map((s) => s.amountPaise))).toBe(100_001);
    expect(parts).toHaveLength(30);
  });

  test("slices differ by at most one paisa", () => {
    const amounts = amortisationSchedule(contract({ totalPaise: 100_001 })).map(
      (s) => s.amountPaise,
    );
    expect(Math.max(...amounts) - Math.min(...amounts)).toBeLessThanOrEqual(1);
  });

  test("one slice per day, in date order", () => {
    const parts = amortisationSchedule(contract());
    expect(parts[0]?.day).toEqual(utc("2026-06-01"));
    expect(parts[29]?.day).toEqual(utc("2026-06-30"));
  });

  test("a 365-day contract still re-sums exactly", () => {
    const annual = contract({ endDate: utc("2027-05-31"), totalPaise: 1_44_000_07 });
    const parts = amortisationSchedule(annual);
    expect(parts).toHaveLength(365);
    expect(sumPaise(parts.map((s) => s.amountPaise))).toBe(1_44_000_07);
  });
});

describe("slicesDue", () => {
  test("from a standing start, everything up to today", () => {
    expect(slicesDue(contract(), null, utc("2026-06-03"))).toHaveLength(3);
  });

  test("nothing before the contract begins", () => {
    expect(slicesDue(contract(), null, utc("2026-05-31"))).toHaveLength(0);
  });

  test("three skipped days yield three slices, not one lump", () => {
    const due = slicesDue(contract(), utc("2026-06-10"), utc("2026-06-13"));
    expect(due.map((s) => s.day)).toEqual([
      utc("2026-06-11"),
      utc("2026-06-12"),
      utc("2026-06-13"),
    ]);
  });

  test("catching up bills exactly what running daily would have", () => {
    const caughtUp = slicesDue(contract(), utc("2026-06-10"), utc("2026-06-13"));

    const dayByDay = [11, 12, 13].flatMap((day) =>
      slicesDue(
        contract(),
        utc(`2026-06-${String(day - 1).padStart(2, "0")}`),
        utc(`2026-06-${String(day).padStart(2, "0")}`),
      ),
    );

    expect(caughtUp).toEqual(dayByDay);
  });

  test("nothing is due twice once the watermark has passed it", () => {
    expect(slicesDue(contract(), utc("2026-06-30"), utc("2026-07-15"))).toHaveLength(0);
  });
});

describe("computeSweep", () => {
  test("accrues only the shortfall", () => {
    const sweep = computeSweep([
      { poLineId: "a", vendorId: "v1", expectedPaise: 10_000, invoicedPaise: 4_000 },
    ]);
    expect(sweep.totalPaise).toBe(6_000);
    expect(sweep.lines[0]?.accruePaise).toBe(6_000);
  });

  test("ignores a line that was over-invoiced rather than netting it off", () => {
    // Netting an over-charge against another vendor's unbilled receipt would
    // understate what is genuinely owed.
    const sweep = computeSweep([
      { poLineId: "a", vendorId: "v1", expectedPaise: 10_000, invoicedPaise: 4_000 },
      { poLineId: "b", vendorId: "v2", expectedPaise: 5_000, invoicedPaise: 9_000 },
    ]);
    expect(sweep.lines).toHaveLength(1);
    expect(sweep.totalPaise).toBe(6_000);
  });

  test("a fully invoiced line accrues nothing", () => {
    expect(
      computeSweep([{ poLineId: "a", vendorId: "v1", expectedPaise: 500, invoicedPaise: 500 }])
        .totalPaise,
    ).toBe(0);
  });

  test("is deterministic in line order", () => {
    const input = [
      { poLineId: "z", vendorId: "v1", expectedPaise: 10, invoicedPaise: 0 },
      { poLineId: "a", vendorId: "v2", expectedPaise: 20, invoicedPaise: 0 },
    ];
    expect(computeSweep(input).lines.map((l) => l.poLineId)).toEqual(["a", "z"]);
  });
});
