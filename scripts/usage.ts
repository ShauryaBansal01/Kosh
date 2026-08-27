/**
 * Recording what an AI stage actually spent.
 *
 * The metrics harness runs triage and evals as child processes, so it cannot see
 * the usage they measure. Before this, that gap was closed by pasting two
 * constants into the report — which meant `npm run metrics` printed a cost for
 * "112 exceptions" on a run where 35 exceptions had been triaged, and printed a
 * Q&A cost on runs where no question was ever asked. The README claims the
 * report regenerates every number in it; those two were the exceptions.
 *
 * Token counts are written by the run that spent them and read back by the
 * report, which converts to rupees using the published rate in adapters/gemini.
 * A stage that has not run has no row, and the report says so rather than
 * quoting a figure from memory (DECISIONS D65).
 */

import type { GeminiUsage } from "../src/adapters/gemini";
import type { PrismaClient } from "../src/generated/prisma/client";

export type UsageStage = "triage" | "qa-evals";

export type RecordedUsage = {
  readonly stage: UsageStage;
  readonly model: string;
  readonly calls: number;
  readonly usage: GeminiUsage;
  /** Invoices for triage, questions for evals — the denominator of the unit cost. */
  readonly unitCount: number;
  readonly unitLabel: string;
};

export type RecordedEval = {
  readonly router: string;
  readonly questions: number;
  readonly toolCorrect: number;
  readonly paramsCorrect: number;
  /** Absent for the keyword baseline, which routes but never narrates. */
  readonly answered?: number;
  readonly suppressed?: number;
};

export async function recordEvalRun(db: PrismaClient, recorded: RecordedEval): Promise<void> {
  const fields = {
    questions: recorded.questions,
    toolCorrect: recorded.toolCorrect,
    paramsCorrect: recorded.paramsCorrect,
    answered: recorded.answered ?? null,
    suppressed: recorded.suppressed ?? null,
    measuredAt: new Date(),
  };

  await db.evalRun.upsert({
    where: { router: recorded.router },
    create: { router: recorded.router, ...fields },
    update: fields,
  });
}

export async function recordModelUsage(
  db: PrismaClient,
  recorded: RecordedUsage,
): Promise<void> {
  const fields = {
    model: recorded.model,
    calls: recorded.calls,
    promptTokens: recorded.usage.promptTokens,
    outputTokens: recorded.usage.outputTokens,
    thinkingTokens: recorded.usage.thinkingTokens,
    unitCount: recorded.unitCount,
    unitLabel: recorded.unitLabel,
    measuredAt: new Date(),
  };

  // Last measurement wins. A re-run replaces its predecessor rather than
  // accumulating, so the figure always describes one complete pass.
  await db.modelUsage.upsert({
    where: { stage: recorded.stage },
    create: { stage: recorded.stage, ...fields },
    update: fields,
  });
}
