/**
 * Scoring a cash forecast against the cash that actually moved.
 *
 * This module holds the far side of the backtest boundary described in
 * src/services/cash/forecast.ts. It reads settlements dated *after* the as-of
 * date — the outcome the forecaster was forbidden to see — and asks how close
 * the prediction was.
 *
 * TWO POPULATIONS, BECAUSE ONE WOULD LIE.
 *
 * Only 60 of this batch's payables are ever settled; the rest have no realised
 * outcome at all. Comparing the forecast total against the settled total scores
 * a prediction about every payable in the window against the handful that
 * happened to pay — the forecast looks 65% wrong when most of that "error" is
 * an outcome the data never produced. That is a coverage artefact, not a
 * forecasting failure, and reporting it alone would be the plausible-looking
 * wrong number this project keeps catching.
 *
 * So `matched` restricts both sides to the payables that did settle, and
 * `coveragePct` reports how much of the window that subset represents, so the
 * restriction is visible rather than flattering.
 *
 * WHAT IS NOT SCORED, AND WHY. Timing is absent on purpose. The generator draws
 * `settledOn` as invoice date plus a uniform 10–45 days, independently of the
 * scheduling decision — measured against the scheduler the spread is ±21 days.
 * Any week-accuracy figure would therefore be measuring the generator's random
 * number source, and any margin over the baseline would be luck. Amount is
 * scoreable; timing is not, on this data (DECISIONS D62).
 *
 * "Actual" is `paidPaise`, not `liabilityPaise`. Six settlements deliberately
 * overpay, so the money that left exceeds what was owed. Scoring against the
 * liability would quietly forgive that gap, and the gap is real cash.
 */

import type { CashForecast } from "../src/services/cash/forecast";
import type { PrismaClient } from "../src/generated/prisma/client";

export type MatchedScore = {
  readonly forecastPaise: number;
  readonly actualPaise: number;
  readonly payableCount: number;
  /** Positive means the forecast expected more cash out than actually left. */
  readonly errorPaise: number;
  readonly absErrorPct: number;
};

export type CashScore = {
  readonly basis: CashForecast["basis"];
  /** Every payable the forecast named, whether or not it has an outcome. */
  readonly forecastPaise: number;
  readonly forecastCount: number;
  /** Every rupee that actually left inside the window. */
  readonly actualPaise: number;
  readonly settlementCount: number;
  /** The comparable subset: forecast payables that did settle in the window. */
  readonly matched: MatchedScore;
  /** Share of forecast value that has any realised outcome to be scored against. */
  readonly coveragePct: number;
};

export async function scoreForecast(
  db: PrismaClient,
  forecast: CashForecast,
): Promise<CashScore> {
  const settlements = await db.settlement.findMany({
    where: { settledOn: { gt: forecast.asOf, lte: forecast.windowEnd } },
    select: { payableId: true, paidPaise: true },
  });

  const actualPaise = settlements.reduce((sum, row) => sum + row.paidPaise, 0);
  const paidByPayable = new Map(settlements.map((row) => [row.payableId, row.paidPaise]));

  let matchedForecastPaise = 0;
  let matchedActualPaise = 0;
  let matchedCount = 0;

  for (const row of forecast.rows) {
    const paid = paidByPayable.get(row.payableId);
    if (paid === undefined) continue;

    matchedForecastPaise += row.amountPaise;
    matchedActualPaise += paid;
    matchedCount++;
  }

  const matchedError = matchedForecastPaise - matchedActualPaise;

  return {
    basis: forecast.basis,
    forecastPaise: forecast.outflowPaise,
    forecastCount: forecast.payableCount,
    actualPaise,
    settlementCount: settlements.length,
    matched: {
      forecastPaise: matchedForecastPaise,
      actualPaise: matchedActualPaise,
      payableCount: matchedCount,
      errorPaise: matchedError,
      absErrorPct:
        matchedActualPaise === 0 ? 0 : (Math.abs(matchedError) / matchedActualPaise) * 100,
    },
    coveragePct:
      forecast.outflowPaise === 0 ? 0 : (matchedForecastPaise / forecast.outflowPaise) * 100,
  };
}
