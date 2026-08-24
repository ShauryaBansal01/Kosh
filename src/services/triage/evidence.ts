/**
 * Deterministic evidence bundling.
 *
 * The model gets no database handle, no SQL, and no retrieval of its own. Code
 * assembles a bounded bundle and that bundle is the entire world the model sees.
 * This eliminates hallucinated context at the source rather than detecting it
 * afterwards (ARCHITECTURE §9.1).
 *
 * `figures` is the load-bearing field: every integer the model is permitted to
 * cite. The verifier rejects any proposal quoting a number outside it, which is
 * what turns "the rationale sounds right" into "the rationale is checkable".
 */

import { createHash } from "node:crypto";
import type { ExceptionDraft, EvaluableInvoice, EvaluablePo } from "../grir/evaluate";
import type { Residual } from "../grir/residual";
import type { ToleranceBand } from "../../domain/tolerance";

export type EvidenceLine = {
  readonly ref: string;
  readonly sku: string;
  readonly description: string;
  readonly qty: number;
  readonly ratePaise: number;
  readonly amountPaise: number;
};

export type VendorHistory = {
  readonly priorInvoices: number;
  readonly priorExceptions: number;
  readonly typicalVarianceBps: number;
};

export type OrderLine = {
  readonly ref: string;
  readonly sku: string;
  readonly description: string;
  readonly commodity: string;
  readonly gstBps: number;
  readonly orderedQty: number;
  readonly acceptedQty: number | null;
  readonly agreedRatePaise: number;
  readonly expectedPaise: number;
};

export type EvidenceBundle = {
  readonly exceptionRef: string;
  readonly invoiceId: string;
  readonly scope: "INVOICE" | "PO_LINE";
  readonly invoice: {
    readonly invoiceNumber: string;
    readonly invoiceDate: string;
    readonly subtotalPaise: number;
    readonly taxPaise: number;
    readonly totalPaise: number;
    readonly subtotalPlusTaxPaise: number;
  };
  readonly purchaseOrder: {
    readonly poId: string;
    readonly validUntil: string;
    readonly expiredAtInvoiceDate: boolean;
  } | null;
  readonly goodsReceipt: { readonly received: boolean } | null;
  /** The line this exception is about, when it is about one. */
  readonly orderLine: OrderLine | null;
  /** Every line on the order. An invoice-level exception has no single line. */
  readonly orderLines: readonly OrderLine[];
  /** Every line on the invoice, always. */
  readonly invoiceLines: readonly EvidenceLine[];
  readonly matchedInvoiceLines: readonly EvidenceLine[];
  readonly unmatchedInvoiceLines: readonly EvidenceLine[];
  /** Set when another invoice carries the same vendor, order and total. */
  readonly duplicateOf: {
    readonly invoiceNumber: string;
    readonly invoiceDate: string;
    readonly totalPaise: number;
  } | null;
  /** What the line mix says the tax should be, against what was billed. */
  readonly taxCheck: {
    readonly billedPaise: number;
    readonly expectedPaise: number;
    readonly differencePaise: number;
  };
  readonly reconciliation: {
    readonly expectedPaise: number;
    readonly invoicedPaise: number;
    readonly residualPaise: number;
    readonly varianceBps: number | null;
  } | null;
  readonly toleranceBand: {
    readonly commodity: string;
    readonly pctBps: number;
    readonly absFloorPaise: number;
  };
  readonly vendorHistory: VendorHistory;
  /** Every integer the model may cite. The verifier enforces this. */
  readonly figures: readonly number[];
};

const lineOf = (line: {
  id: string;
  sku: string;
  description: string;
  qty: number;
  ratePaise: number;
  amountPaise: number;
}): EvidenceLine => ({
  ref: line.id,
  sku: line.sku,
  description: line.description,
  qty: line.qty,
  ratePaise: line.ratePaise,
  amountPaise: line.amountPaise,
});

/** Sorted and de-duplicated so the same bundle always hashes the same way. */
function collectFigures(parts: readonly (number | null | undefined)[]): number[] {
  return [...new Set(parts.filter((n): n is number => typeof n === "number"))].sort(
    (a, b) => a - b,
  );
}

