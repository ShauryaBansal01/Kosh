/**
 * The allowlist. Twelve functions, and nothing else is reachable.
 *
 * This is not a barrel file — it is the security boundary. The model selects a
 * name from `TOOL_NAMES` and supplies parameters against a declared schema; a
 * name outside the list has no code path, and there is no generated SQL anywhere
 * for it to fall back to (ARCHITECTURE §9.2).
 *
 * Every `params` schema is closed and every field is bounded. The model chooses
 * from a menu; it does not compose a query.
 */

import { getAccrualAccuracy, getGrIrAging } from "./grir";
import { getAccountBalance, getExpenseByAccount, getTrialBalance } from "./ledger";
import { getCashPosition, getCashProjection, getDisbursableCapacity } from "./cash";
import {
  getDiscountOpportunities,
  getPayablesSchedule,
  getStatutoryExposure,
  getVendorExposure,
} from "./payables";
import type { ToolResult } from "./types";
import type { PrismaClient } from "../../generated/prisma/client";

export type JsonSchema = Record<string, unknown>;

export type Tool = {
  readonly name: string;
  /** What it computes, precisely. This is what the model routes on. */
  readonly description: string;
  readonly params: JsonSchema;
  readonly run: (db: PrismaClient, params: Record<string, unknown>) => Promise<ToolResult>;
};

const noParams: JsonSchema = { type: "OBJECT", properties: {} };

const object = (properties: Record<string, unknown>): JsonSchema => ({
  type: "OBJECT",
  properties,
});

export const CATALOGUE: readonly Tool[] = [
  {
    name: "getTrialBalance",
    description:
      "Total debits, total credits and their difference across every account. Use for " +
      "'do the books balance', 'trial balance', 'is anything out'. Optional periodKey.",
    params: object({
      periodKey: { type: "STRING", description: "Period as YYYY-MM, e.g. 2026-06. Omit for all time." },
    }),
    run: getTrialBalance,
  },
  {
    name: "getAccountBalance",
    description:
      "The balance of one named account from the chart of accounts. Use when a specific " +
      "account is named or implied: bank (1000), inventory (1100), prepaid (1200), vendor " +
      "advances (1300), accounts payable (2000), GR/IR clearing (2100), accrued expenses " +
      "(2200), tax payable (2300).",
    params: object({
      accountCode: { type: "STRING", description: "Four-digit code, e.g. 2100." },
    }),
    run: getAccountBalance,
  },
  {
    name: "getGrIrAging",
    description:
      "Stranded GR/IR lines bucketed by how long they have been unreconciled (0-7, 8-30, " +
      "31-60, 60+ days), with counts and value. Use for 'how much is stuck', 'unreconciled', " +
      "'aging'. minDays filters to buckets at or beyond that age.",
    params: object({
      minDays: { type: "INTEGER", description: "Only buckets starting at or after this age. 0-3650." },
    }),
    run: getGrIrAging,
  },
  {
    name: "getPayablesSchedule",
    description:
      "Payables due within a window, with vendor, net amount and pay date. Use for 'what is " +
      "due', 'payment schedule', 'what do we owe next month'.",
    params: object({
      days: { type: "INTEGER", description: "Window length in days from today. 1-365, default 30." },
    }),
    run: getPayablesSchedule,
  },
  {
    name: "getCashPosition",
    description: "The current bank balance. Use for 'how much cash do we have right now'.",
    params: noParams,
    run: getCashPosition,
  },
  {
    name: "getCashProjection",
    description:
      "Opening cash less committed outflow over a window, giving a closing balance. Use for " +
      "'what will we have left', 'cash forecast'. Does NOT subtract accruals or a buffer.",
    params: object({
      days: { type: "INTEGER", description: "Window length in days. 1-365, default 30." },
    }),
    run: getCashProjection,
  },
  {
    name: "getDisbursableCapacity",
    description:
      "How much can safely be spent: opening cash, less committed payables, less liabilities " +
      "accrued but not yet invoiced, less the operating buffer. Use for 'how much can we " +
      "spend', 'what is safe to disburse', 'available headroom'. Differs from " +
      "getCashProjection by subtracting accruals and the buffer.",
    params: object({
      days: { type: "INTEGER", description: "Window length in days. 1-365, default 30." },
    }),
    run: getDisbursableCapacity,
  },
  {
    name: "getVendorExposure",
    description:
      "Open exposure per vendor, largest first. Use for 'which vendor do we owe most', " +
      "'exposure by supplier', or exposure to one named vendor.",
    params: object({
      vendorName: { type: "STRING", description: "Filter to vendors whose name contains this. Omit for all." },
      limit: { type: "INTEGER", description: "How many vendors to return. 1-25, default 5." },
    }),
    run: getVendorExposure,
  },
  {
    name: "getAccrualAccuracy",
    description:
      "What the month-end estimate accrued against the shortfall that actually materialised, " +
      "with the variance in basis points. Use for 'how good are our accruals', 'estimate vs actual'.",
    params: noParams,
    run: getAccrualAccuracy,
  },
  {
    name: "getExpenseByAccount",
    description:
      "Expense totals broken down by account, largest first. Use for 'where is the money " +
      "going', 'spend by category', 'biggest expense'.",
    params: object({
      periodKey: { type: "STRING", description: "Period as YYYY-MM. Omit for all time." },
    }),
    run: getExpenseByAccount,
  },
  {
    name: "getDiscountOpportunities",
    description:
      "Live early-payment discount offers and what they are worth if all were taken. Use for " +
      "'any discounts available', 'early payment offers'.",
    params: noParams,
    run: getDiscountOpportunities,
  },
  {
    name: "getStatutoryExposure",
    description:
      "Payables covered by MSME section 43B(h), how many are past their statutory date, and " +
      "the deduction at risk. Use for 'MSME', 'statutory', '43B', 'compliance exposure', " +
      "'are we late paying small suppliers'.",
    params: noParams,
    run: getStatutoryExposure,
  },
];

export const TOOL_NAMES: readonly string[] = CATALOGUE.map((tool) => tool.name);

export function toolByName(name: string): Tool {
  const tool = CATALOGUE.find((candidate) => candidate.name === name);
  if (tool === undefined) {
    throw new Error(`"${name}" is not a catalogued query. Allowed: ${TOOL_NAMES.join(", ")}`);
  }
  return tool;
}
