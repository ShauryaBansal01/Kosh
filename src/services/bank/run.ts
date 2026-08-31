/**
 * Running the bank reconciliation against the database.
 *
 * Load, reconcile with the pure matcher, write back. The matching decision lives
 * in match.ts and is testable without a database; this file is the I/O around it
 * and holds no judgement of its own — the same split as the GR/IR loop.
 *
 * Writes nothing to the ledger. A bank break is a statement about disagreement
 * between two records, not an accounting event, and the correcting entry is a
 * decision a human makes afterwards. `ledger.post` remains the only writer and
 * this is not one of its callers.
 */

import {
  DEFAULT_BANK_POLICY,
  findDuplicatePayments,
  reconcile,
  type BankPolicy,
  type BookSettlement,
  type Reconciliation,
  type StatementLine,
} from "./match";
import type { PrismaClient } from "../../generated/prisma/client";

export type BankBatch = {
  readonly lines: readonly StatementLine[];
  readonly settlements: readonly BookSettlement[];
};

export async function loadBankBatch(db: PrismaClient): Promise<BankBatch> {
  const [lines, settlements] = await Promise.all([
    db.bankLine.findMany({ orderBy: { statementRef: "asc" } }),
    db.settlement.findMany({ orderBy: { id: "asc" } }),
  ]);

  return {
    lines: lines.map((line) => ({
      statementRef: line.statementRef,
      valueDate: line.valueDate,
      amountPaise: line.amountPaise,
      narration: line.narration,
    })),
    settlements: settlements.map((s) => ({
      settlementId: s.id,
      providerRef: s.providerRef,
      settledOn: s.settledOn,
      paidPaise: s.paidPaise,
    })),
  };
}

/**
 * Duplicates are found across the whole statement and then removed from the
 * matching population, because a second line claiming an already-matched payment
 * is a finding rather than an unmatched line looking for a partner.
 */
export function reconcileBatch(
  batch: BankBatch,
  policy: BankPolicy = DEFAULT_BANK_POLICY,
): Reconciliation {
  const duplicates = findDuplicatePayments(batch.lines);
  const duplicateRefs = new Set(duplicates.map((d) => d.statementRef));

  const result = reconcile(
    batch.lines.filter((line) => !duplicateRefs.has(line.statementRef)),
    batch.settlements,
    policy,
  );

  return {
    ...result,
    breaks: [...duplicates, ...result.breaks],
    statementCount: batch.lines.length,
  };
}

export async function persistReconciliation(
  db: PrismaClient,
  result: Reconciliation,
): Promise<void> {
  await db.bankException.deleteMany();
  await db.bankLine.updateMany({ data: { settlementId: null, status: "UNMATCHED" } });

  for (const match of result.matches) {
    await db.bankLine.update({
      where: { statementRef: match.statementRef },
      data: { settlementId: match.settlementId, status: "MATCHED" },
    });
  }

  const lineIdByRef = new Map(
    (await db.bankLine.findMany({ select: { id: true, statementRef: true } })).map((line) => [
      line.statementRef,
      line.id,
    ]),
  );

  await db.bankException.createMany({
    data: result.breaks.map((brk) => ({
      bankLineId: brk.statementRef === null ? null : (lineIdByRef.get(brk.statementRef) ?? null),
      settlementId: brk.settlementId,
      type: brk.type,
      severity: brk.severity,
      reason: brk.reason,
      amountPaise: brk.amountPaise,
    })),
  });
}
