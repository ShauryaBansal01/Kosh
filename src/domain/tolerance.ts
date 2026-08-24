/**
 * Commodity variance bands — the rule that decides CLEARED vs STRANDED.
 *
 * Returns a decision, never throws on a breach: a variance outside the band is
 * the system working, not a bug. The allowance is the greater of a percentage
 * of the expected amount and an absolute floor, so a ₹4 rounding difference on
 * a ₹200 line does not strand a balance while 2% on a ₹5 lakh line still does.
 */

import { applyBps, paise, varianceBps, type Paise } from "./money";

export type ToleranceBand = {
  readonly commodity: string;
  readonly pctBps: number;
  readonly absFloorPaise: Paise;
};

export type ToleranceResult = {
  readonly within: boolean;
  /** null when the expected amount is zero — see money.varianceBps. */
  readonly varianceBps: number | null;
  /** Signed: positive means invoiced above expected. */
  readonly variancePaise: Paise;
  readonly allowancePaise: Paise;
  /** How far past the allowance, 0 when within. */
  readonly breachedByPaise: Paise;
};

export function evaluate(
  expected: Paise,
  invoiced: Paise,
  band: ToleranceBand,
): ToleranceResult {
  if (band.pctBps < 0 || band.absFloorPaise < 0) {
    throw new Error(`tolerance: band for ${band.commodity} has a negative allowance`);
  }

  const variance = paise(invoiced - expected);
  const magnitude = paise(Math.abs(variance));

  const proportional = applyBps(paise(Math.abs(expected)), band.pctBps);
  const allowance = paise(Math.max(proportional, band.absFloorPaise));

  const within = magnitude <= allowance;

  return {
    within,
    varianceBps: varianceBps(expected, invoiced),
    variancePaise: variance,
    allowancePaise: allowance,
    breachedByPaise: paise(within ? 0 : magnitude - allowance),
  };
}
