/**
 * Per-invoice reconciliation outcome, and the rule-based exception classifier.
 *
 * Pure — takes loaded data and a policy, returns a verdict. That is what lets
 * Gate 4 score four policies against one batch without four databases.
 *
 * The classifier here is rules only. It does well on the structural cases, which
 * are genuinely decidable by comparing two dates or re-adding a column. It does
 * badly wherever a line failed to match, because an unmatched line is ambiguous:
 * it might be a charge nobody ordered, or it might be the vendor's own wording
 * for something perfectly ordinary. Rules cannot separate those two, and the gap
 * is where Phase 5 has to earn its place.
 */

import { applyBps, paise } from "../../domain/money";
import { matchLines, type MatchResult } from "./match";
import { computeResiduals, type Residual } from "./residual";
import type { GrIrPolicy } from "./policy";
import type { ExceptionType } from "../../generated/prisma/enums";

export type EvaluableInvoice = {
  readonly id: string;
  readonly invoiceNumber: string;
  readonly vendorId: string;
  readonly poId: string | null;
  readonly invoiceDate: Date;
  readonly subtotalPaise: number;
  readonly taxPaise: number;
  readonly totalPaise: number;
  readonly lines: readonly {
    readonly id: string;
    readonly sku: string;
    readonly description: string;
    readonly qty: number;
    readonly ratePaise: number;
    readonly amountPaise: number;
  }[];
};

export type EvaluablePo = {
  readonly id: string;
  readonly validUntil: Date;
  readonly lines: readonly {
    readonly id: string;
    readonly sku: string;
    readonly description: string;
    readonly commodity: string;
    readonly gstBps: number;
    readonly qty: number;
    readonly ratePaise: number;
    /** null when no goods receipt covers this line. */
    readonly receivedQty: number | null;
  }[];
};

export type ExceptionDraft = {
  readonly type: ExceptionType;
  readonly poLineId: string | null;
  readonly invoiceLineId: string | null;
  readonly severity: "LOW" | "MEDIUM" | "HIGH";
  readonly reason: string;
  readonly amountPaise: number;
};

export type InvoiceOutcome = {
  readonly invoiceId: string;
  /** QUARANTINED never reaches the ledger — see `isSelfConsistent`. */
  readonly status: "CLEARED" | "STRANDED" | "QUARANTINED";
  readonly residuals: readonly Residual[];
  readonly exceptions: readonly ExceptionDraft[];
  readonly match: MatchResult | null;
  readonly exposurePaise: number;
};

/** An invoice whose own subtotal and tax do not add up to its face total. */
export function isSelfConsistent(invoice: EvaluableInvoice): boolean {
  return invoice.totalPaise === invoice.subtotalPaise + invoice.taxPaise;
}

function severityFor(amountPaise: number): "LOW" | "MEDIUM" | "HIGH" {
  if (amountPaise >= 5_000_00) return "HIGH";
  if (amountPaise >= 50_000) return "MEDIUM";
  return "LOW";
}

