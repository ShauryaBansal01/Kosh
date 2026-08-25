/**
 * Gate 2 — the five scenarios from PHASES.md, plus the guards that stop each of
 * them passing for the wrong reason.
 */

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { paise } from "../../src/domain/money";
import { post, type JournalProposal } from "../../src/ledger/post";
import { trialBalance } from "../../src/ledger/trialBalance";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { makeTestDb, type TestDb } from "../helpers/testDb";

let harness: TestDb;
let db: PrismaClient;

beforeAll(() => {
  // makeTestDb shells out to `prisma migrate deploy` the first time a worker
  // needs a template. Under a full parallel run that is well past vitest's
  // 10s hook default.
  harness = makeTestDb();
  db = harness.db;
}, 120_000);

afterAll(async () => {
  await harness.cleanup();
});

const utc = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

function grnAccrual(overrides: Partial<JournalProposal> = {}): JournalProposal {
  return {
    entryDate: utc("2026-08-15"),
    source: "GRN_ACCEPTED",
    accrualClass: "EVENT",
    idempotencyKey: `grn:${Math.random()}`,
    memo: "Goods received",
    lines: [
      { accountCode: "1100", debitPaise: paise(50_000), creditPaise: paise(0) },
      { accountCode: "2100", debitPaise: paise(0), creditPaise: paise(50_000) },
    ],
    ...overrides,
  };
}

describe("Gate 2 · 100 mixed entries leave the trial balance at zero", () => {
  test("posts a mixed batch and balances", async () => {
    const classes = ["EVENT", "SYSTEMATIC", "ESTIMATE"] as const;

    for (let i = 0; i < 100; i++) {
      const accrualClass = classes[i % 3]!;
      const amount = paise(1_000 + i * 137);
      await post(db, {
        entryDate: utc("2026-08-15"),
        source: accrualClass === "ESTIMATE" ? "ACCRUAL_MONTHLY" : "GRN_ACCEPTED",
        accrualClass,
        idempotencyKey: `batch:${i}`,
        memo: `Batch entry ${i}`,
        lines: [
          { accountCode: "5000", debitPaise: amount, creditPaise: paise(0) },
          { accountCode: "2100", debitPaise: paise(0), creditPaise: amount },
        ],
      });
    }

    const tb = await trialBalance(db);
    expect(tb.differencePaise).toBe(0);
    expect(tb.isBalanced).toBe(true);
    expect(tb.totalDebitsPaise).toBeGreaterThan(0);
  });

  test("the batch balanced because reversals were written, not because they were skipped", async () => {
    // Without this the trial balance would read zero even if step 5 never ran.
    const estimates = await db.journalEntry.count({
      where: { accrualClass: "ESTIMATE", reversalOfId: null, idempotencyKey: { startsWith: "batch:" } },
    });
    const reversals = await db.journalEntry.count({
      where: { source: "REVERSAL", idempotencyKey: { startsWith: "batch:" } },
    });

    expect(estimates).toBe(33); // i % 3 === 2, for i in 0..99
    expect(reversals).toBe(estimates);
  });
});

describe("Gate 2 · idempotency", () => {
  test("re-posting an identical key is a no-op and returns the prior entry", async () => {
    const proposal = grnAccrual({ idempotencyKey: "idem:once" });

    const first = await post(db, proposal);
    const countAfterFirst = await db.journalEntry.count();

    const second = await post(db, proposal);
    const countAfterSecond = await db.journalEntry.count();

    expect(second.id).toBe(first.id);
    expect(countAfterSecond).toBe(countAfterFirst);
  });

  test("a no-op writes no second audit event", async () => {
    const audits = await db.auditEvent.count({ where: { entityId: (await db.journalEntry.findUniqueOrThrow({ where: { idempotencyKey: "idem:once" } })).id } });
    expect(audits).toBe(1);
  });

  test("a re-posted ESTIMATE does not spawn a second reversal", async () => {
    const proposal = grnAccrual({
      idempotencyKey: "idem:estimate",
      accrualClass: "ESTIMATE",
      source: "ACCRUAL_MONTHLY",
    });

    await post(db, proposal);
    await post(db, proposal);

    const reversals = await db.journalEntry.count({
      where: { idempotencyKey: "idem:estimate::reversal" },
    });
    expect(reversals).toBe(1);
  });
});

