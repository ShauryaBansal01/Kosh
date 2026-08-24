import { describe, expect, test } from "vitest";
import { verify } from "./verifier";
import type { Proposal } from "./triage-agent";
import type { EvidenceBundle } from "../services/triage/evidence";

const bundle = (over: Partial<EvidenceBundle> = {}): EvidenceBundle => ({
  exceptionRef: "inv0001#0",
  invoiceId: "inv0001",
  scope: "PO_LINE",
  invoice: {
    invoiceNumber: "V001/0001",
    invoiceDate: "2026-07-01",
    subtotalPaise: 736_000,
    taxPaise: 0,
    totalPaise: 736_000,
    subtotalPlusTaxPaise: 736_000,
  },
  purchaseOrder: { poId: "po0001", validUntil: "2026-08-01", expiredAtInvoiceDate: false },
  goodsReceipt: { received: true },
  orderLine: {
    ref: "po0001-l1",
    sku: "TOM-A-10",
    description: "Tomatoes – A grade",
    commodity: "TOMATO",
    gstBps: 0,
    orderedQty: 20,
    acceptedQty: 20,
    agreedRatePaise: 32_000,
    expectedPaise: 640_000,
  },
  matchedInvoiceLines: [
    {
      ref: "inv0001-l1",
      sku: "AFP-1183",
      description: "Tomato Hybrid Grd-A 10kg crate",
      qty: 20,
      ratePaise: 36_800,
      amountPaise: 736_000,
    },
  ],
  orderLines: [],
  invoiceLines: [],
  unmatchedInvoiceLines: [],
  duplicateOf: null,
  taxCheck: { billedPaise: 0, expectedPaise: 0, differencePaise: 0 },
  reconciliation: {
    expectedPaise: 640_000,
    invoicedPaise: 736_000,
    residualPaise: -96_000,
    varianceBps: 1_500,
  },
  toleranceBand: { commodity: "TOMATO", pctBps: 500, absFloorPaise: 5_000 },
  vendorHistory: { priorInvoices: 8, priorExceptions: 2, typicalVarianceBps: 500 },
  figures: [
    -96_000, 20, 500, 1_500, 5_000, 32_000, 36_800, 640_000, 736_000,
  ],
  ...over,
});

const proposal = (over: Partial<Proposal> = {}): Proposal => ({
  type: "PRICE_VARIANCE",
  confidence: 0.95,
  rationale: "Billed 36800 against an agreed 32000.",
  citedFigures: [36_800, 32_000],
  ...over,
});

describe("verify · accepts a sound proposal", () => {
  test("passes when the type, figures and recompute all hold", () => {
    const verdict = verify(bundle(), proposal());
    expect(verdict.result).toBe("PASS");
    expect(verdict.reasons).toEqual([]);
  });

  test("recomputes the residual itself rather than trusting the bundle", () => {
    expect(verify(bundle(), proposal()).residualPaise).toBe(-96_000);
  });
});

describe("verify · the check that matters — fabricated figures", () => {
  test("rejects a rationale built on a number that is not in the evidence", () => {
    // The type is right and the sentence is fluent. Without this check, a
    // verifier only confirms the model agreed with itself.
    const verdict = verify(
      bundle(),
      proposal({
        rationale: "Billed 41500 against an agreed 32000.",
        citedFigures: [41_500, 32_000],
      }),
    );

    expect(verdict.result).toBe("REJECT");
    expect(verdict.reasons).toContain("FABRICATED_FIGURE");
    expect(verdict.detail.join(" ")).toMatch(/41500/);
  });

  test("a plausible-looking derived total is still fabricated", () => {
    // 96000 is the *magnitude* of the residual, which is stored as -96000.
    // Close is not present.
    const verdict = verify(bundle(), proposal({ citedFigures: [96_000] }));
    expect(verdict.result).toBe("REJECT");
    expect(verdict.reasons).toContain("FABRICATED_FIGURE");
  });

  test("citing nothing at all is allowed — the check is on what it does cite", () => {
    expect(verify(bundle(), proposal({ citedFigures: [] })).result).toBe("PASS");
  });
});

