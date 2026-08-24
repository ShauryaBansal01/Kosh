/**
 * Gate 6 — the four assertions from PHASES.md, against a real database.
 *
 *   run daily 30x over a synthetic month  → trial balance = 0 throughout
 *   run any job twice                     → identical ledger state
 *   skip three days then run              → three separate entries
 *   month close blocked when TB != 0
 *
 * The last one needs a broken ledger to be worth anything, and `ledger.post`
 * will not produce one — so the test corrupts the journal directly. That is the
 * only way to find out whether the guard fires, and a close gate that has only
 * ever seen balanced books is not a gate.
 */

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { addDays } from "../../src/domain/period";
import { generate } from "../../src/generator/generate";
import { persist } from "../../src/generator/persist";
import { trialBalance } from "../../src/ledger/trialBalance";
import { runDaily } from "../../src/jobs/daily";
import { runMonthly } from "../../src/jobs/monthly";
import { assertOwnedBy, ownerOf } from "../../src/jobs/runner";
import {
  evaluateBatch,
  loadBatch,
  persistEvaluation,
  type Batch,
} from "../../src/services/grir/run";
import { DEFAULT_POLICY } from "../../src/services/grir/policy";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { makeTestDb, type TestDb } from "../helpers/testDb";

const utc = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const START = utc("2026-06-01");

let harness: TestDb;
let db: PrismaClient;
let batch: Batch;

beforeAll(async () => {
  harness = makeTestDb();
  db = harness.db;
  await persist(db, generate(42));
  batch = await loadBatch(db);
  await persistEvaluation(db, evaluateBatch(batch, DEFAULT_POLICY), batch, DEFAULT_POLICY, START);
}, 120_000);

afterAll(async () => {
  await harness.cleanup();
});

describe("Gate 6 · single-owner partitioning", () => {
  test("every source belongs to exactly one cadence", () => {
    expect(ownerOf("GRIR_EVENT")).toBe("DAILY");
    expect(ownerOf("PREPAID_AMORTISATION")).toBe("DAILY");
    expect(ownerOf("INCURRED_NOT_INVOICED")).toBe("MONTHLY");
  });

  test("a cadence reaching for a source it does not own is refused", () => {
    // The overlap bug: the same expense booked twice by two jobs, invisible
    // because both entries balance.
    expect(() => assertOwnedBy("INCURRED_NOT_INVOICED", "DAILY")).toThrow(/MONTHLY owns/);
    expect(() => assertOwnedBy("PREPAID_AMORTISATION", "MONTHLY")).toThrow(/DAILY owns/);
  });

  test("an unregistered source is refused rather than silently never running", () => {
    expect(() => ownerOf("SOMETHING_NOBODY_CLAIMED")).toThrow(/belongs to no cadence/);
  });
});

describe("Gate 6 · 30 daily runs, trial balance zero throughout", () => {
  const differences: number[] = [];

  test("runs 30 consecutive days", async () => {
    for (let day = 0; day < 30; day++) {
      await runDaily(db, batch, addDays(START, day));
      differences.push((await trialBalance(db)).differencePaise);
    }
    expect(differences).toHaveLength(30);
  }, 180_000);

  test("the trial balance was zero after every single run", () => {
    // Checked per day, not once at the end: an imbalance that opens and closes
    // inside the month would otherwise never be seen.
    expect(differences.filter((d) => d !== 0)).toEqual([]);
  });

  test("the month actually posted something", async () => {
    expect(await db.journalEntry.count()).toBeGreaterThan(100);
  });

  test("prepaid balances are recognised before they amortise — 1200 never goes negative", async () => {
    const tb = await trialBalance(db);
    const prepaid = tb.rows.find((row) => row.accountCode === "1200");
    expect(prepaid).toBeDefined();
    expect(prepaid!.balancePaise).toBeGreaterThan(0);
  });
});

