import { describe, expect, test } from "vitest";
import { paise } from "./money";
import { applicable, assertWithinFace, remainingFace } from "./netting";

describe("remainingFace", () => {
  test("reports what is left of an advance", () => {
    expect(remainingFace(paise(100_000), paise(30_000))).toBe(70_000);
  });

  test("refuses an over-drawn advance rather than reporting a negative balance", () => {
    expect(() => remainingFace(paise(100_000), paise(100_001))).toThrow(/over-drawn/);
  });
});

describe("applicable", () => {
  test("a large advance is capped by the payable — no cash moves", () => {
    expect(applicable(paise(100_000), paise(40_000))).toBe(40_000);
  });

  test("a small advance is capped by itself — the rest is paid in cash", () => {
    expect(applicable(paise(25_000), paise(40_000))).toBe(25_000);
  });
});

describe("assertWithinFace", () => {
  test("accepts an application that fits", () => {
    expect(() =>
      assertWithinFace(paise(100_000), [paise(30_000), paise(20_000)], paise(50_000)),
    ).not.toThrow();
  });

  test("rejects the application that would breach the face value", () => {
    expect(() =>
      assertWithinFace(paise(100_000), [paise(30_000), paise(20_000)], paise(50_001)),
    ).toThrow(/over by 1/);
  });

  test("rejects an application that moves nothing", () => {
    expect(() => assertWithinFace(paise(100_000), [], paise(0))).toThrow(/moves nothing/);
  });
});
