/**
 * Daily amortisation of a prepaid balance.
 *
 * Pure. The slices come from `domain.allocate`, which is largest-remainder, so
 * they provably re-sum to the total. A daily rate computed as `total / days`
 * drifts by a few paise over a long contract and leaves a stub in account 1200
 * that never clears — the kind of residue that makes a controller stop trusting
 * the books.
 */

import { allocate, paise, type Paise } from "../../domain/money";
import { daysBetween, startOfDay } from "../../domain/period";

export type PrepaidContract = {
  readonly id: string;
  readonly description: string;
  readonly vendorId: string | null;
  readonly expenseCode: string;
  readonly totalPaise: number;
  readonly startDate: Date;
  readonly endDate: Date;
};

export type AmortisationSlice = {
  readonly day: Date;
  readonly dayIndex: number;
  readonly amountPaise: Paise;
};

/** Inclusive of both ends: a contract running 1–30 June covers 30 days. */
export function contractDays(contract: PrepaidContract): number {
  const days = daysBetween(startOfDay(contract.startDate), startOfDay(contract.endDate)) + 1;
  if (days <= 0) {
    throw new Error(`accrual: ${contract.id} ends before it starts`);
  }
  return days;
}

/** Every slice for the whole contract, in order. */
export function amortisationSchedule(contract: PrepaidContract): AmortisationSlice[] {
  const days = contractDays(contract);
  const start = startOfDay(contract.startDate);

  return allocate(
    paise(contract.totalPaise),
    Array.from({ length: days }, () => 1),
  ).map((amountPaise, dayIndex) => ({
    day: new Date(start.getTime() + dayIndex * 86_400_000),
    dayIndex,
    amountPaise,
  }));
}

/**
 * The slices falling in (after, through]. `after` is the watermark — what has
 * already been accrued — so a job that has not run for three days returns three
 * slices rather than one lump. Per-day amounts stay exactly what the full
 * schedule says they are, which is what makes catching up equal to never having
 * fallen behind.
 */
export function slicesDue(
  contract: PrepaidContract,
  after: Date | null,
  through: Date,
): AmortisationSlice[] {
  const cutoff = startOfDay(through);
  const floor = after === null ? null : startOfDay(after);

  return amortisationSchedule(contract).filter(
    (slice) =>
      slice.day.getTime() <= cutoff.getTime() &&
      (floor === null || slice.day.getTime() > floor.getTime()),
  );
}
