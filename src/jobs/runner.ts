/**
 * Job scaffolding: the run ledger and the watermarks.
 *
 * Two things make a job safe to run twice, and they are different. The
 * idempotency key on each journal stops a duplicate *entry*. The watermark stops
 * duplicate *work* — without it a daily job re-derives every day since the
 * beginning of time on every run, and only the ledger's key check saves it.
 *
 * Watermarks are advanced by `ledger.post` inside the same transaction as the
 * entry they describe (ARCHITECTURE §7 step 6). Nothing here advances one
 * separately, because a crash between the post and the advance is exactly how an
 * accrual gets booked twice.
 */

import { startOfDay } from "../domain/period";
import type { PrismaClient } from "../generated/prisma/client";
import type { Cadence } from "../generated/prisma/enums";

/**
 * Single-owner partitioning (ARCHITECTURE §10): every source belongs to exactly
 * one cadence. A source eligible for two runs is the overlap bug — the same
 * expense booked twice by two jobs, invisible because both entries balance.
 */
export const SOURCE_OWNER: Readonly<Record<string, Cadence>> = {
  GRIR_EVENT: "DAILY",
  PREPAID_AMORTISATION: "DAILY",
  INCURRED_NOT_INVOICED: "MONTHLY",
};

export function ownerOf(sourceType: string): Cadence {
  const cadence = SOURCE_OWNER[sourceType];
  if (cadence === undefined) {
    throw new Error(`jobs: "${sourceType}" belongs to no cadence — it would never run`);
  }
  return cadence;
}

export function assertOwnedBy(sourceType: string, cadence: Cadence): void {
  const owner = ownerOf(sourceType);
  if (owner !== cadence) {
    throw new Error(
      `jobs: ${cadence} tried to accrue ${sourceType}, which ${owner} owns — ` +
        `two cadences on one source is how an expense gets booked twice`,
    );
  }
}

export async function watermarkFor(
  db: PrismaClient,
  sourceType: string,
  cadence: Cadence,
): Promise<Date | null> {
  assertOwnedBy(sourceType, cadence);
  const mark = await db.accrualWatermark.findUnique({
    where: { sourceType_cadence: { sourceType, cadence } },
  });
  return mark?.accruedThrough ?? null;
}

export type RunOutcome = {
  readonly runKey: string;
  readonly entriesPosted: number;
  readonly alreadyRan: boolean;
};

/**
 * Records the run and returns what it did. `runKey` is deterministic on (job,
 * date), so a second invocation for the same day is visible as such rather than
 * looking like a fresh run that happened to post nothing.
 */
export async function recordRun(
  db: PrismaClient,
  job: string,
  asOf: Date,
  work: () => Promise<number>,
): Promise<RunOutcome> {
  const day = startOfDay(asOf);
  const runKey = `${job}:${day.toISOString().slice(0, 10)}`;

  const prior = await db.jobRun.findUnique({ where: { runKey } });

  const started = await db.jobRun.upsert({
    where: { runKey },
    create: { job, runKey, asOf: day, status: "RUNNING" },
    update: { status: "RUNNING", finishedAt: null },
  });

  try {
    const entriesPosted = await work();
    await db.jobRun.update({
      where: { id: started.id },
      data: { status: "COMPLETED", finishedAt: new Date(), entriesPosted },
    });
    return { runKey, entriesPosted, alreadyRan: prior !== null };
  } catch (error) {
    await db.jobRun.update({
      where: { id: started.id },
      data: { status: "FAILED", finishedAt: new Date() },
    });
    throw error;
  }
}
