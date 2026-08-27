/**
 * Opening the books.
 *
 * Until this existed the bank account started at zero, so every payment drove
 * it negative and "disbursable headroom" came out at minus ₹1.09 crore — a
 * figure the Ask view would have answered "how much can we safely spend?" with.
 * A cash position needs an opening cash balance; without one the books are
 * internally consistent and externally meaningless.
 *
 * `JournalSource.OPENING_BALANCE` has been in the schema since Phase 0 and was
 * never posted. This is what it was for.
 *
 * Classed EVENT, not ESTIMATE: an opening balance is a fact carried forward,
 * and only ESTIMATE reverses (P4).
 */

import { paise } from "../../domain/money";
import { BANK, EQUITY } from "../../ledger/accounts";
import { post } from "../../ledger/post";
import type { PrismaClient } from "../../generated/prisma/client";

/**
 * ₹1.5 crore, in paise. Sized to cover the batch's settled payments and its
 * committed outflow with a working margin, so headroom exercises the buffer
 * logic instead of sitting permanently negative. An assumption about the
 * business, not a derived number, which is why it is a stated constant.
 *
 * Grouped in crore-lakh, the way the figure is spoken: 1_50_00_00_000 paise is
 * ₹1,50,00,000. Written as 15_00_00_000 it reads the same aloud and is a tenth
 * of the value — which is exactly the mistake this comment exists to stop.
 */
export const OPENING_BANK_PAISE = 1_50_00_00_000;

export async function openBooks(db: PrismaClient, asOf: Date): Promise<void> {
  await post(db, {
    entryDate: asOf,
    source: "OPENING_BALANCE",
    accrualClass: "EVENT",
    idempotencyKey: `opening:bank:${asOf.toISOString().slice(0, 10)}`,
    memo: "Opening bank balance",
    reason: "Opening balance sheet — cash brought forward",
    lines: [
      { accountCode: BANK, debitPaise: paise(OPENING_BANK_PAISE), creditPaise: paise(0) },
      { accountCode: EQUITY, debitPaise: paise(0), creditPaise: paise(OPENING_BANK_PAISE) },
    ],
  });
}
