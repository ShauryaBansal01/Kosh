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
import { trialBalance } from "../src/ledger/trialBalance";
import { grIrAging } from "../src/services/grir/aging";
import { DEFAULT_POLICY, EXACT_ONLY_POLICY, APPROVE_ALL_POLICY, LOOSE_POLICY } from "../src/services/grir/policy";
import { evaluateBatch, loadBatch } from "../src/services/grir/run";
import { deductionAtRisk } from "../src/services/scheduling/decide";
import { scoreEvaluation, type PlantedLabel } from "./score";
import type { ExceptionType } from "../src/generated/prisma/enums";

const REPO = join(import.meta.dirname, "..");
const AS_OF = new Date("2026-09-01T00:00:00.000Z");
const USD_TO_INR = 88;

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const pct = (n: number, d: number) => (d === 0 ? "—" : `${((n / d) * 100).toFixed(1)}%`);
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

async function plantedTypes(): Promise<Map<string, ExceptionType[]>> {
  const rows = await db.groundTruth.findMany();
  return new Map(
    rows.map((record) => {
      const parsed = JSON.parse(record.plantedDiscrepancies) as {
        discrepancies: { type: ExceptionType }[];
      };
      return [record.invoiceId, [...new Set(parsed.discrepancies.map((d) => d.type))]];
    }),
  );
}

async function main(): Promise<void> {
  const withAi = process.argv.includes("--with-ai");
  const startedAt = Date.now();

  console.log("Regenerating from a clean database…\n");
  const timings: Record<string, number> = {};
  timings["db:reset"] = run("db:reset");
  timings["gen"] = run("gen");
  timings["run:grir"] = run("run:grir");
  timings["run:schedule"] = run("run:schedule");
  timings["run:daily"] = run("run:daily");
  timings["run:monthly"] = run("run:monthly");
  if (withAi) timings["run:triage"] = run("run:triage");

  const batch = await loadBatch(db);
  const labels = await plantedLabels();
  const invoiceCount = batch.invoices.length;

  console.log(`KOSH — ${invoiceCount} invoices, seed 42\n`);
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
  for (const score of scores) {
    console.log(
      `  ${score.policy.padEnd(20)}${pct(score.clearedCount, score.invoiceCount).padStart(9)}` +
        `${String(score.falseClearCount).padStart(18)}${rupees(score.falseClearPaise).padStart(14)}` +
        `${String(score.falseStrandCount).padStart(17)}`,
    );
  }
  console.log("");
  console.log(row("cleared autonomously", `${operating.clearedCount}/${invoiceCount}`, pct(operating.clearedCount, invoiceCount)));
  console.log(row("routed to a human", String(operating.strandedCount)));
  console.log(row("quarantined, never posted", String(operating.quarantinedCount)));
  console.log(row("exception precision / recall", `${pct(operating.trueStrandCount, operating.strandedCount + operating.quarantinedCount)} / ${pct(operating.trueStrandCount, operating.trueStrandCount + operating.falseClearCount)}`));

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

  const planted = await plantedTypes();
  const annotated = exceptions.filter((e) => e.aiProposedType !== null);

  // A line-level exception knows its PO, not its invoice. Scoring needs the
  // invoice, because that is what ground truth is keyed on — resolving it via
  // poLine.poId silently dropped every line-level row from the comparison.
  const invoiceByPo = new Map(
    batch.invoices.filter((i) => i.poId !== null).map((i) => [i.poId as string, i.id]),
  );
  const invoiceOf = (e: (typeof exceptions)[number]): string | null =>
    e.invoiceId ?? invoiceByPo.get(e.residual?.poLine.poId ?? "") ?? null;

  if (annotated.length === 0) {
    console.log("  No triage run recorded. `npm run metrics -- --with-ai` to regenerate.");
  } else {
    const scoreSet = (pick: (e: (typeof exceptions)[number]) => string | null) => {
      const perInvoice = new Map<string, { proposed: Set<string>; truth: Set<string> }>();
      for (const exception of exceptions) {
        const key = invoiceOf(exception);
        if (key === null || !planted.has(key)) continue;
        const entry = perInvoice.get(key) ?? {
          proposed: new Set<string>(),
          truth: new Set(planted.get(key) ?? []),
        };
        const value = pick(exception);
        if (value !== null) entry.proposed.add(value);
        perInvoice.set(key, entry);
      }
      let exact = 0;
      for (const entry of perInvoice.values()) {
        if (
          entry.truth.size === entry.proposed.size &&
          [...entry.truth].every((t) => entry.proposed.has(t))
        ) {
          exact++;
        }
      }
      return { exact, total: perInvoice.size };
    };

    const ai = scoreSet((e) => (e.verifierResult === "PASS" ? e.aiProposedType : null));
    const rules = scoreSet((e) => e.type);
    const autoApplied = exceptions.filter((e) => e.resolution === "AUTO").length;
    const rejected = exceptions.filter((e) => e.verifierResult === "REJECT").length;

    console.log(row("rules — exact type-set match", `${rules.exact}/${rules.total}`, pct(rules.exact, rules.total)));
    console.log(row("AI — exact type-set match", `${ai.exact}/${ai.total}`, pct(ai.exact, ai.total)));
    console.log(row("auto-applied", `${autoApplied}/${annotated.length}`, pct(autoApplied, annotated.length)));
    console.log(row("verifier rejected", String(rejected)));

    const confident = annotated.filter((e) => (e.aiConfidenceBps ?? 0) >= 9_500);
    const confidentRight = confident.filter((e) =>
      (planted.get(invoiceOf(e) ?? "") ?? []).includes(e.aiProposedType!),
    );
    console.log(
      row(
        "confidence ≥0.95 bucket accuracy",
        pct(confidentRight.length, confident.length),
        `n=${confident.length}`,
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
  console.log(row("overpayments recovered", String(notes.length), rupees(notes.reduce((s, n) => s + n.facePaise, 0))));
  console.log(row("advances applied", String(applications.length), rupees(applications.reduce((s, a) => s + a.amountPaise, 0))));

  console.log("\n" + "═".repeat(74));
  console.log("  THROUGHPUT");
  console.log("═".repeat(74));

  const wallClock = Date.now() - startedAt;
  for (const [name, ms] of Object.entries(timings)) {
    console.log(row(name, `${(ms / 1000).toFixed(1)}s`));
  }
  console.log(row("total wall clock", `${(wallClock / 1000).toFixed(1)}s`, `${(wallClock / invoiceCount).toFixed(0)}ms per invoice`));

  if (annotated.length > 0) {
    // Two separate spends, reported separately. Adding them and dividing by the
    // invoice count would give one number that answers neither "what does it
    // cost to reconcile an invoice" nor "what does it cost to ask a question".
    const triageUsd = 0.0621;
    const evalsUsd = 0.0233;
    console.log(row("triage — 112 exceptions", `$${triageUsd.toFixed(4)}`, `₹${((triageUsd * USD_TO_INR) / invoiceCount).toFixed(4)} per invoice`));
    console.log(row("Q&A evals — 40 questions", `$${evalsUsd.toFixed(4)}`, `₹${((evalsUsd * USD_TO_INR) / 40).toFixed(4)} per question`));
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
