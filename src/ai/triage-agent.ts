/**
 * The proposal step — the only place a model is consulted.
 *
 * It receives a bundle assembled by code and returns a structured proposal. It
 * has no database handle, issues no queries, and its output is never trusted:
 * the verifier recomputes every figure before anything is applied
 * (ARCHITECTURE P3).
 *
 * `TriageAgent` is an interface so the tests can run a deterministic stub. A
 * suite that needs a live API is a suite that stops being run.
 */

import {
  generateJson,
  GEMINI_MODEL,
  type GeminiOptions,
  type GeminiUsage,
  type JsonSchema,
} from "../adapters/gemini";
import type { EvidenceBundle } from "../services/triage/evidence";
import type { ExceptionType } from "../generated/prisma/enums";

export const EXCEPTION_TYPES: readonly ExceptionType[] = [
  "PRICE_VARIANCE",
  "QTY_VARIANCE_SHORT",
  "QTY_VARIANCE_OVER",
  "TAX_MISMATCH",
  "TOTAL_MISMATCH",
  "UNAUTHORISED_LINE",
  "MISSING_PO",
  "EXPIRED_PO",
  "MISSING_GRN",
  "DUPLICATE_INVOICE",
];

export type Proposal = {
  readonly type: ExceptionType;
  /** 0..1 as returned; stored as integer basis points (DECISIONS D10). */
  readonly confidence: number;
  readonly rationale: string;
  /** Every figure the rationale relies on. The verifier checks each one. */
  readonly citedFigures: readonly number[];
};

export type ProposalResult = {
  readonly proposal: Proposal;
  readonly usage: GeminiUsage;
  readonly latencyMs: number;
};

export type TriageAgent = {
  readonly name: string;
  propose(bundle: EvidenceBundle): Promise<ProposalResult>;
};

const RESPONSE_SCHEMA: JsonSchema = {
  type: "OBJECT",
  properties: {
    type: { type: "STRING", enum: [...EXCEPTION_TYPES] },
    confidence: { type: "NUMBER" },
    rationale: { type: "STRING" },
    citedFigures: { type: "ARRAY", items: { type: "INTEGER" } },
  },
  required: ["type", "confidence", "rationale", "citedFigures"],
  propertyOrdering: ["type", "confidence", "rationale", "citedFigures"],
};

const SYSTEM = `You are a purchase-to-pay controller classifying one reconciliation exception.

Decide which single ExceptionType best describes the discrepancy in the evidence.

  PRICE_VARIANCE      the rate billed differs from the rate agreed on the order
  QTY_VARIANCE_SHORT  fewer units billed than were accepted
  QTY_VARIANCE_OVER   more units billed than were accepted
  TAX_MISMATCH        tax charged does not match the tax due on the line mix
  TOTAL_MISMATCH      the invoice's own subtotal + tax does not equal its face total
  UNAUTHORISED_LINE   a charge on the invoice that was never ordered
  MISSING_PO          the invoice cites no purchase order at all
  EXPIRED_PO          the order had lapsed before the invoice was raised
  MISSING_GRN         no goods receipt exists against the order
  DUPLICATE_INVOICE   a re-issue of an invoice already received

Where to look:
- duplicateOf is set when another invoice from the same vendor carries the same
  order and the same total. If it is set, this is a DUPLICATE_INVOICE.
- taxCheck.differencePaise is billed tax minus the tax the line mix attracts. A
  non-trivial difference is a TAX_MISMATCH.
- invoice.subtotalPlusTaxPaise against invoice.totalPaise settles TOTAL_MISMATCH.
- orderLines carries every line on the order with its agreed rate and accepted
  quantity; invoiceLines carries every line billed.

Rules you must follow:
- An unmatched invoice line is NOT automatically UNAUTHORISED_LINE. Vendors
  describe the same goods in their own words and with their own item codes. If an
  unmatched line plausibly describes something on the order, prefer the variance
  type that explains the money.
- citedFigures must draw ONLY from the "figures" array in the evidence. That
  array is the complete allowlist of numbers you may cite, and anything outside
  it is rejected — including years and other numbers read out of date strings.
  Do not compute new numbers and do not round. If no figure in the array supports
  your reasoning, cite nothing.
- confidence is your genuine probability of being right, between 0 and 1. Do not
  inflate it. A well-calibrated 0.6 is worth more than a confident guess.
- Rationale: one or two sentences, naming the figures that drive the decision.`;

function renderPrompt(bundle: EvidenceBundle): string {
  return `${SYSTEM}

EVIDENCE (this is the complete record; nothing else is available)
${JSON.stringify(bundle, null, 2)}`;
}

export function createGeminiAgent(options: GeminiOptions = {}): TriageAgent {
  return {
    name: `gemini:${options.model ?? GEMINI_MODEL}`,
    async propose(bundle) {
      const result = await generateJson(renderPrompt(bundle), RESPONSE_SCHEMA, options);

      const parsed = JSON.parse(result.text) as {
        type: string;
        confidence: number;
        rationale: string;
        citedFigures: number[];
      };

      return {
        // Not trusted — validated by the verifier. Cast only to shape it.
        proposal: {
          type: parsed.type as ExceptionType,
          confidence: parsed.confidence,
          rationale: parsed.rationale,
          citedFigures: parsed.citedFigures ?? [],
        },
        usage: result.usage,
        latencyMs: result.latencyMs,
      };
    },
  };
}
