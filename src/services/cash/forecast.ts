/**
 * Forward cash forecast — what leaves the bank, and when.
 *
 * The books half of this system is measured to the paise. This is the cash half,
 * and it is scored the same way: against a realised outcome, beside a baseline.
 *
 * THE BACKTEST BOUNDARY. A forecast that can see the answer is not a forecast.
 * This module may read settlements dated on or before `asOf` — that is history,
 * and a real controller knows which invoices are already paid. It must never
 * read one dated after. Nothing here filters on `settledOn > asOf`, and
 * scripts/score-cash.ts holds the other side of that line: it reads exactly the
 * settlements this module is forbidden to see, and compares them to what was
 * predicted. The scorer lives in /scripts for the same reason score.ts does —
 * the answer key stays outside the code being graded.
 *
 * Two bases, because a number without its baseline ranks nothing (P6):
 *   SCHEDULED    — the scheduler's own decision, after discount and compliance.
 *   CREDIT_TERM  — pay everything on its credit due date. The naive policy.
 */

import { addDays, startOfDay } from "../../domain/period";
import type { PrismaClient } from "../../generated/prisma/client";

export type ForecastBasis = "SCHEDULED" | "CREDIT_TERM";

export type ForecastRow = {
  readonly payableId: string;
  readonly dueDate: Date;
  readonly amountPaise: number;
};

export type CashForecast = {
  readonly basis: ForecastBasis;
  readonly asOf: Date;
  readonly horizonDays: number;
  readonly windowEnd: Date;
  readonly outflowPaise: number;
  readonly payableCount: number;
  /**
   * Per-payable detail. The scorer needs it to compare like with like: only a
   * fraction of this batch is ever settled, so a total-against-total comparison
   * scores a prediction about every payable against the few that had an outcome.
   */
  readonly rows: readonly ForecastRow[];
};

export type ForecastOptions = {
  readonly asOf: Date;
  readonly horizonDays: number;
  readonly basis: ForecastBasis;
};

/**
 * Already-settled payables are not future cash. Without this the 60 planted
 * settlements would be forecast a second time — the liability is still open on
 * the payable row, because nothing in the deterministic pipeline marks it paid.
 */
async function settledOnOrBefore(db: PrismaClient, asOf: Date): Promise<Set<string>> {
  const rows = await db.settlement.findMany({
    where: { settledOn: { lte: asOf } },
    select: { payableId: true },
  });
  return new Set(rows.map((row) => row.payableId));
}

export async function forecastOutflow(
  db: PrismaClient,
  options: ForecastOptions,
): Promise<CashForecast> {
  const asOf = startOfDay(options.asOf);
  const windowEnd = addDays(asOf, options.horizonDays);

  const [payables, alreadyPaid] = await Promise.all([
    db.payable.findMany({
      where: { status: { not: "PAID" } },
      select: {
        id: true,
        netAmountPaise: true,
        scheduledPayDate: true,
        creditDueDate: true,
      },
    }),
    settledOnOrBefore(db, asOf),
  ]);

  const dateOf = (payable: (typeof payables)[number]): Date | null =>
    options.basis === "CREDIT_TERM" ? payable.creditDueDate : payable.scheduledPayDate;

  const rows: ForecastRow[] = [];
  let outflowPaise = 0;

  for (const payable of payables) {
    if (alreadyPaid.has(payable.id)) continue;

    const due = dateOf(payable);
    // A payable with no scheduled date has not been decided yet; it is not a
    // prediction of anything, so it is left out rather than assumed.
    if (due === null) continue;
    if (due.getTime() <= asOf.getTime() || due.getTime() > windowEnd.getTime()) continue;

    outflowPaise += payable.netAmountPaise;
    rows.push({ payableId: payable.id, dueDate: due, amountPaise: payable.netAmountPaise });
  }

  return {
    basis: options.basis,
    asOf,
    horizonDays: options.horizonDays,
    windowEnd,
    outflowPaise,
    payableCount: rows.length,
    rows,
  };
}
