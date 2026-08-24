/**
 * Trial balance — the invariant every other guarantee is checked against.
 *
 * Reads journal lines only. It never derives a balance from a cached column,
 * because a cached balance that drifts from the journals is exactly the failure
 * the trial balance exists to detect.
 */

import { sumPaise } from "../domain/money";
import { accountName, accountType, isAccountCode, type AccountType } from "./accounts";
import type { PrismaClient } from "../generated/prisma/client";

export type TrialBalanceRow = {
  readonly accountCode: string;
  readonly name: string;
  readonly type: AccountType;
  readonly debitPaise: number;
  readonly creditPaise: number;
  /** Signed. Positive is a debit balance. */
  readonly balancePaise: number;
};

export type TrialBalance = {
  readonly rows: readonly TrialBalanceRow[];
  readonly totalDebitsPaise: number;
  readonly totalCreditsPaise: number;
  /** Must be zero. Anything else means the books do not balance. */
  readonly differencePaise: number;
  readonly isBalanced: boolean;
};

export type TrialBalanceScope = {
  readonly periodKey?: string;
  readonly asOf?: Date;
};

export async function trialBalance(
  client: PrismaClient,
  scope: TrialBalanceScope = {},
): Promise<TrialBalance> {
  const entryFilter = {
    ...(scope.periodKey === undefined ? {} : { periodKey: scope.periodKey }),
    ...(scope.asOf === undefined ? {} : { entryDate: { lte: scope.asOf } }),
  };

  const grouped = await client.journalLine.groupBy({
    by: ["accountCode"],
    _sum: { debitPaise: true, creditPaise: true },
    ...(Object.keys(entryFilter).length === 0 ? {} : { where: { entry: entryFilter } }),
    orderBy: { accountCode: "asc" },
  });

  const rows = grouped.map((group): TrialBalanceRow => {
    const debitPaise = group._sum.debitPaise ?? 0;
    const creditPaise = group._sum.creditPaise ?? 0;

    if (!isAccountCode(group.accountCode)) {
      throw new Error(
        `trialBalance: account "${group.accountCode}" is posted to but not in the chart`,
      );
    }

    return {
      accountCode: group.accountCode,
      name: accountName(group.accountCode),
      type: accountType(group.accountCode),
      debitPaise,
      creditPaise,
      balancePaise: debitPaise - creditPaise,
    };
  });

  const totalDebitsPaise = sumPaise(rows.map((r) => r.debitPaise));
  const totalCreditsPaise = sumPaise(rows.map((r) => r.creditPaise));
  const differencePaise = totalDebitsPaise - totalCreditsPaise;

  return {
    rows,
    totalDebitsPaise,
    totalCreditsPaise,
    differencePaise,
    isBalanced: differencePaise === 0,
  };
}
