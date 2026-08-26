/**
 * The baseline comparison, for display only.
 *
 * This is the one place in `/src` that reads GroundTruth, and it does so
 * deliberately. P6 says no metric is reported without its baseline, and a
 * clearance rate cannot be ranked without knowing what each policy got wrong —
 * "wrongly cleared" is only knowable against labels.
 *
 * The wall in tests/invariants/ground-truth-wall.test.ts guards /src/services
 * and /src/ai, not /src/app, because the danger it exists to prevent is a
 * *decision* informed by the answer key. Nothing here decides anything: it
 * loads, scores, and renders. No value returned by this module reaches the
 * matcher, the verifier, the applier or the ledger.
 *
 * The honest consequence, stated on the page itself: this table could not be
 * produced in production, because production has no labels.
 */

import { db } from "@/db";
import {
  APPROVE_ALL_POLICY,
  DEFAULT_POLICY,
  EXACT_ONLY_POLICY,
  LOOSE_POLICY,
} from "@/services/grir/policy";
import { evaluateBatch, loadBatch } from "@/services/grir/run";
import { scoreEvaluation, type PlantedLabel, type PolicyScore } from "../../scripts/score";

async function plantedLabels(): Promise<PlantedLabel[]> {
  const rows = await db.groundTruth.findMany();
  return rows.map((record) => {
    const parsed = JSON.parse(record.plantedDiscrepancies) as {
      isClean: boolean;
      discrepancies: { expectedPaise: number | null; invoicedPaise: number | null }[];
    };
    return {
      invoiceId: record.invoiceId,
      isClean: parsed.isClean,
      exposurePaise: parsed.discrepancies.reduce(
        (sum, d) => sum + Math.abs((d.invoicedPaise ?? 0) - (d.expectedPaise ?? 0)),
        0,
      ),
    };
  });
}

/** The operating policy first — the rest are what it is being judged against. */
export async function policyScores(): Promise<PolicyScore[]> {
  const [batch, labels] = await Promise.all([loadBatch(db), plantedLabels()]);
  return [DEFAULT_POLICY, EXACT_ONLY_POLICY, APPROVE_ALL_POLICY, LOOSE_POLICY].map((policy) =>
    scoreEvaluation(evaluateBatch(batch, policy), labels),
  );
}
