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
  /** Cleared, but the batch says it was not clean. */
  readonly falseClearCount: number;
  readonly falseClearPaise: number;
  /** Stranded, but nothing was wrong with it. */
  readonly falseStrandCount: number;
  readonly trueClearCount: number;
  readonly trueStrandCount: number;
  readonly precision: number;
  readonly recall: number;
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

  for (const outcome of evaluation.outcomes) {
    const label = labelByInvoice.get(outcome.invoiceId);
    if (label === undefined) continue;

    const cleared = outcome.status === "CLEARED";
    if (cleared) clearedCount++;
    else if (outcome.status === "QUARANTINED") quarantinedCount++;
    else strandedCount++;

    if (cleared && label.isClean) trueClearCount++;
    if (cleared && !label.isClean) {
      falseClearCount++;
      falseClearPaise += label.exposurePaise;
    }
    if (!cleared && !label.isClean) trueStrandCount++;
    if (!cleared && label.isClean) falseStrandCount++;
  }

  const flagged = strandedCount + quarantinedCount;

  return {
    policy: evaluation.policy,
    invoiceCount: evaluation.outcomes.length,
    clearedCount,
    strandedCount,
    quarantinedCount,
    clearanceRate: clearedCount / evaluation.outcomes.length,
    falseClearCount,
    falseClearPaise,
    falseStrandCount,
    trueClearCount,
    trueStrandCount,
    // Of what it flagged, how much was really wrong; of what was really wrong,
    // how much it flagged.
    precision: flagged === 0 ? 1 : trueStrandCount / flagged,
    recall:
      trueStrandCount + falseClearCount === 0
        ? 1
        : trueStrandCount / (trueStrandCount + falseClearCount),
  };
}
