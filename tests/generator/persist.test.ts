/**
 * Gate 3's database half: the batch survives the round trip, and a GroundTruth
 * row exists for every invoice once written.
 */

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { generate } from "../../src/generator/generate";
import { persist } from "../../src/generator/persist";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { makeTestDb, type TestDb } from "../helpers/testDb";

let harness: TestDb;
let db: PrismaClient;

const dataset = generate(42);

beforeAll(async () => {
  harness = makeTestDb();
  db = harness.db;
  await persist(db, dataset);
}, 120_000);

afterAll(async () => {
  await harness.cleanup();
});

describe("persist", () => {
  test("writes every row", async () => {
    expect(await db.vendor.count()).toBe(dataset.vendors.length);
    expect(await db.purchaseOrder.count()).toBe(dataset.purchaseOrders.length);
    expect(await db.pOLine.count()).toBe(dataset.poLines.length);
    expect(await db.grn.count()).toBe(dataset.grns.length);
    expect(await db.grnLine.count()).toBe(dataset.grnLines.length);
    expect(await db.invoice.count()).toBe(200);
    expect(await db.invoiceLine.count()).toBe(dataset.invoiceLines.length);
    expect(await db.discountOffer.count()).toBe(dataset.discountOffers.length);
  });

  test("a GroundTruth row exists for every invoice", async () => {
    expect(await db.groundTruth.count()).toBe(200);

    const orphans = await db.invoice.count({ where: { groundTruth: { is: null } } });
    expect(orphans).toBe(0);
  });

  test("the planted labels survive serialisation", async () => {
    const row = await db.groundTruth.findFirstOrThrow({
      where: { invoice: { is: { po: { is: null } } } },
    });
    const parsed: unknown = JSON.parse(row.plantedDiscrepancies);

    expect(parsed).toMatchObject({
      isClean: false,
      discrepancies: [expect.objectContaining({ type: "MISSING_PO" })],
    });
  });

  test("money survives as integer paise", async () => {
    const invoice = await db.invoice.findUniqueOrThrow({ where: { id: "inv0001" } });
    const source = dataset.invoices.find((i) => i.id === "inv0001")!;

    expect(invoice.subtotalPaise).toBe(source.subtotalPaise);
    expect(invoice.taxPaise).toBe(source.taxPaise);
    expect(invoice.totalPaise).toBe(source.totalPaise);
    expect(Number.isInteger(invoice.totalPaise)).toBe(true);
  });

  test("re-persisting the same batch is idempotent", async () => {
    await persist(db, dataset);
    expect(await db.invoice.count()).toBe(200);
    expect(await db.groundTruth.count()).toBe(200);
  });

  test("acceptance dates are preserved — the statutory clock depends on them", async () => {
    const grn = await db.grn.findFirstOrThrow({ orderBy: { grnNumber: "asc" } });
    const source = dataset.grns.find((g) => g.id === grn.id)!;
    expect(grn.acceptanceDate.toISOString()).toBe(source.acceptanceDate);
  });
});
