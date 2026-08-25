/**
 * Gate 7 · netting — a planted overpayment recovered end to end, and the
 * invariants that stop an advance being spent twice.
 */

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { generate } from "../../src/generator/generate";
import { persist } from "../../src/generator/persist";
import { trialBalance } from "../../src/ledger/trialBalance";
import { applyDebitNotes } from "../../src/services/netting/apply";
import {
  MATERIALITY_FLOOR_PAISE,
  recoverOverpayment,
  scanForOverpayments,
  type SettlementRecord,
} from "../../src/services/netting/overpayment";
import { paise } from "../../src/domain/money";
import { createPayables, runNetting } from "../../src/services/scheduling/run";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { makeTestDb, type TestDb } from "../helpers/testDb";

const utc = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const AS_OF = utc("2026-09-01");

const settlement = (over: Partial<SettlementRecord> = {}): SettlementRecord => ({
  settlementId: "stl1",
  payableId: "pay1",
  vendorId: "v001",
  liabilityPaise: 1_00_000,
  paidPaise: 1_00_000,
  settledOn: AS_OF,
  ...over,
});

describe("scanForOverpayments", () => {
  test("an exact settlement is not an overpayment", () => {
    const scan = scanForOverpayments([settlement()]);
    expect(scan.recoverable).toHaveLength(0);
    expect(scan.belowFloor).toHaveLength(0);
  });

  test("an underpayment is not an overpayment either", () => {
    const scan = scanForOverpayments([settlement({ paidPaise: 90_000 })]);
    expect(scan.recoverable).toHaveLength(0);
  });

  test("a material excess is recoverable", () => {
    const scan = scanForOverpayments([settlement({ paidPaise: 1_50_000 })]);
    expect(scan.recoverable).toHaveLength(1);
    expect(scan.recoverable[0]?.excessPaise).toBe(50_000);
  });

  test("a trivial excess is logged, not chased", () => {
    // Chasing a vendor for ninety rupees costs more than ninety rupees.
    const scan = scanForOverpayments([
      settlement({ paidPaise: 1_00_000 + MATERIALITY_FLOOR_PAISE - 1 }),
    ]);
    expect(scan.recoverable).toHaveLength(0);
    expect(scan.belowFloor).toHaveLength(1);
  });

  test("the floor is inclusive — exactly at it is recoverable", () => {
    const scan = scanForOverpayments([
      settlement({ paidPaise: 1_00_000 + MATERIALITY_FLOOR_PAISE }),
    ]);
    expect(scan.recoverable).toHaveLength(1);
  });
});

describe("Gate 7 · overpayment recovered end to end", () => {
  let harness: TestDb;
  let db: PrismaClient;
  let planted: number;

  beforeAll(async () => {
    harness = makeTestDb();
    db = harness.db;

    const dataset = generate(42);
    planted = dataset.settlements.filter((s) => s.plantedOverpayment).length;
    await persist(db, dataset);
    await createPayables(db);
  }, 120_000);

  afterAll(async () => {
    await harness.cleanup();
  });

  test("the batch actually contains planted overpayments", () => {
    expect(planted).toBeGreaterThan(0);
  });

  test("every one is found, reclassified and raised as a debit note", async () => {
    const result = await runNetting(db, AS_OF);

    expect(result.overpaymentsRecovered).toBe(planted);
    expect(result.overpaymentValuePaise).toBeGreaterThan(0);
    expect(await db.debitNote.count()).toBe(planted);
  }, 60_000);

  test("the excess sits in Vendor Advances, not buried in Accounts Payable", async () => {
    const lines = await db.journalLine.findMany({
      where: { entry: { is: { source: "OVERPAYMENT" } }, accountCode: "1300" },
    });
    expect(lines.length).toBeGreaterThan(0);
  });

  test("it is then applied against what the vendor is still owed", async () => {
    const applications = await db.debitNoteApplication.count();
    expect(applications).toBeGreaterThan(0);

    const closed = await db.debitNote.count({ where: { status: "CLOSED" } });
    expect(closed).toBeGreaterThan(0);
  });

  test("the payable's net amount falls by what was applied", async () => {
    const netted = await db.payable.findMany({
      where: { applications: { some: {} } },
      include: { applications: true },
    });
    expect(netted.length).toBeGreaterThan(0);

    for (const payable of netted) {
      const applied = payable.applications.reduce((sum, a) => sum + a.amountPaise, 0);
      expect.soft(payable.netAmountPaise).toBe(payable.amountPaise - applied);
    }
  });

  test("the books balance through the whole recovery", async () => {
    expect((await trialBalance(db)).differencePaise).toBe(0);
  });

  test("re-running netting recovers nothing twice", async () => {
    const notesBefore = await db.debitNote.count();
    const appliedBefore = await db.debitNoteApplication.count();
    const entriesBefore = await db.journalEntry.count();

    await runNetting(db, AS_OF);

    expect(await db.debitNote.count()).toBe(notesBefore);
    expect(await db.debitNoteApplication.count()).toBe(appliedBefore);
    expect(await db.journalEntry.count()).toBe(entriesBefore);
  }, 60_000);
});

