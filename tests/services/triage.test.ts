/**
 * The triage pipeline, driven by a deterministic stub agent.
 *
 * No test here touches the network. A suite that needs a live API key is a suite
 * that stops being run, and the point of putting the model behind an interface
 * was to make propose → verify → apply testable without one.
 */

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { generate } from "../../src/generator/generate";
import { persist } from "../../src/generator/persist";
import { trialBalance } from "../../src/ledger/trialBalance";
import { autoAppliable, DEFAULT_APPLY_POLICY } from "../../src/services/triage/applier";
import { hashEvidence } from "../../src/services/triage/evidence";
import { buildJobs, runTriage } from "../../src/services/triage/run";
import type { Proposal, TriageAgent } from "../../src/ai/triage-agent";
import { DEFAULT_POLICY } from "../../src/services/grir/policy";
import { evaluateBatch, loadBatch, postBatchEvents, type Batch } from "../../src/services/grir/run";
import type { Evaluation } from "../../src/services/grir/run";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { makeTestDb, type TestDb } from "../helpers/testDb";

const AS_OF = new Date("2026-09-01T00:00:00.000Z");

let harness: TestDb;
let db: PrismaClient;
let batch: Batch;
let evaluation: Evaluation;

beforeAll(async () => {
  harness = makeTestDb();
  db = harness.db;
  await persist(db, generate(42));
  batch = await loadBatch(db);
  await postBatchEvents(db, batch);
  evaluation = evaluateBatch(batch, DEFAULT_POLICY);
}, 120_000);

afterAll(async () => {
  await harness.cleanup();
});

/** Answers with whatever it is told to, so each test can stage one behaviour. */
function stubAgent(reply: (bundleRef: string) => Proposal): TriageAgent {
  return {
    name: "stub",
    propose: (bundle) =>
      Promise.resolve({
        proposal: reply(bundle.exceptionRef),
        usage: { promptTokens: 100, outputTokens: 20, thinkingTokens: 30 },
        latencyMs: 1,
      }),
  };
}

const echoRules = (jobs: ReturnType<typeof buildJobs>) =>
  stubAgent((ref) => {
    const job = jobs.find((candidate) => candidate.exceptionRef === ref);
    return {
      type: job?.exception.type ?? "PRICE_VARIANCE",
      confidence: 0.97,
      rationale: "Stub agrees with the rule engine.",
      citedFigures: [],
    };
  });

describe("evidence bundling", () => {
  test("builds a bundle for every stranded exception", () => {
    const jobs = buildJobs(batch, evaluation, DEFAULT_POLICY);
    expect(jobs.length).toBeGreaterThan(80);
    for (const job of jobs) {
      expect.soft(job.bundle.invoiceId).toBe(job.invoice.id);
      expect.soft(job.bundle.figures.length).toBeGreaterThan(0);
    }
  });

  test("the same batch always produces the same bundles", () => {
    const first = buildJobs(batch, evaluation, DEFAULT_POLICY).map((j) => hashEvidence(j.bundle));
    const second = buildJobs(batch, evaluation, DEFAULT_POLICY).map((j) => hashEvidence(j.bundle));
    expect(first).toEqual(second);
  });

  test("figures are sorted and de-duplicated, so the hash is stable", () => {
    const bundle = buildJobs(batch, evaluation, DEFAULT_POLICY)[0]!.bundle;
    expect([...bundle.figures]).toEqual([...bundle.figures].sort((a, b) => a - b));
    expect(new Set(bundle.figures).size).toBe(bundle.figures.length);
  });

  test("the bundle never carries a ground-truth label", () => {
    const serialised = JSON.stringify(
      buildJobs(batch, evaluation, DEFAULT_POLICY).map((j) => j.bundle),
    );
    expect(serialised).not.toMatch(/plantedDiscrepancies|isClean|groundTruth/i);
  });
});

describe("the auto-apply gate", () => {
  test("lets a confident, small value variance through", () => {
    expect(autoAppliable("PRICE_VARIANCE", 9_700, -50_000, DEFAULT_APPLY_POLICY)).toEqual({
      ok: true,
    });
  });

  test("never auto-applies a structural exception, however confident", () => {
    for (const type of ["MISSING_PO", "DUPLICATE_INVOICE", "MISSING_GRN", "EXPIRED_PO"] as const) {
      const gate = autoAppliable(type, 10_000, -1_000, DEFAULT_APPLY_POLICY);
      expect.soft(gate.ok, type).toBe(false);
      if (!gate.ok) expect.soft(gate.reason).toMatch(/needs a human/);
    }
  });

  test("holds back a low-confidence proposal", () => {
    const gate = autoAppliable("PRICE_VARIANCE", 6_000, -50_000, DEFAULT_APPLY_POLICY);
    expect(gate.ok).toBe(false);
  });

  test("holds back an amount above the limit", () => {
    const gate = autoAppliable("PRICE_VARIANCE", 9_900, -30_000_00, DEFAULT_APPLY_POLICY);
    expect(gate.ok).toBe(false);
    if (!gate.ok) expect(gate.reason).toMatch(/above the/);
  });
});

