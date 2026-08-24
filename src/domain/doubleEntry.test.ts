import { describe, expect, test } from "vitest";
import { assertBalanced, type EntryLine } from "./doubleEntry";
import { paise } from "./money";

const debit = (accountCode: string, amount: number): EntryLine => ({
  accountCode,
  debitPaise: paise(amount),
  creditPaise: paise(0),
});

const credit = (accountCode: string, amount: number): EntryLine => ({
  accountCode,
  debitPaise: paise(0),
  creditPaise: paise(amount),
});

describe("assertBalanced", () => {
  test("accepts a GRN accrual", () => {
    expect(() => assertBalanced([debit("1100", 50_000), credit("2100", 50_000)])).not.toThrow();
  });

  test("accepts a split across several lines", () => {
    expect(() =>
      assertBalanced([
        debit("5000", 40_000),
        debit("5100", 10_000),
        credit("2100", 50_000),
      ]),
    ).not.toThrow();
  });

  test("rejects an out-of-balance entry and says by how much", () => {
    expect(() => assertBalanced([debit("1100", 50_000), credit("2100", 49_900)])).toThrow(
      /out by 100/,
    );
  });

  test("rejects an empty entry", () => {
    expect(() => assertBalanced([])).toThrow(/at least one line/);
  });

  test("rejects a line that is both a debit and a credit", () => {
    expect(() =>
      assertBalanced([
        { accountCode: "2100", debitPaise: paise(10), creditPaise: paise(10) },
        credit("1100", 0 + 10),
      ]),
    ).toThrow(/both a debit and a credit/);
  });

  test("rejects a line that moves nothing", () => {
    expect(() =>
      assertBalanced([debit("1100", 100), credit("2100", 100), credit("5000", 0)]),
    ).toThrow(/moves nothing/);
  });

  test("rejects a negative amount rather than netting it", () => {
    expect(() =>
      assertBalanced([
        { accountCode: "1100", debitPaise: paise(-100), creditPaise: paise(0) },
        credit("2100", 100),
      ]),
    ).toThrow(/negative amount/);
  });
});
