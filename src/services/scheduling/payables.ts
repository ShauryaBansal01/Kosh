/**
 * Turning an invoice into a payable, with two due dates rather than one.
 *
 *   creditDueDate     invoiceDate + the vendor's credit terms
 *   statutoryDueDate  acceptance of the goods + 15 or 45 days, MSME only
 *
 * The second is derived from the GRN, never from the invoice. A vendor who
 * invoices three weeks late does not thereby buy the buyer three more weeks, and
 * a scheduler that reads the invoice date will report a compliant plan that is
 * in fact already overdue.
 *
 * `latestLegalPayDate` is the earlier of the two, because the credit term is a
 * commercial promise and the statutory date is law.
 */

import { addDays, startOfDay } from "../../domain/period";
import { statutoryDueDate, type StatutoryVendor } from "../../domain/statutory";

export type PayableSource = {
  readonly invoiceId: string;
  readonly vendorId: string;
  readonly invoiceDate: Date;
  readonly creditDays: number;
  readonly totalPaise: number;
  /** Null when no goods receipt exists — the statutory clock never started. */
  readonly acceptanceDate: Date | null;
  readonly vendor: StatutoryVendor;
};

export type DualClock = {
  readonly creditDueDate: Date;
  readonly statutoryDueDate: Date | null;
  readonly latestLegalPayDate: Date;
  /** True when the statutory date binds before the credit term does. */
  readonly statutoryBinds: boolean;
};

export function dualClock(source: PayableSource): DualClock {
  const creditDueDate = addDays(startOfDay(source.invoiceDate), source.creditDays);

  const statutory =
    source.acceptanceDate === null
      ? null
      : statutoryDueDate(source.acceptanceDate, source.vendor);

  const statutoryBinds =
    statutory !== null && statutory.getTime() < creditDueDate.getTime();

  return {
    creditDueDate,
    statutoryDueDate: statutory,
    latestLegalPayDate: statutoryBinds ? statutory : creditDueDate,
    statutoryBinds,
  };
}
