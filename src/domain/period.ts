/**
 * Period keys and date boundaries. Every date is UTC midnight — a ledger that
 * lets the host timezone decide which month an entry lands in will silently
 * misfile the entries closest to period end, which are the ones that matter.
 *
 * No function here reads the clock. Callers pass the date in.
 */

export type PeriodKey = string; // "YYYY-MM"

const PERIOD_KEY = /^(\d{4})-(0[1-9]|1[0-2])$/;

function parse(key: PeriodKey): { year: number; month: number } {
  const match = PERIOD_KEY.exec(key);
  if (match === null) {
    throw new Error(`period: "${key}" is not a YYYY-MM period key`);
  }
  return { year: Number(match[1]), month: Number(match[2]) };
}

export function periodKeyOf(date: Date): PeriodKey {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
}

export function periodStart(key: PeriodKey): Date {
  const { year, month } = parse(key);
  return new Date(Date.UTC(year, month - 1, 1));
}

/** Last day of the period, at UTC midnight. */
export function periodEnd(key: PeriodKey): Date {
  const { year, month } = parse(key);
  return new Date(Date.UTC(year, month, 0));
}

export function nextPeriodKey(key: PeriodKey): PeriodKey {
  const { year, month } = parse(key);
  return month === 12
    ? `${String(year + 1).padStart(4, "0")}-01`
    : `${String(year).padStart(4, "0")}-${String(month + 1).padStart(2, "0")}`;
}

/**
 * The date an ESTIMATE accrual reverses on — ARCHITECTURE §7 step 5.
 * Period-end + 1, which is the first day of the following period.
 */
export function dayAfterPeriodEnd(key: PeriodKey): Date {
  return periodStart(nextPeriodKey(key));
}

export function addDays(date: Date, days: number): Date {
  if (!Number.isInteger(days)) {
    throw new Error(`addDays: ${days} is not a whole number of days`);
  }
  return new Date(date.getTime() + days * 86_400_000);
}

/** Whole days from `from` to `to`, signed. Both are treated as UTC midnights. */
export function daysBetween(from: Date, to: Date): number {
  return Math.round((to.getTime() - from.getTime()) / 86_400_000);
}

/** Strips any time component, so a date is only ever a day. */
export function startOfDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}
