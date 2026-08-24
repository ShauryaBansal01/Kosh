/**
 * Double-entry validation. This is the check `ledger.post()` runs first
 * (ARCHITECTURE §7 step 1) and the invariant everything else rests on.
 *
 * Throws rather than returning a result: an unbalanced entry is a bug in the
 * caller, not a business outcome, and it must never be swallowed.
 */

import { sumPaise, type Paise } from "./money";

export type EntryLine = {
  readonly accountCode: string;
  readonly debitPaise: Paise;
  readonly creditPaise: Paise;
};

export function assertBalanced(lines: readonly EntryLine[]): void {
  if (lines.length === 0) {
    throw new Error("doubleEntry: an entry must have at least one line");
  }

  for (const [index, line] of lines.entries()) {
    if (line.debitPaise < 0 || line.creditPaise < 0) {
      throw new Error(
        `doubleEntry: line ${index} (${line.accountCode}) carries a negative amount — ` +
          `direction is expressed by which side it sits on, not by sign`,
      );
    }
    if (line.debitPaise === 0 && line.creditPaise === 0) {
      throw new Error(`doubleEntry: line ${index} (${line.accountCode}) moves nothing`);
    }
    if (line.debitPaise !== 0 && line.creditPaise !== 0) {
      throw new Error(
        `doubleEntry: line ${index} (${line.accountCode}) is both a debit and a credit`,
      );
    }
  }

  const debits = sumPaise(lines.map((l) => l.debitPaise));
  const credits = sumPaise(lines.map((l) => l.creditPaise));

  if (debits !== credits) {
    throw new Error(
      `doubleEntry: unbalanced — debits ${debits} ≠ credits ${credits} (out by ${debits - credits})`,
    );
  }
}
