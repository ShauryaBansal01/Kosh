/**
 * Creating payables, scheduling them, then netting open advances against them.
 *
 * Order matters: an advance can only be applied to a payable that exists, and
 * the net amount is what actually moves — so netting runs after scheduling and
 * writes back the reduced figure.
 */

import { startOfDay } from "../../domain/period";
import type { MsmeCategory } from "../../domain/statutory";
import { applyDebitNotes } from "../netting/apply";
import {
  recoverOverpayment,
  scanForOverpayments,
  type SettlementRecord,
} from "../netting/overpayment";
import { decide, DEFAULT_HURDLE_BPS, type ScheduleDecision } from "./decide";
import { clockFrom, dualClock } from "./payables";
import type { PrismaClient } from "../../generated/prisma/client";

export type ScheduleRun = {
  readonly decisions: readonly ScheduleDecision[];
  readonly payablesCreated: number;
  readonly overpaymentsRecovered: number;
  readonly overpaymentValuePaise: number;
  readonly belowFloor: number;
  readonly applicationsMade: number;
  readonly nettedPaise: number;
};

export async function createPayables(db: PrismaClient): Promise<number> {
  const invoices = await db.invoice.findMany({
    include: { vendor: true, po: { include: { grns: true } } },
    orderBy: { id: "asc" },
  });

  let created = 0;

  for (const invoice of invoices) {
    // An invoice that fails its own arithmetic was quarantined and never
    // reached the ledger; scheduling a payment for it would pay a number the
    // books do not hold.
    if (invoice.totalPaise !== invoice.subtotalPaise + invoice.taxPaise) continue;

    const acceptanceDate = invoice.po?.grns[0]?.acceptanceDate ?? null;

    const clock = dualClock({
      invoiceId: invoice.id,
      vendorId: invoice.vendorId,
      invoiceDate: invoice.invoiceDate,
      creditDays: invoice.creditDays,
      creditBasis: invoice.vendor.creditBasis,
      totalPaise: invoice.totalPaise,
      acceptanceDate,
      vendor: {
        msmeStatus: invoice.vendor.msmeStatus,
        msmeCategory: invoice.vendor.msmeCategory as MsmeCategory,
        hasWrittenAgreement: invoice.vendor.hasWrittenAgreement,
      },
    });

    await db.payable.upsert({
      where: { invoiceId: invoice.id },
      create: {
        id: `pay-${invoice.id}`,
        invoiceId: invoice.id,
        amountPaise: invoice.totalPaise,
        netAmountPaise: invoice.totalPaise,
        creditDueDate: clock.creditDueDate,
        statutoryDueDate: clock.statutoryDueDate,
        status: "PENDING",
      },
      update: {},
    });
    created++;
  }

  return created;
}

export async function schedulePayables(db: PrismaClient): Promise<ScheduleDecision[]> {
  const payables = await db.payable.findMany({
    include: { invoice: { include: { vendor: true, discountOffer: true } } },
    orderBy: { id: "asc" },
  });

  const decisions: ScheduleDecision[] = [];

  for (const payable of payables) {
    const offer = payable.invoice.discountOffer;

    const decision = decide({
      payableId: payable.id,
      amountPaise: payable.amountPaise,
      invoiceDate: payable.invoice.invoiceDate,
      // The same derivation the invoice used, not a second copy of it. This was
      // reimplemented inline and is now one function, so a payable read back out
      // of the database cannot disagree with the one that went in.
      clock: clockFrom(payable.creditDueDate, payable.statutoryDueDate),
      offer:
        offer === null
          ? null
          : {
              discountBps: offer.discountBps,
              payWithinDays: offer.payWithinDays,
              expiresOn: offer.expiresOn,
            },
      hurdleBps: payable.invoice.vendor.hurdleOverrideBps ?? DEFAULT_HURDLE_BPS,
    });

    // An undetermined payable is BLOCKED, not SCHEDULED, and keeps a null pay
    // date. It stays visible and reaches a human; what it must never do is carry
    // an invented date that reads as a plan (DECISIONS D76).
    await db.payable.update({
      where: { id: payable.id },
      data: {
        scheduledPayDate: decision.payDate,
        status: decision.payDate === null ? "BLOCKED" : "SCHEDULED",
      },
    });

    decisions.push(decision);
  }

  return decisions;
}

export async function runNetting(
  db: PrismaClient,
  asOf: Date,
): Promise<Omit<ScheduleRun, "decisions" | "payablesCreated">> {
  const settlements = await db.settlement.findMany({
    include: { payable: { include: { invoice: true } } },
    orderBy: { providerRef: "asc" },
  });

  const scan = scanForOverpayments(
    settlements.map(
      (settlement): SettlementRecord => ({
        settlementId: settlement.id,
        payableId: settlement.payableId,
        vendorId: settlement.payable.invoice.vendorId,
        liabilityPaise: settlement.payable.amountPaise,
        paidPaise: settlement.paidPaise,
        settledOn: settlement.settledOn,
      }),
    ),
  );

  for (const overpayment of scan.recoverable) {
    await recoverOverpayment(db, overpayment);
  }

  // Apply against payables that have not been settled — an advance offsets what
  // is still owed, never what has already gone out of the door.
  const settledPayableIds = new Set(settlements.map((settlement) => settlement.payableId));
  const open = await db.payable.findMany({
    where: { id: { notIn: [...settledPayableIds] } },
    include: { invoice: true },
    orderBy: { id: "asc" },
  });

  let applicationsMade = 0;
  let nettedPaise = 0;

  for (const payable of open) {
    const applications = await applyDebitNotes(
      db,
      {
        id: payable.id,
        vendorId: payable.invoice.vendorId,
        amountPaise: payable.amountPaise,
      },
      startOfDay(asOf),
    );

    if (applications.length === 0) continue;

    const applied = applications.reduce((sum, a) => sum + a.amountPaise, 0);
    await db.payable.update({
      where: { id: payable.id },
      data: { netAmountPaise: payable.amountPaise - applied },
    });

    applicationsMade += applications.length;
    nettedPaise += applied;
  }

  return {
    overpaymentsRecovered: scan.recoverable.length,
    overpaymentValuePaise: scan.recoverable.reduce((sum, o) => sum + o.excessPaise, 0),
    belowFloor: scan.belowFloor.length,
    applicationsMade,
    nettedPaise,
  };
}
