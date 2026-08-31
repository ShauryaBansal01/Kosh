/**
 * A bank statement built from the settlements the books already recorded.
 *
 * Same governing rule as the rest of the generator: **no unlabelled deviation.**
 * Every difference between what the books say was paid and what the statement
 * shows is planted deliberately and written to BankGroundTruth, or it does not
 * exist. A statement with realistic-looking noise nobody labelled would corrupt
 * the match rate exactly as it would corrupt the clearance rate.
 *
 * The breaks planted here are the ones a controller actually meets:
 *
 *   TIMING_DIFFERENCE  the value date slips past the book date — a weekend, a
 *                      cut-off missed. The commonest break by far and the one a
 *                      naive matcher gets wrong most expensively, because it
 *                      looks like a missing payment.
 *   BANK_FEE           a small debit with nothing behind it in the books.
 *   PARTIAL_PAYMENT    the bank moved less than the books believe was paid.
 *   DUPLICATE_PAYMENT  the same amount and date twice.
 *   UNEXPECTED_DEBIT   money left with no settlement to explain it. The one that
 *                      matters most and is easiest to miss in a long statement.
 *   MISSING_FROM_BANK  the books say paid; the statement never shows it.
 *
 * Money out is negative, as a real statement reports it. The books hold
 * `paidPaise` positive, and reconciling across that sign flip is part of the job.
 */

import type { Rng } from "./rng";
import type { BankGroundTruthRow, BankLineRow, SettlementRow } from "./types";

const DAY_MS = 86_400_000;

const isoOf = (ms: number) => new Date(ms).toISOString();
const pad = (n: number, width: number) => String(n).padStart(width, "0");

/** How many of each break to plant. Small, because most of a statement matches. */
const PLANTED = {
  timing: 8,
  fee: 4,
  partial: 3,
  duplicate: 2,
  unexpected: 3,
  missing: 3,
} as const;

const FEE_NARRATIONS = [
  "NEFT CHARGES INCL GST",
  "RTGS PROCESSING FEE",
  "MONTHLY ACCOUNT MAINTENANCE",
  "CHEQUE RETURN CHARGES",
];

const UNEXPECTED_NARRATIONS = [
  "UPI/P2M/UNRECOGNISED MERCHANT",
  "STANDING INSTRUCTION DEBIT",
  "CARD PAYMENT POS TERMINAL",
];

export type StatementResult = {
  readonly bankLines: readonly BankLineRow[];
  readonly bankGroundTruth: readonly BankGroundTruthRow[];
};

