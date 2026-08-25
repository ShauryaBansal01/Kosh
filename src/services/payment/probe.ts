/**
 * Resolving anything left mid-flight. The recovery path never sends a payout.
 *
 * After a crash, an attempt sitting in CREATED is indistinguishable from one in
 * SUBMITTED: the process died without recording what it did, and the request may
 * or may not have reached the provider. There is no way to tell from our own
 * state, so we do not guess — we ask.
 *
 * That is the whole of P5. Re-sending "because it probably didn't go through" is
 * the single mistake that pays a vendor twice, and it is exactly the mistake a
 * crash makes tempting.
 */

import { postPayment } from "./execute";
import type { Provider } from "../../adapters/razorpay";
import type { PrismaClient } from "../../generated/prisma/client";

export type ResolvedAttempt = {
  readonly payableId: string;
  readonly idempotencyKey: string;
  readonly resolution: "PAID" | "REJECTED" | "NEVER_REACHED_PROVIDER" | "ALREADY_SETTLED";
};

/** Anything not in a terminal state, in a terminal-state-per-payable sense. */
const LIVE = ["CREATED", "SUBMITTED", "INDETERMINATE"] as const;

export async function resolveInFlight(
  db: PrismaClient,
  provider: Provider,
  asOf: Date,
): Promise<ResolvedAttempt[]> {
  const attempts = await db.paymentAttempt.findMany({
    where: { status: { in: [...LIVE] } },
    include: { payable: { include: { invoice: true } } },
    orderBy: { idempotencyKey: "asc" },
  });

  const resolved: ResolvedAttempt[] = [];

  for (const attempt of attempts) {
    const outcome = await provider.probe(attempt.idempotencyKey);

    // The provider has never heard of this key: the request did not land, and
    // the payable is safe to schedule again. This is the *only* branch where
    // re-sending later is legitimate, and it is legitimate precisely because the
    // provider told us so rather than because we assumed it.
    if (outcome === null) {
      await db.paymentAttempt.update({
        where: { idempotencyKey: attempt.idempotencyKey },
        data: { status: "REJECTED" },
      });
      await db.payable.update({
        where: { id: attempt.payableId },
        data: { status: "SCHEDULED" },
      });
      resolved.push({
        payableId: attempt.payableId,
        idempotencyKey: attempt.idempotencyKey,
        resolution: "NEVER_REACHED_PROVIDER",
      });
      continue;
    }

    if (outcome.outcome === "REJECTED") {
      await db.paymentAttempt.update({
        where: { idempotencyKey: attempt.idempotencyKey },
        data: { status: "REJECTED" },
      });
      await db.payable.update({
        where: { id: attempt.payableId },
        data: { status: "BLOCKED" },
      });
      resolved.push({
        payableId: attempt.payableId,
        idempotencyKey: attempt.idempotencyKey,
        resolution: "REJECTED",
      });
      continue;
    }

    // The money moved. Catch the books up — idempotently, because this may be a
    // second pass over an attempt whose journal was already written.
    await db.paymentAttempt.update({
      where: { idempotencyKey: attempt.idempotencyKey },
      data: { status: "CONFIRMED", providerRef: outcome.providerRef },
    });

    await postPayment(db, {
      payableId: attempt.payableId,
      vendorId: attempt.payable.invoice.vendorId,
      netAmountPaise: attempt.payable.netAmountPaise,
      providerRef: outcome.providerRef,
      asOf,
    });

    await db.payable.update({ where: { id: attempt.payableId }, data: { status: "PAID" } });

    resolved.push({
      payableId: attempt.payableId,
      idempotencyKey: attempt.idempotencyKey,
      resolution: "PAID",
    });
  }

  return resolved;
}

/**
 * A payable claimed but never attempted — the crash-after-CAS window.
 *
 * The claim moved it to PAYING and the process died before any attempt row
 * existed. Nothing was submitted, because submission happens strictly after the
 * attempt is written, so releasing it is safe. Without this it sits in PAYING
 * forever: the CAS will not re-claim it and the probe has no key to ask about.
 * Stranded, silent, and unpaid.
 */
export async function releaseOrphanedClaims(db: PrismaClient): Promise<string[]> {
  const claimed = await db.payable.findMany({
    where: { status: "PAYING" },
    include: { attempts: true },
    orderBy: { id: "asc" },
  });

  const released: string[] = [];

  for (const payable of claimed) {
    // Any attempt at all means the probe path owns this one, not us.
    if (payable.attempts.length > 0) continue;

    await db.payable.update({ where: { id: payable.id }, data: { status: "SCHEDULED" } });
    released.push(payable.id);
  }

  return released;
}

/**
 * A confirmed attempt whose journal never got written — the crash-after-confirm
 * window. Found by looking for the entry rather than by trusting a flag.
 */
export async function backfillUnpostedPayments(
  db: PrismaClient,
  asOf: Date,
): Promise<string[]> {
  const confirmed = await db.paymentAttempt.findMany({
    where: { status: "CONFIRMED", providerRef: { not: null } },
    include: { payable: { include: { invoice: true } } },
    orderBy: { idempotencyKey: "asc" },
  });

  const backfilled: string[] = [];

  for (const attempt of confirmed) {
    if (attempt.providerRef === null) continue;

    const existing = await db.journalEntry.findUnique({
      where: { journalRef: attempt.providerRef },
    });
    if (existing !== null) {
      if (attempt.payable.status !== "PAID") {
        await db.payable.update({ where: { id: attempt.payableId }, data: { status: "PAID" } });
      }
      continue;
    }

    await postPayment(db, {
      payableId: attempt.payableId,
      vendorId: attempt.payable.invoice.vendorId,
      netAmountPaise: attempt.payable.netAmountPaise,
      providerRef: attempt.providerRef,
      asOf,
    });
    await db.payable.update({ where: { id: attempt.payableId }, data: { status: "PAID" } });
    backfilled.push(attempt.payableId);
  }

  return backfilled;
}
