import { describe, expect, test } from "vitest";
import { checkProvenance, numbersIn } from "./provenance";

describe("numbersIn", () => {
  test("pulls Indian-grouped amounts out of prose", () => {
    expect(numbersIn("The balance is ₹6,44,544 across 65 lines")).toEqual([644544, 65]);
  });

  test("handles negatives and decimals", () => {
    expect(numbersIn("down -1,200.50 today")).toEqual([-1200.5]);
  });

  test("finds nothing in a sentence with no numbers", () => {
    expect(numbersIn("The books balance.")).toEqual([]);
  });

  test("a hyphenated range is two numbers, not a negative", () => {
    // The live eval suppressed a correct answer for saying "the 31-60 bucket".
    expect(numbersIn("the 31-60 bucket holds 34 lines")).toEqual([31, 60, 34]);
  });

  test("a date is a year, not three numbers with two negatives", () => {
    expect(numbersIn("as at 2026-09-20")).toEqual([2026, 9, 20]);
  });

  test("a statute reference is not a figure", () => {
    // "43B(h)" suppressed a correct answer about MSME exposure.
    expect(numbersIn("under 43B(h) the deduction lapses")).toEqual([]);
  });

  test("a genuine negative is still read as one", () => {
    expect(numbersIn("the balance is -1,200 today")).toEqual([-1200]);
  });

  test("an amount glued to a currency symbol is still found", () => {
    expect(numbersIn("₹6,44,544 stranded")).toEqual([644544]);
  });
});

describe("checkProvenance", () => {
  const figures = [644544, 6445, 12, 65];

  test("passes when every figure came from the result", () => {
    const verdict = checkProvenance("GR/IR holds 644544 paise across 65 lines.", figures);
    expect(verdict.passed).toBe(true);
    expect(verdict.unsupported).toEqual([]);
  });

  test("REJECTS an invented figure even in a fluent sentence", () => {
    // This is the whole point: the sentence reads perfectly and the number is a
    // lie. Shown to a controller, it would be acted on.
    const verdict = checkProvenance("GR/IR holds 812390 paise across 65 lines.", figures);
    expect(verdict.passed).toBe(false);
    expect(verdict.unsupported).toContain(812390);
  });

  test("rejects a figure derived by the model rather than by the ledger", () => {
    // 644544 / 12 = 53712. Plausible, arithmetically correct, and not ours.
    const verdict = checkProvenance("That averages 53712 per line.", figures);
    expect(verdict.passed).toBe(false);
  });

  test("allows a rounded restatement of a supported figure", () => {
    // ₹6,445 is 644544 paise expressed in rupees — the same fact.
    expect(checkProvenance("GR/IR holds about 6445 rupees.", figures).passed).toBe(true);
  });

  test("allows small ordinals and counts that ordinary prose needs", () => {
    expect(checkProvenance("The top 3 vendors account for most of it.", figures).passed).toBe(
      true,
    );
  });

  test("allows a year", () => {
    expect(checkProvenance("As at September 2026, nothing is overdue.", figures).passed).toBe(
      true,
    );
  });

  test("no monetary amount slips through the small-number allowance", () => {
    // The allowance stops at 100. Nothing that could be an amount is exempt.
    const verdict = checkProvenance("We owe 4500 rupees.", [1, 2, 3]);
    expect(verdict.passed).toBe(false);
    expect(verdict.unsupported).toContain(4500);
  });

  test("a narration with no numbers at all passes", () => {
    expect(checkProvenance("The books balance.", figures).passed).toBe(true);
  });

  test("counts what it checked, so an empty check is visible", () => {
    expect(checkProvenance("Nothing to report.", figures).checked).toBe(0);
    expect(checkProvenance("644544 and 65.", figures).checked).toBe(2);
  });
});
