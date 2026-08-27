/**
 * `npm run triage` — Gate 5.
 *
 * Runs the batch through propose → verify → apply and prints the AI's
 * classification against the rule engine's on identical data.
 */

import "dotenv/config";
import { db } from "../src/db";
import { createGeminiAgent } from "../src/ai/triage-agent";
import { costUsd, GEMINI_MODEL, type GeminiUsage } from "../src/adapters/gemini";
import { recordModelUsage } from "./usage";
import { DEFAULT_APPLY_POLICY } from "../src/services/triage/applier";
import { buildJobs, runTriage } from "../src/services/triage/run";
import { DEFAULT_POLICY } from "../src/services/grir/policy";
import { evaluateBatch, loadBatch } from "../src/services/grir/run";
import { scoreTriage, type PlantedTypes, type TriageScore } from "./triage-score";
import type { ExceptionType } from "../src/generated/prisma/enums";

const AS_OF = new Date("2026-09-01T00:00:00.000Z");
const USD_TO_INR = 88;

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

async function plantedTypes(): Promise<PlantedTypes> {
  const rows = await db.groundTruth.findMany();
  return new Map(
    rows.map((row) => {
      const parsed = JSON.parse(row.plantedDiscrepancies) as {
        discrepancies: { type: ExceptionType }[];
      };
      return [row.invoiceId, [...new Set(parsed.discrepancies.map((d) => d.type))]];
    }),
  );
}

function printScore(score: TriageScore): void {
  console.log(`\n  ${score.label}`);
  console.log(
    `    exact type-set match  ${score.exactSetMatches}/${score.invoicesScored}  (${pct(score.exactSetRate)})`,
  );
  console.log(
    `    macro precision       ${pct(score.macroPrecision)}   macro recall ${pct(score.macroRecall)}`,
  );
}

