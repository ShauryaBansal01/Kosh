import { describe, expect, test } from "vitest";
import { allocate, applyBps, MAX_PAISE, paise, sumPaise, varianceBps } from "./money";

describe("paise", () => {
  test("rejects fractions", () => {
    expect(() => paise(10.5)).toThrow(/not an integer/);
  });

  test("rejects values past the column bound", () => {
    expect(() => paise(MAX_PAISE + 1)).toThrow(/Int32 column bound/);
    expect(paise(MAX_PAISE)).toBe(MAX_PAISE);
  });
});

describe("sumPaise", () => {
  test("aggregates past the single-value bound without complaint", () => {
    expect(sumPaise([MAX_PAISE, MAX_PAISE])).toBe(2 * MAX_PAISE);
  });
});

describe("allocate", () => {
  test("splits an indivisible amount without losing a paisa", () => {
    const parts = allocate(paise(100), [1, 1, 1]);
    expect(parts).toEqual([34, 33, 33]);
    expect(sumPaise(parts)).toBe(100);
  });

  test("weights the split", () => {
    const parts = allocate(paise(1000), [70, 30]);
    expect(parts).toEqual([700, 300]);
  });

  test("gives leftovers to the largest remainders, ties to the earlier line", () => {
    expect(allocate(paise(10), [1, 1, 1, 1])).toEqual([3, 3, 2, 2]);
  });

  test("preserves the total for negative amounts", () => {
    const parts = allocate(paise(-100), [1, 1, 1]);
    expect(sumPaise(parts)).toBe(-100);
  });

  test("refuses weights that sum to zero", () => {
    expect(() => allocate(paise(100), [0, 0])).toThrow(/sum to zero/);
  });
});

describe("applyBps", () => {
  test("applies a rate exactly", () => {
    expect(applyBps(paise(10_000), 250)).toBe(250);
  });

  test("rounds halves away from zero", () => {
    expect(applyBps(paise(5), 5_000)).toBe(3);
    expect(applyBps(paise(-5), 5_000)).toBe(-3);
  });

  test("stays exact where float arithmetic would not", () => {
    // 8_675_309 * 0.29 in floating point lands on ...9.999999999999
    expect(applyBps(paise(8_675_309), 2_900)).toBe(2_515_840);
  });
});

describe("varianceBps", () => {
  test("reports a signed variance", () => {
    expect(varianceBps(paise(10_000), paise(10_200))).toBe(200);
    expect(varianceBps(paise(10_000), paise(9_800))).toBe(-200);
  });

  test("returns null when the expected amount is zero", () => {
    expect(varianceBps(paise(0), paise(500))).toBeNull();
  });
});