describe("verify · preconditions", () => {
  test("rejects PRICE_VARIANCE when the rate billed equals the rate agreed", () => {
    const evidence = bundle({
      matchedInvoiceLines: [
        {
          ref: "inv0001-l1",
          sku: "AFP-1183",
          description: "Tomato Hybrid Grd-A 10kg crate",
          qty: 20,
          ratePaise: 32_000,
          amountPaise: 640_000,
        },
      ],
    });
    const verdict = verify(evidence, proposal({ citedFigures: [32_000] }));
    expect(verdict.result).toBe("REJECT");
    expect(verdict.detail.join(" ")).toMatch(/rate billed equals the rate agreed/);
  });

  test("rejects MISSING_PO when an order is plainly present", () => {
    const verdict = verify(bundle(), proposal({ type: "MISSING_PO", citedFigures: [] }));
    expect(verdict.result).toBe("REJECT");
    expect(verdict.reasons).toContain("PRECONDITION_FAILED");
  });

  test("rejects EXPIRED_PO when the order had not lapsed", () => {
    const verdict = verify(bundle(), proposal({ type: "EXPIRED_PO", citedFigures: [] }));
    expect(verdict.result).toBe("REJECT");
  });

  test("rejects UNAUTHORISED_LINE when every line matched", () => {
    const verdict = verify(bundle(), proposal({ type: "UNAUTHORISED_LINE", citedFigures: [] }));
    expect(verdict.result).toBe("REJECT");
    expect(verdict.detail.join(" ")).toMatch(/every invoice line matched/);
  });

  test("accepts UNAUTHORISED_LINE when a line genuinely did not match", () => {
    const evidence = bundle({
      unmatchedInvoiceLines: [
        {
          ref: "inv0001-l2",
          sku: "MISC",
          description: "Weighbridge charges",
          qty: 1,
          ratePaise: 35_000,
          amountPaise: 35_000,
        },
      ],
    });
    const verdict = verify(evidence, proposal({ type: "UNAUTHORISED_LINE", citedFigures: [] }));
    expect(verdict.result).toBe("PASS");
  });

  test("rejects QTY_VARIANCE_OVER when nothing was over-billed", () => {
    const verdict = verify(bundle(), proposal({ type: "QTY_VARIANCE_OVER", citedFigures: [20] }));
    expect(verdict.result).toBe("REJECT");
    expect(verdict.detail.join(" ")).toMatch(/does not exceed accepted/);
  });

  test("rejects TOTAL_MISMATCH when the invoice adds up", () => {
    const verdict = verify(bundle(), proposal({ type: "TOTAL_MISMATCH", citedFigures: [] }));
    expect(verdict.result).toBe("REJECT");
  });
});

describe("verify · malformed proposals", () => {
  test("rejects a type outside the enum", () => {
    const verdict = verify(
      bundle(),
      proposal({ type: "NOT_A_REAL_TYPE" as Proposal["type"], citedFigures: [] }),
    );
    expect(verdict.result).toBe("REJECT");
    expect(verdict.reasons).toContain("INVALID_TYPE");
  });

  test("rejects a confidence outside [0, 1]", () => {
    expect(verify(bundle(), proposal({ confidence: 1.4 })).reasons).toContain(
      "INVALID_CONFIDENCE",
    );
    expect(verify(bundle(), proposal({ confidence: -0.1 })).reasons).toContain(
      "INVALID_CONFIDENCE",
    );
  });

  test("rejects an empty rationale", () => {
    expect(verify(bundle(), proposal({ rationale: "   " })).reasons).toContain(
      "EMPTY_RATIONALE",
    );
  });

  test("reports every objection at once, not just the first", () => {
    const verdict = verify(
      bundle(),
      proposal({ type: "MISSING_PO", confidence: 3, rationale: "", citedFigures: [99_999] }),
    );
    expect(new Set(verdict.reasons)).toEqual(
      new Set([
        "INVALID_CONFIDENCE",
        "EMPTY_RATIONALE",
        "FABRICATED_FIGURE",
        "PRECONDITION_FAILED",
      ]),
    );
  });
});
