/**
 * Reconciling the bank statement against what the books say was paid.
 *
 * The GR/IR loop proves the invoice agreed with the goods. This proves the money
 * agreed with the invoice — and until it existed, the system could forecast cash,
 * schedule a payment and execute it while never establishing that the money
 * actually left. A payment run is a claim; a bank statement is evidence.
 *
 * Pure. Statement lines and settlements in, matches and breaks out, no I/O — the
 * same shape as the GR/IR matcher, and for the same reason: the thing that
 * decides what agrees must be testable without a database.
 *
 * THREE PASSES, NARROWING.
 *
 *   1. reference — the provider's own ref appears in the narration, amount equal.
 *      Unambiguous, and the only pass that can match on identity rather than
 *      coincidence.
 *   2. amount and date — an unmatched line against an unmatched settlement for
 *      the same rupees inside the tolerance window. This is where a real bank
 *      lands most of them: the narration is mangled but the money is exact.
 *   3. amount alone, still inside a wider window — catches the value date that
 *      slipped over a weekend, and reports the gap rather than hiding it.
 *
 * Each pass consumes what it matches, so a later, weaker rule can never claim a
 * line an earlier, stronger one already owns. A settlement is matched at most
 * once: two bank lines for one payment is a duplicate, which is the finding, not
 * a matching problem to be smoothed away.
 *
 * WHAT IT REFUSES TO GUESS. Amount is never approximate. A line that is close but
 * not equal is an AMOUNT_MISMATCH or a PARTIAL_PAYMENT, never a match with a
 * rounding note — the entire value of this pass is that "reconciled" means the
 * rupees agreed exactly.
 */

import { BPS_SCALE } from "../../domain/money";
import type { BankExceptionType, Severity } from "../../generated/prisma/enums";

/** Money leaving the account is negative on a statement; settlements are positive. */
export type StatementLine = {
  readonly statementRef: string;
  readonly valueDate: Date;
  readonly amountPaise: number;
  readonly narration: string;
};

export type BookSettlement = {
  readonly settlementId: string;
  readonly providerRef: string;
  readonly settledOn: Date;
  readonly paidPaise: number;
};

export type BankMatch = {
  readonly statementRef: string;
  readonly settlementId: string;
  /** Which pass claimed it — reported so a reviewer can see how much is exact. */
  readonly basis: "REFERENCE" | "AMOUNT_AND_DATE" | "AMOUNT_ONLY";
  readonly dayGap: number;
};

export type BankBreak = {
  readonly statementRef: string | null;
  readonly settlementId: string | null;
  readonly type: BankExceptionType;
  readonly severity: Severity;
  readonly reason: string;
  readonly amountPaise: number;
};

export type BankPolicy = {
  /** Days either side of the book date a match may still be claimed. */
  readonly exactWindowDays: number;
  readonly wideWindowDays: number;
  /** A debit below this with no counterpart reads as a bank charge, not a break. */
  readonly feeCeilingPaise: number;
  /**
   * How far apart two amounts may be and still be the same payment. Without it a
   * ₹250 bank charge is "nearest" to whatever settlement happens to be open and
   * gets reported as a ₹49,750 shortfall.
   */
  readonly nearMissBps: number;
  /** Whether the provider reference in the narration may be used at all. */
  readonly useReference: boolean;
  /**
   * When two settlements fit one line equally well, refuse rather than pick. A
   * spreadsheet VLOOKUP takes the first and says nothing, which is the specific
   * way manual reconciliation goes wrong at scale.
   */
  readonly refuseAmbiguous: boolean;
  readonly name: string;
};

export const DEFAULT_BANK_POLICY: BankPolicy = {
  name: "default",
  exactWindowDays: 3,
  wideWindowDays: 7,
  feeCeilingPaise: 50_000,
  nearMissBps: 2_500,
  useReference: true,
  refuseAmbiguous: true,
};

