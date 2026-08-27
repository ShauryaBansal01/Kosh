/**
 * `npm run evals` — Gate 9.
 *
 * Tool-selection accuracy and numeric exactness over the 40 golden questions,
 * with the keyword router beside the model so neither number stands alone.
 *
 * `--router keyword` scores the baseline without spending a single API call,
 * which is also how the suite stays runnable when the daily quota is gone.
 */

import "dotenv/config";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { db } from "../src/db";
import { costUsd, GEMINI_MODEL, type GeminiUsage } from "../src/adapters/gemini";
import { recordEvalRun, recordModelUsage } from "./usage";
import { ask, createGeminiNarrator, createGeminiRouter, type Router } from "../src/ai/qa-agent";
import { keywordRouter } from "./keyword-router";

const USD_TO_INR = 88;

type Golden = {
  readonly id: string;
  readonly question: string;
  readonly expectedTool: string;
  readonly expectedParams?: Record<string, unknown>;
};

function loadGolden(): Golden[] {
  const path = join(import.meta.dirname, "../evals/questions.jsonl");
  return readFileSync(path, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Golden);
}

const pct = (n: number, d: number) => `${d === 0 ? 0 : ((n / d) * 100).toFixed(1)}%`;

/**
 * Params count as correct when every expected key matches. Extra keys the model
 * supplied are ignored — a tool's own validator rejects anything harmful, and
 * penalising a superfluous default would measure verbosity, not routing.
 */
function paramsMatch(expected: Record<string, unknown> | undefined, actual: Record<string, unknown>): boolean {
  if (expected === undefined) return true;
  return Object.entries(expected).every(([key, value]) => {
    const got = actual[key];
    return typeof value === "number" ? Number(got) === value : String(got ?? "") === String(value);
  });
}

async function scoreRouting(
  router: Router,
  golden: readonly Golden[],
): Promise<{ correct: number; paramsCorrect: number; wrong: string[]; usage: GeminiUsage[] }> {
  let correct = 0;
  let paramsCorrect = 0;
  const wrong: string[] = [];
  const usage: GeminiUsage[] = [];

  for (const item of golden) {
    try {
      const routed = await router.select(item.question);
      if (routed.usage !== undefined) usage.push(routed.usage);

      if (routed.selection.tool === item.expectedTool) {
        correct++;
        if (paramsMatch(item.expectedParams, routed.selection.params)) paramsCorrect++;
      } else {
        wrong.push(
          `${item.id}  "${item.question}"\n        expected ${item.expectedTool}, chose ${routed.selection.tool}`,
        );
      }
    } catch (error) {
      wrong.push(`${item.id}  routing failed: ${error instanceof Error ? error.message : error}`);
    }
  }

  return { correct, paramsCorrect, wrong, usage };
}

async function main(): Promise<void> {
  const golden = loadGolden();
  const routerFlag = process.argv.indexOf("--router");
  const which = routerFlag === -1 ? "both" : (process.argv[routerFlag + 1] ?? "both");

  console.log(`Q&A evals — ${golden.length} golden questions\n`);

  const baseline = await scoreRouting(keywordRouter, golden);
  console.log(`  Keyword baseline (no model)`);
  console.log(`    tool selection        ${baseline.correct}/${golden.length}  (${pct(baseline.correct, golden.length)})`);
  console.log(`    with correct params   ${baseline.paramsCorrect}/${golden.length}  (${pct(baseline.paramsCorrect, golden.length)})`);

  // Written before the early return, so `--router keyword` still leaves the
  // baseline on record. A model score with nothing to read it against is the
  // one thing P6 does not allow.
  await recordEvalRun(db, {
    router: "keyword",
    questions: golden.length,
    toolCorrect: baseline.correct,
    paramsCorrect: baseline.paramsCorrect,
  });

  if (which === "keyword") {
    console.log(`\n  Baseline misroutes (${baseline.wrong.length})`);
    for (const line of baseline.wrong) console.log(`    ${line}`);
    return;
  }

  const started = Date.now();
  const router = createGeminiRouter({});
  const narrator = createGeminiNarrator({});

  // One pass. Routing accuracy is read off the same call that produces the
  // answer — scoring it separately would double the API spend to learn nothing.
  let correct = 0;
  let paramsCorrect = 0;
  let answered = 0;
  let suppressed = 0;
  let figuresChecked = 0;
  const wrong: string[] = [];
  const suppressions: string[] = [];
  const usage: GeminiUsage[] = [];

  for (const item of golden) {
    const answer = await ask(db, router, narrator, item.question);
    usage.push(...answer.usage);

    const chose = answer.selection?.tool ?? null;
    if (chose === item.expectedTool) {
      correct++;
      if (paramsMatch(item.expectedParams, answer.selection?.params ?? {})) paramsCorrect++;
    } else {
      wrong.push(
        `${item.id}  "${item.question}"
        expected ${item.expectedTool}, chose ${chose ?? "nothing"}`,
      );
    }

    if (answer.suppressed) {
      suppressed++;
      suppressions.push(`${item.id}  ${answer.reason}`);
    } else {
      answered++;
      figuresChecked += answer.provenance?.checked ?? 0;
    }
  }

  console.log(`
  ${GEMINI_MODEL}`);
  console.log(`    tool selection        ${correct}/${golden.length}  (${pct(correct, golden.length)})`);
  console.log(`    with correct params   ${paramsCorrect}/${golden.length}  (${pct(paramsCorrect, golden.length)})`);

  console.log(`
  Provenance — every figure traceable to a tool result`);
  console.log(`    answered              ${answered}/${golden.length}  (${pct(answered, golden.length)})`);
  console.log(`    suppressed            ${suppressed}`);
  console.log(`    figures verified      ${figuresChecked}`);

  if (suppressions.length > 0) {
    console.log(`
  Suppressed (${suppressions.length}) — published in full`);
    for (const line of suppressions) console.log(`    ${line}`);
  }

  if (wrong.length > 0) {
    console.log(`
  Misroutes (${wrong.length}) — published in full`);
    for (const line of wrong) console.log(`    ${line}`);
  }

  const totals = usage.reduce<GeminiUsage>(
    (sum, u) => ({
      promptTokens: sum.promptTokens + u.promptTokens,
      outputTokens: sum.outputTokens + u.outputTokens,
      thinkingTokens: sum.thinkingTokens + u.thinkingTokens,
    }),
    { promptTokens: 0, outputTokens: 0, thinkingTokens: 0 },
  );
  const usd = costUsd(totals, GEMINI_MODEL);

  await recordEvalRun(db, {
    router: GEMINI_MODEL,
    questions: golden.length,
    toolCorrect: correct,
    paramsCorrect,
    answered,
    suppressed,
  });

  await recordModelUsage(db, {
    stage: "qa-evals",
    model: GEMINI_MODEL,
    calls: usage.length,
    usage: totals,
    unitCount: golden.length,
    unitLabel: "question",
  });

  console.log(`\n  Throughput and cost`);
  console.log(`    wall clock            ${((Date.now() - started) / 1000).toFixed(1)}s`);
  console.log(`    tokens                ${totals.promptTokens} in, ${totals.outputTokens} out`);
  console.log(`    cost                  $${usd.toFixed(4)}  (₹${(usd * USD_TO_INR).toFixed(2)})`);
  console.log(`    per question          ₹${((usd * USD_TO_INR) / golden.length).toFixed(4)}`);

}

main()
  .then(() => db.$disconnect())
  .catch(async (error: unknown) => {
    await db.$disconnect();
    console.error(error);
    process.exitCode = 1;
  });
