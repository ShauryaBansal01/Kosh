/**
 * Synthetic batch generator with labelled ground truth.
 *
 * Pure: no database, no clock, no Math.random. `generate(seed)` called twice with
 * the same seed returns deeply equal data, which is what makes the clearance rate
 * reproducible rather than a number that happened once.
 *
 * The governing rule is **no unlabelled deviation**. Every difference between a
 * purchase order, a goods receipt and an invoice is either planted deliberately
 * and recorded in GroundTruth, or it does not exist. Realistic-looking noise that
 * nobody labelled would silently corrupt the very metric the submission rests on.
 */

import { SERVICE_GST_BPS } from "../domain/gst";
import { applyBps, paise } from "../domain/money";
import {
  gstBpsFor,
  gstinFor,
  SKUS,
  PREPAID_TEMPLATES,
  UNAUTHORISED_ITEMS,
  VENDORS,
  type SkuSpec,
} from "./catalogue";
import { makeRng, type Rng } from "./rng";
import { buildStatement } from "./statement";
import type {
  Dataset,
  DiscountOfferRow,
  GrnLineRow,
  PrepaidItemRow,
  SettlementRow,
  GrnRow,
  GroundTruthRow,
  InvoiceLineRow,
  InvoiceRow,
  PlantedDiscrepancy,
  PoLineRow,
  PoRow,
  VendorRow,
} from "./types";
import type { ExceptionType } from "../generated/prisma/enums";

const DAY_MS = 86_400_000;

export type GenerateOptions = {
  readonly invoiceCount?: number;
  readonly baseDate?: string;
};

type Plan = readonly (readonly ExceptionType[])[];

/** Always alone on an invoice — they change whether a PO or GRN exists at all. */
const STRUCTURAL: readonly ExceptionType[] = [
  "MISSING_PO",
  "EXPIRED_PO",
  "MISSING_GRN",
  "DUPLICATE_INVOICE",
];

/** Can coexist on one invoice, because each touches a different figure. */
const COMBINABLE: readonly ExceptionType[] = [
  "PRICE_VARIANCE",
  "QTY_VARIANCE_SHORT",
  "QTY_VARIANCE_OVER",
  "TAX_MISMATCH",
  "TOTAL_MISMATCH",
  "UNAUTHORISED_LINE",
];

const STRUCTURAL_EACH = 9;
const COMBINABLE_COUNTS = [10, 10, 10, 10, 10, 9] as const;
const DOUBLE_DISCREPANCY_INVOICES = 5;
/** Kept clean and generated first, so a DUPLICATE_INVOICE always has a source. */
const RESERVED_CLEAN_PREFIX = 10;

const pad = (n: number, width: number) => String(n).padStart(width, "0");

const isoOf = (ms: number) => new Date(ms).toISOString();

function requireAt<T>(items: readonly T[], index: number, what: string): T {
  const value = items[index];
  if (value === undefined) {
    throw new Error(`generate: ${what} missing at index ${index}`);
  }
  return value;
}

/** ±12% around the catalogue rate, still whole paise. */
function jitterRate(base: number, rng: Rng): number {
  return Math.round((base * (1_000 + rng.int(-120, 120))) / 1_000);
}

/**
 * Distributes discrepancies across the batch before any row is built, so the
 * per-type counts are a property of the plan rather than an emergent accident.
 */
function buildPlan(rng: Rng, invoiceCount: number): Plan {
  const solo: ExceptionType[][] = [];
  for (const type of STRUCTURAL) {
    for (let i = 0; i < STRUCTURAL_EACH; i++) solo.push([type]);
  }

  const pool: ExceptionType[] = [];
  COMBINABLE.forEach((type, index) => {
    const count = requireAt(COMBINABLE_COUNTS, index, "combinable count");
    for (let i = 0; i < count; i++) pool.push(type);
  });

  const remaining = rng.shuffle(pool);
  const paired: ExceptionType[][] = [];

  for (let i = 0; i < DOUBLE_DISCREPANCY_INVOICES; i++) {
    const first = remaining.shift();
    if (first === undefined) throw new Error("generate: combinable pool exhausted");

    // Two of the same type on one invoice is not two discrepancies.
    const partnerIndex = remaining.findIndex((type) => type !== first);
    if (partnerIndex === -1) throw new Error("generate: no distinct partner available");
    const [second] = remaining.splice(partnerIndex, 1);
    if (second === undefined) throw new Error("generate: partner vanished");

    paired.push([first, second]);
  }

  const dirty = [...solo, ...paired, ...remaining.map((type) => [type])];
  const cleanCount = invoiceCount - dirty.length;
  if (cleanCount < RESERVED_CLEAN_PREFIX) {
    throw new Error(
      `generate: ${invoiceCount} invoices cannot hold ${dirty.length} dirty ones plus a clean prefix`,
    );
  }

  const clean: ExceptionType[][] = Array.from({ length: cleanCount }, () => []);
  const tail = rng.shuffle([...clean.slice(RESERVED_CLEAN_PREFIX), ...dirty]);

  return [...clean.slice(0, RESERVED_CLEAN_PREFIX), ...tail];
}