describe("propose → verify → apply", () => {
  test("a rejected proposal still reaches a human rather than vanishing", async () => {
    const jobs = buildJobs(batch, evaluation, DEFAULT_POLICY).slice(0, 12);

    // Claims MISSING_PO on everything — impossible wherever an order exists.
    const run = await runTriage(
      db,
      stubAgent(() => ({
        type: "MISSING_PO",
        confidence: 0.99,
        rationale: "Everything is a missing PO.",
        citedFigures: [],
      })),
      jobs,
      { applyPolicy: DEFAULT_APPLY_POLICY, now: AS_OF, dryRun: true, concurrency: 4 },
    );

    const rejected = run.outcomes.filter((o) => o.verdict?.result === "REJECT");
    expect(rejected.length).toBeGreaterThan(0);
    for (const outcome of rejected) {
      expect.soft(outcome.resolution).toBe("HUMAN");
      expect.soft(outcome.notAppliedReason).toMatch(/verifier rejected/);
    }
  });

  test("a fabricated figure is rejected even when the type is right", async () => {
    const jobs = buildJobs(batch, evaluation, DEFAULT_POLICY).slice(0, 12);

    const run = await runTriage(
      db,
      stubAgent((ref) => ({
        type: jobs.find((j) => j.exceptionRef === ref)?.exception.type ?? "PRICE_VARIANCE",
        confidence: 0.99,
        rationale: "Cites a number nobody supplied.",
        citedFigures: [123_456_789],
      })),
      jobs,
      { applyPolicy: DEFAULT_APPLY_POLICY, now: AS_OF, dryRun: true, concurrency: 4 },
    );

    expect(run.outcomes.every((o) => o.verdict?.result === "REJECT")).toBe(true);
    expect(run.outcomes.every((o) => o.resolution === "HUMAN")).toBe(true);
  });

  test("an agent that throws routes to a human, never to a clear", async () => {
    const jobs = buildJobs(batch, evaluation, DEFAULT_POLICY).slice(0, 4);

    const run = await runTriage(
      db,
      { name: "broken", propose: () => Promise.reject(new Error("upstream is down")) },
      jobs,
      { applyPolicy: DEFAULT_APPLY_POLICY, now: AS_OF, dryRun: true, concurrency: 2 },
    );

    expect(run.outcomes.every((o) => o.resolution === "HUMAN")).toBe(true);
    expect(run.outcomes.every((o) => o.error === "upstream is down")).toBe(true);
  });

  test("results keep input order regardless of concurrency", async () => {
    const jobs = buildJobs(batch, evaluation, DEFAULT_POLICY).slice(0, 20);
    const run = await runTriage(db, echoRules(jobs), jobs, {
      applyPolicy: DEFAULT_APPLY_POLICY,
      now: AS_OF,
      dryRun: true,
      concurrency: 6,
    });
    expect(run.outcomes.map((o) => o.exceptionRef)).toEqual(jobs.map((j) => j.exceptionRef));
  });
});

describe("applying posts through the ledger", () => {
  test("an applied resolution balances and leaves the books at zero", async () => {
    const jobs = buildJobs(batch, evaluation, DEFAULT_POLICY);
    const before = await trialBalance(db);
    expect(before.differencePaise).toBe(0);

    const run = await runTriage(db, echoRules(jobs), jobs, {
      applyPolicy: DEFAULT_APPLY_POLICY,
      now: AS_OF,
      concurrency: 8,
    });

    const applied = run.outcomes.filter((o) => o.resolution === "AUTO");
    expect(applied.length).toBeGreaterThan(0);

    const after = await trialBalance(db);
    expect(after.differencePaise).toBe(0);
  });

  test("every applied entry is attributed to the AI, not to the system", async () => {
    const entries = await db.journalEntry.findMany({ where: { source: "TRIAGE_APPLY" } });
    expect(entries.length).toBeGreaterThan(0);

    for (const entry of entries) {
      const audit = await db.auditEvent.findFirstOrThrow({ where: { entityId: entry.id } });
      expect.soft(audit.actor).toBe("AI_PROPOSED");
      expect.soft(audit.reason.length).toBeGreaterThan(0);
    }
  });

  test("re-running triage posts nothing new — the apply key is deterministic", async () => {
    const jobs = buildJobs(batch, evaluation, DEFAULT_POLICY);
    const before = await db.journalEntry.count();

    await runTriage(db, echoRules(jobs), jobs, {
      applyPolicy: DEFAULT_APPLY_POLICY,
      now: AS_OF,
      concurrency: 8,
    });

    expect(await db.journalEntry.count()).toBe(before);
  });

  test("the write-off lands in 5200, and clearing moves in 2100", async () => {
    const lines = await db.journalLine.findMany({
      where: { entry: { is: { source: "TRIAGE_APPLY" } } },
    });
    const accounts = new Set(lines.map((line) => line.accountCode));
    expect(accounts).toEqual(new Set(["2100", "5200"]));
  });
});
