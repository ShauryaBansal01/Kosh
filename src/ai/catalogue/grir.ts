/**
 * GR/IR queries — the spine, exposed for questions.
 */

import { grIrAging } from "../../services/grir/aging";
import { figuresFrom, optionalInt, type ToolResult } from "./types";
import type { PrismaClient } from "../../generated/prisma/client";

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

/** Fixed as at the batch's reporting date so answers are reproducible. */
const AS_OF = new Date("2026-09-01T00:00:00.000Z");

export async function getGrIrAging(
  db: PrismaClient,
  params: Record<string, unknown>,
): Promise<ToolResult> {
  const minDays = optionalInt(params, "minDays", { min: 0, max: 3650 }) ?? 0;
  const register = await grIrAging(db, AS_OF);

  // Buckets are fixed; minDays selects which of them qualify, rather than
  // letting a caller invent an arbitrary window.
  const bucketFloor: Record<string, number> = { "0-7": 0, "8-30": 8, "31-60": 31, "60+": 61 };
  const rows = register.rows.filter((row) => (bucketFloor[row.bucket] ?? 0) >= minDays);

  const count = rows.reduce((sum, row) => sum + row.count, 0);
  const value = rows.reduce((sum, row) => sum + row.strandedPaise, 0);

  return {
    summary:
      `${count} GR/IR lines stranded${minDays > 0 ? ` for at least ${minDays} days` : ""}, ` +
      `worth ${rupees(value)}.`,
    data: {
      asOf: AS_OF.toISOString().slice(0, 10),
      minDays,
      totalCount: count,
      totalStrandedPaise: value,
      buckets: rows,
    },
    figures: figuresFrom({
      paise: [value, ...rows.map((row) => row.strandedPaise)],
      // Bucket boundaries too: "the 31-60 bucket" quotes the result, and the
      // narration should not be suppressed for naming what it was given.
      plain: [
        count,
        minDays,
        ...rows.map((row) => row.count),
        ...rows.flatMap((row) => (row.bucket.match(/\d+/g) ?? []).map(Number)),
      ],
    }),
    chartHint: "BAR",
  };
}

export async function getAccrualAccuracy(db: PrismaClient): Promise<ToolResult> {
  // What the month-end estimate said, against what the invoices actually were.
  const estimates = await db.journalEntry.findMany({
    where: { accrualClass: "ESTIMATE", reversalOfId: null },
    include: { lines: true },
  });

  const accruedPaise = estimates.reduce(
    (sum, entry) => sum + entry.lines.reduce((s, line) => s + line.debitPaise, 0),
    0,
  );

  const residuals = await db.grIrResidual.findMany({ where: { status: "STRANDED" } });
  const actualShortfallPaise = residuals
    .filter((residual) => residual.expectedPaise > residual.invoicedPaise)
    .reduce((sum, residual) => sum + (residual.expectedPaise - residual.invoicedPaise), 0);

  const varianceBps =
    actualShortfallPaise === 0
      ? 0
      : Math.round(((accruedPaise - actualShortfallPaise) / actualShortfallPaise) * 10_000);

  return {
    summary:
      `Accrued ${rupees(accruedPaise)} against an actual shortfall of ` +
      `${rupees(actualShortfallPaise)} — variance ${varianceBps} basis points.`,
    data: {
      estimateCount: estimates.length,
      accruedPaise,
      actualShortfallPaise,
      varianceBps,
    },
    figures: figuresFrom({
      paise: [accruedPaise, actualShortfallPaise, Math.abs(accruedPaise - actualShortfallPaise)],
      plain: [estimates.length, varianceBps],
    }),
    chartHint: "SINGLE_VALUE",
  };
}
