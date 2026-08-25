/**
 * Cash queries, ending in the one the whole accrual engine exists to make
 * answerable.
 *
 * `getDisbursableCapacity` is the marquee: opening cash, less what is already
 * committed, less what is accrued but not yet invoiced, less a buffer. Strip the
 * accrual line and you overstate capacity by every liability the invoice has not
 * arrived for — which is precisely the number a bank statement cannot show
 * (ARCHITECTURE §1, §9.2).
 */

import { addDays, startOfDay } from "../../domain/period";
import { trialBalance } from "../../ledger/trialBalance";
import { figuresFrom, optionalInt, type ToolResult } from "./types";
import type { PrismaClient } from "../../generated/prisma/client";

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

const AS_OF = new Date("2026-09-01T00:00:00.000Z");

/** A configured floor the business will not trade below. */
export const OPERATING_BUFFER_PAISE = 5_00_000_00;

export async function getCashPosition(db: PrismaClient): Promise<ToolResult> {
  const tb = await trialBalance(db);
  const bank = tb.rows.find((row) => row.accountCode === "1000")?.balancePaise ?? 0;

  return {
    summary: `Bank balance is ${rupees(bank)} as at ${AS_OF.toISOString().slice(0, 10)}.`,
    data: { asOf: AS_OF.toISOString().slice(0, 10), bankPaise: bank },
    figures: figuresFrom({ paise: [bank, Math.abs(bank)] }),
    chartHint: "SINGLE_VALUE",
  };
}

export async function getCashProjection(
  db: PrismaClient,
  params: Record<string, unknown>,
): Promise<ToolResult> {
  const days = optionalInt(params, "days", { min: 1, max: 365 }) ?? 30;
  const horizon = addDays(startOfDay(AS_OF), days);

  const tb = await trialBalance(db);
  const opening = tb.rows.find((row) => row.accountCode === "1000")?.balancePaise ?? 0;

  const due = await db.payable.findMany({
    where: {
      status: { in: ["PENDING", "SCHEDULED", "BLOCKED"] },
      scheduledPayDate: { lte: horizon },
    },
    select: { netAmountPaise: true },
  });
  const outflow = due.reduce((sum, payable) => sum + payable.netAmountPaise, 0);

  return {
    summary:
      `Over ${days} days: opening ${rupees(opening)}, committed outflow ${rupees(outflow)}, ` +
      `closing ${rupees(opening - outflow)}.`,
    data: {
      days,
      horizon: horizon.toISOString().slice(0, 10),
      openingPaise: opening,
      committedOutflowPaise: outflow,
      closingPaise: opening - outflow,
      payableCount: due.length,
    },
    figures: figuresFrom({
      paise: [opening, outflow, opening - outflow, Math.abs(opening - outflow)],
      plain: [days, due.length],
    }),
    chartHint: "LINE",
  };
}

export async function getDisbursableCapacity(
  db: PrismaClient,
  params: Record<string, unknown>,
): Promise<ToolResult> {
  const days = optionalInt(params, "days", { min: 1, max: 365 }) ?? 30;
  const horizon = addDays(startOfDay(AS_OF), days);

  const tb = await trialBalance(db);
  const opening = tb.rows.find((row) => row.accountCode === "1000")?.balancePaise ?? 0;

  const committed = await db.payable.findMany({
    where: {
      status: { in: ["PENDING", "SCHEDULED", "BLOCKED"] },
      scheduledPayDate: { lte: horizon },
    },
    select: { netAmountPaise: true },
  });
  const committedPaise = committed.reduce((sum, payable) => sum + payable.netAmountPaise, 0);

  // The line that only an accrual engine can supply: goods accepted, invoice not
  // yet arrived, and the money will be wanted inside the window regardless.
  const stranded = await db.grIrResidual.findMany({
    where: { status: "STRANDED" },
    select: { expectedPaise: true, invoicedPaise: true },
  });
  const accruedNotInvoicedPaise = stranded
    .filter((residual) => residual.expectedPaise > residual.invoicedPaise)
    .reduce((sum, residual) => sum + (residual.expectedPaise - residual.invoicedPaise), 0);

  const headroom =
    opening - committedPaise - accruedNotInvoicedPaise - OPERATING_BUFFER_PAISE;

  return {
    summary:
      `Disbursable headroom over ${days} days is ${rupees(headroom)}: ` +
      `${rupees(opening)} opening, less ${rupees(committedPaise)} committed, ` +
      `less ${rupees(accruedNotInvoicedPaise)} accrued not invoiced, ` +
      `less a ${rupees(OPERATING_BUFFER_PAISE)} buffer.`,
    data: {
      days,
      openingPaise: opening,
      committedPaise,
      accruedNotInvoicedPaise,
      bufferPaise: OPERATING_BUFFER_PAISE,
      headroomPaise: headroom,
    },
    figures: figuresFrom({
      paise: [
        opening,
        committedPaise,
        accruedNotInvoicedPaise,
        OPERATING_BUFFER_PAISE,
        headroom,
        Math.abs(headroom),
      ],
      plain: [days],
    }),
    chartHint: "STACKED_BAR",
  };
}
