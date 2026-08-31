/**
 * Writes a Dataset to the database. The only part of the generator that knows a
 * database exists — `generate()` stays pure so its output can be diffed.
 *
 * Writes master data only. It posts no journals: those are the GR/IR loop's job
 * in Phase 4, and `ledger.post()` is the only thing that may write them.
 */

import type { PrismaClient } from "../generated/prisma/client";
import type { Dataset } from "./types";

/** Reverse dependency order — children before the rows they point at. */
async function clear(db: PrismaClient): Promise<void> {
  await db.groundTruth.deleteMany();
  // Before settlements: a bank line references one, and a stale statement left
  // behind would reconcile against the next batch and match nothing.
  await db.bankException.deleteMany();
  await db.bankGroundTruth.deleteMany();
  await db.bankLine.deleteMany();
  await db.debitNoteApplication.deleteMany();
  await db.debitNote.deleteMany();
  await db.settlement.deleteMany();
  await db.paymentAttempt.deleteMany();
  await db.payable.deleteMany();
  await db.prepaidItem.deleteMany();
  await db.discountOffer.deleteMany();
  await db.invoiceLine.deleteMany();
  await db.invoice.deleteMany();
  await db.grnLine.deleteMany();
  await db.grn.deleteMany();
  await db.pOLine.deleteMany();
  await db.purchaseOrder.deleteMany();
  await db.vendor.deleteMany();
}

export async function persist(db: PrismaClient, dataset: Dataset): Promise<void> {
  await clear(db);

  await db.vendor.createMany({ data: dataset.vendors.map((v) => ({ ...v })) });

  await db.purchaseOrder.createMany({
    data: dataset.purchaseOrders.map((po) => ({
      ...po,
      orderDate: new Date(po.orderDate),
      validUntil: new Date(po.validUntil),
    })),
  });

  await db.pOLine.createMany({ data: dataset.poLines.map((line) => ({ ...line })) });

  await db.grn.createMany({
    data: dataset.grns.map((grn) => ({
      ...grn,
      acceptanceDate: new Date(grn.acceptanceDate),
    })),
  });

  await db.grnLine.createMany({ data: dataset.grnLines.map((line) => ({ ...line })) });

  await db.invoice.createMany({
    data: dataset.invoices.map((invoice) => ({
      ...invoice,
      invoiceDate: new Date(invoice.invoiceDate),
    })),
  });

  await db.invoiceLine.createMany({ data: dataset.invoiceLines.map((line) => ({ ...line })) });

  await db.discountOffer.createMany({
    data: dataset.discountOffers.map((offer) => ({
      ...offer,
      expiresOn: new Date(offer.expiresOn),
    })),
  });

  await db.prepaidItem.createMany({
    data: dataset.prepaidItems.map((item) => ({
      ...item,
      startDate: new Date(item.startDate),
      endDate: new Date(item.endDate),
    })),
  });

  // Payables the settlements point at. Created here because a settlement is a
  // record of money already moved, and it must reference something real.
  await db.payable.createMany({
    data: dataset.settlements.map((settlement) => {
      const invoice = dataset.invoices.find((row) => row.id === settlement.invoiceId);
      return {
        id: settlement.payableId,
        invoiceId: settlement.invoiceId,
        amountPaise: settlement.liabilityPaise,
        netAmountPaise: settlement.liabilityPaise,
        creditDueDate: new Date(
          Date.parse(invoice?.invoiceDate ?? settlement.settledOn) +
            (invoice?.creditDays ?? 30) * 86_400_000,
        ),
        status: "PAID" as const,
      };
    }),
  });

  await db.settlement.createMany({
    data: dataset.settlements.map((settlement) => ({
      id: settlement.id,
      payableId: settlement.payableId,
      paidPaise: settlement.paidPaise,
      settledOn: new Date(settlement.settledOn),
      providerRef: settlement.providerRef,
    })),
  });

  await db.bankLine.createMany({
    data: dataset.bankLines.map((line) => ({
      ...line,
      valueDate: new Date(line.valueDate),
      status: "UNMATCHED" as const,
    })),
  });

  await db.bankGroundTruth.createMany({
    data: dataset.bankGroundTruth.map((row) => ({ ...row })),
  });

  await db.groundTruth.createMany({
    data: dataset.groundTruth.map((row, index) => ({
      id: `gt${String(index + 1).padStart(4, "0")}`,
      invoiceId: row.invoiceId,
      plantedDiscrepancies: JSON.stringify({
        isClean: row.isClean,
        descriptionMismatchLines: row.descriptionMismatchLines,
        discrepancies: row.discrepancies,
      }),
    })),
  });
}
