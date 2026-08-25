/**
 * Overpayment recovery — the mermaid's OVP path.
 *
 * The provider says it moved X; the ledger says the liability was Y. Where
 * X > Y the difference is not a loss, it is an asset: money the vendor holds
 * that belongs to us. Reclassifying it out of Accounts Payable into Vendor
 * Advances is what makes it visible, ageable, and recoverable — leaving it as a
 * debit balance in 2000 buries it inside a liability account where nobody looks.
 *
 * Below the materiality floor it is rounding, and chasing a vendor for eleven
 * rupees costs more than eleven rupees.
 */

import { paise, type Paise } from "../../domain/money";
import { ACCOUNTS_PAYABLE, VENDOR_ADVANCES } from "../../ledger/accounts";
import { post } from "../../ledger/post";
import type { PrismaClient } from "../../generated/prisma/client";

export const MATERIALITY_FLOOR_PAISE = 10_000;

export type SettlementRecord = {
  readonly settlementId: string;
  readonly payableId: string;
  readonly vendorId: string;
  readonly liabilityPaise: number;
  readonly paidPaise: number;
  readonly settledOn: Date;
};

export type Overpayment = {
  readonly settlementId: string;
  readonly payableId: string;
  readonly vendorId: string;
  readonly excessPaise: Paise;
  readonly settledOn: Date;
};

export type OverpaymentScan = {
  readonly recoverable: readonly Overpayment[];
  readonly belowFloor: readonly Overpayment[];
};

export function scanForOverpayments(
  settlements: readonly SettlementRecord[],
): OverpaymentScan {
  const all = settlements
    .filter((settlement) => settlement.paidPaise > settlement.liabilityPaise)
    .map((settlement) => ({
      settlementId: settlement.settlementId,
      payableId: settlement.payableId,
      vendorId: settlement.vendorId,
      excessPaise: paise(settlement.paidPaise - settlement.liabilityPaise),
      settledOn: settlement.settledOn,
    }))
    .sort((a, b) => a.payableId.localeCompare(b.payableId));

  return {
    recoverable: all.filter((o) => o.excessPaise >= MATERIALITY_FLOOR_PAISE),
    belowFloor: all.filter((o) => o.excessPaise < MATERIALITY_FLOOR_PAISE),
  };
}

/**
 * Posts the reclassification and raises the debit note, in that order.
 *
 * The journal comes first because the debit note is a claim *about* a balance —
 * raising one against money the books do not show as recoverable would be a
 * claim with nothing behind it.
 */
export async function recoverOverpayment(
  db: PrismaClient,
  overpayment: Overpayment,
): Promise<string> {
  await post(db, {
    entryDate: overpayment.settledOn,
    source: "OVERPAYMENT",
    accrualClass: "EVENT",
    idempotencyKey: `overpay:${overpayment.settlementId}`,
    memo: `Overpayment on ${overpayment.payableId} reclassified to vendor advances`,
    reason: `Paid ${overpayment.excessPaise} paise above the recorded liability`,
    lines: [
      {
        accountCode: VENDOR_ADVANCES,
        debitPaise: overpayment.excessPaise,
        creditPaise: paise(0),
        vendorId: overpayment.vendorId,
      },
      {
        accountCode: ACCOUNTS_PAYABLE,
        debitPaise: paise(0),
        creditPaise: overpayment.excessPaise,
        vendorId: overpayment.vendorId,
      },
    ],
  });

  const id = `dn:${overpayment.settlementId}`;

  await db.debitNote.upsert({
    where: { id },
    create: {
      id,
      vendorId: overpayment.vendorId,
      sourcePaymentId: overpayment.settlementId,
      facePaise: overpayment.excessPaise,
      appliedPaise: 0,
      status: "OPEN",
    },
    update: {},
  });

  return id;
}
