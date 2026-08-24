/**
 * The distribution table Gate 3 asks for. Kept separate from the CLI so the
 * tests can assert on the same numbers the operator sees.
 */

import type { ExceptionType } from "../generated/prisma/enums";
import type { Dataset } from "./types";

export type DistributionRow = {
  readonly type: ExceptionType;
  readonly count: number;
  readonly valuePaise: number;
};

export type Distribution = {
  readonly invoiceCount: number;
  readonly cleanCount: number;
  readonly dirtyCount: number;
  readonly discrepancyInstances: number;
  readonly multiDiscrepancyInvoices: number;
  readonly descriptionMismatchInvoices: number;
  readonly byType: readonly DistributionRow[];
  readonly batchValuePaise: number;
};

export function summarise(dataset: Dataset): Distribution {
  const counts = new Map<ExceptionType, { count: number; valuePaise: number }>();

  for (const row of dataset.groundTruth) {
    for (const discrepancy of row.discrepancies) {
      const entry = counts.get(discrepancy.type) ?? { count: 0, valuePaise: 0 };
      const expected = discrepancy.expectedPaise ?? 0;
      const invoiced = discrepancy.invoicedPaise ?? 0;
      counts.set(discrepancy.type, {
        count: entry.count + 1,
        valuePaise: entry.valuePaise + Math.abs(invoiced - expected),
      });
    }
  }

  return {
    invoiceCount: dataset.invoices.length,
    cleanCount: dataset.groundTruth.filter((row) => row.isClean).length,
    dirtyCount: dataset.groundTruth.filter((row) => !row.isClean).length,
    discrepancyInstances: dataset.groundTruth.reduce(
      (sum, row) => sum + row.discrepancies.length,
      0,
    ),
    multiDiscrepancyInvoices: dataset.groundTruth.filter((row) => row.discrepancies.length > 1)
      .length,
    descriptionMismatchInvoices: dataset.groundTruth.filter(
      (row) => row.descriptionMismatchLines > 0,
    ).length,
    byType: [...counts.entries()]
      .map(([type, entry]) => ({ type, count: entry.count, valuePaise: entry.valuePaise }))
      .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type)),
    batchValuePaise: dataset.invoices.reduce((sum, invoice) => sum + invoice.totalPaise, 0),
  };
}

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

export function formatDistribution(distribution: Distribution): string {
  const lines: string[] = [];
  const pct = (n: number) => `${((n / distribution.invoiceCount) * 100).toFixed(1)}%`;

  lines.push(`Batch — ${distribution.invoiceCount} invoices, ${rupees(distribution.batchValuePaise)}`);
  lines.push("");
  lines.push(`  clean                   ${String(distribution.cleanCount).padStart(4)}  ${pct(distribution.cleanCount)}`);
  lines.push(`  with a discrepancy      ${String(distribution.dirtyCount).padStart(4)}  ${pct(distribution.dirtyCount)}`);
  lines.push(`  carrying two            ${String(distribution.multiDiscrepancyInvoices).padStart(4)}`);
  lines.push(`  reworded descriptions   ${String(distribution.descriptionMismatchInvoices).padStart(4)}  ${pct(distribution.descriptionMismatchInvoices)}`);
  lines.push("");
  lines.push(`  ${"discrepancy type".padEnd(22)}${"count".padStart(6)}${"value at risk".padStart(16)}`);
  lines.push(`  ${"-".repeat(44)}`);

  for (const row of distribution.byType) {
    lines.push(
      `  ${row.type.padEnd(22)}${String(row.count).padStart(6)}${rupees(row.valuePaise).padStart(16)}`,
    );
  }

  lines.push(`  ${"-".repeat(44)}`);
  lines.push(
    `  ${"total instances".padEnd(22)}${String(distribution.discrepancyInstances).padStart(6)}`,
  );

  return lines.join("\n");
}
