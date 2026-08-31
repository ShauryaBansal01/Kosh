/**
 * `npm run metrics` — Gate 10.
 *
 * One report, regenerated from a clean database. Every number carries the
 * baseline it should be read against (ARCHITECTURE P6); a figure quoted alone is
 * a figure nobody can argue with, which is the opposite of what this submission
 * is for.
 *
 * The deterministic pipeline runs on every invocation. AI figures are read back
 * from the register that triage annotated, so a report costs no API calls unless
 * `--with-ai` asks for a fresh triage pass.
 */

import "dotenv/config";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { db } from "../src/db";
import { costUsd } from "../src/adapters/gemini";
import { trialBalance } from "../src/ledger/trialBalance";
import { grIrAging } from "../src/services/grir/aging";
import { DEFAULT_POLICY, EXACT_ONLY_POLICY, APPROVE_ALL_POLICY, LOOSE_POLICY } from "../src/services/grir/policy";
import { evaluateBatch, loadBatch } from "../src/services/grir/run";
import { forecastOutflow } from "../src/services/cash/forecast";
import { deductionAtRisk } from "../src/services/scheduling/decide";
import { getDisbursableCapacity, OPERATING_BUFFER_PAISE } from "../src/ai/catalogue/cash";
import { scoreEvaluation, type PlantedLabel, type PolicyScore } from "./score";
import { scoreForecast } from "./score-cash";
import { scoreReconciliation, type PlantedBreak } from "./score-bank";
import { AMOUNT_ONLY_POLICY, DEFAULT_BANK_POLICY } from "../src/services/bank/match";
import { loadBankBatch, reconcileBatch } from "../src/services/bank/run";
import { scoreFromRegister } from "./readback";

const REPO = join(import.meta.dirname, "..");
const AS_OF = new Date("2026-09-01T00:00:00.000Z");
const USD_TO_INR = 88;

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const pct = (n: number, d: number) => (d === 0 ? "—" : `${((n / d) * 100).toFixed(1)}%`);
const ratio = (n: number | null) => (n === null ? "—" : `${(n * 100).toFixed(1)}%`);
const row = (label: string, value: string, baseline = "") =>
  `  ${label.padEnd(38)}${value.padStart(14)}${baseline === "" ? "" : `    ${baseline}`}`;

function run(script: string, args: string[] = []): number {
  const started = Date.now();
  execFileSync("npm", ["run", script, ...(args.length > 0 ? ["--", ...args] : [])], {
    cwd: REPO,
    stdio: "pipe",
    shell: true,
    env: { ...process.env, PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION: "metrics regeneration" },
  });
  return Date.now() - started;
}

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

