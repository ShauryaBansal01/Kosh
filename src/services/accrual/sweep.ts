/**
 * Incurred-not-invoiced: goods accepted in the period that no invoice has yet
 * covered.
 *
 * This is the thesis in ARCHITECTURE §1 made into a journal entry — goods
 * accepted on 28 August with an invoice arriving 6 September are a real
 * liability that no bank statement shows. It is the one accrual class that
 * reverses, because unlike a goods receipt it records something *believed*
 * rather than something that happened: next month the invoice arrives and the
 * estimate must get out of the way (DECISIONS D4).
 *
 * Pure. The job supplies the residuals.
 */

import { paise, sumPaise, type Paise } from "../../domain/money";

export type SweepInput = {
  readonly poLineId: string;
  readonly vendorId: string;
  readonly expectedPaise: number;
  readonly invoicedPaise: number;
};

export type SweepLine = {
  readonly poLineId: string;
  readonly vendorId: string;
  readonly accruePaise: Paise;
};

export type Sweep = {
  readonly lines: readonly SweepLine[];
  readonly totalPaise: number;
};

/**
 * Only the shortfall, and only where there is one.
 *
 * A line invoiced for *more* than was received is an over-billing, not an
 * unrecorded liability — accruing a negative here would quietly net one
 * vendor's over-charge against another's genuine unbilled receipt and understate
 * the total owed.
 */
export function computeSweep(residuals: readonly SweepInput[]): Sweep {
  const lines = residuals
    .filter((residual) => residual.expectedPaise > residual.invoicedPaise)
    .map((residual) => ({
      poLineId: residual.poLineId,
      vendorId: residual.vendorId,
      accruePaise: paise(residual.expectedPaise - residual.invoicedPaise),
    }))
    .sort((a, b) => a.poLineId.localeCompare(b.poLineId));

  return { lines, totalPaise: sumPaise(lines.map((line) => line.accruePaise)) };
}
