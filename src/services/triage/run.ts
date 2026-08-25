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
import type { ExceptionType, Resolution, VerifierResult } from "../../generated/prisma/enums";
import { verify, type Verdict } from "../../ai/verifier";
import type { Proposal, TriageAgent } from "../../ai/triage-agent";
import { applyResolution, autoAppliable, type ApplyPolicy } from "./applier";
import { buildEvidence, hashEvidence, type EvidenceBundle } from "./evidence";
import { findDuplicates } from "../grir/evaluate";
import type { EvaluableInvoice, EvaluablePo, ExceptionDraft } from "../grir/evaluate";
import { applyBps, paise } from "../../domain/money";
import { SERVICE_GST_BPS } from "../../domain/gst";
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

  // The twin invoice, by number. Without this in the bundle a duplicate is
  // unidentifiable by construction — the model would be asked to spot a repeat
  // while being shown only one of the pair.
  const duplicateOfNumber = findDuplicates(batch.invoices);
  const invoiceByNumber = new Map(
    batch.invoices.map((invoice) => [`${invoice.vendorId}|${invoice.invoiceNumber}`, invoice]),
  );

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

      // Tax the line mix actually attracts, computed here rather than left for
      // the model to infer from rates it was never shown.
      const expectedTaxPaise = outcome.residuals.reduce((sum, r) => {
        const line = po?.lines.find((candidate) => candidate.id === r.poLineId);
        if (line === undefined || r.invoicedPaise === 0) return sum;
        return sum + applyBps(paise(r.invoicedPaise), line.gstBps);
      }, 0) + (outcome.match?.unmatchedInvoiceLineIds ?? []).reduce((sum, id) => {
        const line = invoice.lines.find((candidate) => candidate.id === id);
        return line === undefined ? sum : sum + applyBps(paise(line.amountPaise), SERVICE_GST_BPS);
      }, 0);

      const twinNumber = duplicateOfNumber.get(invoice.id) ?? null;
      const twin =
        twinNumber === null
          ? null
          : (invoiceByNumber.get(`${invoice.vendorId}|${twinNumber}`) ?? null);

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
        expectedTaxPaise,
        duplicateOf:
          twin === null
            ? null
            : {
                invoiceNumber: twin.invoiceNumber,
                invoiceDate: twin.invoiceDate.toISOString().slice(0, 10),
                totalPaise: twin.totalPaise,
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

export type TriageProgress = {
  readonly done: number;
  readonly total: number;
  readonly exceptionRef: string;
  readonly resolution: "AUTO" | "HUMAN";
  readonly detail: string;
  readonly elapsedMs: number;
};

/**
 * Writes the proposal back onto the exception it was about.
 *
 * The schema carries aiProposedType, aiConfidenceBps, verifierResult and
 * resolution precisely so the run's outcome survives the process that produced
 * it. Without this, every AI figure in the metrics report would require 112 live
 * API calls to regenerate, and Gate 10 asks for numbers reproducible from a
 * clean database.
 */
async function recordOnException(
  db: PrismaClient,
  outcome: TriageOutcome,
  indexInScope: number,
): Promise<void> {
  // Matched within its own anchor. A line-level exception hangs from its
  // residual and an invoice-level one from the invoice; searching both at once
  // and indexing across the mixed list pairs proposals with the wrong rows.
  const where =
    outcome.poLineId !== null
      ? { residual: { is: { poLineId: outcome.poLineId } } }
      : { invoiceId: outcome.invoiceId };

  const candidates = await db.exceptionRecord.findMany({ where, orderBy: { id: "asc" } });
  const record = candidates[indexInScope] ?? candidates[0];
  if (record === undefined) return;

  await db.exceptionRecord.update({
    where: { id: record.id },
    data: {
      aiProposedType: (outcome.proposal?.type ?? null) as ExceptionType | null,
      aiConfidenceBps:
        outcome.proposal === null ? null : Math.round(outcome.proposal.confidence * 10_000),
      verifierResult: (outcome.verdict?.result ?? "NOT_RUN") as VerifierResult,
      resolution: outcome.resolution as Resolution,
      evidenceHash: outcome.evidenceHash,
      reason: outcome.proposal?.rationale ?? outcome.notAppliedReason ?? record.reason,
    },
  });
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
    /** Called as each exception lands, so a long run is watchable. */
    readonly onProgress?: (progress: TriageProgress) => void;
  },
): Promise<TriageRun> {
  const startedAt = Date.now();
  let done = 0;

  const report = (outcome: TriageOutcome) => {
    done++;
    options.onProgress?.({
      done,
      total: jobs.length,
      exceptionRef: outcome.exceptionRef,
      resolution: outcome.resolution,
      elapsedMs: Date.now() - startedAt,
      detail:
        outcome.error !== null
          ? `error: ${outcome.error}`
          : (outcome.proposal?.type ?? "—") +
            (outcome.notAppliedReason === null ? "" : ` · ${outcome.notAppliedReason}`),
    });
  };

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
      const outcome: TriageOutcome = {
        ...base,
        proposal: null,
        verdict: null,
        resolution: "HUMAN",
        notAppliedReason: "agent call failed",
        usage: null,
        latencyMs: 0,
        error: error instanceof Error ? error.message : String(error),
      };
      report(outcome);
      return outcome;
    }

    const verdict = verify(job.bundle, proposal);
    const confidenceBps = Math.round(proposal.confidence * 10_000);

    if (verdict.result === "REJECT") {
      const outcome: TriageOutcome = {
        ...base,
        proposal,
        verdict,
        resolution: "HUMAN",
        notAppliedReason: `verifier rejected: ${verdict.detail.join("; ")}`,
        usage,
        latencyMs,
        error: null,
      };
      report(outcome);
      return outcome;
    }

    const gate = autoAppliable(
      proposal.type,
      confidenceBps,
      verdict.residualPaise,
      options.applyPolicy,
    );

    if (!gate.ok) {
      const outcome: TriageOutcome = {
        ...base,
        proposal,
        verdict,
        resolution: "HUMAN",
        notAppliedReason: gate.reason,
        usage,
        latencyMs,
        error: null,
      };
      report(outcome);
      return outcome;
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

    const outcome: TriageOutcome = {
      ...base,
      proposal,
      verdict,
      resolution: "AUTO",
      notAppliedReason: null,
      usage,
      latencyMs,
      error: null,
    };
    report(outcome);
    return outcome;
  });

  // After the pass, so a crash mid-run leaves the register untouched rather than
  // half-annotated.
  const seen = new Map<string, number>();
  for (const outcome of outcomes) {
    const scope = outcome.poLineId ?? `invoice:${outcome.invoiceId}`;
    const index = seen.get(scope) ?? 0;
    seen.set(scope, index + 1);
    await recordOnException(db, outcome, index);
  }

  return { agent: agent.name, outcomes, wallClockMs: Date.now() - startedAt };
}
