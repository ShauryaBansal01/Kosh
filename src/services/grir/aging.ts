/**
 * Aging of stranded balances.
 *
 * A stranded residual is not just a number, it is a number that has been sitting
 * there for a while. The bucket is what turns "₹4.8L unreconciled" into "₹1.2L of
 * it has been stuck for over two months", which is the version a controller can
 * act on.
 *
 * The clock is injected — L2 does not read it either.
 */

import { daysBetween, startOfDay } from "../../domain/period";
import type { PrismaClient } from "../../generated/prisma/client";

export type AgingBucket = "0-7" | "8-30" | "31-60" | "60+";

export const BUCKETS: readonly AgingBucket[] = ["0-7", "8-30", "31-60", "60+"];

export function bucketFor(ageDays: number): AgingBucket {
  if (ageDays <= 7) return "0-7";
  if (ageDays <= 30) return "8-30";
  if (ageDays <= 60) return "31-60";
  return "60+";
}

export type AgingRow = {
  readonly bucket: AgingBucket;
  readonly count: number;
  readonly strandedPaise: number;
};

export type AgingRegister = {
  readonly asOf: Date;
  readonly rows: readonly AgingRow[];
  readonly totalCount: number;
  readonly totalStrandedPaise: number;
};

export async function grIrAging(db: PrismaClient, asOf: Date): Promise<AgingRegister> {
  const stranded = await db.grIrResidual.findMany({
    where: { status: "STRANDED" },
    select: { residualPaise: true, firstStrandedAt: true },
  });

  const today = startOfDay(asOf);
  const totals = new Map<AgingBucket, { count: number; strandedPaise: number }>(
    BUCKETS.map((bucket) => [bucket, { count: 0, strandedPaise: 0 }]),
  );

  for (const residual of stranded) {
    const ageDays =
      residual.firstStrandedAt === null
        ? 0
        : daysBetween(startOfDay(residual.firstStrandedAt), today);

    const entry = totals.get(bucketFor(ageDays));
    if (entry === undefined) continue;
    entry.count++;
    entry.strandedPaise += Math.abs(residual.residualPaise);
  }

  const rows = BUCKETS.map((bucket) => {
    const entry = totals.get(bucket) ?? { count: 0, strandedPaise: 0 };
    return { bucket, count: entry.count, strandedPaise: entry.strandedPaise };
  });

  return {
    asOf: today,
    rows,
    totalCount: rows.reduce((sum, row) => sum + row.count, 0),
    totalStrandedPaise: rows.reduce((sum, row) => sum + row.strandedPaise, 0),
  };
}
