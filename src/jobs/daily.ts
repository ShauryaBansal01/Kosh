/**
 * The daily job — ARCHITECTURE §10.
 *
 * Owns two sources and nothing else:
 *   GRIR_EVENT            goods received and invoices received (EVENT)
 *   PREPAID_AMORTISATION  a day's slice of each prepaid balance (SYSTEMATIC)
 *
 * Neither reverses. An EVENT records something that happened and a SYSTEMATIC
 * allocates an asset that genuinely exists; reversing either would erase a fact
 * (DECISIONS D4). Only the monthly ESTIMATE sweep reverses.
 *
 * Every post carries a watermark advance, so the ledger moves the mark in the
 * same transaction as the entry.
 */

import { paise } from "../domain/money";
import { startOfDay } from "../domain/period";
import { post } from "../ledger/post";
import { slicesDue, type PrepaidContract } from "../services/accrual/schedule";
import { postGrnAccepted, postInvoiceReceived } from "../services/grir/events";
import { isSelfConsistent } from "../services/grir/evaluate";
import type { Batch } from "../services/grir/run";
import { recordRun, watermarkFor, type RunOutcome } from "./runner";
import type { PrismaClient } from "../generated/prisma/client";

const PREPAID_ACCOUNT = "1200";
const BANK_ACCOUNT = "1000";

async function accruePrepaid(db: PrismaClient, through: Date): Promise<number> {
  const watermark = await watermarkFor(db, "PREPAID_AMORTISATION", "DAILY");
  const items = await db.prepaidItem.findMany({ orderBy: { id: "asc" } });

  let posted = 0;

  for (const item of items) {
    const contract: PrepaidContract = {
      id: item.id,
      description: item.description,
      vendorId: item.vendorId,
      expenseCode: item.expenseCode,
      totalPaise: item.totalPaise,
      startDate: item.startDate,
      endDate: item.endDate,
    };

    // Recognise the prepayment on the day it is paid, before any of it is
    // consumed. Amortising a balance that was never put into 1200 drives the
    // account negative — an asset the books say we owe ourselves.
    const startsInWindow =
      startOfDay(item.startDate).getTime() <= startOfDay(through).getTime() &&
      (watermark === null ||
        startOfDay(item.startDate).getTime() > startOfDay(watermark).getTime());

    if (startsInWindow) {
      await post(db, {
        entryDate: startOfDay(item.startDate),
        source: "ACCRUAL_DAILY",
        accrualClass: "EVENT",
        idempotencyKey: `prepaid:recognise:${item.id}`,
        memo: `${item.description} — prepayment recognised`,
        lines: [
          {
            accountCode: PREPAID_ACCOUNT,
            debitPaise: paise(item.totalPaise),
            creditPaise: paise(0),
          },
          {
            accountCode: BANK_ACCOUNT,
            debitPaise: paise(0),
            creditPaise: paise(item.totalPaise),
          },
        ],
      });
      posted++;
    }

    // One entry per day owed, not one lump for the gap. Three skipped days
    // produce three dated entries, each carrying that day's own slice.
    for (const slice of slicesDue(contract, watermark, through)) {
      if (slice.amountPaise === 0) continue;

      await post(db, {
        entryDate: slice.day,
        source: "ACCRUAL_DAILY",
        accrualClass: "SYSTEMATIC",
        idempotencyKey: `prepaid:${item.id}:${slice.day.toISOString().slice(0, 10)}`,
        memo: `${item.description} — day ${slice.dayIndex + 1}`,
        lines: [
          {
            accountCode: item.expenseCode,
            debitPaise: slice.amountPaise,
            creditPaise: paise(0),
            ...(item.vendorId === null ? {} : { vendorId: item.vendorId }),
          },
          {
            accountCode: PREPAID_ACCOUNT,
            debitPaise: paise(0),
            creditPaise: slice.amountPaise,
            ...(item.vendorId === null ? {} : { vendorId: item.vendorId }),
          },
        ],
        watermark: {
          sourceType: "PREPAID_AMORTISATION",
          cadence: "DAILY",
          accruedThrough: slice.day,
        },
      });
      posted++;
    }
  }

  return posted;
}