function printPerType(score: TriageScore): void {
  console.log(`\n  Per-type — ${score.label}`);
  console.log(
    `    ${"type".padEnd(20)}${"planted".padStart(8)}${"TP".padStart(5)}${"FP".padStart(5)}${"FN".padStart(5)}${"prec".padStart(8)}${"recall".padStart(8)}`,
  );
  for (const row of score.perType) {
    console.log(
      `    ${row.type.padEnd(20)}${String(row.planted).padStart(8)}${String(row.truePositives).padStart(5)}` +
        `${String(row.falsePositives).padStart(5)}${String(row.falseNegatives).padStart(5)}` +
        `${pct(row.precision).padStart(8)}${pct(row.recall).padStart(8)}`,
    );
  }
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const limitFlag = process.argv.indexOf("--limit");
  const limit = limitFlag === -1 ? undefined : Number(process.argv[limitFlag + 1]);
  const modelFlag = process.argv.indexOf("--model");
  const model = modelFlag === -1 ? GEMINI_MODEL : (process.argv[modelFlag + 1] ?? GEMINI_MODEL);

  const batch = await loadBatch(db);
  const evaluation = evaluateBatch(batch, DEFAULT_POLICY);
  const allJobs = buildJobs(batch, evaluation, DEFAULT_POLICY);
  const jobs = limit === undefined ? allJobs : allJobs.slice(0, limit);

  console.log(`AI triage — ${jobs.length} stranded exceptions, model ${model}`);
  if (dryRun) console.log("  (dry run — nothing is posted)");

  const agent = createGeminiAgent({ model });
  const run = await runTriage(db, agent, jobs, {
    applyPolicy: DEFAULT_APPLY_POLICY,
    concurrency: 4,
    now: AS_OF,
    // Progress goes to stderr so `npm run run:triage > report.txt` keeps the
    // report clean while the run stays watchable in the terminal.
    onProgress: (p) => {
      const eta = p.done === 0 ? 0 : ((p.elapsedMs / p.done) * (p.total - p.done)) / 1000;
      process.stderr.write(
        `  [${String(p.done).padStart(3)}/${p.total}] ${p.exceptionRef.padEnd(12)} ` +
          `${p.resolution.padEnd(5)} ${p.detail.slice(0, 60).padEnd(60)} eta ${eta.toFixed(0)}s
`,
      );
    },
    ...(dryRun ? { dryRun: true } : {}),
  });

  const planted = await plantedTypes();

  const ai = scoreTriage("AI (propose → verify)", run.outcomes, planted, (o) =>
    o.verdict?.result === "PASS" ? (o.proposal?.type ?? null) : null,
  );
  const rules = scoreTriage("Rules baseline", run.outcomes, planted, (o) => o.ruleType);

  printScore(rules);
  printScore(ai);
  printPerType(ai);

  console.log(`\n  Confidence calibration — ${ai.label}`);
  console.log(
    `    ${"bucket".padEnd(12)}${"n".padStart(5)}${"correct".padStart(9)}${"accuracy".padStart(10)}${"mean conf".padStart(11)}`,
  );
  for (const bucket of ai.calibration) {
    console.log(
      `    ${bucket.label.padEnd(12)}${String(bucket.count).padStart(5)}${String(bucket.correct).padStart(9)}` +
        `${pct(bucket.accuracy).padStart(10)}${bucket.meanConfidence.toFixed(2).padStart(11)}`,
    );
  }

  console.log(`\n  Disposition`);
  console.log(
    `    auto-applied          ${ai.autoApplied}/${ai.exceptionsScored}  (${pct(ai.autoApplyRate)})`,
  );
  console.log(`    verifier rejected     ${ai.verifierRejected}`);
  console.log(`    agent errors          ${ai.agentErrors}`);

  console.log(`\n  Misclassifications (${ai.misclassifications.length}) — published in full`);
  for (const miss of ai.misclassifications) {
    console.log(
      `    ${miss.exceptionRef.padEnd(12)} planted ${miss.planted.join("+").padEnd(22)} proposed ${String(miss.proposed).padEnd(20)} conf ${miss.confidence?.toFixed(2) ?? "—"}`,
    );
    if (miss.rationale) console.log(`      "${miss.rationale.slice(0, 150)}"`);
    if (miss.verdict !== "PASS") console.log(`      verdict: ${miss.verdict.slice(0, 150)}`);
  }

  const usage = run.outcomes.reduce<GeminiUsage>(
    (sum, o) => ({
      promptTokens: sum.promptTokens + (o.usage?.promptTokens ?? 0),
      outputTokens: sum.outputTokens + (o.usage?.outputTokens ?? 0),
      thinkingTokens: sum.thinkingTokens + (o.usage?.thinkingTokens ?? 0),
    }),
    { promptTokens: 0, outputTokens: 0, thinkingTokens: 0 },
  );
  const usd = costUsd(usage, model);
  const invoices = batch.invoices.length;

  // Calls that actually reached the model. A quota-exhausted run leaves outcomes
  // with no usage, and counting those would price work that never happened.
  const calls = run.outcomes.filter((o) => o.usage !== undefined).length;
  await recordModelUsage(db, {
    stage: "triage",
    model,
    calls,
    usage,
    unitCount: invoices,
    unitLabel: "invoice",
  });

  console.log(`\n  Throughput and cost`);
  console.log(`    wall clock            ${(run.wallClockMs / 1000).toFixed(1)}s for ${jobs.length} exceptions`);
  console.log(`    model calls           ${calls} of ${jobs.length} exceptions reached the model`);
  console.log(
    `    tokens                ${usage.promptTokens} in, ${usage.outputTokens} out, ${usage.thinkingTokens} thinking`,
  );
  console.log(`    cost                  $${usd.toFixed(4)}  (₹${(usd * USD_TO_INR).toFixed(2)})`);
  console.log(
    `    per invoice           $${(usd / invoices).toFixed(6)}  (₹${((usd * USD_TO_INR) / invoices).toFixed(4)}) across ${invoices} invoices`,
  );
}

main()
  .then(() => db.$disconnect())
  .catch(async (error: unknown) => {
    await db.$disconnect();
    console.error(error);
    process.exitCode = 1;
  });
