/**
 * Ledger queries. Every figure is read from journal lines, never from a cached
 * balance — the trial balance exists to detect exactly the drift a cache causes.
 */

import { ACCOUNTS, isAccountCode } from "../../ledger/accounts";
import { trialBalance } from "../../ledger/trialBalance";
import {
  figuresFrom,
  optionalPeriodKey,
  requireString,
  type ToolResult,
} from "./types";
import type { PrismaClient } from "../../generated/prisma/client";

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

export async function getTrialBalance(
  db: PrismaClient,
  params: Record<string, unknown>,
): Promise<ToolResult> {
  const periodKey = optionalPeriodKey(params, "periodKey");
  const tb = await trialBalance(db, periodKey === undefined ? {} : { periodKey });

  return {
    summary:
      `Trial balance${periodKey === undefined ? "" : ` for ${periodKey}`}: ` +
      `debits ${rupees(tb.totalDebitsPaise)}, credits ${rupees(tb.totalCreditsPaise)}, ` +
      `difference ${tb.differencePaise}.`,
    data: {
      periodKey: periodKey ?? "all",
      isBalanced: tb.isBalanced,
      differencePaise: tb.differencePaise,
      rows: tb.rows.map((row) => ({
        accountCode: row.accountCode,
        name: row.name,
        balancePaise: row.balancePaise,
      })),
    },
    figures: figuresFrom({
      paise: [
        tb.totalDebitsPaise,
        tb.totalCreditsPaise,
        ...tb.rows.map((row) => row.balancePaise),
        ...tb.rows.map((row) => Math.abs(row.balancePaise)),
      ],
      plain: [tb.differencePaise, tb.rows.length],
    }),
    chartHint: "TABLE",
  };
}

export async function getAccountBalance(
  db: PrismaClient,
  params: Record<string, unknown>,
): Promise<ToolResult> {
  const accountCode = requireString(params, "accountCode");
  if (!isAccountCode(accountCode)) {
    throw new Error(
      `accountCode "${accountCode}" is not in the chart of accounts (${Object.keys(ACCOUNTS).join(", ")})`,
    );
  }

  const tb = await trialBalance(db);
  const row = tb.rows.find((candidate) => candidate.accountCode === accountCode);
  const balancePaise = row?.balancePaise ?? 0;

  return {
    summary: `${accountCode} ${ACCOUNTS[accountCode].name} balance is ${rupees(Math.abs(balancePaise))}.`,
    data: {
      accountCode,
      name: ACCOUNTS[accountCode].name,
      type: ACCOUNTS[accountCode].type,
      balancePaise,
      debitPaise: row?.debitPaise ?? 0,
      creditPaise: row?.creditPaise ?? 0,
    },
    figures: figuresFrom({
      paise: [balancePaise, Math.abs(balancePaise), row?.debitPaise ?? 0, row?.creditPaise ?? 0],
    }),
    chartHint: "SINGLE_VALUE",
  };
}

export async function getExpenseByAccount(
  db: PrismaClient,
  params: Record<string, unknown>,
): Promise<ToolResult> {
  const periodKey = optionalPeriodKey(params, "periodKey");
  const tb = await trialBalance(db, periodKey === undefined ? {} : { periodKey });

  const expenses = tb.rows
    .filter((row) => row.type === "EXPENSE")
    .map((row) => ({
      accountCode: row.accountCode,
      name: row.name,
      amountPaise: row.balancePaise,
    }))
    .sort((a, b) => b.amountPaise - a.amountPaise);

  const total = expenses.reduce((sum, row) => sum + row.amountPaise, 0);

  return {
    summary:
      `Expenses${periodKey === undefined ? "" : ` for ${periodKey}`} total ${rupees(total)} ` +
      `across ${expenses.length} accounts. Largest: ${expenses[0]?.name ?? "none"}.`,
    data: { periodKey: periodKey ?? "all", totalPaise: total, accounts: expenses },
    figures: figuresFrom({
      paise: [total, ...expenses.map((row) => row.amountPaise)],
      plain: [expenses.length],
    }),
    chartHint: "BAR",
  };
}