describe("Gate 7 · an advance cannot be spent twice", () => {
  let harness: TestDb;
  let db: PrismaClient;
  let unpaidIds: string[] = [];

  beforeAll(async () => {
    harness = makeTestDb();
    db = harness.db;
    await persist(db, generate(42));

    // Raised through the real path, so account 1300 carries the debit the
    // applications will later consume. A note conjured straight into the table
    // would drive advances negative and prove nothing.
    await recoverOverpayment(db, {
      settlementId: "stl-test",
      payableId: "pay-source",
      vendorId: "v001",
      excessPaise: paise(50_000),
      settledOn: AS_OF,
    });

    // Invoices that persist() has not already given a payable — invoiceId is unique.
    const free = await db.invoice.findMany({
      where: { vendorId: "v001", payable: { is: null } },
      orderBy: { id: "asc" },
      take: 3,
    });
    unpaidIds = free.map((invoice) => invoice.id);
  }, 120_000);

  afterAll(async () => {
    await harness.cleanup();
  });

  test("the vendor has spare invoices to net against", () => {
    expect(unpaidIds.length).toBe(3);
  });

  const applicationsPerPayable = new Map<string, number>();

  test("Σ applications never exceeds the face value", async () => {
    // Three payables of 40,000 against a note worth 50,000. The note is the
    // binding constraint and must not stretch to cover all three.
    for (const [index, suffix] of ["a", "b", "c"].entries()) {
      await db.payable.create({
        data: {
          id: `pay-many-${suffix}`,
          invoiceId: unpaidIds[index]!,
          amountPaise: 40_000,
          netAmountPaise: 40_000,
          creditDueDate: AS_OF,
          status: "PENDING",
        },
      });

      const applied = await applyDebitNotes(
        db,
        { id: `pay-many-${suffix}`, vendorId: "v001", amountPaise: 40_000 },
        AS_OF,
      );
      applicationsPerPayable.set(`pay-many-${suffix}`, applied.length);
    }

    const note = await db.debitNote.findUniqueOrThrow({ where: { id: "dn:stl-test" } });
    const applications = await db.debitNoteApplication.findMany({
      where: { debitNoteId: "dn:stl-test" },
    });
    const total = applications.reduce((sum, a) => sum + a.amountPaise, 0);

    expect(total).toBe(50_000);
    expect(total).toBeLessThanOrEqual(note.facePaise);
    expect(note.appliedPaise).toBe(total);
  }, 60_000);

  test("the note closes once its face value is consumed", async () => {
    const note = await db.debitNote.findUniqueOrThrow({ where: { id: "dn:stl-test" } });
    expect(note.status).toBe("CLOSED");
    expect(note.appliedPaise).toBe(note.facePaise);
  });

  test("one application per (note, payable) — the DB enforces it", async () => {
    await expect(
      db.debitNoteApplication.create({
        data: { debitNoteId: "dn:stl-test", payableId: "pay-many-a", amountPaise: 1 },
      }),
    ).rejects.toThrow();
  });

  test("a closed note is not applied again", async () => {
    // The third payable arrives after the face value is exhausted and gets
    // nothing — 40,000 + 10,000 consumed the note, and there is no more.
    expect(applicationsPerPayable.get("pay-many-a")).toBe(1);
    expect(applicationsPerPayable.get("pay-many-b")).toBe(1);
    expect(applicationsPerPayable.get("pay-many-c")).toBe(0);

    const third = await db.payable.findUniqueOrThrow({ where: { id: "pay-many-c" } });
    expect(third.netAmountPaise).toBe(40_000);
  });

  test("vendor advances never go negative", async () => {
    const tb = await trialBalance(db);
    const advances = tb.rows.find((row) => row.accountCode === "1300");
    expect(advances?.balancePaise ?? 0).toBeGreaterThanOrEqual(0);
  });

  test("and land exactly at zero once fully applied", async () => {
    const tb = await trialBalance(db);
    expect(tb.rows.find((row) => row.accountCode === "1300")?.balancePaise).toBe(0);
    expect(tb.differencePaise).toBe(0);
  });
});