describe("Gate 6 · running a job twice leaves the ledger identical", () => {
  test("re-running the same 30 days posts nothing new", async () => {
    const before = await db.journalEntry.count();
    const linesBefore = await db.journalLine.count();

    for (let day = 0; day < 30; day++) {
      await runDaily(db, batch, addDays(START, day));
    }

    expect(await db.journalEntry.count()).toBe(before);
    expect(await db.journalLine.count()).toBe(linesBefore);
  }, 180_000);

  test("and reports zero entries posted, not a phantom workload", async () => {
    const outcome = await runDaily(db, batch, addDays(START, 10));
    expect(outcome.entriesPosted).toBe(0);
    expect(outcome.alreadyRan).toBe(true);
  });

  test("the trial balance is still zero", async () => {
    expect((await trialBalance(db)).differencePaise).toBe(0);
  });
});

describe("Gate 6 · skipping days then catching up", () => {
  let scratch: TestDb;
  let scratchDb: PrismaClient;
  let emptyBatch: Batch;

  beforeAll(async () => {
    // A database with one prepaid contract and no purchase orders, so the only
    // thing the daily job can do is amortise.
    scratch = makeTestDb();
    scratchDb = scratch.db;
    await scratchDb.prepaidItem.create({
      data: {
        id: "pre-skip",
        description: "Licence",
        expenseCode: "6000",
        totalPaise: 100_001,
        startDate: utc("2026-06-01"),
        endDate: utc("2026-06-30"),
      },
    });
    emptyBatch = await loadBatch(scratchDb);
  }, 120_000);

  afterAll(async () => {
    await scratch.cleanup();
  });

  test("three skipped days produce three separate entries, one per day", async () => {
    await runDaily(scratchDb, emptyBatch, utc("2026-06-10"));
    const afterCatchUpStart = await scratchDb.journalEntry.count();

    // Nothing runs on the 11th, 12th or 13th. The job wakes on the 14th.
    await runDaily(scratchDb, emptyBatch, utc("2026-06-14"));

    const created = await scratchDb.journalEntry.findMany({
      where: { source: "ACCRUAL_DAILY", idempotencyKey: { startsWith: "prepaid:pre-skip:" } },
      orderBy: { entryDate: "asc" },
    });

    expect(await scratchDb.journalEntry.count()).toBe(afterCatchUpStart + 4);
    expect(created.slice(-4).map((e) => e.entryDate)).toEqual([
      utc("2026-06-11"),
      utc("2026-06-12"),
      utc("2026-06-13"),
      utc("2026-06-14"),
    ]);
  }, 60_000);

  test("per-day amortisation is correct — catching up equals never falling behind", async () => {
    const lines = await scratchDb.journalLine.findMany({
      where: { accountCode: "6000", entry: { is: { source: "ACCRUAL_DAILY" } } },
    });

    // 100001 paise over 30 days: every slice is 3333 or 3334, never a lump.
    for (const line of lines) {
      expect.soft(line.debitPaise).toBeGreaterThanOrEqual(3_333);
      expect.soft(line.debitPaise).toBeLessThanOrEqual(3_334);
    }
  });

  test("running to the end of the contract amortises the total exactly", async () => {
    await runDaily(scratchDb, emptyBatch, utc("2026-06-30"));

    const expense = await scratchDb.journalLine.aggregate({
      where: { accountCode: "6000" },
      _sum: { debitPaise: true },
    });
    const prepaid = await trialBalance(scratchDb);

    expect(expense._sum.debitPaise).toBe(100_001);
    // Recognised 100001, consumed 100001 — nothing stranded in 1200.
    expect(prepaid.rows.find((r) => r.accountCode === "1200")?.balancePaise).toBe(0);
  }, 60_000);
});