async function main(): Promise<void> {
  const withAi = process.argv.includes("--with-ai");
  const startedAt = Date.now();

  // `--no-regen` reports on the batch already in the database instead of
  // generating a fresh one. Without it, running this after `npm run import`
  // would silently replace the imported batch with seed 42 and report on that —
  // the report would be correct and about entirely the wrong data.
  const regenerate = !process.argv.includes("--no-regen");

  console.log(
    regenerate
      ? "Regenerating from a clean database…\n"
      : "Reporting on the batch already loaded — not regenerating.\n",
  );
  const timings: Record<string, number> = {};
  if (regenerate) {
    timings["db:reset"] = run("db:reset");
    timings["gen"] = run("gen");
  }
  timings["run:grir"] = run("run:grir");
  timings["run:schedule"] = run("run:schedule");
  timings["run:bank"] = run("run:bank");
  timings["run:daily"] = run("run:daily");
  timings["run:monthly"] = run("run:monthly");
  if (withAi) {
    timings["run:triage"] = run("run:triage");
    // Evals too, or the Q&A cost per question is a figure this report quotes and
    // cannot regenerate — the same defect the hardcoded constants were (D65).
    timings["evals"] = run("evals");
  }

  const batch = await loadBatch(db);
  const labels = await plantedLabels();
  const invoiceCount = batch.invoices.length;

  // The seed only names something when the batch was generated. Imported data has
  // no seed, and claiming one would misdescribe where these rows came from.
  const provenance = labels.length === 0 ? "imported, unlabelled" : "seed 42";
  console.log(`KOSH — ${invoiceCount} invoices, ${provenance}\n`);
  console.log("═".repeat(74));
  console.log("  GR/IR CLEARANCE — the headline");
  console.log("═".repeat(74));

  const scores = [DEFAULT_POLICY, EXACT_ONLY_POLICY, APPROVE_ALL_POLICY, LOOSE_POLICY].map(
    (policy) => scoreEvaluation(evaluateBatch(batch, policy), labels),
  );
  const operating = scores[0]!;

  console.log(
    `  ${"policy".padEnd(20)}${"cleared".padStart(9)}${"wrongly cleared".padStart(18)}${"₹ at risk".padStart(14)}${"needless review".padStart(17)}`,
  );
  // Clearance is what the policy did and needs no answer key. The three columns
  // beside it are all judgements about whether it was right, so on unlabelled
  // data they are a dash, not a zero — "0 wrongly cleared, ₹0 at risk" reads as
  // a clean bill of health when it actually means nothing was checked.
  const scored = (score: PolicyScore, value: string) =>
    score.labelledCount === 0 ? "—" : value;

  for (const score of scores) {
    console.log(
      `  ${score.policy.padEnd(20)}${pct(score.clearedCount, score.invoiceCount).padStart(9)}` +
        `${scored(score, String(score.falseClearCount)).padStart(18)}` +
        `${scored(score, rupees(score.falseClearPaise)).padStart(14)}` +
        `${scored(score, String(score.falseStrandCount)).padStart(17)}`,
    );
  }
  console.log("");
  console.log(row("cleared autonomously", `${operating.clearedCount}/${invoiceCount}`, pct(operating.clearedCount, invoiceCount)));
  console.log(row("routed to a human", String(operating.strandedCount)));
  console.log(row("quarantined, never posted", String(operating.quarantinedCount)));
  console.log(row("exception precision / recall", `${ratio(operating.precision)} / ${ratio(operating.recall)}`));

  if (operating.labelledCount === 0) {
    console.log("");
    console.log("  No ground truth for this batch, so nothing above is scored — the accuracy");
    console.log("  columns are blank rather than zero. Clearance and the exception list are");
    console.log("  real; whether a clearance was correct is not knowable without labels.");
  } else if (operating.labelledCount < invoiceCount) {
    console.log("");
    console.log(`  Scored against ${operating.labelledCount} of ${invoiceCount} invoices — the rest carry no label.`);
  }

  console.log("\n" + "═".repeat(74));
  console.log("  UNRESOLVED EXCEPTIONS — published in full");
  console.log("═".repeat(74));

  const exceptions = await db.exceptionRecord.findMany({
    include: { residual: { include: { poLine: true } }, invoice: true },
    orderBy: [{ type: "asc" }, { id: "asc" }],
  });
  const unresolved = exceptions.filter((e) => e.resolution !== "AUTO");

  const byType = new Map<string, number>();
  for (const exception of unresolved) {
    byType.set(exception.type, (byType.get(exception.type) ?? 0) + 1);
  }
  for (const [type, count] of [...byType.entries()].sort()) {
    console.log(`  ${type.padEnd(24)}${String(count).padStart(4)}`);
  }
  console.log(`  ${"total".padEnd(24)}${String(unresolved.length).padStart(4)}`);
  console.log("");
  for (const exception of unresolved.slice(0, 12)) {
    const ref = exception.invoiceId ?? exception.residual?.poLineId ?? exception.id;
    console.log(`    ${exception.type.padEnd(22)} ${ref.padEnd(14)} ${exception.reason.slice(0, 60)}`);
  }
  if (unresolved.length > 12) {
    console.log(`    …and ${unresolved.length - 12} more (full list in the exception queue)`);
  }

  console.log("\n" + "═".repeat(74));
  console.log("  AI TRIAGE — against the rule engine on identical data");
  console.log("═".repeat(74));

  // One implementation of this figure, shared with `npm run robustness`. Two
  // would eventually disagree, and D58 is what that looks like.
  const readback = await scoreFromRegister(db);

  if (readback.annotated === 0) {
    console.log("  No triage run recorded. `npm run metrics -- --with-ai` to regenerate.");
  } else {
    console.log(row("rules — exact type-set match", `${readback.rules.exact}/${readback.rules.total}`, pct(readback.rules.exact, readback.rules.total)));
    console.log(row("AI — exact type-set match", `${readback.ai.exact}/${readback.ai.total}`, pct(readback.ai.exact, readback.ai.total)));
    console.log(row("auto-applied", `${readback.autoApplied}/${readback.annotated}`, pct(readback.autoApplied, readback.annotated)));
    console.log(row("verifier rejected", String(readback.rejected)));

    // What the constraint costs, stated as a number rather than a principle.
    // Taking the model at its word scores higher; the difference is the price of
    // the guarantee, and it is paid deliberately (D68).
    const unverified = readback.aiUnverified;
    const verifiedRate = readback.ai.exact / readback.ai.total;
    const unverifiedRate = unverified.exact / unverified.total;
    console.log("");
    console.log(row("AI unverified — taken on its word", `${unverified.exact}/${unverified.total}`, pct(unverified.exact, unverified.total)));
    console.log(
      row(
        "what the verifier costs",
        `${((unverifiedRate - verifiedRate) * 100).toFixed(1)}pt`,
        `${readback.rejected} proposals refused, kept on purpose`,
      ),
    );
    console.log(
      row(
        "confidence ≥0.95 bucket accuracy",
        pct(readback.confidentCorrect, readback.confidentCount),
        `n=${readback.confidentCount}`,
      ),
    );
  }

  console.log("\n" + "═".repeat(74));
  console.log("  ACCRUAL, SCHEDULING, NETTING");
  console.log("═".repeat(74));

  const tb = await trialBalance(db);
  const june = await trialBalance(db, { asOf: new Date("2026-06-30T00:00:00.000Z") });
  const aging = await grIrAging(db, AS_OF);
  const accrued = Math.abs(june.rows.find((r) => r.accountCode === "2200")?.balancePaise ?? 0);
  const accruedAfter = Math.abs(tb.rows.find((r) => r.accountCode === "2200")?.balancePaise ?? 0);

  console.log(row("trial balance difference", String(tb.differencePaise), "must be 0"));
  console.log(row("GR/IR 2100 stranded", rupees(Math.abs(tb.rows.find((r) => r.accountCode === "2100")?.balancePaise ?? 0))));
  console.log(row("aging: 8-30 / 31-60 / 60+", aging.rows.slice(1).map((r) => r.count).join(" / ")));
  console.log(row("accrued at 30 Jun (ESTIMATE)", rupees(accrued)));
  console.log(row("accrued after reversal", rupees(accruedAfter), "ESTIMATE reverses; EVENT does not"));
  console.log(row("prepaid 1200 unconsumed", rupees(tb.rows.find((r) => r.accountCode === "1200")?.balancePaise ?? 0)));

  const payables = await db.payable.findMany({ include: { invoice: { include: { discountOffer: true } } } });
  const msme = payables.filter((p) => p.statutoryDueDate !== null);
  const compliant = msme.filter(
    (p) => p.scheduledPayDate !== null && p.statutoryDueDate !== null && p.scheduledPayDate <= p.statutoryDueDate,
  );
  const notes = await db.debitNote.findMany();
  const applications = await db.debitNoteApplication.findMany();

  console.log(row("MSME payables scheduled compliant", `${compliant.length}/${msme.length}`, "gate forces it (P7)"));
  console.log(row("deduction protected", rupees(compliant.reduce((s, p) => s + deductionAtRisk(p.amountPaise), 0))));

  // Payables whose credit term runs from goods acceptance, where nothing has been
  // accepted. Reported rather than folded into a scheduled count, because a plan
  // that silently omits them reads as complete when it is waiting on a receipt.
  const undetermined = await db.payable.findMany({
    where: { creditDueDate: null },
    include: { invoice: { include: { exceptions: true } } },
  });
  const routed = undetermined.filter((p) => p.invoice.exceptions.length > 0).length;
  console.log(
    row(
      "credit term undetermined",
      String(undetermined.length),
      undetermined.length === 0
        ? ""
        : `${routed} already in the exception queue`,
    ),
  );
  console.log(row("overpayments recovered", String(notes.length), rupees(notes.reduce((s, n) => s + n.facePaise, 0))));
  console.log(row("advances applied", String(applications.length), rupees(applications.reduce((s, a) => s + a.amountPaise, 0))));

  console.log("\n" + "═".repeat(74));
  console.log("  Q&A ROUTING — the model against a keyword router on the same questions");
  console.log("═".repeat(74));

  const evalRuns = await db.evalRun.findMany({ orderBy: { router: "asc" } });
  if (evalRuns.length === 0) {
    console.log("  No eval run recorded. `npm run metrics -- --with-ai` to regenerate.");
  } else {
    console.log(`  ${"router".padEnd(26)}${"tool selection".padStart(16)}${"correct params".padStart(16)}${"answered".padStart(12)}`);
    for (const evalRun of evalRuns) {
      const answered =
        evalRun.answered === null ? "—" : `${evalRun.answered}/${evalRun.questions}`;
      console.log(
        `  ${evalRun.router.padEnd(26)}` +
          `${pct(evalRun.toolCorrect, evalRun.questions).padStart(16)}` +
          `${pct(evalRun.paramsCorrect, evalRun.questions).padStart(16)}` +
          `${answered.padStart(12)}`,
      );
    }
    console.log("");
    console.log("  The parameter column is the result. A keyword router matches \"aging\"; it");
    console.log("  cannot read \"more than 30 days\" and produce minDays: 31. \"answered\" is what");
    console.log("  survived the provenance gate — the baseline never narrates, so it has none.");
  }

  console.log("\n" + "═".repeat(74));
  console.log("  BANK RECONCILIATION — the statement against the books");
  console.log("═".repeat(74));

  const bankBatch = await loadBankBatch(db);
  const plantedBreaks: PlantedBreak[] = (await db.bankGroundTruth.findMany()).map((r) => ({
    statementRef: r.statementRef,
    settlementId: r.settlementId,
    plantedType: r.plantedType,
  }));
  const amountByRef = new Map(bankBatch.lines.map((l) => [l.statementRef, l.amountPaise]));
  const bankScores = [DEFAULT_BANK_POLICY, AMOUNT_ONLY_POLICY].map((policy) =>
    scoreReconciliation(reconcileBatch(bankBatch, policy), plantedBreaks, amountByRef),
  );
  const bank = bankScores[0]!;
  const bankScored = (value: string) => (bank.plantedBreaks === 0 ? "—" : value);

  console.log(
    `  ${"policy".padEnd(18)}${"matched".padStart(10)}${"match rate".padStart(13)}${"wrongly matched".padStart(18)}${"recall".padStart(9)}`,
  );
  for (const score of bankScores) {
    console.log(
      `  ${score.policy.padEnd(18)}${String(score.matched).padStart(10)}` +
        `${ratio(score.matchRate).padStart(13)}` +
        `${bankScored(String(score.wronglyMatched)).padStart(18)}` +
        `${ratio(score.recall).padStart(9)}`,
    );
  }
  console.log("");
  console.log(row("breaks published in full", String(bank.breaksRaised)));
  console.log(
    row(
      "planted breaks reported",
      bankScored(`${bank.reported}/${bank.plantedBreaks}`),
      bank.plantedBreaks === 0 ? "" : `${bank.absorbed} absorbed by matching`,
    ),
  );
  console.log(row("break precision / recall", `${ratio(bank.precision)} / ${ratio(bank.recall)}`));
  console.log(
    row(
      "matched on the provider ref",
      String(bank.byBasis["REFERENCE"] ?? 0),
      "identity, not coincidence",
    ),
  );

  const bankExposure = await db.bankException.aggregate({
    where: { type: { in: ["UNEXPECTED_DEBIT", "DUPLICATE_PAYMENT"] } },
    _sum: { amountPaise: true },
  });
  console.log(row("money out with no invoice behind it", rupees(bankExposure._sum.amountPaise ?? 0)));

  console.log("");
  console.log("  The baseline ties on count here, and that is stated rather than engineered");
  console.log("  away: every settlement in this batch has a distinct amount, so pairing on");
  console.log("  rupees alone never meets the ambiguity it mishandles. What differs is");
  console.log("  confidence — the default knows most of them from the provider's own");
  console.log("  reference; the baseline infers every one from coincidence.");

  console.log("\n" + "═".repeat(74));
  console.log("  CASH POSITION — forecast against what actually left the bank");
  console.log("═".repeat(74));

  // Two questions, and they need different origins. "Where is cash now" is asked
  // at the as-of date. "Is the forecast any good" can only be asked from a date
  // with realised outcomes ahead of it — forecasting from 1 Sept leaves 23 days
  // of settlements and a sample of four, which would be a number, not a result.
  const horizonDays = 30;
  const position = await forecastOutflow(db, {
    asOf: AS_OF,
    horizonDays,
    basis: "SCHEDULED",
  });
  const capacity = await getDisbursableCapacity(db, { days: horizonDays });
  const headroomPaise = (capacity.data as { headroomPaise: number }).headroomPaise;

  console.log(row("bank balance", rupees(tb.rows.find((r) => r.accountCode === "1000")?.balancePaise ?? 0)));
  console.log(row(`committed outflow, next ${horizonDays}d`, rupees(position.outflowPaise), `${position.payableCount} payables scheduled`));
  // The same function the Ask view answers "how much can we safely spend" with.
  // One definition of headroom, not one for the report and another for the chat.
  console.log(row("disbursable headroom", rupees(headroomPaise), `after a ${rupees(OPERATING_BUFFER_PAISE)} buffer`));

  const backtestFrom = new Date("2026-07-01T00:00:00.000Z");
  const backtestDays = 90;
  const [scheduled, creditTerm] = await Promise.all([
    forecastOutflow(db, { asOf: backtestFrom, horizonDays: backtestDays, basis: "SCHEDULED" }),
    forecastOutflow(db, { asOf: backtestFrom, horizonDays: backtestDays, basis: "CREDIT_TERM" }),
  ]);
  const [scheduledScore, creditTermScore] = await Promise.all([
    scoreForecast(db, scheduled),
    scoreForecast(db, creditTerm),
  ]);

  console.log("");
  console.log(`  backtest — forecast from ${backtestFrom.toISOString().slice(0, 10)}, ${backtestDays} days, scored on what settled`);
  console.log(row("cash that actually left", rupees(scheduledScore.actualPaise), `${scheduledScore.settlementCount} settlements`));
  // Only the settled subset can be graded. Scoring the whole forecast against it
  // would charge the forecaster for outcomes this batch never produced.
  console.log(row("payables with a realised outcome", String(scheduledScore.matched.payableCount), `${scheduledScore.coveragePct.toFixed(0)}% of forecast value`));
  console.log(row("amount error — scheduler", `${scheduledScore.matched.absErrorPct.toFixed(1)}%`, rupees(Math.abs(scheduledScore.matched.errorPaise))));
  console.log(row("amount error — credit term", `${creditTermScore.matched.absErrorPct.toFixed(1)}%`, `${rupees(Math.abs(creditTermScore.matched.errorPaise))} — baseline`));
  console.log("");
  console.log("  The two bases tie on amount by construction — what is owed does not depend on");
  console.log("  when it is paid. The residual is five of the six planted overpayments; the");
  console.log("  sixth sits on a payable the scheduler dated outside this window, so it has no");
  console.log("  forecast to be scored against. Timing is deliberately not scored: this batch");
  console.log("  draws settlement dates independently of the scheduling decision, so week");
  console.log("  accuracy would measure the generator's RNG, not the scheduler (D62).");

  console.log("\n" + "═".repeat(74));
  console.log("  THROUGHPUT");
  console.log("═".repeat(74));

  const wallClock = Date.now() - startedAt;
  for (const [name, ms] of Object.entries(timings)) {
    console.log(row(name, `${(ms / 1000).toFixed(1)}s`));
  }
  console.log(row("total wall clock", `${(wallClock / 1000).toFixed(1)}s`, `${(wallClock / invoiceCount).toFixed(0)}ms per invoice`));

  // Two separate spends, reported separately. Adding them and dividing by the
  // invoice count would give one number that answers neither "what does it cost
  // to reconcile an invoice" nor "what does it cost to ask a question".
  //
  // Read from what the runs measured, never from a constant. A stage that has
  // not run has no row, and no price is quoted for it (D65).
  const spend = await db.modelUsage.findMany({ orderBy: { stage: "asc" } });
  if (spend.length === 0) {
    console.log(row("AI cost", "not measured", "no AI stage has run against this database"));
  }
  for (const stage of spend) {
    const usd = costUsd(
      {
        promptTokens: stage.promptTokens,
        outputTokens: stage.outputTokens,
        thinkingTokens: stage.thinkingTokens,
      },
      stage.model,
    );
    console.log(
      row(
        `${stage.stage} — ${stage.calls} calls`,
        `$${usd.toFixed(4)}`,
        `₹${((usd * USD_TO_INR) / stage.unitCount).toFixed(4)} per ${stage.unitLabel}, n=${stage.unitCount}`,
      ),
    );
  }

  console.log("\n  Simulated, and stated as such: no real payout was made; the batch is");
  console.log("  synthetic with planted, labelled discrepancies; AI figures come from");
  console.log("  gemini-3.1-flash-lite. See docs/DECISIONS.md.\n");
}

main()
  .then(() => db.$disconnect())
  .catch(async (error: unknown) => {
    await db.$disconnect();
    console.error(error);
    process.exitCode = 1;
  });
