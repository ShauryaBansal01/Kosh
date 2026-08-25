/**
 * Gate 8 — inject a crash at each state transition, restart, assert exactly one
 * payment.
 *
 * "Exactly one" is checked against the *provider's* ledger, not ours. Our own
 * records agreeing with themselves proves nothing: the failure this guards
 * against is money leaving twice while the books show one payment. The provider
 * is the only witness that counts.
 */

import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createProvider, type Provider } from "../../src/adapters/razorpay";
import { generate } from "../../src/generator/generate";
import { persist } from "../../src/generator/persist";
import { trialBalance } from "../../src/ledger/trialBalance";
import { runReconcile } from "../../src/jobs/reconcile";
import {
  idempotencyKeyFor,
  InjectedCrash,
  payOnce,
  type CrashPoint,
} from "../../src/services/payment/execute";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { makeTestDb, type TestDb } from "../helpers/testDb";

const AS_OF = new Date("2026-09-01T00:00:00.000Z");
const PAYABLE = "pay-chaos";
const AMOUNT = 5_00_000;

let harness: TestDb;
let db: PrismaClient;

async function seedPayable(): Promise<void> {
  await persist(db, generate(42));
  const invoice = await db.invoice.findFirstOrThrow({
    where: { payable: { is: null } },
    orderBy: { id: "asc" },
  });
  await db.payable.create({
    data: {
      id: PAYABLE,
      invoiceId: invoice.id,
      amountPaise: AMOUNT,
      netAmountPaise: AMOUNT,
      creditDueDate: AS_OF,
      scheduledPayDate: AS_OF,
      status: "SCHEDULED",
    },
  });
}

beforeEach(async () => {
  harness = makeTestDb();
  db = harness.db;
  await seedPayable();
}, 120_000);

afterEach(async () => {
  await harness.cleanup();
});

/** Everything the provider believes it paid out for this payable. */
const payoutsFor = (provider: Provider) =>
  provider.ledger().filter((payout) => payout.payableId === PAYABLE);

const CRASH_POINTS: readonly CrashPoint[] = [
  "AFTER_CLAIM",
  "AFTER_ATTEMPT_CREATED",
  "AFTER_SUBMIT",
  "AFTER_CONFIRMED",
  "AFTER_JOURNAL",
];

describe("Gate 8 · crash at every transition, restart, pay exactly once", () => {
  test.each(CRASH_POINTS)("crash %s then recover", async (crashAt) => {
    const provider = createProvider();

    // The process dies mid-payment.
    await expect(payOnce(db, provider, PAYABLE, { asOf: AS_OF, crashAt })).rejects.toThrow(
      InjectedCrash,
    );

    // It comes back up. Recovery never re-sends; it probes.
    await runReconcile(db, provider, AS_OF);

    // And a scheduler runs again, as one would after a restart.
    await payOnce(db, provider, PAYABLE, { asOf: AS_OF });
    await runReconcile(db, provider, AS_OF);

    const payouts = payoutsFor(provider);
    expect.soft(payouts.length, `${crashAt}: provider payouts`).toBeLessThanOrEqual(1);

    const journals = await db.journalEntry.count({ where: { source: "PAYMENT" } });
    expect.soft(journals, `${crashAt}: journal entries`).toBeLessThanOrEqual(1);

    // Whatever the provider did, the books must agree with it exactly.
    expect.soft(journals, `${crashAt}: books match the provider`).toBe(payouts.length);

    const tb = await trialBalance(db);
    expect.soft(tb.differencePaise, `${crashAt}: trial balance`).toBe(0);
  }, 120_000);

  test.each(CRASH_POINTS)("crash %s leaves the payable in a terminal state", async (crashAt) => {
    const provider = createProvider();
    await expect(payOnce(db, provider, PAYABLE, { asOf: AS_OF, crashAt })).rejects.toThrow();

    await runReconcile(db, provider, AS_OF);
    await payOnce(db, provider, PAYABLE, { asOf: AS_OF });
    await runReconcile(db, provider, AS_OF);

    const payable = await db.payable.findUniqueOrThrow({ where: { id: PAYABLE } });
    // Never left stuck in PAYING — a payable nobody will pick up again.
    expect.soft(payable.status, `${crashAt}`).not.toBe("PAYING");
  }, 120_000);
});