describe("Gate 6 · the monthly close", () => {
  test("sweeps incurred-not-invoiced as an ESTIMATE", async () => {
    const result = await runMonthly(db, utc("2026-06-30"));

    expect(result.sweptLines).toBeGreaterThan(0);
    expect(result.sweptPaise).toBeGreaterThan(0);

    const entry = await db.journalEntry.findUniqueOrThrow({
      where: { idempotencyKey: "sweep:ini:2026-06" },
    });
    expect(entry.accrualClass).toBe("ESTIMATE");
  }, 60_000);

  test("the reversal exists immediately, dated period-end + 1", async () => {
    const entry = await db.journalEntry.findUniqueOrThrow({
      where: { idempotencyKey: "sweep:ini:2026-06" },
    });
    const reversal = await db.journalEntry.findUniqueOrThrow({
      where: { reversalOfId: entry.id },
    });

    expect(entry.reversesOnDate).toEqual(utc("2026-07-01"));
    expect(reversal.entryDate).toEqual(utc("2026-07-01"));
    expect(reversal.source).toBe("REVERSAL");
  });

  test("the period is locked once it balances", async () => {
    const period = await db.period.findUniqueOrThrow({ where: { periodKey: "2026-06" } });
    expect(period.status).toBe("LOCKED");
  });

  test("the trial balance is still zero after the close", async () => {
    expect((await trialBalance(db)).differencePaise).toBe(0);
  });

  test("the liability exists in June and is gone in July", async () => {
    // The thesis in ARCHITECTURE §1: goods accepted in August with an invoice
    // arriving in September are a real liability that no bank statement shows.
    // An ESTIMATE says so for the period it belongs to, then gets out of the way
    // — which is exactly what an EVENT must never do.
    const june = await trialBalance(db, { asOf: utc("2026-06-30") });
    const july = await trialBalance(db, { asOf: utc("2026-07-31") });

    const accrued = (tb: Awaited<ReturnType<typeof trialBalance>>) =>
      Math.abs(tb.rows.find((row) => row.accountCode === "2200")?.balancePaise ?? 0);

    expect(accrued(june)).toBeGreaterThan(0);
    expect(accrued(july)).toBe(0);

    // And the books balance at both points, not just at the end.
    expect(june.differencePaise).toBe(0);
    expect(july.differencePaise).toBe(0);
  });

  test("EVENT and SYSTEMATIC entries never spawned a reversal", async () => {
    const reversedNonEstimates = await db.journalEntry.count({
      where: {
        accrualClass: { in: ["EVENT", "SYSTEMATIC"] },
        reversesOnDate: { not: null },
      },
    });
    expect(reversedNonEstimates).toBe(0);
  });
});

describe("Gate 6 · a period cannot close on a lie", () => {
  let broken: TestDb;
  let brokenDb: PrismaClient;

  beforeAll(async () => {
    broken = makeTestDb();
    brokenDb = broken.db;

    // Corrupt the journal directly. ledger.post refuses to produce an unbalanced
    // entry, so the only way to test the close gate is to break the books behind
    // its back — which is also the only way this could happen in reality.
    const entry = await brokenDb.journalEntry.create({
      data: {
        entryDate: utc("2026-06-15"),
        periodKey: "2026-06",
        source: "OPENING_BALANCE",
        accrualClass: "EVENT",
        idempotencyKey: "corrupt:one-sided",
        memo: "A debit with no credit",
      },
    });
    await brokenDb.journalLine.create({
      data: { entryId: entry.id, accountCode: "1000", debitPaise: 50_000, creditPaise: 0 },
    });
  }, 120_000);

  afterAll(async () => {
    await broken.cleanup();
  });

  test("the books really are out of balance", async () => {
    expect((await trialBalance(brokenDb)).differencePaise).toBe(50_000);
  });

  test("the close is blocked and says by how much", async () => {
    const result = await runMonthly(brokenDb, utc("2026-06-30"));

    expect(result.locked).toBe(false);
    expect(result.trialBalanceDifference).toBe(50_000);
    expect(result.blockedReason).toMatch(/out by 50000/);
  }, 60_000);

  test("and the period is left open rather than closed on a wrong number", async () => {
    const period = await brokenDb.period.findUnique({ where: { periodKey: "2026-06" } });
    expect(period?.status ?? "OPEN").not.toBe("LOCKED");
  });
});