describe("Gate 2 · locked periods route forward and are flagged", () => {
  test("an entry dated into a locked period books into the next open one", async () => {
    await db.period.upsert({
      where: { periodKey: "2026-03" },
      create: { periodKey: "2026-03", status: "LOCKED", closedAt: utc("2026-04-01") },
      update: { status: "LOCKED" },
    });

    const entry = await post(
      db,
      grnAccrual({ entryDate: utc("2026-03-20"), idempotencyKey: "locked:march" }),
    );

    expect(entry.periodKey).toBe("2026-04");
    expect(entry.lateDiscovered).toBe(true);
  });

  test("the entry date still records when it actually happened", async () => {
    const entry = await db.journalEntry.findUniqueOrThrow({
      where: { idempotencyKey: "locked:march" },
    });
    expect(entry.entryDate).toEqual(utc("2026-03-20"));
  });

  test("it walks past consecutive locked periods", async () => {
    for (const periodKey of ["2025-01", "2025-02", "2025-03"]) {
      await db.period.upsert({
        where: { periodKey },
        create: { periodKey, status: "LOCKED" },
        update: { status: "LOCKED" },
      });
    }

    const entry = await post(
      db,
      grnAccrual({ entryDate: utc("2025-01-10"), idempotencyKey: "locked:run" }),
    );
    expect(entry.periodKey).toBe("2025-04");
  });

  test("an open period is not flagged as late", async () => {
    const entry = await post(
      db,
      grnAccrual({ entryDate: utc("2026-07-10"), idempotencyKey: "open:july" }),
    );
    expect(entry.periodKey).toBe("2026-07");
    expect(entry.lateDiscovered).toBe(false);
  });
});

describe("Gate 2 · only ESTIMATE reverses", () => {
  test("an ESTIMATE has its reversal immediately, dated period-end + 1", async () => {
    const entry = await post(
      db,
      grnAccrual({
        entryDate: utc("2026-08-31"),
        accrualClass: "ESTIMATE",
        source: "ACCRUAL_MONTHLY",
        idempotencyKey: "estimate:august",
      }),
    );

    const reversal = await db.journalEntry.findUniqueOrThrow({
      where: { reversalOfId: entry.id },
      include: { lines: { orderBy: { accountCode: "asc" } } },
    });

    expect(reversal.entryDate).toEqual(utc("2026-09-01"));
    expect(entry.reversesOnDate).toEqual(utc("2026-09-01"));
    expect(reversal.source).toBe("REVERSAL");

    // Debits and credits swapped.
    expect(reversal.lines.map((l) => [l.accountCode, l.debitPaise, l.creditPaise])).toEqual([
      ["1100", 0, 50_000],
      ["2100", 50_000, 0],
    ]);
  });

  test("an EVENT gets no reversal — it records something that happened", async () => {
    const entry = await post(
      db,
      grnAccrual({ accrualClass: "EVENT", idempotencyKey: "event:no-reversal" }),
    );

    expect(entry.reversesOnDate).toBeNull();
    expect(await db.journalEntry.count({ where: { reversalOfId: entry.id } })).toBe(0);
  });

  test("a SYSTEMATIC accrual gets no reversal either", async () => {
    const entry = await post(
      db,
      grnAccrual({ accrualClass: "SYSTEMATIC", idempotencyKey: "systematic:no-reversal" }),
    );

    expect(entry.reversesOnDate).toBeNull();
    expect(await db.journalEntry.count({ where: { reversalOfId: entry.id } })).toBe(0);
  });

  test("an ESTIMATE and its reversal net to nothing", async () => {
    const before = await trialBalance(db);
    await post(
      db,
      grnAccrual({
        accrualClass: "ESTIMATE",
        source: "ACCRUAL_MONTHLY",
        idempotencyKey: "estimate:nets-out",
      }),
    );
    const after = await trialBalance(db);

    expect(after.differencePaise).toBe(0);
    expect(after.totalDebitsPaise - before.totalDebitsPaise).toBe(50_000 * 2);
  });
});

