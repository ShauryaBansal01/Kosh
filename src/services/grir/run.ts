/**
 * The GR/IR loop end to end: load the batch, post the events, reconcile, write
 * the register.
 *
 * Loading is separated from evaluation so one batch can be scored under several
 * policies without a database per policy. Only the operating policy's verdict is
 * persisted; the baselines exist to be compared against, not to be believed.
 */

import { gstBpsFor } from "../../domain/gst";
import { paise, varianceBps } from "../../domain/money";
import { evaluate as evaluateTolerance } from "../../domain/tolerance";
import { startOfDay } from "../../domain/period";
import { evaluateInvoice, findDuplicates, isSelfConsistent } from "./evaluate";
import type { EvaluableInvoice, EvaluablePo, InvoiceOutcome } from "./evaluate";
import { postGrnAccepted, postInvoiceReceived } from "./events";
import { bandFor, type GrIrPolicy } from "./policy";
import type { Residual } from "./residual";
import type { PrismaClient } from "../../generated/prisma/client";

export type Batch = {
  readonly invoices: readonly EvaluableInvoice[];
  readonly posByOrderId: ReadonlyMap<string, EvaluablePo>;
  readonly grnByPoId: ReadonlyMap<string, { id: string; acceptanceDate: Date }>;
  readonly vendorByInvoiceId: ReadonlyMap<string, string>;
};

export async function loadBatch(db: PrismaClient): Promise<Batch> {
  const [orders, invoices] = await Promise.all([
    db.purchaseOrder.findMany({
      include: { lines: { orderBy: { lineNo: "asc" } }, grns: { include: { lines: true } } },
      orderBy: { poNumber: "asc" },
    }),
    db.invoice.findMany({
      include: { lines: { orderBy: { lineNo: "asc" } } },
      orderBy: { id: "asc" },
    }),
  ]);

  const posByOrderId = new Map<string, EvaluablePo>();
  const grnByPoId = new Map<string, { id: string; acceptanceDate: Date }>();

  for (const order of orders) {
    const grn = order.grns[0];
    const receivedByPoLine = new Map(
      (grn?.lines ?? []).map((line) => [line.poLineId, line.qtyReceived]),
    );

    if (grn !== undefined) {
      grnByPoId.set(order.id, { id: grn.id, acceptanceDate: grn.acceptanceDate });
    }

    posByOrderId.set(order.id, {
      id: order.id,
      validUntil: order.validUntil,
      lines: order.lines.map((line) => ({
        id: line.id,
        sku: line.sku,
        description: line.description,
        commodity: line.commodity,
        gstBps: gstBpsFor(line.commodity),
        qty: line.qty,
        ratePaise: line.ratePaise,
        receivedQty: receivedByPoLine.get(line.id) ?? null,
      })),
    });
  }

  return {
    posByOrderId,
    grnByPoId,
    vendorByInvoiceId: new Map(invoices.map((invoice) => [invoice.id, invoice.vendorId])),
    invoices: invoices.map((invoice) => ({
      id: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      vendorId: invoice.vendorId,
      poId: invoice.poId,
      invoiceDate: invoice.invoiceDate,
      subtotalPaise: invoice.subtotalPaise,
      taxPaise: invoice.taxPaise,
      totalPaise: invoice.totalPaise,
      lines: invoice.lines.map((line) => ({
        id: line.id,
        sku: line.sku,
        description: line.description,
        qty: line.qty,
        ratePaise: line.ratePaise,
        amountPaise: line.amountPaise,
      })),
    })),
  };
}

export type Evaluation = {
  readonly policy: string;
  readonly outcomes: readonly InvoiceOutcome[];
};

export function evaluateBatch(batch: Batch, policy: GrIrPolicy): Evaluation {
  const duplicates = findDuplicates(batch.invoices);

  return {
    policy: policy.name,
    outcomes: batch.invoices.map((invoice) =>
      evaluateInvoice(
        invoice,
        invoice.poId === null ? null : (batch.posByOrderId.get(invoice.poId) ?? null),
        policy,
        duplicates.get(invoice.id) ?? null,
      ),
    ),
  };
}

/**
 * Posts every goods receipt and every self-consistent invoice.
 *
 * Quarantined invoices are skipped deliberately: `ledger.post` would reject one
 * anyway, because subtotal plus tax does not equal the face total and the entry
 * would not balance. The ledger refusing to record arithmetic that does not add
 * up is the invariant working, not an obstacle to route around.
 */
export async function postBatchEvents(db: PrismaClient, batch: Batch): Promise<number> {
  let quarantined = 0;

  for (const [poId, po] of batch.posByOrderId) {
    const grn = batch.grnByPoId.get(poId);
    if (grn === undefined) continue;

    const vendorId =
      batch.invoices.find((invoice) => invoice.poId === poId)?.vendorId ?? "unknown";

    await postGrnAccepted(db, {
      grnId: grn.id,
      acceptanceDate: grn.acceptanceDate,
      vendorId,
      lines: po.lines
        .filter((line) => line.receivedQty !== null)
        .map((line) => ({
          poLineId: line.id,
          amountPaise: (line.receivedQty ?? 0) * line.ratePaise,
        })),
    });
  }

  for (const invoice of batch.invoices) {
    if (!isSelfConsistent(invoice)) {
      quarantined++;
      continue;
    }

    await postInvoiceReceived(db, {
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      invoiceDate: invoice.invoiceDate,
      vendorId: invoice.vendorId,
      subtotalPaise: invoice.subtotalPaise,
      taxPaise: invoice.taxPaise,
      totalPaise: invoice.totalPaise,
    });
  }

  return quarantined;
}