/**
 * The baseline the default is measured against: match only where the rupees are
 * equal, ignoring reference and date entirely. It is what a spreadsheet does, and
 * it is wrong in a specific way — it will happily pair two unrelated payments
 * that happen to be the same amount.
 */
export const AMOUNT_ONLY_POLICY: BankPolicy = {
  name: "amount-only",
  // No reference, no date sense: any line pairs with any settlement of the same
  // rupees, from any year. Deliberately the whole spreadsheet, not a crippled
  // version of this matcher.
  exactWindowDays: 36_500,
  wideWindowDays: 36_500,
  feeCeilingPaise: 0,
  nearMissBps: 2_500,
  useReference: false,
  refuseAmbiguous: false,
};

export type Reconciliation = {
  readonly policy: string;
  readonly matches: readonly BankMatch[];
  readonly breaks: readonly BankBreak[];
  readonly statementCount: number;
  readonly settlementCount: number;
};

const DAY_MS = 86_400_000;

const dayGap = (a: Date, b: Date) => Math.round(Math.abs(a.getTime() - b.getTime()) / DAY_MS);

const severityFor = (paise: number): Severity =>
  Math.abs(paise) >= 5_00_000 ? "HIGH" : Math.abs(paise) >= 50_000 ? "MEDIUM" : "LOW";

const iso = (date: Date) => date.toISOString().slice(0, 10);