/**
 * Posts the goods receipts and invoices that landed on or before `through` and
 * after the watermark.
 *
 * Events are sorted by date and each post carries its own watermark advance, so
 * the mark moves inside the same transaction as the entry it describes. Advancing
 * it afterwards would leave a window where a crash loses the record of work
 * already done, and the next run would book it again.
 */
async function accrueGrIrEvents(
  db: PrismaClient,
  batch: Batch,
  through: Date,
): Promise<number> {
  const watermark = await watermarkFor(db, "GRIR_EVENT", "DAILY");
  const cutoff = startOfDay(through);
  const after = watermark === null ? null : startOfDay(watermark);

  const inWindow = (date: Date) => {
    const day = startOfDay(date);
    return day.getTime() <= cutoff.getTime() && (after === null || day.getTime() > after.getTime());
  };

  type Due =
    | { kind: "GRN"; at: Date; sort: string; poId: string; grnId: string }
    | { kind: "INVOICE"; at: Date; sort: string; invoiceId: string };

  const due: Due[] = [];

  for (const [poId, po] of batch.posByOrderId) {
    void po;
    const grn = batch.grnByPoId.get(poId);
    if (grn === undefined || !inWindow(grn.acceptanceDate)) continue;
    due.push({ kind: "GRN", at: grn.acceptanceDate, sort: grn.id, poId, grnId: grn.id });
  }

  for (const invoice of batch.invoices) {
    if (!inWindow(invoice.invoiceDate) || !isSelfConsistent(invoice)) continue;
    due.push({ kind: "INVOICE", at: invoice.invoiceDate, sort: invoice.id, invoiceId: invoice.id });
  }

  // Date order, ties broken by id — so the watermark only ever moves forward and
  // two runs over the same window post in the same sequence.
  due.sort((a, b) => a.at.getTime() - b.at.getTime() || a.sort.localeCompare(b.sort));

  let posted = 0;

  for (const event of due) {
    const advance = {
      sourceType: "GRIR_EVENT",
      cadence: "DAILY" as const,
      accruedThrough: startOfDay(event.at),
    };

    if (event.kind === "GRN") {
      const po = batch.posByOrderId.get(event.poId);
      const vendorId = batch.invoices.find((invoice) => invoice.poId === event.poId)?.vendorId;
      if (po === undefined || vendorId === undefined) continue;

      await postGrnAccepted(
        db,
        {
          grnId: event.grnId,
          acceptanceDate: event.at,
          vendorId,
          lines: po.lines
            .filter((line) => line.receivedQty !== null)
            .map((line) => ({
              poLineId: line.id,
              amountPaise: (line.receivedQty ?? 0) * line.ratePaise,
            })),
        },
        advance,
      );
    } else {
      const invoice = batch.invoices.find((candidate) => candidate.id === event.invoiceId);
      if (invoice === undefined) continue;

      await postInvoiceReceived(
        db,
        {
          invoiceId: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
          invoiceDate: invoice.invoiceDate,
          vendorId: invoice.vendorId,
          subtotalPaise: invoice.subtotalPaise,
          taxPaise: invoice.taxPaise,
          totalPaise: invoice.totalPaise,
        },
        advance,
      );
    }
    posted++;
  }

  return posted;
}

export async function runDaily(
  db: PrismaClient,
  batch: Batch,
  asOf: Date,
): Promise<RunOutcome> {
  const through = startOfDay(asOf);

  return recordRun(db, "daily", through, async () => {
    // Counted from the ledger, not from attempts. An idempotent no-op is not an
    // entry posted, and reporting it as one turns a replay into a fake workload.
    const before = await db.journalEntry.count();
    await accrueGrIrEvents(db, batch, through);
    await accruePrepaid(db, through);
    return (await db.journalEntry.count()) - before;
  });
}
