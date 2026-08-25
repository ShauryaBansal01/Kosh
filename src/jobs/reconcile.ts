/**
 * The reconcile job — ARCHITECTURE §10, hourly.
 *
 * Two passes, in this order: resolve anything still in flight by asking the
 * provider, then catch up any confirmed payment whose journal never landed.
 * Both are idempotent, so running it after a clean shutdown does nothing.
 */

import { startOfDay } from "../domain/period";
import {
  backfillUnpostedPayments,
  releaseOrphanedClaims,
  resolveInFlight,
} from "../services/payment/probe";
import { recordRun, type RunOutcome } from "./runner";
import type { Provider } from "../adapters/razorpay";
import type { PrismaClient } from "../generated/prisma/client";

export type ReconcileResult = {
  readonly run: RunOutcome;
  readonly resolved: number;
  readonly paid: number;
  readonly neverReached: number;
  readonly backfilled: number;
  readonly released: number;
};

export async function runReconcile(
  db: PrismaClient,
  provider: Provider,
  asOf: Date,
): Promise<ReconcileResult> {
  const day = startOfDay(asOf);
  let resolved: Awaited<ReturnType<typeof resolveInFlight>> = [];
  let backfilled: string[] = [];
  let released: string[] = [];

  const run = await recordRun(db, "reconcile", day, async () => {
    resolved = await resolveInFlight(db, provider, day);
    backfilled = await backfillUnpostedPayments(db, day);
    // Last: anything still claimed after the probe pass has no attempt behind it.
    released = await releaseOrphanedClaims(db);
    return resolved.filter((r) => r.resolution === "PAID").length + backfilled.length;
  });

  return {
    run,
    resolved: resolved.length,
    paid: resolved.filter((r) => r.resolution === "PAID").length,
    neverReached: resolved.filter((r) => r.resolution === "NEVER_REACHED_PROVIDER").length,
    backfilled: backfilled.length,
    released: released.length,
  };
}
