/**
 * propose → verify → apply, over every stranded exception in the batch.
 *
 * Concurrency is bounded rather than sequential: one call takes several seconds,
 * and ninety of them in series is a quarter of an hour, which would make the
 * throughput figure meaningless. Ordering of results is preserved regardless, so
 * the run stays reproducible.
 *
 * A rejected proposal is not discarded. It goes to the human queue with the
 * verifier's objection attached, because the alternative — silently dropping the
 * exceptions the model got wrong — would flatter every metric downstream.
 */

import { startOfDay } from "../../domain/period";
import { verify, type Verdict } from "../../ai/verifier";
import type { Proposal, TriageAgent } from "../../ai/triage-agent";
import { applyResolution, autoAppliable, type ApplyPolicy } from "./applier";
import { buildEvidence, hashEvidence, type EvidenceBundle } from "./evidence";
import type { EvaluableInvoice, EvaluablePo, ExceptionDraft } from "../grir/evaluate";
import { bandFor, type GrIrPolicy } from "../grir/policy";
import type { Residual } from "../grir/residual";
import type { Batch, Evaluation } from "../grir/run";
import type { PrismaClient } from "../../generated/prisma/client";
import type { GeminiUsage } from "../../adapters/gemini";

export type TriageOutcome = {
  readonly exceptionRef: string;
  readonly invoiceId: string;
  readonly poLineId: string | null;
  readonly ruleType: ExceptionDraft["type"];
  readonly proposal: Proposal | null;
  readonly verdict: Verdict | null;
  readonly resolution: "AUTO" | "HUMAN";
  readonly notAppliedReason: string | null;
  readonly evidenceHash: string;
  readonly usage: GeminiUsage | null;
  readonly latencyMs: number;
  readonly error: string | null;
};

export type TriageRun = {
  readonly agent: string;
  readonly outcomes: readonly TriageOutcome[];
  readonly wallClockMs: number;
};

type Job = {
  readonly exceptionRef: string;
  readonly exception: ExceptionDraft;
  readonly invoice: EvaluableInvoice;
  readonly po: EvaluablePo | null;
  readonly residual: Residual | null;
  readonly bundle: EvidenceBundle;
};

/** Deterministic: same batch and policy always produce the same jobs in the same order. */
export function buildJobs(
  batch: Batch,
  evaluation: Evaluation,
  policy: GrIrPolicy,
): Job[] {
  const invoiceById = new Map(batch.invoices.map((invoice) => [invoice.id, invoice]));
  const jobs: Job[] = [];

  // How often this vendor has been wrong before — bounded, and computed by code.
  const exceptionsByVendor = new Map<string, number>();
  const invoicesByVendor = new Map<string, number>();
  for (const invoice of batch.invoices) {
    invoicesByVendor.set(invoice.vendorId, (invoicesByVendor.get(invoice.vendorId) ?? 0) + 1);
  }
  for (const outcome of evaluation.outcomes) {
    const vendorId = invoiceById.get(outcome.invoiceId)?.vendorId;
    if (vendorId === undefined || outcome.exceptions.length === 0) continue;
    exceptionsByVendor.set(vendorId, (exceptionsByVendor.get(vendorId) ?? 0) + 1);
  }

  for (const outcome of evaluation.outcomes) {
    if (outcome.exceptions.length === 0) continue;

    const invoice = invoiceById.get(outcome.invoiceId);
    if (invoice === undefined) continue;
    const po = invoice.poId === null ? null : (batch.posByOrderId.get(invoice.poId) ?? null);

    outcome.exceptions.forEach((exception, index) => {
      const residual =
        exception.poLineId === null
          ? null
          : (outcome.residuals.find((r) => r.poLineId === exception.poLineId) ?? null);

      const commodity =
        po?.lines.find((line) => line.id === exception.poLineId)?.commodity ?? "*";

      const bundle = buildEvidence({
        exception,
        exceptionRef: `${outcome.invoiceId}#${index}`,
        invoice,
        po,
        residual,
        matchedInvoiceLineIds: residual?.matchedInvoiceLineIds ?? [],
        unmatchedInvoiceLineIds: outcome.match?.unmatchedInvoiceLineIds ?? [],
        band: bandFor(policy, commodity),
        vendorHistory: {
          priorInvoices: invoicesByVendor.get(invoice.vendorId) ?? 0,
          priorExceptions: exceptionsByVendor.get(invoice.vendorId) ?? 0,
          typicalVarianceBps: bandFor(policy, commodity).pctBps,
        },
      });

      jobs.push({
        exceptionRef: bundle.exceptionRef,
        exception,
        invoice,
        po,
        residual,
        bundle,
      });
    });
  }

  return jobs;
}

/** Bounded concurrency, results in input order. */
async function mapWithLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = cursor++;
      if (index >= items.length) return;
      const item = items[index];
      if (item === undefined) return;
      results[index] = await fn(item, index);
    }
  });

  await Promise.all(workers);
  return results;
}

export async function runTriage(
  db: PrismaClient,
  agent: TriageAgent,
  jobs: readonly Job[],
  options: {
    readonly applyPolicy: ApplyPolicy;
    readonly concurrency?: number;
    readonly now: Date;
    readonly dryRun?: boolean;
  },
): Promise<TriageRun> {
  const startedAt = Date.now();

  const outcomes = await mapWithLimit(jobs, options.concurrency ?? 8, async (job) => {
    const base = {
      exceptionRef: job.exceptionRef,
      invoiceId: job.invoice.id,
      poLineId: job.exception.poLineId,
      ruleType: job.exception.type,
      evidenceHash: hashEvidence(job.bundle),
    };

    let proposal: Proposal;
    let usage: GeminiUsage;
    let latencyMs: number;

    try {
      const result = await agent.propose(job.bundle);
      proposal = result.proposal;
      usage = result.usage;
      latencyMs = result.latencyMs;
    } catch (error) {
      // A failed call is a human queue item, never a silent clear.
      return {
        ...base,
        proposal: null,
        verdict: null,
        resolution: "HUMAN" as const,
        notAppliedReason: "agent call failed",
        usage: null,
        latencyMs: 0,
        error: error instanceof Error ? error.message : String(error),
      };
    }

    const verdict = verify(job.bundle, proposal);
    const confidenceBps = Math.round(proposal.confidence * 10_000);

    if (verdict.result === "REJECT") {
      return {
        ...base,
        proposal,
        verdict,
        resolution: "HUMAN" as const,
        notAppliedReason: `verifier rejected: ${verdict.detail.join("; ")}`,
        usage,
        latencyMs,
        error: null,
      };
    }

    const gate = autoAppliable(
      proposal.type,
      confidenceBps,
      verdict.residualPaise,
      options.applyPolicy,
    );

    if (!gate.ok) {
      return {
        ...base,
        proposal,
        verdict,
        resolution: "HUMAN" as const,
        notAppliedReason: gate.reason,
        usage,
        latencyMs,
        error: null,
      };
    }

    if (options.dryRun !== true && job.exception.poLineId !== null) {
      await applyResolution(db, {
        exceptionId: job.exceptionRef,
        poLineId: job.exception.poLineId,
        vendorId: job.invoice.vendorId,
        residualPaise: verdict.residualPaise,
        entryDate: startOfDay(options.now),
        type: proposal.type,
        reason: proposal.rationale,
      });
    }

    return {
      ...base,
      proposal,
      verdict,
      resolution: "AUTO" as const,
      notAppliedReason: null,
      usage,
      latencyMs,
      error: null,
    };
  });

  return { agent: agent.name, outcomes, wallClockMs: Date.now() - startedAt };
}
