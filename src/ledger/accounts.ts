/**
 * Chart of accounts — ARCHITECTURE §5.
 *
 * Lives in code rather than a table: the codes are referenced by name throughout
 * the services layer, and a chart that can be edited at runtime is a chart that
 * can be edited into an unbalanced state.
 */

export type AccountType = "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE";
export type NormalSide = "DEBIT" | "CREDIT";

type Account = {
  readonly name: string;
  readonly type: AccountType;
};

export const ACCOUNTS = {
  "1000": { name: "Bank", type: "ASSET" },
  "1100": { name: "Inventory", type: "ASSET" },
  "1200": { name: "Prepaid Expenses", type: "ASSET" },
  "1300": { name: "Vendor Advances", type: "ASSET" },
  "1400": { name: "Accounts Receivable", type: "ASSET" },
  "2000": { name: "Accounts Payable", type: "LIABILITY" },
  "2100": { name: "GR/IR Clearing", type: "LIABILITY" },
  "2200": { name: "Accrued Expenses", type: "LIABILITY" },
  "2300": { name: "Tax Payable", type: "LIABILITY" },
  "3000": { name: "Equity", type: "EQUITY" },
  "4000": { name: "Revenue", type: "REVENUE" },
  "5000": { name: "Purchases / COGS", type: "EXPENSE" },
  "5100": { name: "Freight", type: "EXPENSE" },
  "5200": { name: "Shrinkage & Write-offs", type: "EXPENSE" },
  "5300": { name: "Bad Debt", type: "EXPENSE" },
  "6000": { name: "Operating Expenses", type: "EXPENSE" },
} as const satisfies Record<string, Account>;

export type AccountCode = keyof typeof ACCOUNTS;

/** The spine — where goods-received and invoice-received meet. */
export const GRIR_CLEARING = "2100";
export const ACCOUNTS_PAYABLE = "2000";
export const VENDOR_ADVANCES = "1300";
export const BANK = "1000";
export const EQUITY = "3000";
export const INVENTORY = "1100";
export const ACCRUED_EXPENSES = "2200";
export const TAX_PAYABLE = "2300";

export function isAccountCode(code: string): code is AccountCode {
  return Object.hasOwn(ACCOUNTS, code);
}

export function accountName(code: AccountCode): string {
  return ACCOUNTS[code].name;
}

export function accountType(code: AccountCode): AccountType {
  return ACCOUNTS[code].type;
}

/**
 * The side that increases this account. Assets and expenses grow by debit;
 * liabilities, equity and revenue grow by credit.
 */
export function normalSide(code: AccountCode): NormalSide {
  const type = ACCOUNTS[code].type;
  return type === "ASSET" || type === "EXPENSE" ? "DEBIT" : "CREDIT";
}