export function evaluateInvoice(
  invoice: EvaluableInvoice,
  po: EvaluablePo | null,
  policy: GrIrPolicy,
  duplicateOfInvoiceNumber: string | null,
): InvoiceOutcome {
  const exceptions: ExceptionDraft[] = [];

  // The "pay whatever arrives" baseline. It does not look at the order, the
  // receipt, or the invoice's own arithmetic, so it clears everything by
  // construction — including the invoices that should never have been paid.
  // That is the number it exists to produce.
  if (!policy.raisesExceptions) {
    return {
      invoiceId: invoice.id,
      status: "CLEARED",
      residuals: [],
      match: null,
      exceptions: [],
      exposurePaise: 0,
    };
  }

  // Quarantine first — an invoice that fails its own arithmetic is never posted,
  // never partial-posted, and never reconciled. There is nothing to reconcile to.
  if (!isSelfConsistent(invoice)) {
    return {
      invoiceId: invoice.id,
      status: "QUARANTINED",
      residuals: [],
      match: null,
      exposurePaise: Math.abs(
        invoice.totalPaise - (invoice.subtotalPaise + invoice.taxPaise),
      ),
      exceptions: [
        {
          type: "TOTAL_MISMATCH",
          poLineId: null,
          invoiceLineId: null,
          severity: "HIGH",
          reason:
            `Face total ${invoice.totalPaise} against ${invoice.subtotalPaise + invoice.taxPaise} ` +
            `from its own subtotal and tax`,
          amountPaise: Math.abs(invoice.totalPaise - invoice.subtotalPaise - invoice.taxPaise),
        },
      ],
    };
  }

  if (duplicateOfInvoiceNumber !== null) {
    exceptions.push({
      type: "DUPLICATE_INVOICE",
      poLineId: null,
      invoiceLineId: null,
      severity: severityFor(invoice.totalPaise),
      reason: `Same vendor, order and total as ${duplicateOfInvoiceNumber}`,
      amountPaise: invoice.totalPaise,
    });
  }

  if (invoice.poId === null || po === null) {
    exceptions.push({
      type: "MISSING_PO",
      poLineId: null,
      invoiceLineId: null,
      severity: severityFor(invoice.totalPaise),
      reason: "Invoice cites no purchase order",
      amountPaise: invoice.totalPaise,
    });

    return {
      invoiceId: invoice.id,
      status: "STRANDED",
      residuals: [],
      match: null,
      exceptions,
      exposurePaise: invoice.totalPaise,
    };
  }

  if (invoice.invoiceDate.getTime() > po.validUntil.getTime()) {
    exceptions.push({
      type: "EXPIRED_PO",
      poLineId: null,
      invoiceLineId: null,
      severity: "MEDIUM",
      reason: `Order lapsed ${po.validUntil.toISOString().slice(0, 10)}, invoice dated ${invoice.invoiceDate.toISOString().slice(0, 10)}`,
      amountPaise: invoice.totalPaise,
    });
  }

  if (po.lines.every((line) => line.receivedQty === null)) {
    exceptions.push({
      type: "MISSING_GRN",
      poLineId: null,
      invoiceLineId: null,
      severity: severityFor(invoice.totalPaise),
      reason: "Invoice received against an order with no goods receipt",
      amountPaise: invoice.totalPaise,
    });
  }

  const match = matchLines(po.lines, invoice.lines, policy.matching);

  const residuals = computeResiduals(
    po.lines.map((line) => ({
      poLineId: line.id,
      commodity: line.commodity,
      orderedQty: line.qty,
      ratePaise: line.ratePaise,
      receivedQty: line.receivedQty,
    })),
    invoice.lines,
    match,
    policy,
  );

  // Tax the invoice should carry, on the lines that actually matched an order.
  const expectedTaxPaise = residuals.reduce((sum, residual) => {
    const poLine = po.lines.find((line) => line.id === residual.poLineId);
    if (poLine === undefined || residual.invoicedPaise === 0) return sum;
    return sum + applyBps(paise(residual.invoicedPaise), poLine.gstBps);
  }, 0);

  const unmatchedTax = invoice.lines
    .filter((line) => match.unmatchedInvoiceLineIds.includes(line.id))
    .reduce((sum, line) => sum + applyBps(paise(line.amountPaise), 1_800), 0);

  const taxGap = invoice.taxPaise - (expectedTaxPaise + unmatchedTax);
  if (Math.abs(taxGap) > 100 && match.unmatchedInvoiceLineIds.length === 0) {
    exceptions.push({
      type: "TAX_MISMATCH",
      poLineId: null,
      invoiceLineId: null,
      severity: severityFor(Math.abs(taxGap)),
      reason: `Tax billed at ${invoice.taxPaise} against ${expectedTaxPaise} due on the line mix`,
      amountPaise: Math.abs(taxGap),
    });
  }

  for (const residual of residuals) {
    if (residual.status === "CLEARED") continue;

    const poLine = po.lines.find((line) => line.id === residual.poLineId);
    const type: ExceptionType =
      residual.qtyVariance !== null && residual.qtyVariance > 0
        ? "QTY_VARIANCE_OVER"
        : residual.qtyVariance !== null && residual.qtyVariance < 0
          ? "QTY_VARIANCE_SHORT"
          : "PRICE_VARIANCE";

    exceptions.push({
      type,
      poLineId: residual.poLineId,
      invoiceLineId: residual.matchedInvoiceLineIds[0] ?? null,
      severity: severityFor(Math.abs(residual.residualPaise)),
      reason:
        `${poLine?.sku ?? residual.poLineId}: expected ${residual.expectedPaise}, ` +
        `invoiced ${residual.invoicedPaise}`,
      amountPaise: Math.abs(residual.residualPaise),
    });
  }

  if (policy.treatUnmatchedAsException) {
    for (const invoiceLineId of match.unmatchedInvoiceLineIds) {
      const line = invoice.lines.find((candidate) => candidate.id === invoiceLineId);
      if (line === undefined) continue;

      exceptions.push({
        type: "UNAUTHORISED_LINE",
        poLineId: null,
        invoiceLineId,
        severity: severityFor(line.amountPaise),
        reason: `"${line.description}" could not be matched to any line on the order`,
        amountPaise: line.amountPaise,
      });
    }
  }

  return {
    invoiceId: invoice.id,
    status: exceptions.length === 0 ? "CLEARED" : "STRANDED",
    residuals,
    match,
    exceptions,
    exposurePaise: exceptions.reduce((sum, exception) => sum + exception.amountPaise, 0),
  };
}

/** Same vendor, same order, same total, different number. */
export function findDuplicates(
  invoices: readonly EvaluableInvoice[],
): ReadonlyMap<string, string> {
  const duplicates = new Map<string, string>();
  const seen = new Map<string, string>();

  for (const invoice of invoices) {
    if (invoice.poId === null) continue;
    const key = `${invoice.vendorId}|${invoice.poId}|${invoice.totalPaise}`;
    const first = seen.get(key);
    if (first === undefined) {
      seen.set(key, invoice.invoiceNumber);
    } else {
      duplicates.set(invoice.id, first);
    }
  }

  return duplicates;
}
