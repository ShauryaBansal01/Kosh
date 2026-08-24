/**
 * The two events that meet in account 2100.
 *
 *   Goods received   Dr Inventory 1100      Cr GR/IR Clearing 2100
 *   Invoice received Dr GR/IR Clearing 2100 Cr Accounts Payable 2000
 *                    Dr Tax Payable 2300
 *
 * Agreement nets 2100 to zero. Disagreement strands a balance there, and that
 * stranded balance *is* the exception — an accounting fact rather than a flag
 * raised by a rules engine sitting alongside the books.
 *
 * Both are EVENT class: they record something that happened, so neither reverses
 * (DECISIONS D4).
 */

import { paise } from "../../domain/money";
import {
  ACCOUNTS_PAYABLE,
  GRIR_CLEARING,
  INVENTORY,
  TAX_PAYABLE,
} from "../../ledger/accounts";
import type { ProposedLine } from "../../ledger/invariants";
import { post, type WatermarkAdvance } from "../../ledger/post";
import type { PrismaClient } from "../../generated/prisma/client";

export type GrnEvent = {
  readonly grnId: string;
  readonly acceptanceDate: Date;
  readonly vendorId: string;
  readonly lines: readonly { poLineId: string; amountPaise: number }[];
};

export type InvoiceEvent = {
  readonly invoiceId: string;
  readonly invoiceNumber: string;
  readonly invoiceDate: Date;
  readonly vendorId: string;
  readonly subtotalPaise: number;
  readonly taxPaise: number;
  readonly totalPaise: number;
};

export async function postGrnAccepted(
  db: PrismaClient,
  event: GrnEvent,
  watermark?: WatermarkAdvance,
): Promise<void> {
  const receivedValue = event.lines.reduce((sum, line) => sum + line.amountPaise, 0);
  if (receivedValue === 0) return;

  const lines: ProposedLine[] = [
    ...event.lines
      .filter((line) => line.amountPaise !== 0)
      .map((line) => ({
        accountCode: INVENTORY,
        debitPaise: paise(line.amountPaise),
        creditPaise: paise(0),
        vendorId: event.vendorId,
        poLineId: line.poLineId,
      })),
    {
      accountCode: GRIR_CLEARING,
      debitPaise: paise(0),
      creditPaise: paise(receivedValue),
      vendorId: event.vendorId,
    },
  ];

  await post(db, {
    entryDate: event.acceptanceDate,
    source: "GRN_ACCEPTED",
    accrualClass: "EVENT",
    idempotencyKey: `grir:grn:${event.grnId}`,
    memo: `Goods received on ${event.grnId}`,
    lines,
    ...(watermark === undefined ? {} : { watermark }),
  });
}

export async function postInvoiceReceived(
  db: PrismaClient,
  event: InvoiceEvent,
  watermark?: WatermarkAdvance,
): Promise<void> {
  const lines: ProposedLine[] = [
    {
      accountCode: GRIR_CLEARING,
      debitPaise: paise(event.subtotalPaise),
      creditPaise: paise(0),
      vendorId: event.vendorId,
    },
    ...(event.taxPaise === 0
      ? []
      : [
          {
            accountCode: TAX_PAYABLE,
            debitPaise: paise(event.taxPaise),
            creditPaise: paise(0),
            vendorId: event.vendorId,
          },
        ]),
    {
      accountCode: ACCOUNTS_PAYABLE,
      debitPaise: paise(0),
      creditPaise: paise(event.totalPaise),
      vendorId: event.vendorId,
    },
  ];

  await post(db, {
    entryDate: event.invoiceDate,
    source: "INVOICE_RECEIVED",
    accrualClass: "EVENT",
    idempotencyKey: `grir:invoice:${event.invoiceId}`,
    memo: `Invoice ${event.invoiceNumber} received`,
    lines,
    ...(watermark === undefined ? {} : { watermark }),
  });
}
