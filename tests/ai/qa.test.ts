/**
 * The Q&A pipeline, driven by stubs. No network.
 *
 * What is being tested is the boundary, not the model: that a name outside the
 * allowlist has no code path, that bad parameters are refused rather than
 * coerced, and that an answer containing an unsupported figure is suppressed
 * outright rather than shown with a caveat.
 */

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { generate } from "../../src/generator/generate";
import { persist } from "../../src/generator/persist";
import { ask, type Narrator, type Router } from "../../src/ai/qa-agent";
import { CATALOGUE, toolByName, TOOL_NAMES } from "../../src/ai/catalogue/registry";
import { evaluateBatch, loadBatch, persistEvaluation, postBatchEvents } from "../../src/services/grir/run";
import { DEFAULT_POLICY } from "../../src/services/grir/policy";
import { createPayables } from "../../src/services/scheduling/run";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { makeTestDb, type TestDb } from "../helpers/testDb";

const AS_OF = new Date("2026-09-01T00:00:00.000Z");

let harness: TestDb;
let db: PrismaClient;

beforeAll(async () => {
  harness = makeTestDb();
  db = harness.db;
  await persist(db, generate(42));
  const batch = await loadBatch(db);
  await postBatchEvents(db, batch);
  await persistEvaluation(db, evaluateBatch(batch, DEFAULT_POLICY), batch, DEFAULT_POLICY, AS_OF);
  await createPayables(db);
}, 120_000);

afterAll(async () => {
  await harness.cleanup();
});

const routerReturning = (tool: string, params: Record<string, unknown> = {}): Router => ({
  name: "stub",
  select: () => Promise.resolve({ selection: { tool, params, reasoning: "stub" } }),
});

const narratorSaying = (text: string): Narrator => ({
  narrate: () => Promise.resolve({ narration: text }),
});

/** Echoes the tool's own summary — always provenance-clean by construction. */
const honestNarrator: Narrator = {
  narrate: (_question, result) => Promise.resolve({ narration: result.summary }),
};

describe("the catalogue is an allowlist", () => {
  test("exactly the twelve functions from §9.2", () => {
    expect(CATALOGUE).toHaveLength(12);
    expect(new Set(TOOL_NAMES).size).toBe(12);
  });

  test("every tool documents what it computes", () => {
    for (const tool of CATALOGUE) {
      expect.soft(tool.description.length, tool.name).toBeGreaterThan(40);
      expect.soft(tool.params["type"], tool.name).toBe("OBJECT");
    }
  });

  test("a name outside the list has no code path", () => {
    expect(() => toolByName("dropAllTables")).toThrow(/not a catalogued query/);
    expect(() => toolByName("getTrialBalance ")).toThrow(/not a catalogued query/);
  });

  test("every tool runs and returns figures", async () => {
    for (const tool of CATALOGUE) {
      const result = await tool.run(db, tool.name === "getAccountBalance" ? { accountCode: "2100" } : {});
      expect.soft(result.summary.length, tool.name).toBeGreaterThan(0);
      expect.soft(Array.isArray(result.figures), tool.name).toBe(true);
    }
  }, 60_000);
});

describe("parameters are validated, not coerced", () => {
  test("an unknown account code is refused", async () => {
    const answer = await ask(db, routerReturning("getAccountBalance", { accountCode: "9999" }), honestNarrator, "x");
    expect(answer.suppressed).toBe(true);
    expect(answer.reason).toMatch(/not in the chart of accounts/);
  });

  test("a missing required parameter is refused", async () => {
    const answer = await ask(db, routerReturning("getAccountBalance", {}), honestNarrator, "x");
    expect(answer.suppressed).toBe(true);
    expect(answer.reason).toMatch(/accountCode must be/);
  });

  test("an out-of-range parameter is refused rather than clamped", async () => {
    const answer = await ask(db, routerReturning("getCashProjection", { days: 5000 }), honestNarrator, "x");
    expect(answer.suppressed).toBe(true);
    expect(answer.reason).toMatch(/between 1 and 365/);
  });

  test("a malformed period key is refused", async () => {
    const answer = await ask(db, routerReturning("getTrialBalance", { periodKey: "June" }), honestNarrator, "x");
    expect(answer.suppressed).toBe(true);
    expect(answer.reason).toMatch(/2026-06/);
  });

  test("an omitted optional parameter takes its default", async () => {
    const answer = await ask(db, routerReturning("getCashProjection", {}), honestNarrator, "x");
    expect(answer.suppressed).toBe(false);
    expect((answer.result?.data as { days: number }).days).toBe(30);
  });
});

describe("the provenance gate suppresses rather than caveats", () => {
  test("an answer echoing the tool result passes", async () => {
    const answer = await ask(db, routerReturning("getCashPosition"), honestNarrator, "how much cash");
    expect(answer.suppressed).toBe(false);
    expect(answer.narration).not.toBeNull();
  });

  test("an answer containing an invented figure is withheld entirely", async () => {
    const answer = await ask(
      db,
      routerReturning("getCashPosition"),
      narratorSaying("The bank balance is ₹99,99,999."),
      "how much cash",
    );

    expect(answer.suppressed).toBe(true);
    expect(answer.narration).toBeNull();
    expect(answer.provenance?.passed).toBe(false);
    expect(answer.reason).toMatch(/unsupported figures/);
  });

  test("the tool result survives suppression, so the defect is diagnosable", async () => {
    const answer = await ask(
      db,
      routerReturning("getCashPosition"),
      narratorSaying("The bank balance is ₹99,99,999."),
      "how much cash",
    );
    expect(answer.result).not.toBeNull();
    expect(answer.selection?.tool).toBe("getCashPosition");
  });

  test("a router that names a nonexistent tool is refused, not guessed at", async () => {
    const answer = await ask(db, routerReturning("getEverything"), honestNarrator, "x");
    expect(answer.suppressed).toBe(true);
    expect(answer.reason).toMatch(/not a catalogued query/);
  });
});

describe("disbursable capacity is not cash projection", () => {
  test("capacity subtracts accruals and the buffer; projection does not", async () => {
    const projection = await toolByName("getCashProjection").run(db, { days: 30 });
    const capacity = await toolByName("getDisbursableCapacity").run(db, { days: 30 });

    const projected = (projection.data as { closingPaise: number }).closingPaise;
    const headroom = capacity.data as {
      headroomPaise: number;
      accruedNotInvoicedPaise: number;
      bufferPaise: number;
    };

    // The fourth line is the product: strip accruals and you overstate capacity
    // by every liability not yet invoiced.
    expect(headroom.headroomPaise).toBe(
      projected - headroom.accruedNotInvoicedPaise - headroom.bufferPaise,
    );
    expect(headroom.headroomPaise).toBeLessThan(projected);
  }, 60_000);
});
