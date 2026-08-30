/**
 * Scoring a policy's verdict against what was actually planted.
 *
 * A bare clearance rate cannot rank these policies. Approve-everything clears
 * 100% by construction and would top any table sorted on that column alone —
 * which is why P6 says no metric is reported without its baseline, and why every
 * row here carries what the clearance cost.
 *
 * Two errors, and they are not symmetric:
 *   false clear   — passed something that was wrong. Money out of the door.
 *   false strand  — queued something that was fine. A person's afternoon.
 *
 * This module reads GroundTruth, so it lives in /scripts rather than /src.
 * The wall in tests/invariants/ground-truth-wall.test.ts fails the build if
 * anything under /src/services or /src/ai so much as names it — and it caught
 * this file sitting in the services tree, which is exactly what the wall is for.
 */

import type { Evaluation } from "../src/services/grir/run";

export type PlantedLabel = {
  readonly invoiceId: string;
  readonly isClean: boolean;
  readonly exposurePaise: number;
};

export type PolicyScore = {
  readonly policy: string;
  readonly invoiceCount: number;
  readonly clearedCount: number;
  readonly strandedCount: number;
  readonly quarantinedCount: number;
  readonly clearanceRate: number;
  /**
   * How many of `invoiceCount` carry a label. Equal to it on generated data and
   * zero on real data, which is the case this field exists for: every field
   * below is scored against the answer key, so all of them are meaningless when
   * this is 0. Callers must read this before printing any of them.
   */
  readonly labelledCount: number;
  /** Cleared, but the batch says it was not clean. */
  readonly falseClearCount: number;
  readonly falseClearPaise: number;
  /** Stranded, but nothing was wrong with it. */
  readonly falseStrandCount: number;
  readonly trueClearCount: number;
  readonly trueStrandCount: number;
  /** null when nothing is labelled — there is no answer key to be right against. */
  readonly precision: number | null;
  readonly recall: number | null;
};

export function scoreEvaluation(
  evaluation: Evaluation,
  labels: readonly PlantedLabel[],
): PolicyScore {
  const labelByInvoice = new Map(labels.map((label) => [label.invoiceId, label]));

  let clearedCount = 0;
  let strandedCount = 0;
  let quarantinedCount = 0;
  let falseClearCount = 0;
  let falseClearPaise = 0;
  let falseStrandCount = 0;
  let trueClearCount = 0;
  let trueStrandCount = 0;
  let labelledCount = 0;
  /**
   * Flagged *among the labelled*. Precision cannot use `strandedCount` any more:
   * that now counts unlabelled invoices too, and scoring those against an answer
   * key they are not in would understate every policy.
   */
  let labelledFlagged = 0;

  for (const outcome of evaluation.outcomes) {
    const cleared = outcome.status === "CLEARED";

    // What the policy DID. Knowable without an answer key, so counted for every
    // invoice. This used to sit below the label check, which meant an unlabelled
    // batch reported 0% clearance — a filtered numerator over an unfiltered
    // denominator — while the matcher had in fact cleared more than half of it.
    if (cleared) clearedCount++;
    else if (outcome.status === "QUARANTINED") quarantinedCount++;
    else strandedCount++;

    // Whether it was RIGHT. Needs the answer key, so it stops here without one.
    const label = labelByInvoice.get(outcome.invoiceId);
    if (label === undefined) continue;
    labelledCount++;
    if (!cleared) labelledFlagged++;

    if (cleared && label.isClean) trueClearCount++;
    if (cleared && !label.isClean) {
      falseClearCount++;
      falseClearPaise += label.exposurePaise;
    }
    if (!cleared && !label.isClean) trueStrandCount++;
    if (!cleared && label.isClean) falseStrandCount++;
  }

  return {
    policy: evaluation.policy,
    invoiceCount: evaluation.outcomes.length,
    clearedCount,
    strandedCount,
    quarantinedCount,
    clearanceRate:
      evaluation.outcomes.length === 0 ? 0 : clearedCount / evaluation.outcomes.length,
    labelledCount,
    falseClearCount,
    falseClearPaise,
    falseStrandCount,
    trueClearCount,
    trueStrandCount,
    // Of what it flagged, how much was really wrong; of what was really wrong,
    // how much it flagged. Both are null with no labels rather than the 1 they
    // used to fall back to: an empty confusion matrix is not a perfect one, and
    // "100%" is the single most misleading thing this could print on real data.
    precision:
      labelledCount === 0 ? null : labelledFlagged === 0 ? 1 : trueStrandCount / labelledFlagged,
    recall:
      labelledCount === 0
        ? null
        : trueStrandCount + falseClearCount === 0
          ? 1
          : trueStrandCount / (trueStrandCount + falseClearCount),
  };
}
