/**
 * Turning an invoice into a payable, with two due dates rather than one.
 *
 *   creditDueDate     the vendor's credit term, run from whichever clock their
 *                     contract names — the invoice date or acceptance of the goods
 *   statutoryDueDate  acceptance of the goods + 15 or 45 days, MSME only
 *
 * The second is derived from the GRN, never from the invoice. A vendor who
 * invoices three weeks late does not thereby buy the buyer three more weeks, and
 * a scheduler that reads the invoice date will report a compliant plan that is
 * in fact already overdue.
 *
 * `latestLegalPayDate` is the earlier of the two, because the credit term is a
 * commercial promise and the statutory date is law.
 *
 * TWO BASES, AND AN UNDETERMINED STATE.
 *
 * `creditBasis` is a per-vendor contract term: both INVOICE_DATE and
 * GRN_ACCEPTANCE are ordinary in Indian B2B, so hardcoding either is wrong for
 * half the vendors. The statutory clock is unaffected by the choice — it always
 * runs from acceptance — which is why an INVOICE_DATE vendor can have a
 * contractual due date *later* than their statutory deadline. That divergence is
 * the clearest reason two clocks exist at all.
 *
 * A GRN_ACCEPTANCE vendor whose goods have not arrived has no credit due date.
 * Not a date far in the future, and emphatically not the invoice date: the term
 * has not started. `creditDueDate` is null and the payable is undetermined until
 * a receipt lands. Defaulting it would produce a schedule that looks compliant
 * for a payable whose clock is not running (DECISIONS D76).
 */

import { addDays, startOfDay } from "../../domain/period";
import { statutoryDueDate, type StatutoryVendor } from "../../domain/statutory";
import type { CreditBasis } from "../../generated/prisma/enums";

export type PayableSource = {
  readonly invoiceId: string;
  readonly vendorId: string;
  readonly invoiceDate: Date;
  readonly creditDays: number;
  readonly creditBasis: CreditBasis;
  readonly totalPaise: number;
  /** Null when no goods receipt exists — the statutory clock never started. */
  readonly acceptanceDate: Date | null;
  readonly vendor: StatutoryVendor;
};

/**
 * A union, not a record with nullable fields, because the invariant is real:
 * an undetermined credit term means the goods were never accepted, and the
 * statutory clock also runs from acceptance — so when one date is absent both
 * are. Encoding that in the type means a caller who has ruled out the
 * undetermined case gets real Dates from then on, with no assertion and no
 * fallback that could quietly invent one.
 */
export type DualClock = UndeterminedClock | DeterminedClock;

/** The term has not started: nothing accepted, so no clock is running. */
export type UndeterminedClock = {
  readonly creditDueDate: null;
  readonly statutoryDueDate: null;
  readonly latestLegalPayDate: null;
  readonly statutoryBinds: false;
};

export type DeterminedClock = {
  readonly creditDueDate: Date;
  /** Still null for a non-MSME vendor, or one whose goods are not yet accepted. */
  readonly statutoryDueDate: Date | null;
  readonly latestLegalPayDate: Date;
  /** True when the statutory date binds before the credit term does. */
  readonly statutoryBinds: boolean;
};

/**
 * The derived half of the clock, from the two stored dates. Shared so that
 * reading a payable back out of the database produces the same clock the invoice
 * did — this used to be reimplemented at the call site, which is one edit away
 * from two answers to the same question.
 */
export function clockFrom(creditDueDate: Date | null, statutory: Date | null): DualClock {
  if (creditDueDate === null) {
    return {
      creditDueDate: null,
      statutoryDueDate: null,
      latestLegalPayDate: null,
      statutoryBinds: false,
    };
  }

  const binds = statutory !== null && statutory.getTime() < creditDueDate.getTime();
  return {
    creditDueDate,
    statutoryDueDate: statutory,
    latestLegalPayDate: binds ? statutory : creditDueDate,
    statutoryBinds: binds,
  };
}

export function dualClock(source: PayableSource): DualClock {
  const creditFrom =
    source.creditBasis === "GRN_ACCEPTANCE" ? source.acceptanceDate : source.invoiceDate;

  const creditDueDate =
    creditFrom === null ? null : addDays(startOfDay(creditFrom), source.creditDays);

  const statutory =
    source.acceptanceDate === null
      ? null
      : statutoryDueDate(source.acceptanceDate, source.vendor);

  return clockFrom(creditDueDate, statutory);
}