/** A vendor that invoices from its own catalogue rather than quoting the buyer's. */
const usesOwnCatalogue = (vendorIndex: number) => vendorIndex % 5 < 2;

function vendorSkuFor(vendorIndex: number, sku: SkuSpec): string {
  const initials = requireAt(VENDORS, vendorIndex, "vendor")
    .name.split(" ")
    .map((word) => word[0] ?? "")
    .join("")
    .slice(0, 3)
    .toUpperCase();

  let hash = 0;
  for (const char of sku.sku) hash = (hash * 31 + char.charCodeAt(0)) % 10_000;
  return `${initials}-${pad(hash, 4)}`;
}

export function generate(seed: number, options: GenerateOptions = {}): Dataset {
  const invoiceCount = options.invoiceCount ?? 200;
  const baseMs = Date.parse(`${options.baseDate ?? "2026-06-01"}T00:00:00.000Z`);
  const rng = makeRng(seed);

  const vendors: VendorRow[] = VENDORS.map((spec, index) => ({
    id: `v${pad(index + 1, 3)}`,
    name: spec.name,
    gstin: gstinFor(spec, index),
    creditDays: spec.creditDays,
    creditBasis: spec.creditBasis,
    msmeStatus: spec.msmeStatus,
    msmeCategory: spec.msmeCategory,
    hasWrittenAgreement: spec.hasWrittenAgreement,
  }));

  const purchaseOrders: PoRow[] = [];
  const poLines: PoLineRow[] = [];
  const grns: GrnRow[] = [];
  const grnLines: GrnLineRow[] = [];
  const invoices: InvoiceRow[] = [];
  const invoiceLines: InvoiceLineRow[] = [];
  const discountOffers: DiscountOfferRow[] = [];

  // Prepaid contracts, staggered across the batch window so the daily
  // amortisation has balances running at every point in the month.
  const prepaidItems: PrepaidItemRow[] = PREPAID_TEMPLATES.map((template, index) => {
    const startMs = baseMs + index * 5 * DAY_MS;
    const endMs = startMs + template.months * 30 * DAY_MS - DAY_MS;
    return {
      id: `pre${pad(index + 1, 3)}`,
      description: template.description,
      vendorId: null,
      expenseCode: template.expenseCode,
      totalPaise: template.totalPaise,
      startDate: isoOf(startMs),
      endDate: isoOf(endMs),
    };
  });
  const groundTruth: GroundTruthRow[] = [];

  const invoiceSerialByVendor = new Map<string, number>();
  /** Clean, PO-backed invoices already emitted — the pool a duplicate copies from. */
  const duplicableInvoiceIds: string[] = [];

  const plan = buildPlan(rng, invoiceCount);

  for (let index = 0; index < invoiceCount; index++) {
    const types = requireAt(plan, index, "plan entry");
    const seq = index + 1;
    const invoiceId = `inv${pad(seq, 4)}`;
    const discrepancies: PlantedDiscrepancy[] = [];

    const has = (type: ExceptionType) => types.includes(type);

    // ── DUPLICATE_INVOICE: re-issue of an invoice already sent ──────────────
    if (has("DUPLICATE_INVOICE")) {
      const sourceId = rng.pick(duplicableInvoiceIds);
      const source = invoices.find((inv) => inv.id === sourceId);
      if (source === undefined) throw new Error("generate: duplicate source vanished");
      const sourceLines = invoiceLines.filter((line) => line.invoiceId === sourceId);

      const vendorSerial = (invoiceSerialByVendor.get(source.vendorId) ?? 0) + 1;
      invoiceSerialByVendor.set(source.vendorId, vendorSerial);

      // Clamped to the order's validity. A re-issue drifting past it would be a
      // second, unlabelled EXPIRED_PO riding on a DUPLICATE_INVOICE — the exact
      // unlabelled deviation this generator refuses to produce.
      const sourcePo = purchaseOrders.find((po) => po.id === source.poId);
      const latestValidMs =
        sourcePo === undefined ? Number.POSITIVE_INFINITY : Date.parse(sourcePo.validUntil);
      const invoiceDateMs = Math.min(
        Date.parse(source.invoiceDate) + rng.int(5, 25) * DAY_MS,
        latestValidMs,
      );

      invoices.push({
        id: invoiceId,
        invoiceNumber: `${source.vendorId.toUpperCase()}/${pad(vendorSerial, 4)}`,
        vendorId: source.vendorId,
        poId: source.poId,
        invoiceDate: isoOf(invoiceDateMs),
        creditDays: source.creditDays,
        subtotalPaise: source.subtotalPaise,
        taxPaise: source.taxPaise,
        totalPaise: source.totalPaise,
      });

      sourceLines.forEach((line, lineIndex) => {
        invoiceLines.push({
          ...line,
          id: `${invoiceId}-l${lineIndex + 1}`,
          invoiceId,
        });
      });

      discrepancies.push({
        type: "DUPLICATE_INVOICE",
        poLineId: null,
        invoiceLineId: null,
        detail: `Re-issue of ${source.invoiceNumber} — same PO, same lines, same total`,
        expectedPaise: 0,
        invoicedPaise: source.totalPaise,
      });

      groundTruth.push({
        invoiceId,
        isClean: false,
        descriptionMismatchLines: 0,
        discrepancies,
      });
      continue;
    }

    // ── Everything else ────────────────────────────────────────────────────
    const vendorIndex = rng.int(0, vendors.length - 1);
    const vendor = requireAt(vendors, vendorIndex, "vendor");
    const ownCatalogue = usesOwnCatalogue(vendorIndex);

    const lineCount = rng.int(1, 4);
    const chosenSkus = rng.shuffle(SKUS).slice(0, lineCount);

    const orderDateMs = baseMs + rng.int(0, 60) * DAY_MS;
    const missingPo = has("MISSING_PO");
    const expiredPo = has("EXPIRED_PO");
    const missingGrn = has("MISSING_GRN");

    const poId = missingPo ? null : `po${pad(seq, 4)}`;
    const grnId = missingPo || missingGrn ? null : `grn${pad(seq, 4)}`;

    // A PO that expired before the invoice arrived; otherwise a live one.
    const validityDays = expiredPo ? 15 : rng.pick([30, 45, 60]);
    const acceptanceDateMs = orderDateMs + rng.int(2, 12) * DAY_MS;

    if (poId !== null) {
      purchaseOrders.push({
        id: poId,
        poNumber: `PO-2026-${pad(seq, 4)}`,
        vendorId: vendor.id,
        orderDate: isoOf(orderDateMs),
        validUntil: isoOf(orderDateMs + validityDays * DAY_MS),
        status: expiredPo ? "EXPIRED" : "OPEN",
      });
    }

    type WorkingLine = {
      readonly skuSpec: SkuSpec;
      readonly poLineId: string | null;
      readonly poQty: number;
      readonly ratePaise: number;
      receivedQty: number;
      invoiceQty: number;
      invoiceRatePaise: number;
    };

    const working: WorkingLine[] = chosenSkus.map((skuSpec, lineIndex) => {
      const qty = rng.int(5, 30);
      const ratePaise = jitterRate(skuSpec.baseRatePaise, rng);
      return {
        skuSpec,
        poLineId: poId === null ? null : `${poId}-l${lineIndex + 1}`,
        poQty: qty,
        ratePaise,
        receivedQty: qty,
        invoiceQty: qty,
        invoiceRatePaise: ratePaise,
      };
    });

    // ── Plant the line-level discrepancies ─────────────────────────────────
    const targetIndex = rng.int(0, working.length - 1);
    const target = requireAt(working, targetIndex, "target line");

    if (has("QTY_VARIANCE_OVER")) {
      // Part of the order never arrived, but the vendor billed for all of it.
      const shortfall = Math.max(1, Math.round(target.poQty * (rng.int(80, 250) / 1_000)));
      target.receivedQty = Math.max(1, target.poQty - shortfall);
      target.invoiceQty = target.poQty;
    }

    if (has("QTY_VARIANCE_SHORT")) {
      // Everything arrived; the vendor billed for less than it delivered.
      const under = Math.max(1, Math.round(target.poQty * (rng.int(80, 250) / 1_000)));
      target.invoiceQty = Math.max(1, target.poQty - under);
    }

    if (has("PRICE_VARIANCE")) {
      const upliftBps = rng.int(300, 1_500);
      target.invoiceRatePaise = Math.round(
        (target.ratePaise * (10_000 + upliftBps)) / 10_000,
      );
    }

    // ── Emit PO lines and GRN lines ────────────────────────────────────────
    working.forEach((line, lineIndex) => {
      if (poId === null || line.poLineId === null) return;
      poLines.push({
        id: line.poLineId,
        poId,
        lineNo: lineIndex + 1,
        sku: line.skuSpec.sku,
        description: line.skuSpec.poDescription,
        commodity: line.skuSpec.commodity,
        gstBps: gstBpsFor(line.skuSpec.commodity),
        qty: line.poQty,
        ratePaise: line.ratePaise,
        amountPaise: line.poQty * line.ratePaise,
      });
    });

    if (grnId !== null && poId !== null) {
      grns.push({
        id: grnId,
        grnNumber: `GRN-2026-${pad(seq, 4)}`,
        poId,
        acceptanceDate: isoOf(acceptanceDateMs),
        partialDelivery: working.some((line) => line.receivedQty < line.poQty),
      });

      working.forEach((line, lineIndex) => {
        if (line.poLineId === null) return;
        grnLines.push({
          id: `${grnId}-l${lineIndex + 1}`,
          grnId,
          poLineId: line.poLineId,
          qtyReceived: line.receivedQty,
          qtyDamaged: 0,
        });
      });
    }

    // ── Invoice lines ──────────────────────────────────────────────────────
    // Emitted in a shuffled order. A vendor does not list items in the buyer's
    // purchase-order sequence, and if they did, "match line i to line i" would be
    // a rule that solves the whole matching problem — which would make the
    // semantic matching in Phase 5 decorative rather than load-bearing.
    const emitOrder = rng.shuffle(working.map((_, workingIndex) => workingIndex));
    const invoiceLineIdByWorking = new Map<number, string>();

    const emittedLines: InvoiceLineRow[] = emitOrder.map((workingIndex, position) => {
      const line = requireAt(working, workingIndex, "working line");
      const id = `${invoiceId}-l${position + 1}`;
      invoiceLineIdByWorking.set(workingIndex, id);

      return {
        id,
        invoiceId,
        lineNo: position + 1,
        sku: ownCatalogue ? vendorSkuFor(vendorIndex, line.skuSpec) : line.skuSpec.sku,
        description: ownCatalogue
          ? rng.pick(line.skuSpec.vendorWordings)
          : line.skuSpec.poDescription,
        qty: line.invoiceQty,
        ratePaise: line.invoiceRatePaise,
        amountPaise: line.invoiceQty * line.invoiceRatePaise,
        poLineId: null,
      };
    });

    const lineGstBps = emitOrder.map((workingIndex) =>
      gstBpsFor(requireAt(working, workingIndex, "working line").skuSpec.commodity),
    );

    if (has("UNAUTHORISED_LINE")) {
      const extra = rng.pick(UNAUTHORISED_ITEMS);
      const lineNo = emittedLines.length + 1;
      emittedLines.push({
        id: `${invoiceId}-l${lineNo}`,
        invoiceId,
        lineNo,
        sku: "MISC",
        description: extra.description,
        qty: 1,
        ratePaise: extra.ratePaise,
        amountPaise: extra.ratePaise,
        poLineId: null,
      });
      lineGstBps.push(SERVICE_GST_BPS);
    }

    invoiceLines.push(...emittedLines);

    // ── Header arithmetic ──────────────────────────────────────────────────
    const subtotalPaise = emittedLines.reduce((sum, line) => sum + line.amountPaise, 0);
    const honestTaxPaise = emittedLines.reduce(
      (sum, line, lineIndex) =>
        sum + applyBps(paise(line.amountPaise), requireAt(lineGstBps, lineIndex, "gst rate")),
      0,
    );

    let taxPaise = honestTaxPaise;
    let totalPaise = subtotalPaise + honestTaxPaise;

    if (has("TAX_MISMATCH")) {
      // The wrong GST slab applied to the whole invoice. Slabs that happen to
      // land on the honest figure are excluded: an all-packaging invoice is
      // already at 18%, and "mis-stating" it as 18% would label a discrepancy
      // where no difference exists — a label without a deviation, which is the
      // same lie as a deviation without a label.
      const wrongSlabs = [500, 1_200, 1_800].filter(
        (slab) => applyBps(paise(subtotalPaise), slab) !== honestTaxPaise,
      );
      taxPaise = applyBps(paise(subtotalPaise), rng.pick(wrongSlabs));
      totalPaise = subtotalPaise + taxPaise;
    }

    if (has("TOTAL_MISMATCH")) {
      // Subtotal and tax are each right; the sum on the face of the invoice is not.
      totalPaise = subtotalPaise + taxPaise + rng.int(500, 25_000);
    }

    const invoiceDateMs = expiredPo
      ? orderDateMs + (validityDays + rng.int(10, 40)) * DAY_MS
      : (missingGrn ? orderDateMs : acceptanceDateMs) + rng.int(0, 14) * DAY_MS;

    const vendorSerial = (invoiceSerialByVendor.get(vendor.id) ?? 0) + 1;
    invoiceSerialByVendor.set(vendor.id, vendorSerial);

    invoices.push({
      id: invoiceId,
      invoiceNumber: `${vendor.id.toUpperCase()}/${pad(vendorSerial, 4)}`,
      vendorId: vendor.id,
      poId,
      invoiceDate: isoOf(invoiceDateMs),
      creditDays: vendor.creditDays,
      subtotalPaise,
      taxPaise,
      totalPaise,
    });

    // ── Record what was planted ────────────────────────────────────────────
    const expectedLineTotal = target.receivedQty * target.ratePaise;
    const invoicedLineTotal = target.invoiceQty * target.invoiceRatePaise;

    if (has("PRICE_VARIANCE")) {
      discrepancies.push({
        type: "PRICE_VARIANCE",
        poLineId: target.poLineId,
        invoiceLineId: invoiceLineIdByWorking.get(targetIndex) ?? null,
        detail: `Rate billed at ${target.invoiceRatePaise} against ${target.ratePaise} on the order`,
        expectedPaise: target.receivedQty * target.ratePaise,
        invoicedPaise: target.receivedQty * target.invoiceRatePaise,
      });
    }
    if (has("QTY_VARIANCE_OVER")) {
      discrepancies.push({
        type: "QTY_VARIANCE_OVER",
        poLineId: target.poLineId,
        invoiceLineId: invoiceLineIdByWorking.get(targetIndex) ?? null,
        detail: `Billed ${target.invoiceQty} against ${target.receivedQty} received`,
        expectedPaise: expectedLineTotal,
        invoicedPaise: invoicedLineTotal,
      });
    }
    if (has("QTY_VARIANCE_SHORT")) {
      discrepancies.push({
        type: "QTY_VARIANCE_SHORT",
        poLineId: target.poLineId,
        invoiceLineId: invoiceLineIdByWorking.get(targetIndex) ?? null,
        detail: `Billed ${target.invoiceQty} against ${target.receivedQty} received`,
        expectedPaise: expectedLineTotal,
        invoicedPaise: invoicedLineTotal,
      });
    }
    if (has("UNAUTHORISED_LINE")) {
      const extra = requireAt(emittedLines, emittedLines.length - 1, "unauthorised line");
      discrepancies.push({
        type: "UNAUTHORISED_LINE",
        poLineId: null,
        invoiceLineId: extra.id,
        detail: `"${extra.description}" appears on the invoice but not on the order`,
        expectedPaise: 0,
        invoicedPaise: extra.amountPaise,
      });
    }
    if (has("TAX_MISMATCH")) {
      discrepancies.push({
        type: "TAX_MISMATCH",
        poLineId: null,
        invoiceLineId: null,
        detail: `Tax billed at ${taxPaise} against ${honestTaxPaise} due on the line mix`,
        expectedPaise: honestTaxPaise,
        invoicedPaise: taxPaise,
      });
    }
    if (has("TOTAL_MISMATCH")) {
      discrepancies.push({
        type: "TOTAL_MISMATCH",
        poLineId: null,
        invoiceLineId: null,
        detail: `Face total ${totalPaise} against ${subtotalPaise + taxPaise} from its own subtotal and tax`,
        expectedPaise: subtotalPaise + taxPaise,
        invoicedPaise: totalPaise,
      });
    }
    if (missingPo) {
      discrepancies.push({
        type: "MISSING_PO",
        poLineId: null,
        invoiceLineId: null,
        detail: "Invoice cites no purchase order",
        expectedPaise: 0,
        invoicedPaise: totalPaise,
      });
    }
    if (expiredPo) {
      discrepancies.push({
        type: "EXPIRED_PO",
        poLineId: null,
        invoiceLineId: null,
        detail: `Order lapsed after ${validityDays} days; invoice dated ${isoOf(invoiceDateMs).slice(0, 10)}`,
        expectedPaise: totalPaise,
        invoicedPaise: totalPaise,
      });
    }
    if (missingGrn) {
      discrepancies.push({
        type: "MISSING_GRN",
        poLineId: null,
        invoiceLineId: null,
        detail: "Invoice received against an order with no goods receipt",
        expectedPaise: 0,
        invoicedPaise: totalPaise,
      });
    }

    // ── Discount offer ─────────────────────────────────────────────────────
    if (rng.bool(0.3)) {
      const payWithinDays = rng.pick([7, 10, 15]);
      discountOffers.push({
        id: `do${pad(seq, 4)}`,
        invoiceId,
        discountBps: rng.pick([100, 150, 200, 250]),
        payWithinDays,
        expiresOn: isoOf(invoiceDateMs + payWithinDays * DAY_MS),
      });
    }

    const isClean = discrepancies.length === 0;
    groundTruth.push({
      invoiceId,
      isClean,
      descriptionMismatchLines: ownCatalogue ? working.length : 0,
      discrepancies,
    });

    if (isClean && poId !== null && grnId !== null) {
      duplicableInvoiceIds.push(invoiceId);
    }
  }

  // ── Settlements ────────────────────────────────────────────────────────────
  // What the provider reports having moved. Most match the liability exactly;
  // a labelled few overpay, which is what the netting path recovers. Only clean,
  // PO-backed invoices are settled — paying an invoice still in dispute would be
  // an unlabelled deviation of its own.
  const settlements: SettlementRow[] = [];
  const settleable = groundTruth
    .filter((row) => row.isClean)
    .map((row) => invoices.find((invoice) => invoice.id === row.invoiceId))
    .filter((invoice): invoice is InvoiceRow => invoice !== undefined)
    .slice(0, 60);

  const overpaidIndexes = new Set(rng.shuffle(settleable.map((_, i) => i)).slice(0, 6));

  settleable.forEach((invoice, index) => {
    const overpaid = overpaidIndexes.has(index);
    // Between 0.5% and 4% too much — a transposed digit or a stale rate, not a
    // second payment. Always above the materiality floor so it is recoverable.
    const excess = overpaid
      ? Math.max(15_000, Math.round((invoice.totalPaise * rng.int(50, 400)) / 10_000))
      : 0;

    settlements.push({
      id: `stl${pad(index + 1, 4)}`,
      payableId: `pay-${invoice.id}`,
      invoiceId: invoice.id,
      paidPaise: invoice.totalPaise + excess,
      liabilityPaise: invoice.totalPaise,
      settledOn: isoOf(Date.parse(invoice.invoiceDate) + rng.int(10, 45) * DAY_MS),
      providerRef: `PROV-${pad(index + 1, 6)}`,
      plantedOverpayment: overpaid,
    });
  });

  // The statement is derived from the settlements, so it is built last and from
  // the same rng — a different seed produces a different set of planted breaks.
  const statement = buildStatement(settlements, rng);

  return {
    seed,
    bankLines: statement.bankLines,
    bankGroundTruth: statement.bankGroundTruth,
    vendors,
    purchaseOrders,
    poLines,
    grns,
    grnLines,
    invoices,
    invoiceLines,
    discountOffers,
    prepaidItems,
    settlements,
    groundTruth,
  };
}
