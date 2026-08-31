/**
 * The shape `generate()` returns. Plain data, no Prisma types — the generator is
 * a pure function and `persist()` is the only thing that knows about a database.
 */

import type {
  BankExceptionType,
  CreditBasis,
  ExceptionType,
  MsmeCategory,
  PoStatus,
} from "../generated/prisma/enums";

export type VendorRow = {
  readonly id: string;
  readonly name: string;
  readonly gstin: string;
  readonly creditDays: number;
  readonly creditBasis: CreditBasis;
  readonly msmeStatus: boolean;
  readonly msmeCategory: MsmeCategory;
  readonly hasWrittenAgreement: boolean;
};

export type PoRow = {
  readonly id: string;
  readonly poNumber: string;
  readonly vendorId: string;
  readonly orderDate: string;
  readonly validUntil: string;
  readonly status: PoStatus;
};

export type PoLineRow = {
  readonly id: string;
  readonly poId: string;
  readonly lineNo: number;
  readonly sku: string;
  readonly description: string;
  readonly commodity: string;
  /** Basis points. Carried on the row so an importer can supply its own. */
  readonly gstBps: number;
  readonly qty: number;
  readonly ratePaise: number;
  readonly amountPaise: number;
};

export type GrnRow = {
  readonly id: string;
  readonly grnNumber: string;
  readonly poId: string;
  readonly acceptanceDate: string;
  readonly partialDelivery: boolean;
};

export type GrnLineRow = {
  readonly id: string;
  readonly grnId: string;
  readonly poLineId: string;
  readonly qtyReceived: number;
  readonly qtyDamaged: number;
};

export type InvoiceRow = {
  readonly id: string;
  readonly invoiceNumber: string;
  readonly vendorId: string;
  readonly poId: string | null;
  readonly invoiceDate: string;
  readonly creditDays: number;
  readonly subtotalPaise: number;
  readonly taxPaise: number;
  readonly totalPaise: number;
};

export type InvoiceLineRow = {
  readonly id: string;
  readonly invoiceId: string;
  readonly lineNo: number;
  readonly sku: string;
  readonly description: string;
  readonly qty: number;
  readonly ratePaise: number;
  readonly amountPaise: number;
  /**
   * Always null out of the generator. The invoice-line-to-PO-line match is an
   * output of matching, not an input to it — writing it here would hand the
   * answer to the system that is supposed to work it out.
   */
  readonly poLineId: null;
};

export type DiscountOfferRow = {
  readonly id: string;
  readonly invoiceId: string;
  readonly discountBps: number;
  readonly payWithinDays: number;
  readonly expiresOn: string;
};

export type PrepaidItemRow = {
  readonly id: string;
  readonly description: string;
  readonly vendorId: string | null;
  readonly expenseCode: string;
  readonly totalPaise: number;
  readonly startDate: string;
  readonly endDate: string;
};

export type SettlementRow = {
  readonly id: string;
  readonly payableId: string;
  readonly invoiceId: string;
  readonly paidPaise: number;
  readonly liabilityPaise: number;
  readonly settledOn: string;
  readonly providerRef: string;
  /** True when this settlement deliberately overpays — labelled, like everything else. */
  readonly plantedOverpayment: boolean;
};

export type BankLineRow = {
  readonly id: string;
  readonly statementRef: string;
  readonly valueDate: string;
  /** Signed. Negative is money leaving the account, as a statement reports it. */
  readonly amountPaise: number;
  readonly narration: string;
  readonly settlementId: string | null;
};

export type BankGroundTruthRow = {
  readonly id: string;
  readonly statementRef: string | null;
  readonly settlementId: string | null;
  readonly plantedType: BankExceptionType;
};

export type PlantedDiscrepancy = {
  readonly type: ExceptionType;
  /** The PO line the discrepancy was planted against, where one exists. */
  readonly poLineId: string | null;
  readonly invoiceLineId: string | null;
  /** What was done, in words, for the exception report and for eyeballing. */
  readonly detail: string;
  readonly expectedPaise: number | null;
  readonly invoicedPaise: number | null;
};

/**
 * Ground truth for one invoice.
 *
 * `descriptionMismatchLines` is deliberately not an ExceptionType. A clean
 * invoice can carry reworded line descriptions and still be perfectly clean —
 * that is the case where the AI earns its place, because no rule can tell that
 * "Tomatoes – A grade" and "Tomato Hybrid Grd-A 10kg crate" are the same item.
 * Phase 5 reports matching accuracy on these separately.
 */
export type GroundTruthRow = {
  readonly invoiceId: string;
  readonly isClean: boolean;
  readonly descriptionMismatchLines: number;
  readonly discrepancies: readonly PlantedDiscrepancy[];
};

export type Dataset = {
  readonly seed: number;
  readonly vendors: readonly VendorRow[];
  readonly purchaseOrders: readonly PoRow[];
  readonly poLines: readonly PoLineRow[];
  readonly grns: readonly GrnRow[];
  readonly grnLines: readonly GrnLineRow[];
  readonly invoices: readonly InvoiceRow[];
  readonly invoiceLines: readonly InvoiceLineRow[];
  readonly discountOffers: readonly DiscountOfferRow[];
  readonly prepaidItems: readonly PrepaidItemRow[];
  readonly settlements: readonly SettlementRow[];
  readonly bankLines: readonly BankLineRow[];
  readonly groundTruth: readonly GroundTruthRow[];
  readonly bankGroundTruth: readonly BankGroundTruthRow[];
};
