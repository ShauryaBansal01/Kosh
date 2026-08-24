/**
 * Residual per PO line: what the goods receipt says we owe against what the
 * invoice asks for.
 *
 *   expected = quantity accepted x the rate that was agreed on the order
 *   invoiced = the invoice lines that matched this order line
 *
 * The rate comes from the purchase order, never the invoice. Using the invoice's
 * own rate would make every price variance reconcile perfectly against itself.
 */

import { paise, varianceBps, type Paise } from "../../domain/money";
import { evaluate as evaluateTolerance } from "../../domain/tolerance";
import { bandFor, type GrIrPolicy } from "./policy";
import type { MatchResult } from "./match";

export type ResidualInput = {
  readonly poLineId: string;
  readonly commodity: string;
  readonly orderedQty: number;
  readonly ratePaise: number;
  /** null when no goods receipt exists for this line. */
  readonly receivedQty: number | null;
};

export type InvoiceLineAmount = {
  readonly id: string;
  readonly qty: number;
  readonly ratePaise: number;
  readonly amountPaise: number;
};

export type Residual = {
  readonly poLineId: string;
  readonly expectedPaise: Paise;
  readonly invoicedPaise: Paise;
  readonly residualPaise: Paise;
  readonly varianceBps: number | null;
  readonly status: "CLEARED" | "STRANDED";
  readonly matchedInvoiceLineIds: readonly string[];
  readonly hasReceipt: boolean;
  /** Signed quantity difference against what was accepted; null without a receipt. */
  readonly qtyVariance: number | null;
  /** Signed rate difference against the order. */
  readonly rateVariance: number;
};

export function computeResiduals(
  poLines: readonly ResidualInput[],
  invoiceLines: readonly InvoiceLineAmount[],
  match: MatchResult,
  policy: GrIrPolicy,
): Residual[] {
  const linesById = new Map(invoiceLines.map((line) => [line.id, line]));

  return poLines.map((poLine) => {
    const matchedIds = [...match.pairs.entries()]
      .filter(([, poLineId]) => poLineId === poLine.poLineId)
      .map(([invoiceLineId]) => invoiceLineId);

    const matched = matchedIds
      .map((id) => linesById.get(id))
      .filter((line): line is InvoiceLineAmount => line !== undefined);

    const acceptedQty = poLine.receivedQty ?? 0;
    const expectedPaise = paise(acceptedQty * poLine.ratePaise);
    const invoicedPaise = paise(matched.reduce((sum, line) => sum + line.amountPaise, 0));

    const tolerance = evaluateTolerance(
      expectedPaise,
      invoicedPaise,
      bandFor(policy, poLine.commodity),
    );

    const billedQty = matched.reduce((sum, line) => sum + line.qty, 0);
    const billedRate = matched.length === 0 ? poLine.ratePaise : (matched[0]?.ratePaise ?? 0);

    return {
      poLineId: poLine.poLineId,
      expectedPaise,
      invoicedPaise,
      residualPaise: paise(expectedPaise - invoicedPaise),
      varianceBps: varianceBps(expectedPaise, invoicedPaise),
      status: tolerance.within ? "CLEARED" : "STRANDED",
      matchedInvoiceLineIds: matchedIds,
      hasReceipt: poLine.receivedQty !== null,
      qtyVariance: poLine.receivedQty === null ? null : billedQty - acceptedQty,
      rateVariance: billedRate - poLine.ratePaise,
    };
  });
}
