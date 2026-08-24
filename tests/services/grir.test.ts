/**
 * Gate 4 — the loop over the real 200-invoice batch.
 *
 * Runs it once in beforeAll and asserts against the result, because the point of
 * the gate is the batch, not a fixture.
 */

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { generate } from "../../src/generator/generate";
import { persist } from "../../src/generator/persist";
import { trialBalance } from "../../src/ledger/trialBalance";
import { grIrAging, bucketFor } from "../../src/services/grir/aging";
import {
  APPROVE_ALL_POLICY,
  DEFAULT_POLICY,
  EXACT_ONLY_POLICY,
  LOOSE_POLICY,
} from "../../src/services/grir/policy";
import {
  evaluateBatch,
  loadBatch,
  persistEvaluation,
  postBatchEvents,
  type Batch,
} from "../../src/services/grir/run";
import { scoreEvaluation, type PlantedLabel } from "../../scripts/score";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { makeTestDb, type TestDb } from "../helpers/testDb";

const AS_OF = new Date("2026-09-01T00:00:00.000Z");

let harness: TestDb;
let db: PrismaClient;
let batch: Batch;
let labels: PlantedLabel[];
let quarantined: number;

beforeAll(async () => {
  harness = makeTestDb();
  db = harness.db;

  await persist(db, generate(42));
  batch = await loadBatch(db);
  quarantined = await postBatchEvents(db, batch);

  const operating = evaluateBatch(batch, DEFAULT_POLICY);
  await persistEvaluation(db, operating, batch, DEFAULT_POLICY, AS_OF);

  labels = (await db.groundTruth.findMany()).map((row) => {
    const parsed = JSON.parse(row.plantedDiscrepancies) as {
      isClean: boolean;
      discrepancies: { expectedPaise: number | null; invoicedPaise: number | null }[];
    };
    return {
      invoiceId: row.invoiceId,
      isClean: parsed.isClean,
      exposurePaise: parsed.discrepancies.reduce(
        (sum, d) => sum + Math.abs((d.invoicedPaise ?? 0) - (d.expectedPaise ?? 0)),
        0,
      ),
    };
  });
}, 120_000);

afterAll(async () => {
  await harness.cleanup();
});

const scoreOf = (policy: typeof DEFAULT_POLICY) =>
  scoreEvaluation(evaluateBatch(batch, policy), labels);

describe("Gate 4 · the batch runs and the books balance", () => {
  test("every self-consistent invoice reached the ledger", async () => {
    const posted = await db.journalEntry.count({ where: { source: "INVOICE_RECEIVED" } });
    expect(posted).toBe(200 - quarantined);
  });

  test("the trial balance is zero after the whole batch", async () => {
    const tb = await trialBalance(db);
    expect(tb.differencePaise).toBe(0);
  });

  test("goods received and invoices received both landed in 2100", async () => {
    const tb = await trialBalance(db);
    const grir = tb.rows.find((row) => row.accountCode === "2100");
    expect(grir).toBeDefined();
    expect(grir!.debitPaise).toBeGreaterThan(0);
    expect(grir!.creditPaise).toBeGreaterThan(0);
  });

  test("the balance stranded in 2100 is exactly receipts less invoiced", async () => {
    // The account is not decoration: its balance is the reconciliation.
    const receipts = await db.journalLine.aggregate({
      where: { accountCode: "2100", entry: { is: { source: "GRN_ACCEPTED" } } },
      _sum: { creditPaise: true },
    });
    const invoiced = await db.journalLine.aggregate({
      where: { accountCode: "2100", entry: { is: { source: "INVOICE_RECEIVED" } } },
      _sum: { debitPaise: true },
    });

    const tb = await trialBalance(db);
    const grir = tb.rows.find((row) => row.accountCode === "2100")!;

    expect(grir.balancePaise).toBe(
      (invoiced._sum.debitPaise ?? 0) - (receipts._sum.creditPaise ?? 0),
    );
  });

  test("re-running the loop changes nothing — the events are idempotent", async () => {
    const before = await db.journalEntry.count();
    await postBatchEvents(db, batch);
    expect(await db.journalEntry.count()).toBe(before);
  });

  test("an invoice that fails its own arithmetic is never posted", async () => {
    expect(quarantined).toBe(10);

    const quarantinedIds = batch.invoices
      .filter((invoice) => invoice.totalPaise !== invoice.subtotalPaise + invoice.taxPaise)
      .map((invoice) => invoice.id);

    for (const invoiceId of quarantinedIds) {
      const entry = await db.journalEntry.findUnique({
        where: { idempotencyKey: `grir:invoice:${invoiceId}` },
      });
      expect(entry).toBeNull();
    }
  });
});

describe("Gate 4 · clearance rate against both baselines", () => {
  test("the default policy clears more than exact-match-only", () => {
    expect(scoreOf(DEFAULT_POLICY).clearanceRate).toBeGreaterThan(
      scoreOf(EXACT_ONLY_POLICY).clearanceRate,
    );
  });

  test("exact-match-only strands invoices that are perfectly fine", () => {
    // It cannot see that the vendor's wording describes what was ordered.
    expect(scoreOf(EXACT_ONLY_POLICY).falseStrandCount).toBeGreaterThan(30);
    expect(scoreOf(DEFAULT_POLICY).falseStrandCount).toBe(0);
  });

  test("approve-everything clears everything, which is the point of it", () => {
    const score = scoreOf(APPROVE_ALL_POLICY);
    expect(score.clearanceRate).toBe(1);
    expect(score.falseStrandCount).toBe(0);
  });

  test("and pays for it — the baseline that flatters itself on clearance alone", () => {
    const approve = scoreOf(APPROVE_ALL_POLICY);
    const operating = scoreOf(DEFAULT_POLICY);

    expect(approve.falseClearCount).toBe(90);
    expect(approve.falseClearPaise).toBeGreaterThan(10_00_000);
    expect(operating.falseClearPaise).toBeLessThan(approve.falseClearPaise);
  });

  test("the operating policy passes nothing it should have caught", () => {
    const score = scoreOf(DEFAULT_POLICY);
    expect(score.falseClearCount).toBe(0);
    expect(score.recall).toBe(1);
  });
});

