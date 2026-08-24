import { describe, expect, test } from "vitest";
import { aprBps, beatsHurdle } from "./discount";

describe("aprBps", () => {
  test("prices the classic 2/10 net 30 offer", () => {
    // 2% for paying 20 days early ≈ 37.24% APR, which is 3724 bps.
    expect(aprBps(200, 20)).toBe(3_724);
  });

  test("earns the return on what is actually paid, not on face", () => {
    // Plain d × 365/days would give 3650 bps. The extra comes from d/(1−d).
    expect(aprBps(200, 20)).toBeGreaterThan(3_650);
  });

  test("the same discount is worth less the earlier it is taken", () => {
    expect(aprBps(200, 10)).toBeGreaterThan(aprBps(200, 40));
  });

  test("rejects a discount of 100% or more", () => {
    expect(() => aprBps(10_000, 20)).toThrow(/has no APR/);
    expect(() => aprBps(0, 20)).toThrow(/has no APR/);
  });

  test("rejects paying no sooner", () => {
    expect(() => aprBps(200, 0)).toThrow(/no sooner/);
  });
});

describe("beatsHurdle", () => {
  test("takes an offer above the hurdle", () => {
    expect(beatsHurdle(aprBps(200, 20), 1_200)).toBe(true);
  });

  test("declines an offer below the hurdle", () => {
    expect(beatsHurdle(aprBps(50, 5), 4_000)).toBe(false);
  });

  test("declines a tie — the hurdle must be beaten, not matched", () => {
    expect(beatsHurdle(1_200, 1_200)).toBe(false);
  });
});
