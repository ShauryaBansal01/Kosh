import { describe, expect, test } from "vitest";
import { scoreEvaluation, type PlantedLabel } from "../../scripts/score";
import type { Evaluation } from "../../src/services/grir/run";

/**
 * What this guards is a lie the report used to tell.
 *
 * Every accuracy figure in this project is scored against GroundTruth, which
 * exists only because the batch is generated. Real data — the first thing an
 * evaluator will try — has no labels at all. The scorer skipped unlabelled
 * invoices before counting anything, so a 200-invoice import produced
 * "0.0% cleared, 0 wrongly cleared, ₹0 at risk, 100% precision, 100% recall":
 * a filtered numerator over an unfiltered denominator, and an empty confusion
 * matrix reported as a perfect one.
 *
 * It did not crash, which is what made it dangerous. Silence would have been
 * honest. So: what the policy DID must be counted for every invoice, and
 * whether it was RIGHT must be null without an answer key to check against.
 */

const outcome = (invoiceId: string, status: "CLEARED" | "STRANDED") =>
  ({ invoiceId, status, residuals: [], match: null, exceptions: [], exposurePaise: 0 }) as never;

const evaluation: Evaluation = {
  policy: "default",
  outcomes: [
    outcome("inv1", "CLEARED"),
    outcome("inv2", "CLEARED"),
    outcome("inv3", "STRANDED"),
    outcome("inv4", "STRANDED"),
  ],
};

const labels: PlantedLabel[] = [
  { invoiceId: "inv1", isClean: true, exposurePaise: 0 },
  { invoiceId: "inv2", isClean: false, exposurePaise: 5_000 },
  { invoiceId: "inv3", isClean: false, exposurePaise: 3_000 },
  { invoiceId: "inv4", isClean: true, exposurePaise: 0 },
];

describe("scoring a batch with no ground truth", () => {
  test("clearance is what the matcher did, so it is reported without labels", () => {
    const score = scoreEvaluation(evaluation, []);
    expect(score.clearedCount).toBe(2);
    expect(score.clearanceRate).toBe(0.5);
    expect(score.invoiceCount).toBe(4);
  });

  test("accuracy is null, never the 100% an empty confusion matrix produces", () => {
    const score = scoreEvaluation(evaluation, []);
    expect(score.labelledCount).toBe(0);
    expect(score.precision).toBeNull();
    expect(score.recall).toBeNull();
  });

  test("coverage is reported, so a caller can tell unscored from clean", () => {
    expect(scoreEvaluation(evaluation, []).labelledCount).toBe(0);
    expect(scoreEvaluation(evaluation, labels).labelledCount).toBe(4);
    expect(scoreEvaluation(evaluation, labels.slice(0, 2)).labelledCount).toBe(2);
  });

  test("a fully labelled batch scores exactly as it always did", () => {
    const score = scoreEvaluation(evaluation, labels);
    expect(score.clearanceRate).toBe(0.5);
    expect(score.falseClearCount).toBe(1); // inv2 cleared but dirty
    expect(score.falseClearPaise).toBe(5_000);
    expect(score.falseStrandCount).toBe(1); // inv4 stranded but clean
    expect(score.precision).toBe(0.5); // of 2 flagged, 1 truly dirty
    expect(score.recall).toBe(0.5); // of 2 dirty, 1 caught
  });

  test("partial labelling scores the labelled half without distorting clearance", () => {
    // Clearance counts all four; precision counts only the two with an answer.
    const score = scoreEvaluation(evaluation, labels.slice(0, 2));
    expect(score.clearanceRate).toBe(0.5);
    expect(score.labelledCount).toBe(2);
    expect(score.precision).toBe(1); // nothing labelled was flagged
  });
});
