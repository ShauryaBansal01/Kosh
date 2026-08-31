/**
 * `npm run run:schedule` — Gate 7.
 *
 * Reports discount captured and deduction preserved against a pay-at-credit-term
 * baseline, five sampled decisions with their reasoning, and the overpayment
 * recovery end to end.
 */

import "dotenv/config";
import { db } from "../src/db";
import { trialBalance } from "../src/ledger/trialBalance";
import { deductionAtRisk } from "../src/services/scheduling/decide";
import { createPayables, runNetting, schedulePayables } from "../src/services/scheduling/run";

const AS_OF = new Date("2026-09-01T00:00:00.000Z");

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

async function main(): Promise<void> {
  const created = await createPayables(db);
  const decisions = await schedulePayables(db);
  const netting = await runNetting(db, AS_OF);

  const withOffer = decisions.filter((d) => d.offerAprBps !== null);
  const taken = decisions.filter((d) => d.discountCapturedPaise > 0);
  const forfeited = decisions.filter((d) => d.forfeitedForCompliance);
  const declined = withOffer.filter(
    (d) => d.discountCapturedPaise === 0 && !d.forfeitedForCompliance,
  );
  const statutoryBound = decisions.filter((d) => d.statutoryBinds);

  console.log(`Scheduling — ${created} payables\n`);

  console.log(`  Dual clock`);
  console.log(`    statutory date binds before credit term   ${statutoryBound.length}`);
  console.log(`    credit term governs                       ${decisions.length - statutoryBound.length}`);

  console.log(`\n  Discount capture, against a pay-at-credit-term baseline`);
  console.log(`    invoices carrying a live offer            ${withOffer.length}`);
  console.log(`    taken (APR beat the hurdle)               ${taken.length}`);
  console.log(`    declined (APR below the hurdle)           ${declined.length}`);
  console.log(`    forfeited to stay compliant               ${forfeited.length}`);
  console.log(
    `    captured                                  ${rupees(taken.reduce((s, d) => s + d.discountCapturedPaise, 0))}`,
  );
  console.log(
    `    given up for compliance                   ${rupees(forfeited.reduce((s, d) => s + d.discountForfeitedPaise, 0))}`,
  );

  // Deduction preserved is reported only over the invoices where the statutory
  // clock actually binds — quoting it over the whole batch would credit the
  // scheduler for invoices no regime was ever going to disallow.
  const preserved = await db.payable.findMany({
    where: { statutoryDueDate: { not: null } },
    select: { amountPaise: true, scheduledPayDate: true, statutoryDueDate: true },
  });
  const compliant = preserved.filter(
    (p) =>
      p.scheduledPayDate !== null &&
      p.statutoryDueDate !== null &&
      p.scheduledPayDate.getTime() <= p.statutoryDueDate.getTime(),
  );

  console.log(`\n  §43B(h) deduction preserved`);
  console.log(`    MSME-covered payables                     ${preserved.length}`);
  console.log(`    scheduled on or before the statutory date ${compliant.length}`);
  console.log(`    (100% by construction — the compliance gate forces it, P7)`);
  console.log(
    `    deduction protected                       ${rupees(compliant.reduce((s, p) => s + deductionAtRisk(p.amountPaise), 0))}`,
  );
  console.log(`    (decision support, not tax advice — DECISIONS D8)`);

  console.log(`\n  Five sampled decisions`);
  const sample = [
    taken[0],
    forfeited[0],
    declined[0],
    statutoryBound.find((d) => d.offerAprBps === null),
    decisions.find((d) => !d.statutoryBinds && d.offerAprBps === null),
  ].filter((d): d is NonNullable<typeof d> => d !== undefined);

  const day = (date: Date | null) => (date === null ? "undetermined" : date.toISOString().slice(0, 10));

  for (const decision of sample) {
    console.log(`    ${decision.payableId}`);
    console.log(`      pay ${day(decision.payDate)} (baseline ${day(decision.baselinePayDate)})`);
    console.log(`      ${decision.reason}`);
  }

  // Payables whose credit term has not started. Reported as its own line rather
  // than folded into "not scheduled", because the reason matters: these are
  // waiting on a goods receipt, not on a decision (DECISIONS D76).
  const undetermined = decisions.filter((d) => d.payDate === null);
  console.log(`
  Credit term undetermined                    ${undetermined.length}`);
  if (undetermined.length > 0) {
    console.log(`    blocked, not scheduled — awaiting goods acceptance`);
    for (const decision of undetermined.slice(0, 5)) {
      console.log(`      ${decision.payableId}`);
    }
    if (undetermined.length > 5) console.log(`      …and ${undetermined.length - 5} more`);
  }

  console.log(`\n  Overpayment recovery`);
  console.log(`    recovered to vendor advances 1300         ${netting.overpaymentsRecovered}`);
  console.log(`    value                                     ${rupees(netting.overpaymentValuePaise)}`);
  console.log(`    below materiality floor, logged only      ${netting.belowFloor}`);
  console.log(`    applied against open payables             ${netting.applicationsMade}`);
  console.log(`    netted off future cash                    ${rupees(netting.nettedPaise)}`);

  const tb = await trialBalance(db);
  const advances = tb.rows.find((row) => row.accountCode === "1300");
  console.log(`\n  Vendor advances 1300 outstanding            ${rupees(advances?.balancePaise ?? 0)}`);
  console.log(`  Trial balance difference                   ${tb.differencePaise}  (must be 0)`);
}

main()
  .then(() => db.$disconnect())
  .catch(async (error: unknown) => {
    await db.$disconnect();
    console.error(error);
    process.exitCode = 1;
  });
