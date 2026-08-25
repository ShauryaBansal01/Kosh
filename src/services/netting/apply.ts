/**
 * Applying an open debit note against the vendor's next payable.
 *
 * Three guards, at three different levels, deliberately:
 *   the DB      UNIQUE(debitNoteId, payableId) — one application per pair
 *   the domain  assertWithinFace — Σ applications never exceeds face value
 *   here        a CAS claim on the note's applied total
 *
 * Belt and braces at demo scale on SQLite (DECISIONS D7), but the design is
 * written for Postgres where two schedulers really can reach the same note.
 */

import { applicable, assertWithinFace, remainingFace } from "../../domain/netting";
import { paise, type Paise } from "../../domain/money";
import { ACCOUNTS_PAYABLE, VENDOR_ADVANCES } from "../../ledger/accounts";
import { post } from "../../ledger/post";
import type { PrismaClient } from "../../generated/prisma/client";

export type Application = {
  readonly debitNoteId: string;
  readonly payableId: string;
  readonly amountPaise: Paise;
  readonly netAmountPaise: Paise;
};

/**
 * Applies whatever the vendor's open notes can cover against one payable.
 *
 * Notes are consumed oldest first, so the advance that has been outstanding
 * longest is the one that clears — which is also what the ageing register is
 * measuring.
 */
export async function applyDebitNotes(
  db: PrismaClient,
  payable: { id: string; vendorId: string; amountPaise: number },
  asOf: Date,
): Promise<Application[]> {
  const notes = await db.debitNote.findMany({
    where: { vendorId: payable.vendorId, status: { in: ["OPEN", "PARTIALLY_APPLIED"] } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

  const applications: Application[] = [];
  let outstanding = paise(payable.amountPaise);

  for (const note of notes) {
    if (outstanding === 0) break;

    const remaining = remainingFace(paise(note.facePaise), paise(note.appliedPaise));
    if (remaining === 0) continue;

    const amount = applicable(remaining, outstanding);
    if (amount === 0) continue;

    const existing = await db.debitNoteApplication.findMany({
      where: { debitNoteId: note.id },
      select: { amountPaise: true },
    });

    // Throws rather than clamping: silently reducing an over-drawn application
    // would hide the bug that produced it.
    assertWithinFace(
      paise(note.facePaise),
      existing.map((row) => paise(row.amountPaise)),
      amount,
    );

    // CAS: only claim the note if its applied total is still what we read.
    const claimed = await db.debitNote.updateMany({
      where: { id: note.id, appliedPaise: note.appliedPaise },
      data: {
        appliedPaise: note.appliedPaise + amount,
        status: note.appliedPaise + amount === note.facePaise ? "CLOSED" : "PARTIALLY_APPLIED",
      },
    });
    if (claimed.count !== 1) continue;

    await db.debitNoteApplication.create({
      data: { debitNoteId: note.id, payableId: payable.id, amountPaise: amount },
    });

    // The advance is consumed: the liability falls and the asset goes with it.
    await post(db, {
      entryDate: asOf,
      source: "OVERPAYMENT",
      accrualClass: "EVENT",
      idempotencyKey: `netting:${note.id}:${payable.id}`,
      memo: `Debit note ${note.id} applied against ${payable.id}`,
      lines: [
        {
          accountCode: ACCOUNTS_PAYABLE,
          debitPaise: amount,
          creditPaise: paise(0),
          vendorId: payable.vendorId,
        },
        {
          accountCode: VENDOR_ADVANCES,
          debitPaise: paise(0),
          creditPaise: amount,
          vendorId: payable.vendorId,
        },
      ],
    });

    outstanding = paise(outstanding - amount);
    applications.push({
      debitNoteId: note.id,
      payableId: payable.id,
      amountPaise: amount,
      netAmountPaise: outstanding,
    });
  }

  return applications;
}
