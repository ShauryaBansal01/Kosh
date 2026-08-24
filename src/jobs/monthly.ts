/**
 * The monthly close — ARCHITECTURE §10.
 *
 *   1. Sweep incurred-not-invoiced (ESTIMATE — reverses on period-end + 1)
 *   2. Take the trial balance
 *   3. Lock the period, but only if it is zero
 *
 * Step 3 is a gate, not a formality. A period that closes with a non-zero trial
 * balance closes a lie, and every figure derived from it afterwards inherits the
 * lie without saying so.
 */

import { paise } from "../domain/money";
import { dayAfterPeriodEnd, periodEnd, periodKeyOf, type PeriodKey } from "../domain/period";
import { ACCRUED_EXPENSES, GRIR_CLEARING } from "../ledger/accounts";
import { post } from "../ledger/post";
import { trialBalance } from "../ledger/trialBalance";
import { computeSweep, type SweepInput } from "../services/accrual/sweep";
import { recordRun, watermarkFor, type RunOutcome } from "./runner";
import type { PrismaClient } from "../generated/prisma/client";

export type CloseResult = {
  readonly periodKey: PeriodKey;
  readonly run: RunOutcome;
  readonly sweptPaise: number;
  readonly sweptLines: number;
  readonly trialBalanceDifference: number;
  readonly locked: boolean;
  readonly blockedReason: string | null;
};

/**
 * Accrues the shortfall on every PO line where goods arrived and the invoice has
 * not. One entry for the period, dimensioned per line so the detail survives.
 */
async function sweepIncurredNotInvoiced(
  db: PrismaClient,
  periodKey: PeriodKey,
): Promise<{ posted: number; totalPaise: number; lines: number }> {
  await watermarkFor(db, "INCURRED_NOT_INVOICED", "MONTHLY");

  const residuals = await db.grIrResidual.findMany({
    include: { poLine: { include: { po: true } } },
    orderBy: { poLineId: "asc" },
  });

  const sweep = computeSweep(
    residuals.map(
      (residual): SweepInput => ({
        poLineId: residual.poLineId,
        vendorId: residual.poLine.po.vendorId,
        expectedPaise: residual.expectedPaise,
        invoicedPaise: residual.invoicedPaise,
      }),
    ),
  );

  if (sweep.lines.length === 0) {
    return { posted: 0, totalPaise: 0, lines: 0 };
  }

  await post(db, {
    entryDate: periodEnd(periodKey),
    source: "ACCRUAL_MONTHLY",
    accrualClass: "ESTIMATE",
    idempotencyKey: `sweep:ini:${periodKey}`,
    memo: `Incurred not invoiced — ${periodKey}`,
    lines: [
      ...sweep.lines.map((line) => ({
        accountCode: GRIR_CLEARING,
        debitPaise: line.accruePaise,
        creditPaise: paise(0),
        vendorId: line.vendorId,
        poLineId: line.poLineId,
      })),
      {
        accountCode: ACCRUED_EXPENSES,
        debitPaise: paise(0),
        creditPaise: paise(sweep.totalPaise),
      },
    ],
    watermark: {
      sourceType: "INCURRED_NOT_INVOICED",
      cadence: "MONTHLY",
      accruedThrough: periodEnd(periodKey),
    },
  });

  return { posted: 1, totalPaise: sweep.totalPaise, lines: sweep.lines.length };
}

export async function runMonthly(db: PrismaClient, asOf: Date): Promise<CloseResult> {
  const periodKey = periodKeyOf(asOf);
  let swept = { posted: 0, totalPaise: 0, lines: 0 };

  const run = await recordRun(db, "monthly", periodEnd(periodKey), async () => {
    swept = await sweepIncurredNotInvoiced(db, periodKey);
    return swept.posted;
  });

  // Measured after the sweep, so the number reflects the books as they will be
  // closed rather than as they were before the estimate landed.
  const tb = await trialBalance(db);

  if (!tb.isBalanced) {
    return {
      periodKey,
      run,
      sweptPaise: swept.totalPaise,
      sweptLines: swept.lines,
      trialBalanceDifference: tb.differencePaise,
      locked: false,
      blockedReason: `trial balance is out by ${tb.differencePaise} paise`,
    };
  }

  await db.period.upsert({
    where: { periodKey },
    create: { periodKey, status: "LOCKED", closedAt: dayAfterPeriodEnd(periodKey) },
    update: { status: "LOCKED", closedAt: dayAfterPeriodEnd(periodKey) },
  });

  return {
    periodKey,
    run,
    sweptPaise: swept.totalPaise,
    sweptLines: swept.lines,
    trialBalanceDifference: 0,
    locked: true,
    blockedReason: null,
  };
}
