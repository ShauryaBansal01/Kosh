/**
 * MSMED Act §15 / Income Tax Act §43B(h) payment deadline.
 *
 * The clock starts at acceptance of the goods, not at the invoice date. That
 * distinction is the whole point: a vendor who invoices late does not thereby
 * buy the buyer more time, and a system that derives the deadline from the
 * invoice will report a compliant schedule that is in fact overdue.
 *
 * DECISIONS D8 — this is decision support, not tax advice. It flags a date and
 * an exposure; a human decides. Edge cases it does not attempt: deemed-acceptance
 * disputes, GST treatment, and any ITC consequence.
 *
 * L0 imports nothing (ARCHITECTURE §3), so the category union is declared here
 * rather than pulled from the generated Prisma enums. A test asserts the two
 * stay in step.
 */

import { addDays, startOfDay } from "./period";

export type MsmeCategory = "MICRO" | "SMALL" | "MEDIUM" | "NONE" | "TRADER";

export const WITH_AGREEMENT_DAYS = 45;
export const WITHOUT_AGREEMENT_DAYS = 15;

export type StatutoryVendor = {
  readonly msmeStatus: boolean;
  readonly msmeCategory: MsmeCategory;
  readonly hasWrittenAgreement: boolean;
};

/**
 * §43B(h) reaches registered micro and small enterprises only. Medium is out of
 * scope, and a trader registered on Udyam gets priority-sector lending benefits
 * but not §15 protection.
 */
export function isCovered(vendor: StatutoryVendor): boolean {
  return (
    vendor.msmeStatus && (vendor.msmeCategory === "MICRO" || vendor.msmeCategory === "SMALL")
  );
}

/**
 * Returns null when the vendor is not covered — no statutory ceiling applies and
 * the credit term governs alone. Null means "not applicable", never "due today".
 */
export function statutoryDueDate(acceptanceDate: Date, vendor: StatutoryVendor): Date | null {
  if (!isCovered(vendor)) return null;

  const days = vendor.hasWrittenAgreement ? WITH_AGREEMENT_DAYS : WITHOUT_AGREEMENT_DAYS;
  return addDays(startOfDay(acceptanceDate), days);
}
