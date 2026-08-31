/**
 * Gate 3, plus the check the gate does not name but the clearance rate depends
 * on: that a clean invoice is genuinely clean and a dirty one deviates only in
 * the ways its ground truth records.
 *
 * If unlabelled noise reached the batch, Phase 4 would strand invoices nobody
 * planted and the clearance rate would be measuring the generator's sloppiness.
 */

import { describe, expect, test } from "vitest";
import { applyBps, paise } from "../../src/domain/money";
import { gstBpsFor, SKUS } from "../../src/generator/catalogue";
import { generate } from "../../src/generator/generate";
import { summarise } from "../../src/generator/report";
import type { ExceptionType } from "../../src/generated/prisma/enums";

const dataset = generate(42);
const distribution = summarise(dataset);

const ALL_TYPES: readonly ExceptionType[] = [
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

const byId = <T extends { id: string }>(rows: readonly T[]) =>
  new Map(rows.map((row) => [row.id, row]));

const invoicesById = byId(dataset.invoices);
const poLinesById = byId(dataset.poLines);
const groundTruthByInvoice = new Map(dataset.groundTruth.map((row) => [row.invoiceId, row]));

const linesOf = (invoiceId: string) =>
  dataset.invoiceLines.filter((line) => line.invoiceId === invoiceId);
const poLinesOf = (poId: string) => dataset.poLines.filter((line) => line.poId === poId);
const grnOf = (poId: string) => dataset.grns.find((grn) => grn.poId === poId);
const grnLineFor = (poLineId: string) =>
  dataset.grnLines.find((line) => line.poLineId === poLineId);

describe("Gate 3 · batch shape", () => {
  test("200 invoices", () => {
    expect(dataset.invoices).toHaveLength(200);
  });

  test("roughly 55% are clean", () => {
    expect(distribution.cleanCount).toBe(110);
    expect(distribution.cleanCount / distribution.invoiceCount).toBeCloseTo(0.55, 2);
  });

  test("about five invoices carry two simultaneous discrepancies", () => {
    expect(distribution.multiDiscrepancyInvoices).toBe(5);
  });

  test("every ExceptionType appears at least 8 times", () => {
    const counts = new Map(distribution.byType.map((row) => [row.type, row.count]));
    for (const type of ALL_TYPES) {
      expect.soft(counts.get(type) ?? 0, `${type} instances`).toBeGreaterThanOrEqual(8);
    }
  });

  test("the distribution covers every type — none silently absent", () => {
    expect(distribution.byType.map((row) => row.type).sort()).toEqual([...ALL_TYPES].sort());
  });
});

describe("Gate 3 · ground truth", () => {
  test("every invoice has a GroundTruth row", () => {
    expect(dataset.groundTruth).toHaveLength(dataset.invoices.length);
    for (const invoice of dataset.invoices) {
      expect(groundTruthByInvoice.has(invoice.id)).toBe(true);
    }
  });

  test("isClean agrees with the discrepancy list", () => {
    for (const row of dataset.groundTruth) {
      expect(row.isClean).toBe(row.discrepancies.length === 0);
    }
  });

  test("a planted discrepancy that names a PO line names a real one", () => {
    for (const row of dataset.groundTruth) {
      for (const discrepancy of row.discrepancies) {
        if (discrepancy.poLineId !== null) {
          expect(poLinesById.has(discrepancy.poLineId)).toBe(true);
        }
      }
    }
  });
});

describe("Gate 3 · same seed, byte-identical output", () => {
  test("two runs of one seed serialise identically", () => {
    expect(JSON.stringify(generate(42))).toBe(JSON.stringify(generate(42)));
  });

  test("a different seed produces a different batch", () => {
    expect(JSON.stringify(generate(42))).not.toBe(JSON.stringify(generate(43)));
  });

  test("a different seed still satisfies the distribution targets", () => {
    for (const seed of [1, 7, 43, 999]) {
      const other = summarise(generate(seed));
      expect.soft(other.invoiceCount, `seed ${seed} invoices`).toBe(200);
      expect.soft(other.cleanCount, `seed ${seed} clean`).toBe(110);
      expect.soft(other.discrepancyInstances, `seed ${seed} instances`).toBe(95);
      for (const row of other.byType) {
        expect.soft(row.count, `seed ${seed} ${row.type}`).toBeGreaterThanOrEqual(8);
      }
    }
  });
});

describe("no unlabelled deviation · clean invoices are genuinely clean", () => {
  const cleanInvoices = dataset.groundTruth
    .filter((row) => row.isClean)
    .map((row) => invoicesById.get(row.invoiceId));

  test("there are clean invoices to check", () => {
    expect(cleanInvoices.length).toBe(110);
  });

  test("every clean invoice has a PO and a GRN behind it", () => {
    for (const invoice of cleanInvoices) {
      expect(invoice?.poId).not.toBeNull();
      expect(grnOf(invoice!.poId!)).toBeDefined();
    }
  });

  // Invoice lines arrive in the vendor's order, not the buyer's, so every
  // comparison here is against a multiset rather than position by position.
  const fingerprint = (rows: readonly { qty: number; ratePaise: number }[]) =>
    rows.map((row) => `${row.qty}x${row.ratePaise}`).sort();

  test("line count, quantity and rate agree with the receipt exactly", () => {
    for (const invoice of cleanInvoices) {
      const lines = linesOf(invoice!.id);
      const orderLines = poLinesOf(invoice!.poId!);
      expect.soft(lines.length, `${invoice!.id} line count`).toBe(orderLines.length);

      const expected = orderLines.map((orderLine) => ({
        qty: grnLineFor(orderLine.id)!.qtyReceived,
        ratePaise: orderLine.ratePaise,
      }));

      expect.soft(fingerprint(lines), `${invoice!.id} lines`).toEqual(fingerprint(expected));

      for (const line of lines) {
        expect.soft(line.amountPaise, `${line.id} amount`).toBe(line.qty * line.ratePaise);
      }
    }
  });

  test("invoice lines are not in purchase-order sequence — position is no shortcut", () => {
    const multiLine = cleanInvoices.filter((invoice) => linesOf(invoice!.id).length > 1);
    const reordered = multiLine.filter((invoice) => {
      const lines = linesOf(invoice!.id);
      const orderLines = poLinesOf(invoice!.poId!);
      return lines.some((line, index) => line.ratePaise !== orderLines[index]?.ratePaise);
    });

    // Not every invoice reorders — a two-line invoice keeps its order half the
    // time — but a matcher cannot lean on position when a real share does not.
    expect(reordered.length / multiLine.length).toBeGreaterThan(0.3);
  });

  test("nothing was short-delivered on a clean invoice", () => {
    for (const invoice of cleanInvoices) {
      for (const orderLine of poLinesOf(invoice!.poId!)) {
        expect.soft(grnLineFor(orderLine.id)!.qtyReceived, `${orderLine.id}`).toBe(orderLine.qty);
      }
    }
  });

  test("subtotal, tax and total are internally consistent", () => {
    for (const invoice of cleanInvoices) {
      const orderLines = poLinesOf(invoice!.poId!);

      // On a clean invoice the billed amounts equal the received ones, so the
      // tax due is computable from the order alone — no line pairing needed.
      const subtotal = orderLines.reduce(
        (sum, orderLine) => sum + grnLineFor(orderLine.id)!.qtyReceived * orderLine.ratePaise,
        0,
      );
      const tax = orderLines.reduce(
        (sum, orderLine) =>
          sum +
          applyBps(
            paise(grnLineFor(orderLine.id)!.qtyReceived * orderLine.ratePaise),
            gstBpsFor(orderLine.commodity),
          ),
        0,
      );

      expect.soft(invoice!.subtotalPaise, `${invoice!.id} subtotal`).toBe(subtotal);
      expect.soft(invoice!.taxPaise, `${invoice!.id} tax`).toBe(tax);
      expect.soft(invoice!.totalPaise, `${invoice!.id} total`).toBe(subtotal + tax);
    }
  });

  test("a clean invoice never post-dates an expired order", () => {
    for (const invoice of cleanInvoices) {
      const po = dataset.purchaseOrders.find((p) => p.id === invoice!.poId)!;
      expect.soft(Date.parse(invoice!.invoiceDate), `${invoice!.id}`).toBeLessThanOrEqual(
        Date.parse(po.validUntil),
      );
    }
  });
});

describe("no unlabelled deviation · dirty invoices deviate only as labelled", () => {
  test("MISSING_PO invoices cite no PO, and every other invoice does", () => {
    for (const row of dataset.groundTruth) {
      const invoice = invoicesById.get(row.invoiceId)!;
      const missingPo = row.discrepancies.some((d) => d.type === "MISSING_PO");
      expect.soft(invoice.poId === null, `${row.invoiceId}`).toBe(missingPo);
    }
  });

  test("MISSING_GRN invoices have no receipt, and every PO-backed invoice does", () => {
    for (const row of dataset.groundTruth) {
      const invoice = invoicesById.get(row.invoiceId)!;
      if (invoice.poId === null) continue;

      const missingGrn = row.discrepancies.some((d) => d.type === "MISSING_GRN");
      const isDuplicate = row.discrepancies.some((d) => d.type === "DUPLICATE_INVOICE");
      if (isDuplicate) continue; // shares its source's PO, which does have a GRN

      expect.soft(grnOf(invoice.poId) === undefined, `${row.invoiceId}`).toBe(missingGrn);
    }
  });

  test("EXPIRED_PO invoices post-date their order's validity, and only those", () => {
    for (const row of dataset.groundTruth) {
      const invoice = invoicesById.get(row.invoiceId)!;
      if (invoice.poId === null) continue;
      const po = dataset.purchaseOrders.find((p) => p.id === invoice.poId);
      if (po === undefined) continue;

      const expired = Date.parse(invoice.invoiceDate) > Date.parse(po.validUntil);
      const labelled = row.discrepancies.some((d) => d.type === "EXPIRED_PO");
      if (expired) {
        expect.soft(labelled, `${row.invoiceId} is expired but unlabelled`).toBe(true);
      }
    }
  });

  test("UNAUTHORISED_LINE invoices carry exactly one more line than their order", () => {
    for (const row of dataset.groundTruth) {
      if (!row.discrepancies.some((d) => d.type === "UNAUTHORISED_LINE")) continue;
      const invoice = invoicesById.get(row.invoiceId)!;
      expect.soft(linesOf(invoice.id).length, `${row.invoiceId}`).toBe(
        poLinesOf(invoice.poId!).length + 1,
      );
    }
  });

  test("TOTAL_MISMATCH invoices break their own arithmetic, and only those", () => {
    for (const row of dataset.groundTruth) {
      const invoice = invoicesById.get(row.invoiceId)!;
      const broken = invoice.totalPaise !== invoice.subtotalPaise + invoice.taxPaise;
      const labelled = row.discrepancies.some((d) => d.type === "TOTAL_MISMATCH");
      expect.soft(broken, `${row.invoiceId}`).toBe(labelled);
    }
  });

  test("a DUPLICATE_INVOICE matches an earlier invoice from the same vendor", () => {
    for (const row of dataset.groundTruth) {
      if (!row.discrepancies.some((d) => d.type === "DUPLICATE_INVOICE")) continue;
      const invoice = invoicesById.get(row.invoiceId)!;

      const twin = dataset.invoices.find(
        (other) =>
          other.id !== invoice.id &&
          other.vendorId === invoice.vendorId &&
          other.poId === invoice.poId &&
          other.totalPaise === invoice.totalPaise,
      );
      expect.soft(twin, `${row.invoiceId} has no source`).toBeDefined();
      expect.soft(invoice.invoiceNumber).not.toBe(twin?.invoiceNumber);
    }
  });
});

describe("description mismatch is what makes the AI load-bearing", () => {
  const skuByCode = new Map(SKUS.map((spec) => [spec.sku, spec]));

  test("a meaningful share of invoices use the vendor's own wording", () => {
    expect(distribution.descriptionMismatchInvoices).toBeGreaterThanOrEqual(60);
  });

  test("reworded lines match neither the SKU nor the description on the order", () => {
    let checked = 0;

    for (const row of dataset.groundTruth) {
      if (row.descriptionMismatchLines === 0) continue;
      const invoice = invoicesById.get(row.invoiceId)!;
      if (invoice.poId === null) continue;

      const orderLines = poLinesOf(invoice.poId);
      const orderSkus = new Set(orderLines.map((line) => line.sku));
      const orderDescriptions = new Set(orderLines.map((line) => line.description));

      for (const line of linesOf(invoice.id)) {
        if (line.sku === "MISC") continue; // the unauthorised extra line

        expect.soft(orderSkus.has(line.sku), `${line.id} sku`).toBe(false);
        expect.soft(orderDescriptions.has(line.description), `${line.id} description`).toBe(false);
        checked++;
      }
    }

    expect(checked).toBeGreaterThan(100);
  });

  test("the reworded description is a real variant of an item actually ordered", () => {
    for (const row of dataset.groundTruth) {
      if (row.descriptionMismatchLines === 0) continue;
      const invoice = invoicesById.get(row.invoiceId)!;
      if (invoice.poId === null) continue;

      const wordingsOnThisOrder = new Set(
        poLinesOf(invoice.poId).flatMap((orderLine) => [
          ...(skuByCode.get(orderLine.sku)?.vendorWordings ?? []),
        ]),
      );

      for (const line of linesOf(invoice.id)) {
        if (line.sku === "MISC") continue;
        expect.soft(wordingsOnThisOrder.has(line.description), `${line.id}`).toBe(true);
      }
    }
  });
});

describe("referential integrity", () => {
  test("every foreign key resolves", () => {
    const vendorIds = new Set(dataset.vendors.map((v) => v.id));
    const poIds = new Set(dataset.purchaseOrders.map((p) => p.id));
    const poLineIds = new Set(dataset.poLines.map((l) => l.id));
    const grnIds = new Set(dataset.grns.map((g) => g.id));
    const invoiceIds = new Set(dataset.invoices.map((i) => i.id));

    for (const po of dataset.purchaseOrders) expect.soft(vendorIds.has(po.vendorId)).toBe(true);
    for (const line of dataset.poLines) expect.soft(poIds.has(line.poId)).toBe(true);
    for (const grn of dataset.grns) expect.soft(poIds.has(grn.poId)).toBe(true);
    for (const line of dataset.grnLines) {
      expect.soft(grnIds.has(line.grnId)).toBe(true);
      expect.soft(poLineIds.has(line.poLineId)).toBe(true);
    }
    for (const invoice of dataset.invoices) {
      expect.soft(vendorIds.has(invoice.vendorId)).toBe(true);
      if (invoice.poId !== null) expect.soft(poIds.has(invoice.poId)).toBe(true);
    }
    for (const line of dataset.invoiceLines) {
      expect.soft(invoiceIds.has(line.invoiceId)).toBe(true);
    }
    for (const offer of dataset.discountOffers) {
      expect.soft(invoiceIds.has(offer.invoiceId)).toBe(true);
    }
  });

  test("invoice numbers are unique per vendor", () => {
    const seen = new Set<string>();
    for (const invoice of dataset.invoices) {
      const key = `${invoice.vendorId}|${invoice.invoiceNumber}`;
      expect.soft(seen.has(key), key).toBe(false);
      seen.add(key);
    }
  });

  test("the matcher's answer is not handed to it — every invoice line starts unmatched", () => {
    for (const line of dataset.invoiceLines) {
      expect.soft(line.poLineId).toBeNull();
    }
  });

  test("no stored amount exceeds what the column holds", () => {
    for (const invoice of dataset.invoices) {
      expect.soft(invoice.totalPaise, invoice.id).toBeLessThanOrEqual(2_147_483_647);
    }
    for (const line of dataset.invoiceLines) {
      expect.soft(line.amountPaise, line.id).toBeLessThanOrEqual(2_147_483_647);
    }
  });
});

describe("credit basis is planted, not incidental", () => {
  const dataset = generate(42);

  test("both bases appear in the batch", () => {
    const bases = new Set(dataset.vendors.map((v) => v.creditBasis));
    expect(bases).toEqual(new Set(["INVOICE_DATE", "GRN_ACCEPTANCE"]));
  });

  test("vendors share credit days across different bases", () => {
    // The point of the field is that two vendors on identical terms can owe on
    // different dates. That is invisible unless the data contains the pair, so
    // the pairing is planted rather than left to the draw (D76).
    const byDays = new Map<number, Set<string>>();
    for (const vendor of dataset.vendors) {
      const seen = byDays.get(vendor.creditDays) ?? new Set<string>();
      seen.add(vendor.creditBasis);
      byDays.set(vendor.creditDays, seen);
    }
    const mixed = [...byDays.values()].filter((seen) => seen.size > 1);
    expect(mixed.length).toBeGreaterThanOrEqual(3);
  });

  test("the same seed still produces the same bases", () => {
    expect(generate(42).vendors.map((v) => v.creditBasis)).toEqual(
      dataset.vendors.map((v) => v.creditBasis),
    );
  });
});