export function reconcile(
  lines: readonly StatementLine[],
  settlements: readonly BookSettlement[],
  policy: BankPolicy = DEFAULT_BANK_POLICY,
): Reconciliation {
  const matches: BankMatch[] = [];
  const breaks: BankBreak[] = [];

  const openLines = new Map(lines.map((line) => [line.statementRef, line]));
  const openBooks = new Map(settlements.map((s) => [s.settlementId, s]));

  const claim = (
    line: StatementLine,
    book: BookSettlement,
    basis: BankMatch["basis"],
  ) => {
    matches.push({
      statementRef: line.statementRef,
      settlementId: book.settlementId,
      basis,
      dayGap: dayGap(line.valueDate, book.settledOn),
    });
    openLines.delete(line.statementRef);
    openBooks.delete(book.settlementId);
  };

  // Pass 1 — the provider reference, quoted by the bank in the narration. The
  // only identity-based pass; everything after it is inference from coincidence.
  if (policy.useReference) {
    for (const line of [...openLines.values()]) {
      const book = [...openBooks.values()].find(
        (candidate) =>
          line.narration.includes(candidate.providerRef) &&
          Math.abs(line.amountPaise) === candidate.paidPaise,
      );
      if (book !== undefined) claim(line, book, "REFERENCE");
    }
  }

  // Passes 2 and 3 — same rupees, narrowing confidence on the date. Ordered so
  // the tighter window is exhausted before the looser one is allowed to guess.
  for (const [basis, window] of [
    ["AMOUNT_AND_DATE", policy.exactWindowDays],
    ["AMOUNT_ONLY", policy.wideWindowDays],
  ] as const) {
    for (const line of [...openLines.values()]) {
      const candidates = [...openBooks.values()].filter(
        (book) =>
          Math.abs(line.amountPaise) === book.paidPaise &&
          dayGap(line.valueDate, book.settledOn) <= window,
      );

      // Two settlements of the same amount inside the window is a genuine
      // ambiguity. Picking one is a guess, so the operating policy does not make
      // it: the line stays open and becomes a break a human resolves. The
      // baseline does guess, because that is what the tool it stands in for does.
      if (candidates.length === 0) continue;
      if (candidates.length > 1 && policy.refuseAmbiguous) continue;
      claim(line, candidates[0]!, basis);
    }
  }

  // ── whatever is left is a break, and which side it is on is the finding ──

  for (const line of openLines.values()) {
    const outward = line.amountPaise < 0;
    const size = Math.abs(line.amountPaise);

    // A near-miss against an open settlement is more useful than "unmatched": it
    // names the counterpart and the gap, which is what a human needs to act.
    //
    // This runs BEFORE the fee test, and the order is the fix for a real bug: a
    // ₹499.99 payment against a ₹500 invoice is below the fee ceiling, and with
    // the tests the other way round it was filed as a bank charge and the
    // shortfall vanished. A debit that lines up with an open settlement is about
    // that settlement, whatever its size.
    const near = [...openBooks.values()]
      .filter(
        (book) =>
          dayGap(line.valueDate, book.settledOn) <= policy.wideWindowDays &&
          // Close enough to be the same payment. Beyond this they are two
          // different things that happen to be open at the same time.
          Math.abs(book.paidPaise - size) * BPS_SCALE <=
            Math.max(book.paidPaise, size) * policy.nearMissBps,
      )
      .sort((a, b) => Math.abs(a.paidPaise - size) - Math.abs(b.paidPaise - size))[0];

    if (outward && near === undefined && size <= policy.feeCeilingPaise) {
      breaks.push({
        statementRef: line.statementRef,
        settlementId: null,
        type: "BANK_FEE",
        severity: severityFor(size),
        reason: `Debit of ${size} paise on ${iso(line.valueDate)} with no payment behind it — ${line.narration}`,
        amountPaise: size,
      });
      continue;
    }

    if (near !== undefined && near.paidPaise !== size) {
      const short = near.paidPaise - size;
      breaks.push({
        statementRef: line.statementRef,
        settlementId: near.settlementId,
        type: short > 0 ? "PARTIAL_PAYMENT" : "AMOUNT_MISMATCH",
        severity: severityFor(short),
        reason:
          short > 0
            ? `Bank paid ${size} against ${near.paidPaise} owed on the books — ${short} paise short`
            : `Bank paid ${size} against ${near.paidPaise} on the books — ${-short} paise over`,
        amountPaise: Math.abs(short),
      });
      openBooks.delete(near.settlementId);
      continue;
    }

    breaks.push({
      statementRef: line.statementRef,
      settlementId: null,
      type: outward ? "UNEXPECTED_DEBIT" : "TIMING_DIFFERENCE",
      severity: severityFor(size),
      reason: outward
        ? `Money left the account with nothing in the books to explain it — ${line.narration}`
        : `Credit of ${size} paise on ${iso(line.valueDate)} not reflected in the books — ${line.narration}`,
      amountPaise: size,
    });
  }

  // Books say paid, bank has not shown it. In transit, or it never went.
  for (const book of openBooks.values()) {
    breaks.push({
      statementRef: null,
      settlementId: book.settlementId,
      type: "MISSING_FROM_BANK",
      severity: severityFor(book.paidPaise),
      reason: `Books record ${book.paidPaise} paise paid on ${iso(book.settledOn)} (${book.providerRef}); the statement does not show it`,
      amountPaise: book.paidPaise,
    });
  }

  return {
    policy: policy.name,
    matches,
    breaks,
    statementCount: lines.length,
    settlementCount: settlements.length,
  };
}

/**
 * Two statement lines claiming one payment. Detected across the whole statement
 * rather than during matching, because the second line is only a duplicate in
 * the light of the first — during matching it is simply an unmatched line.
 */
export function findDuplicatePayments(
  lines: readonly StatementLine[],
): readonly BankBreak[] {
  const seen = new Map<string, StatementLine>();
  const duplicates: BankBreak[] = [];

  for (const line of lines) {
    const key = `${line.amountPaise}|${iso(line.valueDate)}`;
    const first = seen.get(key);
    if (first === undefined) {
      seen.set(key, line);
      continue;
    }
    duplicates.push({
      statementRef: line.statementRef,
      settlementId: null,
      type: "DUPLICATE_PAYMENT",
      severity: severityFor(line.amountPaise),
      reason: `Same amount and value date as ${first.statementRef} — paid twice, or reported twice`,
      amountPaise: Math.abs(line.amountPaise),
    });
  }

  return duplicates;
}
