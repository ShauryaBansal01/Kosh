/**
 * Payables, vendors, discounts and the statutory clock.
 */

import { addDays, startOfDay } from "../../domain/period";
import { deductionAtRisk } from "../../services/scheduling/decide";
import { figuresFrom, optionalInt, optionalString, type ToolResult } from "./types";
import type { PrismaClient } from "../../generated/prisma/client";

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

const AS_OF = new Date("2026-09-01T00:00:00.000Z");

export async function getPayablesSchedule(
  db: PrismaClient,
  params: Record<string, unknown>,
): Promise<ToolResult> {
  const days = optionalInt(params, "days", { min: 1, max: 365 }) ?? 30;
  const horizon = addDays(startOfDay(AS_OF), days);

  const payables = await db.payable.findMany({
    where: {
      status: { in: ["PENDING", "SCHEDULED", "BLOCKED"] },
      scheduledPayDate: { lte: horizon },
    },
    include: { invoice: { include: { vendor: true } } },
    orderBy: { scheduledPayDate: "asc" },
  });

  const total = payables.reduce((sum, payable) => sum + payable.netAmountPaise, 0);
  const shown = Math.min(payables.length, 20);

  return {
    summary: `${payables.length} payables due within ${days} days, totalling ${rupees(total)}.`,
    data: {
      days,
      count: payables.length,
      totalPaise: total,
      rows: payables.slice(0, 20).map((payable) => ({
        payableId: payable.id,
        vendor: payable.invoice.vendor.name,
        netAmountPaise: payable.netAmountPaise,
        payDate: payable.scheduledPayDate?.toISOString().slice(0, 10) ?? null,
      })),
    },
    figures: figuresFrom({
      paise: [total, ...payables.map((payable) => payable.netAmountPaise)],
      // `shown` too: the result truncates its row list, so a narration that says
      // how many rows it is looking at is quoting the result, not inventing.
      plain: [payables.length, days, shown],
    }),
    chartHint: "TABLE",
  };
}

export async function getVendorExposure(
  db: PrismaClient,
  params: Record<string, unknown>,
): Promise<ToolResult> {
  const vendorName = optionalString(params, "vendorName");
  const limit = optionalInt(params, "limit", { min: 1, max: 25 }) ?? 5;

  const payables = await db.payable.findMany({
    where: {
      status: { in: ["PENDING", "SCHEDULED", "BLOCKED"] },
      ...(vendorName === undefined
        ? {}
        : { invoice: { is: { vendor: { is: { name: { contains: vendorName } } } } } }),
    },
    include: { invoice: { include: { vendor: true } } },
  });

  const byVendor = new Map<string, { name: string; exposurePaise: number; count: number }>();
  for (const payable of payables) {
    const key = payable.invoice.vendorId;
    const entry = byVendor.get(key) ?? {
      name: payable.invoice.vendor.name,
      exposurePaise: 0,
      count: 0,
    };
    entry.exposurePaise += payable.netAmountPaise;
    entry.count++;
    byVendor.set(key, entry);
  }

  const ranked = [...byVendor.values()]
    .sort((a, b) => b.exposurePaise - a.exposurePaise)
    .slice(0, limit);
  const total = ranked.reduce((sum, row) => sum + row.exposurePaise, 0);

  return {
    summary:
      ranked.length === 0
        ? `No open exposure${vendorName === undefined ? "" : ` for "${vendorName}"`}.`
        : `Largest exposure is ${ranked[0]!.name} at ${rupees(ranked[0]!.exposurePaise)}; ` +
          `top ${ranked.length} total ${rupees(total)}.`,
    data: { vendorName: vendorName ?? null, limit, totalPaise: total, vendors: ranked },
    figures: figuresFrom({
      paise: [total, ...ranked.map((row) => row.exposurePaise)],
      plain: [ranked.length, limit, ...ranked.map((row) => row.count)],
    }),
    chartHint: "BAR",
  };
}

export async function getDiscountOpportunities(db: PrismaClient): Promise<ToolResult> {
  const offers = await db.discountOffer.findMany({
    include: { invoice: { include: { payable: true, vendor: true } } },
    orderBy: { id: "asc" },
  });

  const live = offers.filter((offer) => offer.invoice.payable !== null);
  const valuePaise = live.reduce(
    (sum, offer) =>
      sum + Math.round(((offer.invoice.payable?.amountPaise ?? 0) * offer.discountBps) / 10_000),
    0,
  );

  const shownOffers = Math.min(live.length, 20);

  return {
    summary: `${live.length} live discount offers worth ${rupees(valuePaise)} if all were taken.`,
    data: {
      count: live.length,
      valueIfAllTakenPaise: valuePaise,
      offers: live.slice(0, 20).map((offer) => ({
        vendor: offer.invoice.vendor.name,
        discountBps: offer.discountBps,
        payWithinDays: offer.payWithinDays,
        amountPaise: offer.invoice.payable?.amountPaise ?? 0,
      })),
    },
    figures: figuresFrom({
      paise: [valuePaise],
      plain: [live.length, shownOffers, ...live.map((offer) => offer.discountBps)],
    }),
    chartHint: "TABLE",
  };
}

export async function getStatutoryExposure(db: PrismaClient): Promise<ToolResult> {
  const covered = await db.payable.findMany({
    where: { statutoryDueDate: { not: null } },
    include: { invoice: { include: { vendor: true } } },
    orderBy: { statutoryDueDate: "asc" },
  });

  const overdue = covered.filter(
    (payable) =>
      payable.status !== "PAID" &&
      payable.statutoryDueDate !== null &&
      payable.statutoryDueDate.getTime() < AS_OF.getTime(),
  );

  const coveredValue = covered.reduce((sum, payable) => sum + payable.amountPaise, 0);
  const overdueValue = overdue.reduce((sum, payable) => sum + payable.amountPaise, 0);
  const deductionPaise = overdue.reduce(
    (sum, payable) => sum + deductionAtRisk(payable.amountPaise),
    0,
  );

  return {
    summary:
      `${covered.length} payables fall under §43B(h), worth ${rupees(coveredValue)}. ` +
      `${overdue.length} are past their statutory date, putting ${rupees(deductionPaise)} ` +
      `of deduction at risk.`,
    data: {
      asOf: AS_OF.toISOString().slice(0, 10),
      coveredCount: covered.length,
      coveredValuePaise: coveredValue,
      overdueCount: overdue.length,
      overdueValuePaise: overdueValue,
      deductionAtRiskPaise: deductionPaise,
      note: "Decision support, not tax advice — DECISIONS D8.",
    },
    figures: figuresFrom({
      paise: [coveredValue, overdueValue, deductionPaise],
      plain: [covered.length, overdue.length],
    }),
    chartHint: "SINGLE_VALUE",
  };
}
