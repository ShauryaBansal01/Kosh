/**
 * The baseline the LLM router has to beat: keyword matching, no model.
 *
 * On 40 questions phrased by the person who wrote the tool descriptions, this
 * scores far better than intuition suggests — which is the point of having it
 * (ARCHITECTURE P6). If the model cannot beat a list of substrings, the routing
 * layer is not earning its cost and the honest thing is to say so.
 *
 * Lives in /scripts because it exists to be measured against, not shipped.
 */

import type { Router, Selection } from "../src/ai/qa-agent";

/** First match wins, so order is significance order. */
const RULES: readonly { keywords: readonly string[]; tool: string }[] = [
  { keywords: ["43b", "msme", "statutory", "small supplier", "micro"], tool: "getStatutoryExposure" },
  { keywords: ["can we spend", "safe to spend", "disburs", "headroom", "capacity"], tool: "getDisbursableCapacity" },
  { keywords: ["discount", "early payment", "2/10"], tool: "getDiscountOpportunities" },
  { keywords: ["accrual accur", "estimate vs", "how good are our accrual"], tool: "getAccrualAccuracy" },
  { keywords: ["aging", "ageing", "stranded", "unreconciled", "stuck"], tool: "getGrIrAging" },
  { keywords: ["vendor", "supplier", "owe most"], tool: "getVendorExposure" },
  { keywords: ["due", "schedule", "payable"], tool: "getPayablesSchedule" },
  { keywords: ["project", "forecast", "left"], tool: "getCashProjection" },
  { keywords: ["cash", "bank balance"], tool: "getCashPosition" },
  { keywords: ["expense", "spend by", "going", "cost"], tool: "getExpenseByAccount" },
  { keywords: ["trial balance", "balance", "books"], tool: "getTrialBalance" },
  { keywords: ["account"], tool: "getAccountBalance" },
];

const ACCOUNT_WORDS: readonly { keywords: readonly string[]; code: string }[] = [
  { keywords: ["gr/ir", "grir", "clearing", "2100"], code: "2100" },
  { keywords: ["accounts payable", "2000"], code: "2000" },
  { keywords: ["prepaid", "1200"], code: "1200" },
  { keywords: ["vendor advance", "1300"], code: "1300" },
  { keywords: ["inventory", "1100"], code: "1100" },
  { keywords: ["accrued", "2200"], code: "2200" },
  { keywords: ["bank", "1000"], code: "1000" },
];

export function keywordSelect(question: string): Selection {
  const text = question.toLowerCase();

  const account = ACCOUNT_WORDS.find((entry) =>
    entry.keywords.some((keyword) => text.includes(keyword)),
  );
  if (account !== undefined && (text.includes("balance") || text.includes("account"))) {
    return {
      tool: "getAccountBalance",
      params: { accountCode: account.code },
      reasoning: "keyword: named account",
    };
  }

  const rule = RULES.find((candidate) =>
    candidate.keywords.some((keyword) => text.includes(keyword)),
  );

  return {
    tool: rule?.tool ?? "getTrialBalance",
    params: {},
    reasoning: rule === undefined ? "keyword: no match, defaulted" : `keyword: ${rule.tool}`,
  };
}

export const keywordRouter: Router = {
  name: "keyword-baseline",
  select: (question) => Promise.resolve({ selection: keywordSelect(question) }),
};