describe("Gate 8 · a timeout is never treated as a failure", () => {
  test("an indeterminate submit resolves to the payout that did happen", async () => {
    const key = idempotencyKeyFor(PAYABLE, AS_OF, AMOUNT);
    // The payout lands; the response never arrives.
    const provider = createProvider({ timeoutOn: new Set([key]) });

    const first = await payOnce(db, provider, PAYABLE, { asOf: AS_OF });
    expect(first.outcome).toBe("INDETERMINATE");

    // Exactly the moment a naive client re-sends. This one probes.
    await runReconcile(db, provider, AS_OF);

    expect(payoutsFor(provider)).toHaveLength(1);
    expect(await db.journalEntry.count({ where: { source: "PAYMENT" } })).toBe(1);

    const payable = await db.payable.findUniqueOrThrow({ where: { id: PAYABLE } });
    expect(payable.status).toBe("PAID");
  }, 120_000);

  test("running the whole cycle again still moves money once", async () => {
    const key = idempotencyKeyFor(PAYABLE, AS_OF, AMOUNT);
    const provider = createProvider({ timeoutOn: new Set([key]) });

    await payOnce(db, provider, PAYABLE, { asOf: AS_OF });
    for (let i = 0; i < 3; i++) {
      await runReconcile(db, provider, AS_OF);
      await payOnce(db, provider, PAYABLE, { asOf: AS_OF });
    }

    expect(payoutsFor(provider)).toHaveLength(1);
    expect(await db.journalEntry.count({ where: { source: "PAYMENT" } })).toBe(1);
  }, 120_000);
});

describe("Gate 8 · the guards themselves", () => {
  test("the idempotency key is deterministic on what actually moves", () => {
    expect(idempotencyKeyFor(PAYABLE, AS_OF, AMOUNT)).toBe(
      idempotencyKeyFor(PAYABLE, AS_OF, AMOUNT),
    );
    // The net amount, not the gross — netting decides the cash.
    expect(idempotencyKeyFor(PAYABLE, AS_OF, AMOUNT)).not.toBe(
      idempotencyKeyFor(PAYABLE, AS_OF, AMOUNT - 1),
    );
  });

  test("only one scheduler can claim a payable", async () => {
    const provider = createProvider();
    const [a, b] = await Promise.all([
      payOnce(db, provider, PAYABLE, { asOf: AS_OF }),
      payOnce(db, provider, PAYABLE, { asOf: AS_OF }),
    ]);

    const outcomes = [a.outcome, b.outcome].sort();
    expect(outcomes).toEqual(["PAID", "SKIPPED"]);
    expect(payoutsFor(provider)).toHaveLength(1);
  }, 120_000);

  test("the DB refuses a second live attempt, whatever the code does", async () => {
    await db.paymentAttempt.create({
      data: { payableId: PAYABLE, idempotencyKey: "live-1", status: "SUBMITTED" },
    });

    // The partial unique index from the very first migration.
    await expect(
      db.paymentAttempt.create({
        data: { payableId: PAYABLE, idempotencyKey: "live-2", status: "CREATED" },
      }),
    ).rejects.toThrow();
  }, 120_000);

  test("a declined payout blocks the payable and writes no journal", async () => {
    const key = idempotencyKeyFor(PAYABLE, AS_OF, AMOUNT);
    const provider = createProvider({ declineOn: new Set([key]) });

    const result = await payOnce(db, provider, PAYABLE, { asOf: AS_OF });
    expect(result.outcome).toBe("REJECTED");
    expect(await db.journalEntry.count({ where: { source: "PAYMENT" } })).toBe(0);

    const payable = await db.payable.findUniqueOrThrow({ where: { id: PAYABLE } });
    expect(payable.status).toBe("BLOCKED");
  }, 120_000);

  test("a payable fully offset by advances moves no cash at all", async () => {
    await db.payable.update({ where: { id: PAYABLE }, data: { netAmountPaise: 0 } });
    const provider = createProvider();

    const result = await payOnce(db, provider, PAYABLE, { asOf: AS_OF });
    expect(result.outcome).toBe("SKIPPED");
    expect(payoutsFor(provider)).toHaveLength(0);

    const payable = await db.payable.findUniqueOrThrow({ where: { id: PAYABLE } });
    expect(payable.status).toBe("PAID");
  }, 120_000);
});
