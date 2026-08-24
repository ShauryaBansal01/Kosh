/**
 * Early-payment discount, expressed as an annualised rate so it can be compared
 * against the cost of the cash it consumes.
 *
 *   APR = d / (1 − d) × 365 / daysEarly
 *
 * The d/(1−d) rather than plain d matters: taking 2% off a ₹100 invoice means
 * spending ₹98 to settle ₹100, so the return is earned on 98, not 100.
 */

import { BPS_SCALE } from "./money";

export function aprBps(discountBps: number, daysEarly: number): number {
  if (!Number.isInteger(discountBps) || !Number.isInteger(daysEarly)) {
    throw new Error("discount: discountBps and daysEarly must be integers");
  }
  if (discountBps <= 0 || discountBps >= BPS_SCALE) {
    throw new Error(
      `discount: ${discountBps} bps is outside (0, ${BPS_SCALE}) — a discount of 100% or more has no APR`,
    );
  }
  if (daysEarly <= 0) {
    throw new Error(`discount: ${daysEarly} days early — paying no sooner earns no rate`);
  }

  const numerator = discountBps * 365 * BPS_SCALE;
  const denominator = (BPS_SCALE - discountBps) * daysEarly;

  const quotient = Math.trunc(numerator / denominator);
  const remainder = numerator % denominator;

  return quotient + (remainder * 2 >= denominator ? 1 : 0);
}

export function beatsHurdle(offerAprBps: number, hurdleBps: number): boolean {
  if (!Number.isInteger(hurdleBps) || hurdleBps < 0) {
    throw new Error(`discount: hurdle ${hurdleBps} bps must be a non-negative integer`);
  }
  return offerAprBps > hurdleBps;
}
