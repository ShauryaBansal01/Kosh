/**
 * When to pay. Pure — takes a payable, its clocks and any live offer, returns a
 * date and the reasoning that produced it.
 *
 * The order is deliberate and is not a scoring function: yield is evaluated
 * first, then compliance *overrides* it. A discount worth 37% APR is forfeited
 * without hesitation if taking it would breach a statutory date (ARCHITECTURE
 * P7). A scheduler that ever trades a compliance breach for basis points is
 * worse than one that ignores discounts altogether, because the first looks
 * clever right up until it is a penalty.
 */

import { aprBps, beatsHurdle } from "../../domain/discount";
import { applyBps, paise, type Paise } from "../../domain/money";
import { addDays, daysBetween, startOfDay } from "../../domain/period";
import type { DualClock } from "./payables";

/** One configured rate — ARCHITECTURE §12 names this as a simplification. */
export const DEFAULT_HURDLE_BPS = 1_200;

export type DiscountOffer = {
  readonly discountBps: number;
  readonly payWithinDays: number;
  readonly expiresOn: Date;
};

export type ScheduleInput = {
  readonly payableId: string;
  readonly amountPaise: number;
  readonly invoiceDate: Date;
  readonly clock: DualClock;
  readonly offer: DiscountOffer | null;
  readonly hurdleBps: number;
};

export type ScheduleDecision = {
  readonly payableId: string;
  /** Null when the credit term has not started — see `decide`. */
  readonly payDate: Date | null;
  readonly baselinePayDate: Date | null;
  readonly discountCapturedPaise: Paise;
  /** What the offer was worth but was not taken. Compliance is not free. */
  readonly discountForfeitedPaise: Paise;
  readonly offerAprBps: number | null;
  readonly forfeitedForCompliance: boolean;
  readonly statutoryBinds: boolean;
  readonly reason: string;
};

const iso = (date: Date) => date.toISOString().slice(0, 10);

export function decide(input: ScheduleInput): ScheduleDecision {
  const { clock, offer } = input;

  // No credit due date means the vendor's term runs from acceptance and nothing
  // has been accepted. There is no date to schedule against and no honest one to
  // invent: picking the invoice date would produce a plan that looks compliant
  // for a clock that has not started. The payable is refused, stays visible, and
  // says why (DECISIONS D76).
  if (clock.creditDueDate === null) {
    return {
      payableId: input.payableId,
      payDate: null,
      baselinePayDate: null,
      discountCapturedPaise: paise(0),
      discountForfeitedPaise: paise(0),
      offerAprBps: null,
      forfeitedForCompliance: false,
      statutoryBinds: false,
      reason:
        "credit term runs from goods acceptance and no receipt has arrived — " +
        "due date undetermined, not scheduled",
    };
  }

  // The baseline every figure is measured against: pay when the credit term
  // says to. Not "pay immediately", which would flatter the comparison by
  // pretending the cash had no cost. Read after the guard above, so it is a Date.
  const baselinePayDate = clock.creditDueDate;

  const nothingTaken = {
    payableId: input.payableId,
    baselinePayDate,
    discountCapturedPaise: paise(0),
    discountForfeitedPaise: paise(0),
    statutoryBinds: clock.statutoryBinds,
  };

  if (offer === null) {
    return {
      ...nothingTaken,
      payDate: clock.latestLegalPayDate,
      offerAprBps: null,
      forfeitedForCompliance: false,
      reason: clock.statutoryBinds
        ? `no offer; statutory date ${iso(clock.latestLegalPayDate)} binds before credit term ${iso(clock.creditDueDate)}`
        : `no offer; pay at credit term ${iso(clock.creditDueDate)}`,
    };
  }

  const offerDate = addDays(startOfDay(input.invoiceDate), offer.payWithinDays);
  const daysEarly = daysBetween(offerDate, baselinePayDate);

  if (daysEarly <= 0) {
    return {
      ...nothingTaken,
      payDate: clock.latestLegalPayDate,
      offerAprBps: null,
      forfeitedForCompliance: false,
      reason: `offer window ends ${iso(offerDate)}, no earlier than the credit term — nothing bought`,
    };
  }

  const apr = aprBps(offer.discountBps, daysEarly);

  if (!beatsHurdle(apr, input.hurdleBps)) {
    return {
      ...nothingTaken,
      payDate: clock.latestLegalPayDate,
      offerAprBps: apr,
      forfeitedForCompliance: false,
      reason: `offer annualises at ${apr}bps, below the ${input.hurdleBps}bps hurdle — declined`,
    };
  }

  // Yield says take it. Compliance gets the last word.
  if (
    clock.statutoryDueDate !== null &&
    offerDate.getTime() > clock.statutoryDueDate.getTime()
  ) {
    return {
      ...nothingTaken,
      payDate: clock.latestLegalPayDate,
      offerAprBps: apr,
      forfeitedForCompliance: true,
      discountForfeitedPaise: applyBps(paise(input.amountPaise), offer.discountBps),
      reason:
        `offer worth ${apr}bps forfeited: paying on ${iso(offerDate)} would breach ` +
        `the statutory date ${iso(clock.statutoryDueDate)}`,
    };
  }

  return {
    ...nothingTaken,
    payDate: offerDate,
    offerAprBps: apr,
    forfeitedForCompliance: false,
    discountCapturedPaise: applyBps(paise(input.amountPaise), offer.discountBps),
    reason:
      `take ${offer.discountBps}bps on ${iso(offerDate)}, ${daysEarly} days early — ` +
      `${apr}bps annualised beats the ${input.hurdleBps}bps hurdle`,
  };
}

/**
 * What the statutory regime protects, in rupees.
 *
 * Not a prediction of a penalty — §43B(h) disallows the *deduction* when payment
 * is late, so the exposure is the tax effect of the expense being disallowed.
 * Reported as decision support (DECISIONS D8), never as a tax computation.
 */
export const CORPORATE_TAX_BPS = 2_517;

export function deductionAtRisk(amountPaise: number): Paise {
  return applyBps(paise(amountPaise), CORPORATE_TAX_BPS);
}
