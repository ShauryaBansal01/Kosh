/**
 * Paying a payable, once.
 *
 * ARCHITECTURE §8, and P5: at-least-once delivery into an idempotent sink.
 * Every guard here exists because one specific way of losing money exists:
 *
 *   two schedulers claim one payable   CAS — one row affected or abort
 *   a retry pays twice                 deterministic key, sent to the provider
 *   an application bug opens a second  partial unique index, enforced at the DB
 *   a timeout hides the outcome        INDETERMINATE, resolved by probe only
 *   a webhook posts the journal twice  unique journalRef
 *
 * The journal is written only after the provider confirms. Posting on submit
 * would book a payment that may never have happened; posting optimistically and
 * reversing later would mean the books briefly lie, which P2 does not allow.
 */

import { createHash } from "node:crypto";
import { paise } from "../../domain/money";
import { ACCOUNTS_PAYABLE, BANK } from "../../ledger/accounts";
import { post } from "../../ledger/post";
import { ProviderTimeout, type Provider } from "../../adapters/razorpay";
import type { PrismaClient } from "../../generated/prisma/client";

/**
 * Deterministic on what actually moves. Two runs of the same scheduled payment
 * produce the same key, so the provider recognises the second as the first.
 * The *net* amount, not the gross — netting is what decides the cash.
 */
export function idempotencyKeyFor(
  payableId: string,
  payDate: Date,
  netAmountPaise: number,
): string {
  return createHash("sha256")
    .update(`${payableId}|${payDate.toISOString().slice(0, 10)}|${netAmountPaise}`)
    .digest("hex")
    .slice(0, 32);
}

export type PayResult =
  | { readonly outcome: "PAID"; readonly providerRef: string; readonly entryId: string }
  | { readonly outcome: "REJECTED"; readonly reason: string }
  | { readonly outcome: "INDETERMINATE"; readonly idempotencyKey: string }
  | { readonly outcome: "SKIPPED"; readonly reason: string };

/**
 * Injected so the chaos test can stop the process between any two steps.
 * In production it is never supplied.
 */
export type CrashPoint =
  | "AFTER_CLAIM"
  | "AFTER_ATTEMPT_CREATED"
  | "AFTER_SUBMIT"
  | "AFTER_CONFIRMED"
  | "AFTER_JOURNAL";

export class InjectedCrash extends Error {
  constructor(readonly at: CrashPoint) {
    super(`crash injected at ${at}`);
    this.name = "InjectedCrash";
  }
}

export type PayOptions = {
  readonly crashAt?: CrashPoint;
  readonly asOf: Date;
};

const crashIf = (options: PayOptions, point: CrashPoint): void => {
  if (options.crashAt === point) throw new InjectedCrash(point);
};

/** Records the money leaving. Written once, keyed on the provider's own ref. */
async function postPayment(
  db: PrismaClient,
  input: {
    payableId: string;
    vendorId: string;
    netAmountPaise: number;
    providerRef: string;
    asOf: Date;
  },
): Promise<string> {
  const entry = await post(db, {
    entryDate: input.asOf,
    source: "PAYMENT",
    accrualClass: "EVENT",
    idempotencyKey: `payment:${input.providerRef}`,
    journalRef: input.providerRef,
    memo: `Payment of ${input.payableId}`,
    lines: [
      {
        accountCode: ACCOUNTS_PAYABLE,
        debitPaise: paise(input.netAmountPaise),
        creditPaise: paise(0),
        vendorId: input.vendorId,
      },
      {
        accountCode: BANK,
        debitPaise: paise(0),
        creditPaise: paise(input.netAmountPaise),
        vendorId: input.vendorId,
      },
    ],
  });
  return entry.id;
}

export async function payOnce(
  db: PrismaClient,
  provider: Provider,
  payableId: string,
  options: PayOptions,
): Promise<PayResult> {
  const payable = await db.payable.findUniqueOrThrow({
    where: { id: payableId },
    include: { invoice: true },
  });

  if (payable.netAmountPaise === 0) {
    await db.payable.update({ where: { id: payableId }, data: { status: "PAID" } });
    return { outcome: "SKIPPED", reason: "fully offset by advances — no cash moves" };
  }

  // 1. CAS. Exactly one row, or somebody else already has it.
  const claim = await db.payable.updateMany({
    where: { id: payableId, status: "SCHEDULED" },
    data: { status: "PAYING" },
  });
  if (claim.count !== 1) {
    return { outcome: "SKIPPED", reason: `not claimable from status ${payable.status}` };
  }
  crashIf(options, "AFTER_CLAIM");

  const key = idempotencyKeyFor(
    payableId,
    payable.scheduledPayDate ?? options.asOf,
    payable.netAmountPaise,
  );

  // 2. One live attempt per payable — the partial unique index enforces it even
  //    if this code is wrong.
  //
  //    ORDERING INVARIANT: the attempt row is written strictly before any
  //    submission. `releaseOrphanedClaims` in probe.ts depends on it — a payable
  //    in PAYING with no attempt is treated as never submitted and released back
  //    to SCHEDULED. Submit before writing this row and that release will hand
  //    out a second payout for money already gone.
  await db.paymentAttempt.upsert({
    where: { idempotencyKey: key },
    create: { payableId, idempotencyKey: key, status: "CREATED" },
    update: {},
  });
  crashIf(options, "AFTER_ATTEMPT_CREATED");

  let response;
  try {
    await db.paymentAttempt.update({
      where: { idempotencyKey: key },
      data: { status: "SUBMITTED" },
    });
    response = await provider.submit({
      idempotencyKey: key,
      payableId,
      amountPaise: payable.netAmountPaise,
    });
    crashIf(options, "AFTER_SUBMIT");
  } catch (error) {
    if (error instanceof InjectedCrash) throw error;

    // 3. The outcome is unknown, not failed. Recorded as such and left for the
    //    probe — re-sending here is how money moves twice.
    if (error instanceof ProviderTimeout) {
      await db.paymentAttempt.update({
        where: { idempotencyKey: key },
        data: { status: "INDETERMINATE" },
      });
      return { outcome: "INDETERMINATE", idempotencyKey: key };
    }
    throw error;
  }

  if (response.outcome === "REJECTED") {
    await db.paymentAttempt.update({
      where: { idempotencyKey: key },
      data: { status: "REJECTED" },
    });
    await db.payable.update({ where: { id: payableId }, data: { status: "BLOCKED" } });
    return { outcome: "REJECTED", reason: response.reason };
  }

  await db.paymentAttempt.update({
    where: { idempotencyKey: key },
    data: { status: "CONFIRMED", providerRef: response.providerRef },
  });
  crashIf(options, "AFTER_CONFIRMED");

  // 4. Only now does the ledger hear about it.
  const entryId = await postPayment(db, {
    payableId,
    vendorId: payable.invoice.vendorId,
    netAmountPaise: payable.netAmountPaise,
    providerRef: response.providerRef,
    asOf: options.asOf,
  });
  crashIf(options, "AFTER_JOURNAL");

  await db.payable.update({ where: { id: payableId }, data: { status: "PAID" } });

  return { outcome: "PAID", providerRef: response.providerRef, entryId };
}

export { postPayment };
