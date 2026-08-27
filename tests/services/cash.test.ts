import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { forecastOutflow } from "../../src/services/cash/forecast";
import { scoreForecast } from "../../scripts/score-cash";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { makeTestDb, type TestDb } from "../helpers/testDb";

const utc = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const AS_OF = utc("2026-09-01");

async function seed(db: PrismaClient): Promise<void> {
  const vendor = await db.vendor.create({
    data: {
      id: "v001",
      name: "Test Traders",
      gstin: "27AAAAA0000A1Z5",
      creditDays: 30,
      msmeStatus: false,
      msmeCategory: "NONE",
      hasWrittenAgreement: false,
    },
  });

  const make = async (id: string, amount: number, scheduled: string, credit: string) => {
    await db.invoice.create({
      data: {
        id: `inv-${id}`,
        vendorId: vendor.id,
        invoiceNumber: id,
        invoiceDate: utc("2026-08-01"),
        creditDays: 30,
        subtotalPaise: amount,
        taxPaise: 0,
        totalPaise: amount,
      },
    });
    await db.payable.create({
      data: {
        id,
        invoiceId: `inv-${id}`,
        amountPaise: amount,
        netAmountPaise: amount,
        creditDueDate: utc(credit),
        scheduledPayDate: utc(scheduled),
        status: "SCHEDULED",
      },
    });
  };

  await make("p1", 10_000, "2026-09-10", "2026-09-12");
  // The scheduler pulls this forward into the window; credit term leaves it out.
  await make("p2", 20_000, "2026-09-20", "2026-10-20");
  await make("p3", 40_000, "2026-11-01", "2026-11-01");
  // Due on the as-of date itself — already due, not a forecast.
  await make("p4", 80_000, "2026-09-01", "2026-09-01");
}

describe("forecastOutflow", () => {
  let harness: TestDb;
  let db: PrismaClient;

  beforeAll(async () => {
    harness = makeTestDb();
    db = harness.db;
    await seed(db);
  });

  afterAll(async () => {
    await harness.cleanup();
  });

  test("counts only payables falling inside the horizon", async () => {
    const forecast = await forecastOutflow(db, {
      asOf: AS_OF,
      horizonDays: 30,
      basis: "SCHEDULED",
    });

    expect(forecast.outflowPaise).toBe(30_000);
    expect(forecast.payableCount).toBe(2);
  });

  test("the credit-term baseline forecasts a different window, which is the point", async () => {
    const baseline = await forecastOutflow(db, {
      asOf: AS_OF,
      horizonDays: 30,
      basis: "CREDIT_TERM",
    });

    // Only p1. p2 was pulled forward by the scheduler, and comparing that
    // decision against the naive policy is what the two bases are for.
    expect(baseline.outflowPaise).toBe(10_000);
  });

  test("per-payable rows re-sum to the forecast total", async () => {
    const forecast = await forecastOutflow(db, {
      asOf: AS_OF,
      horizonDays: 30,
      basis: "SCHEDULED",
    });

    expect(forecast.rows).toHaveLength(forecast.payableCount);
    expect(forecast.rows.reduce((sum, r) => sum + r.amountPaise, 0)).toBe(forecast.outflowPaise);
  });
});

describe("the backtest boundary", () => {
  let harness: TestDb;
  let db: PrismaClient;

  beforeAll(async () => {
    harness = makeTestDb();
    db = harness.db;
    await seed(db);
  });

  afterAll(async () => {
    await harness.cleanup();
  });

  test("a payable already settled is not forecast again", async () => {
    await db.settlement.create({
      data: {
        id: "stl-past",
        payableId: "p1",
        paidPaise: 10_000,
        settledOn: utc("2026-08-20"),
        providerRef: "PROV-PAST",
      },
    });

    const forecast = await forecastOutflow(db, {
      asOf: AS_OF,
      horizonDays: 30,
      basis: "SCHEDULED",
    });

    // Without this the 60 planted settlements would each be predicted a second
    // time — nothing in the deterministic pipeline marks their payable PAID.
    expect(forecast.outflowPaise).toBe(20_000);
  });

  test("a settlement dated after the as-of date must not change the forecast", async () => {
    await db.settlement.create({
      data: {
        id: "stl-future",
        payableId: "p2",
        paidPaise: 20_000,
        settledOn: utc("2026-09-20"),
        providerRef: "PROV-FUTURE",
      },
    });

    const forecast = await forecastOutflow(db, {
      asOf: AS_OF,
      horizonDays: 30,
      basis: "SCHEDULED",
    });

    // Knowing p2 settles on the 20th is the answer, not an input. A forecaster
    // that reads it is scoring its own homework.
    expect(forecast.outflowPaise).toBe(20_000);
  });

  test("the scorer reads exactly what the forecaster may not", async () => {
    const forecast = await forecastOutflow(db, {
      asOf: AS_OF,
      horizonDays: 30,
      basis: "SCHEDULED",
    });
    const score = await scoreForecast(db, forecast);

    // Only the forward settlement counts as realised cash in the window.
    expect(score.actualPaise).toBe(20_000);
    expect(score.settlementCount).toBe(1);
    expect(score.matched.payableCount).toBe(1);
    expect(score.matched.errorPaise).toBe(0);
  });

  test("actual is what left the bank, so an overpayment shows as forecast error", async () => {
    const forecast = await forecastOutflow(db, {
      asOf: AS_OF,
      horizonDays: 30,
      basis: "SCHEDULED",
    });

    await db.settlement.update({
      where: { id: "stl-future" },
      data: { paidPaise: 21_000 },
    });

    const score = await scoreForecast(db, forecast);

    // Scoring against the liability would forgive the extra ₹10; it is real
    // cash and the forecast under-predicted it.
    expect(score.actualPaise).toBe(21_000);
    expect(score.matched.errorPaise).toBe(-1_000);
  });
});

describe("the boundary is structural, not a convention", () => {
  test("forecast.ts never filters settlements forward of the as-of date", () => {
    const source = readFileSync(
      join(import.meta.dirname, "../../src/services/cash/forecast.ts"),
      "utf8",
    );

    // `lte: asOf` is history and permitted. `gt` or `gte` on settledOn would be
    // the forecaster reaching into its own answer key.
    expect(source).toContain("settledOn: { lte: asOf }");
    expect(source).not.toMatch(/settledOn:\s*\{\s*gte?\b/);
  });
});