describe("the write path rejects what it must", () => {
  test("an unbalanced proposal never opens a transaction", async () => {
    const countBefore = await db.journalEntry.count();

    await expect(
      post(db, {
        ...grnAccrual({ idempotencyKey: "bad:unbalanced" }),
        lines: [
          { accountCode: "1100", debitPaise: paise(50_000), creditPaise: paise(0) },
          { accountCode: "2100", debitPaise: paise(0), creditPaise: paise(49_900) },
        ],
      }),
    ).rejects.toThrow(/out by 100/);

    expect(await db.journalEntry.count()).toBe(countBefore);
  });

  test("an account outside the chart is refused", async () => {
    await expect(
      post(db, {
        ...grnAccrual({ idempotencyKey: "bad:account" }),
        lines: [
          { accountCode: "9999", debitPaise: paise(100), creditPaise: paise(0) },
          { accountCode: "2100", debitPaise: paise(0), creditPaise: paise(100) },
        ],
      }),
    ).rejects.toThrow(/not in the chart of accounts/);
  });

  test("an empty idempotency key is refused", async () => {
    await expect(post(db, grnAccrual({ idempotencyKey: "   " }))).rejects.toThrow(
      /idempotencyKey is empty/,
    );
  });
});

describe("watermarks advance with the post, not after it", () => {
  test("a supplied watermark is written in the same transaction", async () => {
    await post(
      db,
      grnAccrual({
        idempotencyKey: "watermark:first",
        watermark: {
          sourceType: "GRIR",
          cadence: "DAILY",
          accruedThrough: utc("2026-08-15"),
        },
      }),
    );

    const mark = await db.accrualWatermark.findUniqueOrThrow({
      where: { sourceType_cadence: { sourceType: "GRIR", cadence: "DAILY" } },
    });
    expect(mark.accruedThrough).toEqual(utc("2026-08-15"));
  });

  test("a later post moves it forward", async () => {
    await post(
      db,
      grnAccrual({
        idempotencyKey: "watermark:second",
        watermark: {
          sourceType: "GRIR",
          cadence: "DAILY",
          accruedThrough: utc("2026-08-16"),
        },
      }),
    );

    const mark = await db.accrualWatermark.findUniqueOrThrow({
      where: { sourceType_cadence: { sourceType: "GRIR", cadence: "DAILY" } },
    });
    expect(mark.accruedThrough).toEqual(utc("2026-08-16"));
  });

  test("a rejected post leaves the watermark where it was", async () => {
    await expect(
      post(db, {
        ...grnAccrual({
          idempotencyKey: "watermark:rejected",
          watermark: {
            sourceType: "GRIR",
            cadence: "DAILY",
            accruedThrough: utc("2026-12-31"),
          },
        }),
        lines: [
          { accountCode: "1100", debitPaise: paise(1), creditPaise: paise(0) },
          { accountCode: "2100", debitPaise: paise(0), creditPaise: paise(2) },
        ],
      }),
    ).rejects.toThrow();

    const mark = await db.accrualWatermark.findUniqueOrThrow({
      where: { sourceType_cadence: { sourceType: "GRIR", cadence: "DAILY" } },
    });
    expect(mark.accruedThrough).toEqual(utc("2026-08-16"));
  });
});

describe("audit", () => {
  test("every post writes an AuditEvent naming its actor", async () => {
    const entry = await post(
      db,
      grnAccrual({
        idempotencyKey: "audit:actor",
        actor: "AI_PROPOSED",
        reason: "Triage proposed a price variance write-off",
      }),
    );

    const audit = await db.auditEvent.findFirstOrThrow({ where: { entityId: entry.id } });
    expect(audit.actor).toBe("AI_PROPOSED");
    expect(audit.reason).toBe("Triage proposed a price variance write-off");
    expect(audit.inputHash).toHaveLength(64);
  });
});
