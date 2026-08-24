import { describe, expect, test } from "vitest";
import { paise } from "./money";
import { evaluate, type ToleranceBand } from "./tolerance";

// 2%, with a ₹5 floor.
const produce: ToleranceBand = {
  commodity: "PRODUCE",
  pctBps: 200,
  absFloorPaise: paise(500),
};

describe("evaluate", () => {
  test("clears a variance inside the percentage band", () => {
    const result = evaluate(paise(100_000), paise(101_500), produce);
    expect(result.within).toBe(true);
    expect(result.varianceBps).toBe(150);
    expect(result.breachedByPaise).toBe(0);
  });

  test("strands a variance outside the band, and says by how much", () => {
    const result = evaluate(paise(100_000), paise(103_000), produce);
    expect(result.within).toBe(false);
    expect(result.varianceBps).toBe(300);
    expect(result.allowancePaise).toBe(2_000);
    expect(result.breachedByPaise).toBe(1_000);
  });

  test("the absolute floor rescues a small line that the percentage would strand", () => {
    // 2% of ₹2 is 4 paise; the ₹5 floor covers a ₹4 difference.
    const result = evaluate(paise(200), paise(600), produce);
    expect(result.varianceBps).toBe(20_000);
    expect(result.within).toBe(true);
  });

  test("is symmetric — under-invoicing strands the same as over-invoicing", () => {
    const over = evaluate(paise(100_000), paise(103_000), produce);
    const under = evaluate(paise(100_000), paise(97_000), produce);
    expect(under.within).toBe(over.within);
    expect(under.breachedByPaise).toBe(over.breachedByPaise);
    expect(under.variancePaise).toBe(-over.variancePaise);
  });

  test("an invoice against a zero expectation has an undefined ratio, not a zero one", () => {
    const result = evaluate(paise(0), paise(50_000), produce);
    expect(result.varianceBps).toBeNull();
    expect(result.within).toBe(false);
  });

  test("a looser band clears what a tight one strands — policy drives behaviour", () => {
    const loose: ToleranceBand = { ...produce, pctBps: 500 };
    expect(evaluate(paise(100_000), paise(103_000), produce).within).toBe(false);
    expect(evaluate(paise(100_000), paise(103_000), loose).within).toBe(true);
  });
});
