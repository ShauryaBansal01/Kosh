/**
 * `npm run run:bank` — reconcile the bank statement against the books.
 *
 * The second loop. GR/IR proves the invoice agreed with the goods; this proves
 * the money agreed with the invoice. Same shape throughout: a pure matcher, a
 * policy it is configured by, a baseline it is measured against, and every break
 * it could not resolve published in full.
 */

import { db } from "../src/db";
import {
  AMOUNT_ONLY_POLICY,
  DEFAULT_BANK_POLICY,
  type BankPolicy,
} from "../src/services/bank/match";
import { loadBankBatch, persistReconciliation, reconcileBatch } from "../src/services/bank/run";
import { scoreReconciliation, type PlantedBreak } from "./score-bank";

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const pct = (n: number | null) => (n === null ? "—" : `${(n * 100).toFixed(1)}%`);

async function main(): Promise<void> {
  const started = Date.now();
  const batch = await loadBankBatch(db);

  const planted: PlantedBreak[] = (await db.bankGroundTruth.findMany()).map((row) => ({
    statementRef: row.statementRef,
    settlementId: row.settlementId,
    plantedType: row.plantedType,
  }));

  const amountByRef = new Map(batch.lines.map((line) => [line.statementRef, line.amountPaise]));

  const policies: BankPolicy[] = [DEFAULT_BANK_POLICY, AMOUNT_ONLY_POLICY];
  const scores = policies.map((policy) =>
    scoreReconciliation(reconcileBatch(batch, policy), planted, amountByRef),
  );

  // The operating policy is the one that gets written back. The baseline is
  // computed for comparison and thrown away — it exists to rank, not to run.
  const operating = reconcileBatch(batch, DEFAULT_BANK_POLICY);
  await persistReconciliation(db, operating);

  console.log(`Bank reconciliation — ${batch.lines.length} statement lines, ${batch.settlements.length} settlements\n`);
  console.log(
    `  ${"policy".padEnd(16)}${"matched".padStart(10)}${"match rate".padStart(13)}` +
      `${"wrongly matched".padStart(18)}${"₹ mismatched".padStart(15)}${"recall".padStart(9)}`,
  );
  console.log(`  ${"-".repeat(79)}`);
  for (const score of scores) {
    console.log(
      `  ${score.policy.padEnd(16)}${String(score.matched).padStart(10)}` +
        `${pct(score.matchRate).padStart(13)}${String(score.wronglyMatched).padStart(18)}` +
        `${rupees(score.wronglyMatchedPaise).padStart(15)}${pct(score.recall).padStart(9)}`,
    );
  }
  console.log(`  ${"-".repeat(79)}`);
  const best = scores[0]!;
  const naive = scores[1]!;

  console.log(`\n  How each policy knew`);
  for (const score of scores) {
    const parts = Object.entries(score.byBasis)
      .sort()
      .map(([basis, count]) => `${basis} ${count}`)
      .join("  ");
    console.log(`    ${score.policy.padEnd(16)}${parts}`);
  }

  console.log("");
  if (best.matched === naive.matched && best.wronglyMatched === naive.wronglyMatched) {
    // Reported rather than engineered away. Planting amount collisions purely so
    // the baseline loses would be grading the system against a question written
    // to flatter it (D67).
    console.log("  The baseline ties on count, and that is worth stating plainly: every");
    console.log("  settlement in this batch has a distinct amount, so pairing on rupees alone");
    console.log("  never meets the ambiguity it would mishandle. What differs is confidence,");
    console.log(`  not throughput — the default knows ${best.byBasis["REFERENCE"] ?? 0} of them from the provider's own`);
    console.log("  reference; the baseline infers every one from coincidence. Two identical");
    console.log("  round-number payments days apart is the case that separates them, and this");
    console.log("  batch does not contain one.");
  } else {
    console.log("  amount-only is what a spreadsheet does: pair anything with the same rupees,");
    console.log("  and take the first when two fit. It matches differently and is wrong more,");
    console.log("  which is the argument for the reference and date passes.");
  }

  console.log(`\n  Breaks published in full — ${operating.breaks.length}`);
  const byType = new Map<string, number>();
  for (const brk of operating.breaks) byType.set(brk.type, (byType.get(brk.type) ?? 0) + 1);
  for (const [type, count] of [...byType].sort()) {
    console.log(`    ${type.padEnd(22)}${String(count).padStart(5)}`);
  }

  console.log(`\n  Against ${best.plantedBreaks} planted breaks`);
  console.log(`    reported as an exception  ${best.reported}`);
  console.log(
    `    absorbed by the matcher   ${best.absorbed}    timing slips it reconciled through`,
  );
  console.log(`    precision / recall        ${pct(best.precision)} / ${pct(best.recall)}`);
  if (best.missed.length > 0) {
    console.log(`    missed entirely:`);
    for (const miss of best.missed) {
      console.log(`      ${miss.plantedType.padEnd(20)} ${miss.statementRef ?? miss.settlementId}`);
    }
  }

  const exposure = operating.breaks
    .filter((b) => b.type === "UNEXPECTED_DEBIT" || b.type === "DUPLICATE_PAYMENT")
    .reduce((sum, b) => sum + b.amountPaise, 0);
  console.log(`\n  Money leaving with no invoice behind it     ${rupees(exposure)}`);
  console.log(`    unexplained debits and duplicate payments — the reason this loop exists`);

  console.log(`\n  ${batch.lines.length} lines in ${Date.now() - started}ms`);
}

await main();
await db.$disconnect();
