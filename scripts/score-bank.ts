/**
 * Scoring the bank reconciliation against the breaks that were planted.
 *
 * Lives in /scripts for the same reason score.ts does: it reads BankGroundTruth,
 * and the answer key stays outside the code being graded.
 *
 * TWO NUMBERS, AND ONLY ONE OF THEM IS THE HEADLINE.
 *
 * `matchRate` is how much of the statement was reconciled automatically. It is
 * the throughput figure and it is easy to make look good — a matcher that pairs
 * anything with anything scores 100%.
 *
 * `wronglyMatched` is the one that matters: lines paired with a settlement that
 * ground truth says was not theirs.
 *
 * And a planted break is handled two ways, which the first version of this
 * conflated. A break *reported* as an exception needs a human. A break *absorbed*
 * — a slipped value date the matcher reconciled through anyway — is the matcher
 * working. Counting the second as a miss scored the system at 65% recall for
 * succeeding.
 *
 * A false match is worse than an unmatched line: an unmatched line reaches a
 * human, and a false one closes the question with the wrong answer. So the two
 * are reported side by side and the match rate can never be read alone
 * (ARCHITECTURE P6).
 */

import type { Reconciliation } from "../src/services/bank/match";
import type { BankExceptionType } from "../src/generated/prisma/enums";

export type PlantedBreak = {
  readonly statementRef: string | null;
  readonly settlementId: string | null;
  readonly plantedType: BankExceptionType;
};

export type BankScore = {
  readonly policy: string;
  readonly statementCount: number;
  readonly settlementCount: number;
  readonly matched: number;
  readonly matchRate: number;
  /** Matched to a settlement ground truth says belongs to nobody, or to someone else. */
  readonly wronglyMatched: number;
  readonly wronglyMatchedPaise: number;
  readonly breaksRaised: number;
  readonly plantedBreaks: number;
  /** Planted breaks raised as exceptions — these need a human. */
  readonly reported: number;
  /** Planted breaks the matcher reconciled through, which is the right outcome. */
  readonly absorbed: number;
  /** Of the breaks raised, how many name a genuinely planted problem. */
  readonly precision: number | null;
  /** Of the planted breaks, how many were caught at all. */
  readonly recall: number | null;
  readonly byBasis: Readonly<Record<string, number>>;
  readonly missed: readonly PlantedBreak[];
};

export function scoreReconciliation(
  result: Reconciliation,
  planted: readonly PlantedBreak[],
  amountByRef: ReadonlyMap<string, number>,
): BankScore {
  // A line that should never have matched: ground truth planted it as a break.
  const unmatchableRefs = new Set(
    planted.filter((p) => p.statementRef !== null).map((p) => p.statementRef!),
  );
  // A settlement the statement genuinely never carried.
  const absentSettlements = new Set(
    planted
      .filter((p) => p.plantedType === "MISSING_FROM_BANK" && p.settlementId !== null)
      .map((p) => p.settlementId!),
  );

  const wrong = result.matches.filter(
    (m) => unmatchableRefs.has(m.statementRef) || absentSettlements.has(m.settlementId),
  );

  const raisedRefs = new Set(
    result.breaks.filter((b) => b.statementRef !== null).map((b) => b.statementRef!),
  );
  const raisedSettlements = new Set(
    result.breaks.filter((b) => b.settlementId !== null).map((b) => b.settlementId!),
  );

  // A planted break is HANDLED two different ways, and conflating them produced a
  // wrong number on the first run: recall read 65.2% while the matcher was in
  // fact doing exactly the right thing.
  //
  //   reported — an exception was raised. The break needs a human.
  //   absorbed — the matcher saw through it and reconciled anyway. A timing
  //              difference is planted precisely so a good matcher survives a
  //              slipped value date; matching it is success, not a miss.
  //
  // Counting an absorbed break as missed penalises the matcher for working. What
  // must never happen is a break neither reported nor absorbed — silently gone.
  const matchedSettlements = new Set(result.matches.map((m) => m.settlementId));
  const matchedRefs = new Set(result.matches.map((m) => m.statementRef));

  const reported = planted.filter(
    (p) =>
      (p.statementRef !== null && raisedRefs.has(p.statementRef)) ||
      (p.settlementId !== null && raisedSettlements.has(p.settlementId)),
  );

  const absorbed = planted.filter(
    (p) =>
      !reported.includes(p) &&
      p.plantedType === "TIMING_DIFFERENCE" &&
      ((p.settlementId !== null && matchedSettlements.has(p.settlementId)) ||
        (p.statementRef !== null && matchedRefs.has(p.statementRef))),
  );

  const caught = [...reported, ...absorbed];

  const truePositives = result.breaks.filter(
    (b) =>
      (b.statementRef !== null && unmatchableRefs.has(b.statementRef)) ||
      (b.settlementId !== null &&
        planted.some((p) => p.settlementId === b.settlementId)),
  ).length;

  const byBasis: Record<string, number> = {};
  for (const match of result.matches) byBasis[match.basis] = (byBasis[match.basis] ?? 0) + 1;

  return {
    policy: result.policy,
    statementCount: result.statementCount,
    settlementCount: result.settlementCount,
    matched: result.matches.length,
    matchRate: result.statementCount === 0 ? 0 : result.matches.length / result.statementCount,
    wronglyMatched: wrong.length,
    wronglyMatchedPaise: wrong.reduce(
      (sum, m) => sum + Math.abs(amountByRef.get(m.statementRef) ?? 0),
      0,
    ),
    breaksRaised: result.breaks.length,
    plantedBreaks: planted.length,
    reported: reported.length,
    absorbed: absorbed.length,
    precision:
      planted.length === 0 ? null : result.breaks.length === 0 ? 1 : truePositives / result.breaks.length,
    recall: planted.length === 0 ? null : caught.length / planted.length,
    byBasis,
    missed: planted.filter((p) => !caught.includes(p)),
  };
}
