/**
 * `npm run run:daily` and `npm run run:monthly`.
 *
 *   run:daily   [--from YYYY-MM-DD] [--to YYYY-MM-DD]
 *   run:monthly [--asOf YYYY-MM-DD]
 *
 * With no dates the daily runner replays the whole batch window one day at a
 * time, which is the shape Gate 6 asks for: thirty runs, trial balance zero
 * throughout.
 */

import "dotenv/config";
import { db } from "../src/db";
import { addDays, daysBetween, startOfDay } from "../src/domain/period";
import { trialBalance } from "../src/ledger/trialBalance";
import { runDaily } from "../src/jobs/daily";
import { runMonthly } from "../src/jobs/monthly";
import { loadBatch } from "../src/services/grir/run";

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

function flag(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

async function daily(): Promise<void> {
  const batch = await loadBatch(db);

  const dates = batch.invoices
    .map((invoice) => invoice.invoiceDate.getTime())
    .concat([...batch.grnByPoId.values()].map((grn) => grn.acceptanceDate.getTime()));

  const from = startOfDay(
    flag("from") === undefined ? new Date(Math.min(...dates)) : new Date(`${flag("from")}T00:00:00Z`),
  );
  const to = startOfDay(
    flag("to") === undefined ? new Date(Math.max(...dates)) : new Date(`${flag("to")}T00:00:00Z`),
  );

  const days = daysBetween(from, to) + 1;
  console.log(
    `daily — replaying ${days} days, ${from.toISOString().slice(0, 10)} to ${to.toISOString().slice(0, 10)}\n`,
  );

  let totalPosted = 0;
  let worstDifference = 0;

  for (let offset = 0; offset < days; offset++) {
    const asOf = addDays(from, offset);
    const outcome = await runDaily(db, batch, asOf);
    totalPosted += outcome.entriesPosted;

    // Checked every single day, not once at the end: an imbalance that opens and
    // closes within the month would otherwise never be seen.
    const tb = await trialBalance(db);
    worstDifference = Math.max(worstDifference, Math.abs(tb.differencePaise));

    if (outcome.entriesPosted > 0 || tb.differencePaise !== 0) {
      console.log(
        `  ${asOf.toISOString().slice(0, 10)}  ${String(outcome.entriesPosted).padStart(3)} entries   TB ${tb.differencePaise}`,
      );
    }
  }

  const tb = await trialBalance(db);
  console.log(`\n  ${totalPosted} entries posted across ${days} runs`);
  console.log(`  worst trial-balance difference at any point: ${worstDifference}`);
  console.log(`  prepaid 1200 remaining  ${rupees(tb.rows.find((r) => r.accountCode === "1200")?.balancePaise ?? 0)}`);
  console.log(`  GR/IR 2100 balance      ${rupees(Math.abs(tb.rows.find((r) => r.accountCode === "2100")?.balancePaise ?? 0))}`);
}

async function monthly(): Promise<void> {
  const asOf = flag("asOf") === undefined ? new Date("2026-06-30T00:00:00Z") : new Date(`${flag("asOf")}T00:00:00Z`);
  const result = await runMonthly(db, asOf);

  console.log(`monthly close — ${result.periodKey}\n`);
  console.log(`  incurred not invoiced   ${rupees(result.sweptPaise)} across ${result.sweptLines} lines`);
  console.log(`  trial balance           ${result.trialBalanceDifference}`);
  console.log(
    result.locked
      ? `  period LOCKED`
      : `  period NOT locked — ${result.blockedReason ?? "unknown"}`,
  );

  const reversal = await db.journalEntry.findFirst({
    where: { idempotencyKey: `sweep:ini:${result.periodKey}::reversal` },
  });
  console.log(
    reversal === null
      ? `  no reversal (nothing swept)`
      : `  reversal already booked for ${reversal.entryDate.toISOString().slice(0, 10)}`,
  );
}

const job = process.argv[2];

(job === "monthly" ? monthly() : daily())
  .then(() => db.$disconnect())
  .catch(async (error: unknown) => {
    await db.$disconnect();
    console.error(error);
    process.exitCode = 1;
  });
