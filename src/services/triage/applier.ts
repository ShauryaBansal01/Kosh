/**
 * The applier. Deterministic, and the only thing that turns a proposal into a
 * journal — through `ledger.post`, like everything else.
 *
 * Two gates before anything is applied: the verifier must have passed, and the
 * exception must be auto-appliable *by type* regardless of how confident the
 * model was. You do not auto-clear a duplicate invoice or an invoice with no
 * purchase order at 0.99 confidence; those need a person, and no amount of model
 * certainty changes that. Confidence and amount limits apply on top.
 *
 * The amount posted comes from the verifier's recompute, never from the model.
 */

import { paise } from "../../domain/money";
import { GRIR_CLEARING } from "../../ledger/accounts";
import { post } from "../../ledger/post";
import type { PrismaClient } from "../../generated/prisma/client";
import type { ExceptionType } from "../../generated/prisma/enums";

/** Write-offs land here — ARCHITECTURE §5, 5200 Shrinkage & Write-offs. */
const WRITE_OFF_ACCOUNT = "5200";

/**
 * Only value variances clear themselves. Everything else is a question about
 * whether the invoice should be paid at all, which is a human's call.
 */
const AUTO_APPLIABLE: ReadonlySet<ExceptionType> = new Set<ExceptionType>([
  "PRICE_VARIANCE",
  "QTY_VARIANCE_SHORT",
  "QTY_VARIANCE_OVER",
]);

export type ApplyPolicy = {
  readonly minConfidenceBps: number;
  readonly maxAmountPaise: number;
};

export const DEFAULT_APPLY_POLICY: ApplyPolicy = {
  minConfidenceBps: 8_500,
  maxAmountPaise: 25_000_00,
};

export type ApplyDecision =
  | { readonly applied: false; readonly reason: string }
  | { readonly applied: true; readonly entryId: string; readonly amountPaise: number };

export function autoAppliable(
  type: ExceptionType,
  confidenceBps: number,
  residualPaise: number,
  policy: ApplyPolicy,
): { ok: true } | { ok: false; reason: string } {
  if (!AUTO_APPLIABLE.has(type)) {
    return { ok: false, reason: `${type} always needs a human` };
  }
  if (confidenceBps < policy.minConfidenceBps) {
    return {
      ok: false,
      reason: `confidence ${confidenceBps}bps below ${policy.minConfidenceBps}bps`,
    };
  }
  if (Math.abs(residualPaise) > policy.maxAmountPaise) {
    return {
      ok: false,
      reason: `${Math.abs(residualPaise)} paise above the ${policy.maxAmountPaise} limit`,
    };
  }
  if (residualPaise === 0) {
    return { ok: false, reason: "nothing stranded to clear" };
  }
  return { ok: true };
}

/**
 * Clears a stranded GR/IR balance to write-offs.
 *
 * A positive residual means goods were received that the invoice under-billed —
 * the clearing account holds a credit, so we debit it and credit the write-off.
 * A negative residual is the reverse. The sign decides the direction; nothing
 * here nets or takes an absolute value, because that would hide which way the
 * money went.
 */
export async function applyResolution(
  db: PrismaClient,
  input: {
    readonly exceptionId: string;
    readonly poLineId: string;
    readonly vendorId: string;
    readonly residualPaise: number;
    readonly entryDate: Date;
    readonly type: ExceptionType;
    readonly reason: string;
  },
): Promise<ApplyDecision> {
  const magnitude = paise(Math.abs(input.residualPaise));
  const clearingIsDebit = input.residualPaise > 0;

  const entry = await post(db, {
    entryDate: input.entryDate,
    source: "TRIAGE_APPLY",
    accrualClass: "EVENT",
    idempotencyKey: `triage:apply:${input.exceptionId}`,
    memo: `Triage cleared ${input.type} on ${input.poLineId}`,
    actor: "AI_PROPOSED",
    reason: input.reason,
    lines: [
      {
        accountCode: GRIR_CLEARING,
        debitPaise: clearingIsDebit ? magnitude : paise(0),
        creditPaise: clearingIsDebit ? paise(0) : magnitude,
        vendorId: input.vendorId,
        poLineId: input.poLineId,
      },
      {
        accountCode: WRITE_OFF_ACCOUNT,
        debitPaise: clearingIsDebit ? paise(0) : magnitude,
        creditPaise: clearingIsDebit ? magnitude : paise(0),
        vendorId: input.vendorId,
        poLineId: input.poLineId,
      },
    ],
  });

  return { applied: true, entryId: entry.id, amountPaise: input.residualPaise };
}
