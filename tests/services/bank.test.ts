import { describe, expect, test } from "vitest";
import {
  AMOUNT_ONLY_POLICY,
  DEFAULT_BANK_POLICY,
  findDuplicatePayments,
  reconcile,
  type BookSettlement,
  type StatementLine,
} from "../../src/services/bank/match";

const utc = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const line = (over: Partial<StatementLine> = {}): StatementLine => ({
  statementRef: "BNK-000001",
  valueDate: utc("2026-07-10"),
  amountPaise: -50_000,
  narration: "NEFT DR PROV-000001 VENDOR PAYMENT",
  ...over,
});

const book = (over: Partial<BookSettlement> = {}): BookSettlement => ({
  settlementId: "stl0001",
  providerRef: "PROV-000001",
  settledOn: utc("2026-07-10"),
  paidPaise: 50_000,
  ...over,
});

describe("matching the statement to the books", () => {
  test("the provider reference matches on identity, not coincidence", () => {
    const result = reconcile([line()], [book()]);
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0]?.basis).toBe("REFERENCE");
    expect(result.breaks).toHaveLength(0);
  });

  test("money out is negative on the statement and positive in the books", () => {
    // Reconciling across the sign flip is part of the job, not an edge case.
    const result = reconcile([line({ amountPaise: -50_000 })], [book({ paidPaise: 50_000 })]);
    expect(result.matches).toHaveLength(1);
  });

  test("a slipped value date still matches, and the gap is reported", () => {
    const result = reconcile(
      [line({ narration: "NEFT DR VENDOR PAYMENT", valueDate: utc("2026-07-12") })],
      [book()],
    );
    expect(result.matches[0]?.basis).toBe("AMOUNT_AND_DATE");
    expect(result.matches[0]?.dayGap).toBe(2);
  });

  test("a gap past the wide window is not matched at all", () => {
    const result = reconcile(
      [line({ narration: "NEFT DR VENDOR PAYMENT", valueDate: utc("2026-08-30") })],
      [book()],
    );
    expect(result.matches).toHaveLength(0);
    expect(result.breaks).toHaveLength(2); // the line, and the settlement it left open
  });

  test("the amount is never approximate", () => {
    // One paisa out is a break. The whole value of "reconciled" is that it means
    // the rupees agreed exactly.
    const result = reconcile(
      [line({ narration: "NEFT DR VENDOR PAYMENT", amountPaise: -49_999 })],
      [book()],
    );
    expect(result.matches).toHaveLength(0);
    expect(result.breaks[0]?.type).toBe("PARTIAL_PAYMENT");
    expect(result.breaks[0]?.amountPaise).toBe(1);
  });

  test("two settlements fitting one line is refused, not guessed", () => {
    const result = reconcile(
      [line({ narration: "NEFT DR VENDOR PAYMENT" })],
      [
        book({ settlementId: "stl0001", providerRef: "PROV-1" }),
        book({ settlementId: "stl0002", providerRef: "PROV-2" }),
      ],
    );
    expect(result.matches).toHaveLength(0);
  });

  test("the spreadsheet baseline guesses where the default refuses", () => {
    // This is the difference the two policies exist to show. A VLOOKUP takes the
    // first row that fits and says nothing about the one it passed over.
    const lines = [line({ narration: "NEFT DR VENDOR PAYMENT" })];
    const books = [
      book({ settlementId: "stl0001", providerRef: "PROV-1" }),
      book({ settlementId: "stl0002", providerRef: "PROV-2" }),
    ];
    expect(reconcile(lines, books, DEFAULT_BANK_POLICY).matches).toHaveLength(0);
    expect(reconcile(lines, books, AMOUNT_ONLY_POLICY).matches).toHaveLength(1);
  });

  test("a settlement is claimed at most once", () => {
    const result = reconcile([line({ statementRef: "A" }), line({ statementRef: "B" })], [book()]);
    expect(result.matches).toHaveLength(1);
  });
});

describe("breaks, and which side they fall on", () => {
  test("a small debit with nothing behind it is a bank fee", () => {
    const result = reconcile(
      [line({ amountPaise: -2_500, narration: "NEFT CHARGES INCL GST" })],
      [],
    );
    expect(result.breaks[0]?.type).toBe("BANK_FEE");
  });

  test("a large debit with nothing behind it is not", () => {
    // The distinction is the point: a fee is noise, an unexplained ₹5,000 debit
    // is money gone. Same shape, different meaning, and the ceiling separates them.
    const result = reconcile(
      [line({ amountPaise: -5_00_000, narration: "CARD PAYMENT POS TERMINAL" })],
      [],
    );
    expect(result.breaks[0]?.type).toBe("UNEXPECTED_DEBIT");
    expect(result.breaks[0]?.severity).toBe("HIGH");
  });

  test("books say paid and the statement is silent", () => {
    const result = reconcile([], [book()]);
    expect(result.breaks[0]?.type).toBe("MISSING_FROM_BANK");
    expect(result.breaks[0]?.settlementId).toBe("stl0001");
  });

  test("an unexplained credit is a timing difference, not a debit", () => {
    const result = reconcile([line({ amountPaise: 90_000, narration: "NEFT CR REFUND" })], []);
    expect(result.breaks[0]?.type).toBe("TIMING_DIFFERENCE");
  });

  test("every break names a side", () => {
    const result = reconcile([line({ narration: "X" })], [book({ paidPaise: 999 })]);
    for (const brk of result.breaks) {
      expect(brk.statementRef !== null || brk.settlementId !== null).toBe(true);
    }
  });
});

describe("duplicate payments", () => {
  test("the second line is the duplicate, not the first", () => {
    const duplicates = findDuplicatePayments([
      line({ statementRef: "BNK-000001" }),
      line({ statementRef: "BNK-000002" }),
    ]);
    expect(duplicates).toHaveLength(1);
    expect(duplicates[0]?.statementRef).toBe("BNK-000002");
    expect(duplicates[0]?.reason).toContain("BNK-000001");
  });

  test("same amount on a different day is not a duplicate", () => {
    // Vendors do get paid the same amount twice. Only same amount *and* same day
    // is the signature worth flagging.
    expect(
      findDuplicatePayments([line(), line({ statementRef: "B", valueDate: utc("2026-07-20") })]),
    ).toHaveLength(0);
  });
});