export function buildEvidence(input: {
  readonly exception: ExceptionDraft;
  readonly exceptionRef: string;
  readonly invoice: EvaluableInvoice;
  readonly po: EvaluablePo | null;
  readonly residual: Residual | null;
  readonly matchedInvoiceLineIds: readonly string[];
  readonly unmatchedInvoiceLineIds: readonly string[];
  readonly band: ToleranceBand;
  readonly vendorHistory: VendorHistory;
  readonly duplicateOf: EvidenceBundle["duplicateOf"];
  readonly expectedTaxPaise: number;
}): EvidenceBundle {
  const {
    exception,
    exceptionRef,
    invoice,
    po,
    residual,
    matchedInvoiceLineIds,
    unmatchedInvoiceLineIds,
    band,
    vendorHistory,
    duplicateOf,
    expectedTaxPaise,
  } = input;

  const asOrderLine = (line: NonNullable<typeof po>["lines"][number]): OrderLine => ({
    ref: line.id,
    sku: line.sku,
    description: line.description,
    commodity: line.commodity,
    gstBps: line.gstBps,
    orderedQty: line.qty,
    acceptedQty: line.receivedQty,
    agreedRatePaise: line.ratePaise,
    expectedPaise: (line.receivedQty ?? 0) * line.ratePaise,
  });

  const orderLine =
    exception.poLineId === null
      ? null
      : (po?.lines.find((line) => line.id === exception.poLineId) ?? null);

  const matched = invoice.lines.filter((line) => matchedInvoiceLineIds.includes(line.id));
  const unmatched = invoice.lines.filter((line) => unmatchedInvoiceLineIds.includes(line.id));

  const subtotalPlusTaxPaise = invoice.subtotalPaise + invoice.taxPaise;

  const bundle: EvidenceBundle = {
    exceptionRef,
    invoiceId: invoice.id,
    scope: exception.poLineId === null ? "INVOICE" : "PO_LINE",
    invoice: {
      invoiceNumber: invoice.invoiceNumber,
      invoiceDate: invoice.invoiceDate.toISOString().slice(0, 10),
      subtotalPaise: invoice.subtotalPaise,
      taxPaise: invoice.taxPaise,
      totalPaise: invoice.totalPaise,
      subtotalPlusTaxPaise,
    },
    purchaseOrder:
      po === null
        ? null
        : {
            poId: po.id,
            validUntil: po.validUntil.toISOString().slice(0, 10),
            expiredAtInvoiceDate: invoice.invoiceDate.getTime() > po.validUntil.getTime(),
          },
    goodsReceipt:
      po === null ? null : { received: po.lines.some((line) => line.receivedQty !== null) },
    orderLine: orderLine === null ? null : asOrderLine(orderLine),
    orderLines: (po?.lines ?? []).map(asOrderLine),
    invoiceLines: invoice.lines.map(lineOf),
    matchedInvoiceLines: matched.map(lineOf),
    unmatchedInvoiceLines: unmatched.map(lineOf),
    duplicateOf,
    taxCheck: {
      billedPaise: invoice.taxPaise,
      expectedPaise: expectedTaxPaise,
      differencePaise: invoice.taxPaise - expectedTaxPaise,
    },
    reconciliation:
      residual === null
        ? null
        : {
            expectedPaise: residual.expectedPaise,
            invoicedPaise: residual.invoicedPaise,
            residualPaise: residual.residualPaise,
            varianceBps: residual.varianceBps,
          },
    toleranceBand: {
      commodity: band.commodity,
      pctBps: band.pctBps,
      absFloorPaise: band.absFloorPaise,
    },
    vendorHistory,
    figures: collectFigures([
      invoice.subtotalPaise,
      invoice.taxPaise,
      invoice.totalPaise,
      subtotalPlusTaxPaise,
      orderLine?.qty,
      orderLine?.receivedQty,
      orderLine?.ratePaise,
      orderLine === null ? null : (orderLine.receivedQty ?? 0) * orderLine.ratePaise,
      residual?.expectedPaise,
      residual?.invoicedPaise,
      residual?.residualPaise,
      residual?.varianceBps,
      band.pctBps,
      band.absFloorPaise,
      expectedTaxPaise,
      invoice.taxPaise - expectedTaxPaise,
      duplicateOf?.totalPaise,
      ...(po?.lines ?? []).flatMap((line) => [
        line.qty,
        line.receivedQty,
        line.ratePaise,
        line.gstBps,
        (line.receivedQty ?? 0) * line.ratePaise,
      ]),
      ...invoice.lines.flatMap((line) => [line.qty, line.ratePaise, line.amountPaise]),
    ]),
  };

  return bundle;
}

/** Stable across runs: the bundle is already built from sorted, derived fields. */
export function hashEvidence(bundle: EvidenceBundle): string {
  return createHash("sha256").update(JSON.stringify(bundle)).digest("hex");
}
