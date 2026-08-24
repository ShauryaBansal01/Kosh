/**
 * Gate 5 scoring. Reads GroundTruth, so it lives in /scripts, outside the wall.
 *
 * Multi-label throughout: an invoice can carry two planted discrepancies and
 * triage can raise two exceptions, so scoring compares sets per invoice rather
 * than pretending each invoice has one answer.
 *
 * The rules baseline is computed by the identical function on the identical
 * data, so the AI figure is never reported alone (ARCHITECTURE P6).
 */

import type { ExceptionType } from "../src/generated/prisma/enums";
import type { TriageOutcome } from "../src/services/triage/run";

export type PlantedTypes = ReadonlyMap<string, readonly ExceptionType[]>;

export type TypeScore = {
  readonly type: ExceptionType;
  readonly planted: number;
  readonly proposed: number;
  readonly truePositives: number;
  readonly falsePositives: number;
  readonly falseNegatives: number;
  readonly precision: number;
  readonly recall: number;
};

export type CalibrationBucket = {
  readonly label: string;
  readonly count: number;
  readonly correct: number;
  readonly accuracy: number;
  readonly meanConfidence: number;
};

export type Misclassification = {
  readonly invoiceId: string;
  readonly exceptionRef: string;
  readonly planted: readonly ExceptionType[];
  readonly proposed: ExceptionType | null;
  readonly confidence: number | null;
  readonly rationale: string;
  readonly verdict: string;
};

export type TriageScore = {
  readonly label: string;
  readonly exceptionsScored: number;
  readonly invoicesScored: number;
  /** Invoices where the proposed type set exactly equals the planted set. */
  readonly exactSetMatches: number;
  readonly exactSetRate: number;
  readonly perType: readonly TypeScore[];
  readonly macroPrecision: number;
  readonly macroRecall: number;
  readonly autoApplied: number;
  readonly autoApplyRate: number;
  readonly verifierRejected: number;
  readonly agentErrors: number;
  readonly calibration: readonly CalibrationBucket[];
  readonly misclassifications: readonly Misclassification[];
};

const BUCKETS: readonly { label: string; lo: number; hi: number }[] = [
  { label: "0.00–0.60", lo: 0, hi: 0.6 },
  { label: "0.60–0.70", lo: 0.6, hi: 0.7 },
  { label: "0.70–0.80", lo: 0.7, hi: 0.8 },
  { label: "0.80–0.90", lo: 0.8, hi: 0.9 },
  { label: "0.90–0.95", lo: 0.9, hi: 0.95 },
  { label: "0.95–1.00", lo: 0.95, hi: 1.0001 },
];

const ratio = (numerator: number, denominator: number) =>
  denominator === 0 ? 1 : numerator / denominator;

/**
 * `proposedFor` lets the same function score the AI run and the rules baseline:
 * pass the model's type, or the rule engine's, and everything else is identical.
 */
export function scoreTriage(
  label: string,
  outcomes: readonly TriageOutcome[],
  planted: PlantedTypes,
  proposedFor: (outcome: TriageOutcome) => ExceptionType | null,
): TriageScore {
  const byInvoice = new Map<string, { proposed: Set<ExceptionType>; planted: Set<ExceptionType> }>();

  for (const outcome of outcomes) {
    const entry = byInvoice.get(outcome.invoiceId) ?? {
      proposed: new Set<ExceptionType>(),
      planted: new Set(planted.get(outcome.invoiceId) ?? []),
    };
    const type = proposedFor(outcome);
    if (type !== null) entry.proposed.add(type);
    byInvoice.set(outcome.invoiceId, entry);
  }

  const counts = new Map<ExceptionType, { tp: number; fp: number; fn: number; planted: number }>();
  const bump = (type: ExceptionType, key: "tp" | "fp" | "fn" | "planted") => {
    const entry = counts.get(type) ?? { tp: 0, fp: 0, fn: 0, planted: 0 };
    entry[key]++;
    counts.set(type, entry);
  };

  let exactSetMatches = 0;

  for (const entry of byInvoice.values()) {
    for (const type of entry.planted) {
      bump(type, "planted");
      if (entry.proposed.has(type)) bump(type, "tp");
      else bump(type, "fn");
    }
    for (const type of entry.proposed) {
      if (!entry.planted.has(type)) bump(type, "fp");
    }

    const same =
      entry.planted.size === entry.proposed.size &&
      [...entry.planted].every((type) => entry.proposed.has(type));
    if (same) exactSetMatches++;
  }

  const perType: TypeScore[] = [...counts.entries()]
    .map(([type, entry]) => ({
      type,
      planted: entry.planted,
      proposed: entry.tp + entry.fp,
      truePositives: entry.tp,
      falsePositives: entry.fp,
      falseNegatives: entry.fn,
      precision: ratio(entry.tp, entry.tp + entry.fp),
      recall: ratio(entry.tp, entry.tp + entry.fn),
    }))
    .sort((a, b) => b.planted - a.planted || a.type.localeCompare(b.type));

  // Calibration only means anything for the model — the rule engine has no
  // confidence to be calibrated about.
  const calibration = BUCKETS.map((bucket) => {
    const inBucket = outcomes.filter(
      (outcome) =>
        outcome.proposal !== null &&
        outcome.proposal.confidence >= bucket.lo &&
        outcome.proposal.confidence < bucket.hi,
    );
    const correct = inBucket.filter((outcome) =>
      (planted.get(outcome.invoiceId) ?? []).includes(outcome.proposal!.type),
    ).length;

    return {
      label: bucket.label,
      count: inBucket.length,
      correct,
      accuracy: ratio(correct, inBucket.length),
      meanConfidence:
        inBucket.length === 0
          ? 0
          : inBucket.reduce((sum, o) => sum + (o.proposal?.confidence ?? 0), 0) / inBucket.length,
    };
  }).filter((bucket) => bucket.count > 0);

  const misclassifications: Misclassification[] = outcomes
    .filter((outcome) => {
      const type = proposedFor(outcome);
      const truth = planted.get(outcome.invoiceId) ?? [];
      return type === null || !truth.includes(type);
    })
    .map((outcome) => ({
      invoiceId: outcome.invoiceId,
      exceptionRef: outcome.exceptionRef,
      planted: planted.get(outcome.invoiceId) ?? [],
      proposed: proposedFor(outcome),
      confidence: outcome.proposal?.confidence ?? null,
      rationale: outcome.proposal?.rationale ?? "",
      verdict:
        outcome.error !== null
          ? `error: ${outcome.error}`
          : (outcome.verdict?.result ?? "n/a") +
            (outcome.verdict?.detail.length ? ` — ${outcome.verdict.detail.join("; ")}` : ""),
    }));

  const autoApplied = outcomes.filter((outcome) => outcome.resolution === "AUTO").length;

  return {
    label,
    exceptionsScored: outcomes.length,
    invoicesScored: byInvoice.size,
    exactSetMatches,
    exactSetRate: ratio(exactSetMatches, byInvoice.size),
    perType,
    macroPrecision:
      perType.length === 0 ? 1 : perType.reduce((s, t) => s + t.precision, 0) / perType.length,
    macroRecall:
      perType.length === 0 ? 1 : perType.reduce((s, t) => s + t.recall, 0) / perType.length,
    autoApplied,
    autoApplyRate: ratio(autoApplied, outcomes.length),
    verifierRejected: outcomes.filter((o) => o.verdict?.result === "REJECT").length,
    agentErrors: outcomes.filter((o) => o.error !== null).length,
    calibration,
    misclassifications,
  };
}