/**
 * One residual per PO line, across every invoice that billed against it.
 *
 * Not one per invoice: a PO line can be billed by more than one invoice — that
 * is exactly what a duplicate invoice is — and the balance stranded in 2100 is
 * the difference between what arrived and everything billed for it. Computing
 * the residual per invoice would let a line be invoiced twice and reconcile
 * twice, which is the failure GR/IR exists to catch.
 */
export function aggregateResiduals(
  evaluation: Evaluation,
  batch: Batch,
  policy: GrIrPolicy,
): Residual[] {
  const commodityByPoLine = new Map<string, string>();
  for (const po of batch.posByOrderId.values()) {
    for (const line of po.lines) commodityByPoLine.set(line.id, line.commodity);
  }

  const merged = new Map<string, Residual>();

  for (const outcome of evaluation.outcomes) {
    for (const residual of outcome.residuals) {
      const existing = merged.get(residual.poLineId);
      if (existing === undefined) {
        merged.set(residual.poLineId, residual);
        continue;
      }

      const invoicedPaise = paise(existing.invoicedPaise + residual.invoicedPaise);
      const tolerance = evaluateTolerance(
        existing.expectedPaise,
        invoicedPaise,
        bandFor(policy, commodityByPoLine.get(residual.poLineId) ?? "*"),
      );

      merged.set(residual.poLineId, {
        ...existing,
        invoicedPaise,
        residualPaise: paise(existing.expectedPaise - invoicedPaise),
        varianceBps: varianceBps(existing.expectedPaise, invoicedPaise),
        status: tolerance.within ? "CLEARED" : "STRANDED",
        matchedInvoiceLineIds: [
          ...existing.matchedInvoiceLineIds,
          ...residual.matchedInvoiceLineIds,
        ],
        qtyVariance:
          existing.qtyVariance === null
            ? residual.qtyVariance
            : existing.qtyVariance + (residual.qtyVariance ?? 0),
      });
    }
  }

  return [...merged.values()];
}

export async function persistEvaluation(
  db: PrismaClient,
  evaluation: Evaluation,
  batch: Batch,
  policy: GrIrPolicy,
  now: Date,
): Promise<void> {
  await db.exceptionRecord.deleteMany();
  await db.grIrResidual.deleteMany();

  // A balance has been stranded since the mismatch became visible — the later of
  // the goods arriving and the invoice arriving — not since the reconciliation
  // job happened to run. Dating it from the run would put the whole register in
  // the youngest bucket and make the aging report say nothing.
  const strandedSinceByPoLine = new Map<string, Date>();
  for (const [poId, po] of batch.posByOrderId) {
    const acceptedAt = batch.grnByPoId.get(poId)?.acceptanceDate ?? null;
    const invoicedAt = batch.invoices
      .filter((invoice) => invoice.poId === poId)
      .map((invoice) => invoice.invoiceDate)
      .sort((a, b) => a.getTime() - b.getTime())[0];

    const visibleFrom =
      acceptedAt === null
        ? invoicedAt
        : invoicedAt === undefined
          ? acceptedAt
          : new Date(Math.max(acceptedAt.getTime(), invoicedAt.getTime()));

    for (const line of po.lines) {
      strandedSinceByPoLine.set(line.id, startOfDay(visibleFrom ?? now));
    }
  }

  const residualIdByPoLine = new Map<string, string>();

  for (const residual of aggregateResiduals(evaluation, batch, policy)) {
    const created = await db.grIrResidual.create({
      data: {
        poLineId: residual.poLineId,
        expectedPaise: residual.expectedPaise,
        invoicedPaise: residual.invoicedPaise,
        residualPaise: residual.residualPaise,
        varianceBps: residual.varianceBps,
        status: residual.status,
        firstStrandedAt:
          residual.status === "STRANDED"
            ? (strandedSinceByPoLine.get(residual.poLineId) ?? startOfDay(now))
            : null,
      },
    });
    residualIdByPoLine.set(residual.poLineId, created.id);
  }

  for (const outcome of evaluation.outcomes) {
    for (const exception of outcome.exceptions) {
      const grIrResidualId =
        exception.poLineId === null ? null : (residualIdByPoLine.get(exception.poLineId) ?? null);

      // Exactly one anchor: a PO-line exception hangs from its residual, an
      // invoice-level one from the invoice. Attached to both it would be counted
      // twice in the queue; attached to neither it would be unreachable.
      await db.exceptionRecord.create({
        data: {
          grIrResidualId,
          invoiceId: grIrResidualId === null ? outcome.invoiceId : null,
          type: exception.type,
          severity: exception.severity,
          reason: exception.reason,
          evidenceHash: "",
        },
      });
    }
  }
}
