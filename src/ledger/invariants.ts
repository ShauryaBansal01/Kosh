/**
 * Guards that run before anything is written — ARCHITECTURE §7 step 1.
 *
 * These throw. A proposal that fails one of them is a bug in the caller, and
 * the alternative to throwing is a half-posted journal.
 */

import { assertBalanced } from "../domain/doubleEntry";
import type { Paise } from "../domain/money";
import { isAccountCode, type AccountCode } from "./accounts";

export type ProposedLine = {
  readonly accountCode: string;
  readonly debitPaise: Paise;
  readonly creditPaise: Paise;
  readonly vendorId?: string;
  readonly poLineId?: string;
};

export function assertKnownAccounts(
  lines: readonly ProposedLine[],
): asserts lines is readonly (ProposedLine & { accountCode: AccountCode })[] {
  for (const line of lines) {
    if (!isAccountCode(line.accountCode)) {
      throw new Error(
        `ledger: "${line.accountCode}" is not in the chart of accounts — ` +
          `a journal may not invent an account`,
      );
    }
  }
}

export function assertIdempotencyKey(key: string): void {
  if (key.trim().length === 0) {
    throw new Error(
      "ledger: idempotencyKey is empty — without one a retry posts the entry twice",
    );
  }
}

export function assertPostable(proposal: {
  readonly idempotencyKey: string;
  readonly lines: readonly ProposedLine[];
}): void {
  assertIdempotencyKey(proposal.idempotencyKey);
  assertKnownAccounts(proposal.lines);
  assertBalanced(proposal.lines);
}
