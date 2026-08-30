/**
 * Runs the GR/IR loop over the batch and prints Gate 4's comparison.
 *
 * Posts events and persists the register under the operating policy, then scores
 * every policy against the same loaded batch — one database, four verdicts.
 */

import { db } from "../src/db";
import { grIrAging } from "../src/services/grir/aging";
import {
  APPROVE_ALL_POLICY,
  DEFAULT_POLICY,
  EXACT_ONLY_POLICY,
  LOOSE_POLICY,
} from "../src/services/grir/policy";
import { evaluateBatch, loadBatch, persistEvaluation, postBatchEvents } from "../src/services/grir/run";
import { scoreEvaluation, type PlantedLabel } from "./score";
import { trialBalance } from "../src/ledger/trialBalance";
import { openBooks } from "../src/services/cash/opening";

const AS_OF = new Date("2026-09-01T00:00:00.000Z");
/** Before the earliest order in the batch, so cash exists from the first day. */
const OPENING_DATE = new Date("2026-06-01T00:00:00.000Z");

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
// null means unlabelled, not zero. Printing a number there would be a claim
// about accuracy made with no answer key to check it against.
const pct = (ratio: number | null) => (ratio === null ? "—" : `${(ratio * 100).toFixed(1)}%`);

async function plantedLabels(): Promise<PlantedLabel[]> {
  const rows = await db.groundTruth.findMany();

  return rows.map((row) => {
    const parsed = JSON.parse(row.plantedDiscrepancies) as {
      isClean: boolean;
      discrepancies: { expectedPaise: number | null; invoicedPaise: number | null }[];
    };

    return {
      invoiceId: row.invoiceId,
      isClean: parsed.isClean,
      exposurePaise: parsed.discrepancies.reduce(
        (sum, d) => sum + Math.abs((d.invoicedPaise ?? 0) - (d.expectedPaise ?? 0)),
        0,
      ),
    };
  });
}

async function main(): Promise<void> {
  const started = Date.now();

  const batch = await loadBatch(db);
  // Cash on hand before the batch opens. Without it the bank runs negative from
  // the first payment and every cash figure downstream is meaningless.
  await openBooks(db, OPENING_DATE);
  const quarantined = await postBatchEvents(db, batch);
  const postedIn = Date.now() - started;

  const operating = evaluateBatch(batch, DEFAULT_POLICY);
  await persistEvaluation(db, operating, batch, DEFAULT_POLICY, AS_OF);

  const labels = await plantedLabels();
  const scores = [DEFAULT_POLICY, EXACT_ONLY_POLICY, APPROVE_ALL_POLICY, LOOSE_POLICY].map(
    (policy) => scoreEvaluation(evaluateBatch(batch, policy), labels),
  );

  const elapsed = Date.now() - started;

  console.log(`GR/IR reconciliation — ${batch.invoices.length} invoices\n`);
  console.log(
    `  ${"policy".padEnd(20)}${"cleared".padStart(9)}${"wrongly cleared".padStart(18)}${"₹ at risk".padStart(14)}${"needless review".padStart(17)}`,
  );
  console.log(`  ${"-".repeat(78)}`);

  // Clearance needs no answer key. The three columns beside it are judgements
  // about whether that clearance was right, so with no labels they are a dash —
  // "0 wrongly cleared, ₹0 at risk" would read as a clean bill of health when it
  // means nothing was checked (D73).
  for (const score of scores) {
    const scored = (value: string) => (score.labelledCount === 0 ? "—" : value);
    console.log(
      `  ${score.policy.padEnd(20)}` +
        `${pct(score.clearanceRate).padStart(9)}` +
        `${scored(String(score.falseClearCount)).padStart(18)}` +
        `${scored(rupees(score.falseClearPaise)).padStart(14)}` +
        `${scored(String(score.falseStrandCount)).padStart(17)}`,
    );
  }

  console.log(`  ${"-".repeat(78)}`);

  const operatingScore = scores[0];
  if (operatingScore !== undefined) {
    console.log("");
    console.log(`  Operating policy — ${operatingScore.policy}`);
    console.log(
      `    cleared autonomously  ${operatingScore.clearedCount}/${operatingScore.invoiceCount}  (${pct(operatingScore.clearanceRate)})`,
    );
    console.log(`    routed to a human     ${operatingScore.strandedCount}`);
    console.log(`    quarantined unposted  ${operatingScore.quarantinedCount}`);
    console.log(
      `    exception precision   ${pct(operatingScore.precision)}   recall ${pct(operatingScore.recall)}`,
    );
  }

  const aging = await grIrAging(db, AS_OF);
  console.log("");
  console.log(`  GR/IR aging as at ${aging.asOf.toISOString().slice(0, 10)}`);
  for (const row of aging.rows) {
    console.log(
      `    ${row.bucket.padEnd(8)}${String(row.count).padStart(5)} lines  ${rupees(row.strandedPaise).padStart(14)}`,
    );
  }
  console.log(
    `    ${"total".padEnd(8)}${String(aging.totalCount).padStart(5)} lines  ${rupees(aging.totalStrandedPaise).padStart(14)}`,
  );

  const tb = await trialBalance(db);
  const grir = tb.rows.find((row) => row.accountCode === "2100");
  console.log("");
  console.log(`  Trial balance difference  ${tb.differencePaise}  (must be 0)`);
  console.log(`  GR/IR 2100 balance        ${rupees(Math.abs(grir?.balancePaise ?? 0))}`);
  console.log(`  Invoices not posted       ${quarantined} (quarantined)`);
  console.log("");
  console.log(
    `  ${batch.invoices.length} invoices in ${elapsed}ms — ${(elapsed / batch.invoices.length).toFixed(1)}ms each, ${postedIn}ms posting`,
  );
}

main()
  .then(() => db.$disconnect())
  .catch(async (error: unknown) => {
    await db.$disconnect();
    console.error(error);
    process.exitCode = 1;
  });
