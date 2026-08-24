/**
 * The verifier. Zero LLM, and nothing here may import the agent.
 *
 * ARCHITECTURE §9.1 gives four checks: valid enum, figures present in the
 * bundle, independent recompute agrees, rule engine passes. All four run; a
 * proposal must survive every one.
 *
 * What this can and cannot establish, stated plainly: each ExceptionType has a
 * *necessary* condition that is decidable from the bundle — a price variance
 * requires the billed rate to differ from the agreed rate, an expired order
 * requires the invoice to post-date the validity. The verifier checks those.
 * Several types can satisfy their preconditions at once, and choosing between
 * them is the judgement the model is there for. So this rejects the impossible,
 * not the merely wrong — which is the honest limit of a deterministic check and
 * the reason rejected proposals still reach a human rather than vanishing.
 */

import type { Proposal } from "./triage-agent";
import { EXCEPTION_TYPES } from "./triage-agent";
import type { EvidenceBundle } from "../services/triage/evidence";
import type { ExceptionType } from "../generated/prisma/enums";

export type RejectReason =
  | "INVALID_TYPE"
  | "INVALID_CONFIDENCE"
  | "EMPTY_RATIONALE"
  | "FABRICATED_FIGURE"
  | "PRECONDITION_FAILED";

export type Verdict = {
  readonly result: "PASS" | "REJECT";
  readonly reasons: readonly RejectReason[];
  readonly detail: readonly string[];
  /** Recomputed by this module, never taken from the proposal. */
  readonly residualPaise: number;
};

/**
 * The condition that must hold for a type to be possible at all.
 * Returns null when satisfied, or a description of what contradicts it.
 */
function precondition(type: ExceptionType, bundle: EvidenceBundle): string | null {
  const order = bundle.orderLine;
  const billedQty = bundle.matchedInvoiceLines.reduce((sum, line) => sum + line.qty, 0);
  const billedRate = bundle.matchedInvoiceLines[0]?.ratePaise ?? null;

  switch (type) {
    case "MISSING_PO":
      return bundle.purchaseOrder === null ? null : "an order is present on the evidence";

    case "EXPIRED_PO":
      return bundle.purchaseOrder?.expiredAtInvoiceDate === true
        ? null
        : "the order had not lapsed at the invoice date";

    case "MISSING_GRN":
      return bundle.goodsReceipt !== null && !bundle.goodsReceipt.received
        ? null
        : "a goods receipt exists against the order";

    case "TOTAL_MISMATCH":
      return bundle.invoice.totalPaise !== bundle.invoice.subtotalPlusTaxPaise
        ? null
        : "subtotal plus tax equals the face total";

    case "UNAUTHORISED_LINE":
      return bundle.unmatchedInvoiceLines.length > 0
        ? null
        : "every invoice line matched a line on the order";

    case "PRICE_VARIANCE":
      if (order === null) return "no order line to compare a rate against";
      if (billedRate === null) return "no matched invoice line carries a rate";
      return billedRate !== order.agreedRatePaise
        ? null
        : "the rate billed equals the rate agreed";

    case "QTY_VARIANCE_OVER":
      if (order === null || order.acceptedQty === null) return "no accepted quantity to compare";
      return billedQty > order.acceptedQty
        ? null
        : `billed ${billedQty} does not exceed accepted ${order.acceptedQty}`;

    case "QTY_VARIANCE_SHORT":
      if (order === null || order.acceptedQty === null) return "no accepted quantity to compare";
      return billedQty < order.acceptedQty
        ? null
        : `billed ${billedQty} is not below accepted ${order.acceptedQty}`;

    case "TAX_MISMATCH":
      // The expected figure is computed by code and carried in the bundle, so
      // this is checkable after all — a claim of mis-stated tax against a tax
      // that reconciles is as impossible as any other precondition breach.
      return Math.abs(bundle.taxCheck.differencePaise) > 100
        ? null
        : "the tax billed matches the tax the line mix attracts";

    case "DUPLICATE_INVOICE":
      return bundle.duplicateOf !== null
        ? null
        : "no other invoice on this order carries the same total";
  }
}

export function verify(bundle: EvidenceBundle, proposal: Proposal): Verdict {
  const reasons: RejectReason[] = [];
  const detail: string[] = [];

  // 1. Valid enum.
  if (!EXCEPTION_TYPES.includes(proposal.type)) {
    reasons.push("INVALID_TYPE");
    detail.push(`"${String(proposal.type)}" is not an ExceptionType`);
  }

  if (
    typeof proposal.confidence !== "number" ||
    Number.isNaN(proposal.confidence) ||
    proposal.confidence < 0 ||
    proposal.confidence > 1
  ) {
    reasons.push("INVALID_CONFIDENCE");
    detail.push(`confidence ${String(proposal.confidence)} is outside [0, 1]`);
  }

  if (proposal.rationale.trim().length === 0) {
    reasons.push("EMPTY_RATIONALE");
    detail.push("no rationale given");
  }

  // 2. Every figure cited must exist in the bundle. This is what stops a
  //    fluent rationale built on invented numbers.
  const permitted = new Set(bundle.figures);
  const fabricated = proposal.citedFigures.filter((figure) => !permitted.has(figure));
  if (fabricated.length > 0) {
    reasons.push("FABRICATED_FIGURE");
    detail.push(`cited ${fabricated.join(", ")} — absent from the evidence`);
  }

  // 3 & 4. Independent recompute, and the precondition for the proposed type.
  const residualPaise =
    bundle.reconciliation === null
      ? bundle.invoice.totalPaise
      : bundle.reconciliation.expectedPaise - bundle.reconciliation.invoicedPaise;

  if (bundle.reconciliation !== null && residualPaise !== bundle.reconciliation.residualPaise) {
    reasons.push("PRECONDITION_FAILED");
    detail.push(
      `residual recomputes to ${residualPaise}, evidence says ${bundle.reconciliation.residualPaise}`,
    );
  }

  if (EXCEPTION_TYPES.includes(proposal.type)) {
    const contradiction = precondition(proposal.type, bundle);
    if (contradiction !== null) {
      reasons.push("PRECONDITION_FAILED");
      detail.push(`${proposal.type} is impossible here: ${contradiction}`);
    }
  }

  return {
    result: reasons.length === 0 ? "PASS" : "REJECT",
    reasons,
    detail,
    residualPaise,
  };
}