describe("Gate 4 · policy drives behaviour", () => {
  test("the same batch and the same code clear differently under wider bands", () => {
    const tight = scoreOf(DEFAULT_POLICY);
    const loose = scoreOf(LOOSE_POLICY);

    expect(loose.clearanceRate).toBeGreaterThan(tight.clearanceRate);
  });

  test("what a wider band buys in clearance it pays for in leakage", () => {
    const tight = scoreOf(DEFAULT_POLICY);
    const loose = scoreOf(LOOSE_POLICY);

    expect(loose.falseClearCount).toBeGreaterThan(tight.falseClearCount);
    expect(loose.falseClearPaise).toBeGreaterThan(tight.falseClearPaise);
  });

  test("loosening never strands something the tighter policy cleared", () => {
    const tight = evaluateBatch(batch, DEFAULT_POLICY);
    const loose = evaluateBatch(batch, LOOSE_POLICY);
    const looseById = new Map(loose.outcomes.map((o) => [o.invoiceId, o.status]));

    for (const outcome of tight.outcomes) {
      if (outcome.status === "CLEARED") {
        expect.soft(looseById.get(outcome.invoiceId), outcome.invoiceId).toBe("CLEARED");
      }
    }
  });
});

describe("Gate 4 · the residual register", () => {
  test("one residual per PO line, not one per invoice", async () => {
    const residuals = await db.grIrResidual.count();
    const poLines = await db.pOLine.count();
    expect(residuals).toBeLessThanOrEqual(poLines);

    const distinct = await db.grIrResidual.findMany({ select: { poLineId: true } });
    expect(new Set(distinct.map((r) => r.poLineId)).size).toBe(distinct.length);
  });

  test("a duplicate invoice shows up as an over-billed line, not a second register row", async () => {
    const duplicated = batch.invoices.filter(
      (invoice, _, all) =>
        invoice.poId !== null &&
        all.filter((other) => other.poId === invoice.poId).length > 1,
    );
    expect(duplicated.length).toBeGreaterThan(0);

    const poId = duplicated[0]!.poId!;
    const lineIds = (batch.posByOrderId.get(poId)?.lines ?? []).map((line) => line.id);
    const rows = await db.grIrResidual.findMany({ where: { poLineId: { in: lineIds } } });

    expect(rows).toHaveLength(lineIds.length);
    expect(rows.every((row) => row.invoicedPaise > row.expectedPaise)).toBe(true);
  });

  test("stranded residuals carry a date, cleared ones do not", async () => {
    expect(
      await db.grIrResidual.count({ where: { status: "STRANDED", firstStrandedAt: null } }),
    ).toBe(0);
    expect(
      await db.grIrResidual.count({ where: { status: "CLEARED", firstStrandedAt: { not: null } } }),
    ).toBe(0);
  });

  test("varianceBps is null exactly where the expected amount is zero", async () => {
    const rows = await db.grIrResidual.findMany({
      select: { expectedPaise: true, varianceBps: true },
    });
    for (const row of rows) {
      expect.soft(row.varianceBps === null).toBe(row.expectedPaise === 0);
    }
  });
});

describe("Gate 4 · exceptions", () => {
  test("every exception hangs from exactly one anchor", async () => {
    const rows = await db.exceptionRecord.findMany({
      select: { grIrResidualId: true, invoiceId: true },
    });
    expect(rows.length).toBeGreaterThan(0);

    for (const row of rows) {
      const anchors = [row.grIrResidualId, row.invoiceId].filter((a) => a !== null).length;
      expect.soft(anchors).toBe(1);
    }
  });

  test("invoice-level types never anchor to a residual", async () => {
    const misanchored = await db.exceptionRecord.count({
      where: {
        type: { in: ["MISSING_PO", "MISSING_GRN", "EXPIRED_PO", "DUPLICATE_INVOICE"] },
        grIrResidualId: { not: null },
      },
    });
    expect(misanchored).toBe(0);
  });
});

describe("Gate 4 · aging register", () => {
  test("buckets by age", () => {
    expect(bucketFor(0)).toBe("0-7");
    expect(bucketFor(7)).toBe("0-7");
    expect(bucketFor(8)).toBe("8-30");
    expect(bucketFor(31)).toBe("31-60");
    expect(bucketFor(61)).toBe("60+");
  });

  test("ages from when the mismatch became visible, not from when the job ran", async () => {
    const aging = await grIrAging(db, AS_OF);

    expect(aging.totalCount).toBeGreaterThan(0);
    // Dated from the run, everything would sit in the youngest bucket and the
    // register would tell a controller nothing.
    expect(aging.rows.filter((row) => row.count > 0).length).toBeGreaterThan(1);
  });

  test("the register totals the stranded residuals", async () => {
    const aging = await grIrAging(db, AS_OF);
    const stranded = await db.grIrResidual.count({ where: { status: "STRANDED" } });
    expect(aging.totalCount).toBe(stranded);
  });
});