export function buildStatement(
  settlements: readonly SettlementRow[],
  rng: Rng,
): StatementResult {
  const bankLines: BankLineRow[] = [];
  const bankGroundTruth: BankGroundTruthRow[] = [];

  let seq = 0;
  const ref = () => `BNK-${pad(++seq, 6)}`;

  const label = (
    plantedType: BankGroundTruthRow["plantedType"],
    over: Partial<BankGroundTruthRow> = {},
  ) => {
    bankGroundTruth.push({
      id: `bgt${pad(bankGroundTruth.length + 1, 4)}`,
      statementRef: null,
      settlementId: null,
      plantedType,
      ...over,
    });
  };

  // Which settlements carry which planted break. Assigned up front so the counts
  // are a property of the plan rather than whatever the shuffle happened to give.
  const order = rng.shuffle([...settlements]);
  let cursor = 0;
  const take = (n: number) => order.slice(cursor, (cursor += n));

  const timing = take(PLANTED.timing);
  const partial = take(PLANTED.partial);
  const duplicate = take(PLANTED.duplicate);
  const missing = take(PLANTED.missing);
  const plain = order.slice(cursor);

  const special = new Set([...timing, ...partial, ...duplicate, ...missing].map((s) => s.id));

  // ── the ordinary majority: exact amount, exact date, reference quoted ──
  for (const settlement of plain) {
    if (special.has(settlement.id)) continue;
    bankLines.push({
      id: `bl${pad(bankLines.length + 1, 4)}`,
      statementRef: ref(),
      valueDate: settlement.settledOn,
      amountPaise: -settlement.paidPaise,
      narration: `NEFT DR ${settlement.providerRef} VENDOR PAYMENT`,
      settlementId: null,
    });
  }

  // ── TIMING_DIFFERENCE: right money, later date, reference dropped by the bank ──
  for (const settlement of timing) {
    const slip = rng.int(1, 5);
    bankLines.push({
      id: `bl${pad(bankLines.length + 1, 4)}`,
      statementRef: ref(),
      valueDate: isoOf(Date.parse(settlement.settledOn) + slip * DAY_MS),
      // No provider ref: this is what makes it a genuine test of the matcher
      // rather than of string search.
      amountPaise: -settlement.paidPaise,
      narration: "NEFT DR VENDOR PAYMENT",
      settlementId: null,
    });
    label("TIMING_DIFFERENCE", { settlementId: settlement.id });
  }

  // ── PARTIAL_PAYMENT: the bank moved less than the books believe ──
  for (const settlement of partial) {
    const short = Math.max(1_000, Math.round(settlement.paidPaise * 0.1));
    const statementRef = ref();
    bankLines.push({
      id: `bl${pad(bankLines.length + 1, 4)}`,
      statementRef,
      valueDate: settlement.settledOn,
      amountPaise: -(settlement.paidPaise - short),
      narration: "NEFT DR PART SETTLEMENT",
      settlementId: null,
    });
    label("PARTIAL_PAYMENT", { statementRef, settlementId: settlement.id });
  }

  // ── DUPLICATE_PAYMENT: the same money twice, same day ──
  for (const settlement of duplicate) {
    for (let i = 0; i < 2; i++) {
      const statementRef = ref();
      bankLines.push({
        id: `bl${pad(bankLines.length + 1, 4)}`,
        statementRef,
        valueDate: settlement.settledOn,
        amountPaise: -settlement.paidPaise,
        narration: `NEFT DR ${settlement.providerRef} VENDOR PAYMENT`,
        settlementId: null,
      });
      // Only the second line is the duplicate; the first is a legitimate payment.
      if (i === 1) label("DUPLICATE_PAYMENT", { statementRef, settlementId: settlement.id });
    }
  }

  // ── MISSING_FROM_BANK: books say paid, statement is silent ──
  for (const settlement of missing) {
    label("MISSING_FROM_BANK", { settlementId: settlement.id });
  }

  // ── BANK_FEE and UNEXPECTED_DEBIT: lines with nothing behind them ──
  const anchor = settlements[0]?.settledOn ?? isoOf(Date.parse("2026-07-01"));

  for (let i = 0; i < PLANTED.fee; i++) {
    const statementRef = ref();
    bankLines.push({
      id: `bl${pad(bankLines.length + 1, 4)}`,
      statementRef,
      valueDate: isoOf(Date.parse(anchor) + rng.int(0, 40) * DAY_MS),
      amountPaise: -rng.int(1_500, 45_000),
      narration: rng.pick([...FEE_NARRATIONS]),
      settlementId: null,
    });
    label("BANK_FEE", { statementRef });
  }

  for (let i = 0; i < PLANTED.unexpected; i++) {
    const statementRef = ref();
    bankLines.push({
      id: `bl${pad(bankLines.length + 1, 4)}`,
      statementRef,
      valueDate: isoOf(Date.parse(anchor) + rng.int(0, 40) * DAY_MS),
      // Comfortably above the fee ceiling, or it would read as a charge.
      amountPaise: -rng.int(2_00_000, 9_00_000),
      narration: rng.pick([...UNEXPECTED_NARRATIONS]),
      settlementId: null,
    });
    label("UNEXPECTED_DEBIT", { statementRef });
  }

  // A statement arrives in date order. Sorting last means the planted lines are
  // not clustered at the end, where any matcher would find them trivially.
  const sorted = [...bankLines].sort(
    (a, b) => Date.parse(a.valueDate) - Date.parse(b.valueDate),
  );

  return { bankLines: sorted, bankGroundTruth };
}
