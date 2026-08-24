/**
 * ledger.post() — the only function that writes journals (ARCHITECTURE P1, §7).
 *
 * Nothing else in the system may insert a JournalEntry or JournalLine, including
 * jobs. A test greps for it. The reason is not tidiness: balance, period state
 * and idempotency are only guarantees if there is exactly one door.
 *
 * The seven steps below run in one transaction. Step 5 is the one that matters —
 * an ESTIMATE's reversal is written *now*, not by a later run, which makes
 * double-counting structurally impossible rather than dependent on a cron firing
 * (DECISIONS D3).
 */

import { createHash } from "node:crypto";
import { dayAfterPeriodEnd, nextPeriodKey, periodKeyOf, type PeriodKey } from "../domain/period";
import type { PrismaClient, JournalEntry } from "../generated/prisma/client";
import type { AccrualClass, Actor, Cadence, JournalSource } from "../generated/prisma/enums";
import { assertPostable, type ProposedLine } from "./invariants";

type Tx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

export type WatermarkAdvance = {
  readonly sourceType: string;
  readonly cadence: Cadence;
  readonly accruedThrough: Date;
};

export type JournalProposal = {
  readonly entryDate: Date;
  readonly source: JournalSource;
  readonly accrualClass: AccrualClass;
  readonly idempotencyKey: string;
  readonly memo: string;
  readonly lines: readonly ProposedLine[];
  readonly journalRef?: string;
  readonly watermark?: WatermarkAdvance;
  readonly actor?: Actor;
  readonly reason?: string;
};

/** Ten years of locked periods ahead of an entry is a misconfiguration, not a routing problem. */
const MAX_PERIOD_HOPS = 120;

type ResolvedPeriod = { periodKey: PeriodKey; lateDiscovered: boolean };

/**
 * §7 step 2. Walks forward to the first period that is open, or that does not
 * exist yet — an unopened month is open by default, otherwise the first post of
 * every new month would fail. Reads only; the row is created at insert time so a
 * duplicate post leaves nothing behind.
 */
async function resolvePeriod(tx: Tx, entryDate: Date): Promise<ResolvedPeriod> {
  let periodKey = periodKeyOf(entryDate);

  for (let hop = 0; hop < MAX_PERIOD_HOPS; hop++) {
    const period = await tx.period.findUnique({ where: { periodKey } });
    if (period === null || period.status === "OPEN") {
      return { periodKey, lateDiscovered: hop > 0 };
    }
    periodKey = nextPeriodKey(periodKey);
  }

  throw new Error(
    `ledger: no open period within ${MAX_PERIOD_HOPS} months of ${periodKeyOf(entryDate)}`,
  );
}

async function ensurePeriod(tx: Tx, periodKey: PeriodKey): Promise<void> {
  await tx.period.upsert({
    where: { periodKey },
    create: { periodKey, status: "OPEN" },
    update: {},
  });
}

/** Never moves a mark backwards: a late-discovered entry must not rewind it. */
async function advanceWatermark(tx: Tx, advance: WatermarkAdvance): Promise<void> {
  const { sourceType, cadence, accruedThrough } = advance;
  const existing = await tx.accrualWatermark.findUnique({
    where: { sourceType_cadence: { sourceType, cadence } },
  });

  if (existing !== null && existing.accruedThrough.getTime() >= accruedThrough.getTime()) {
    return;
  }

  await tx.accrualWatermark.upsert({
    where: { sourceType_cadence: { sourceType, cadence } },
    create: { sourceType, cadence, accruedThrough },
    update: { accruedThrough },
  });
}

function hashProposal(proposal: JournalProposal): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        entryDate: proposal.entryDate.toISOString(),
        source: proposal.source,
        accrualClass: proposal.accrualClass,
        idempotencyKey: proposal.idempotencyKey,
        lines: proposal.lines.map((l) => [
          l.accountCode,
          l.debitPaise,
          l.creditPaise,
          l.vendorId ?? null,
          l.poLineId ?? null,
        ]),
      }),
    )
    .digest("hex");
}

export async function post(
  client: PrismaClient,
  proposal: JournalProposal,
): Promise<JournalEntry> {
  // 1. Σ debits = Σ credits, every account known, idempotency key present.
  //    Outside the transaction: a malformed proposal should not open one.
  assertPostable(proposal);

  return client.$transaction(async (tx) => {
    // 2. Resolve the target period, routing forward past any lock.
    const { periodKey, lateDiscovered } = await resolvePeriod(tx, proposal.entryDate);

    // 3. Already posted? Return the prior entry untouched.
    //
    // The watermark still advances. A no-op means the entry exists, so the work
    // this mark describes is genuinely done — leaving the mark behind would make
    // the next run re-derive the same window forever, and only the key check
    // would save it.
    const existing = await tx.journalEntry.findUnique({
      where: { idempotencyKey: proposal.idempotencyKey },
    });
    if (existing !== null) {
      if (proposal.watermark !== undefined) {
        await advanceWatermark(tx, proposal.watermark);
      }
      return existing;
    }

    await ensurePeriod(tx, periodKey);

    // 5 (decided here, written below). Only an ESTIMATE reverses — an EVENT
    // records something that happened, and erasing it would be a lie.
    const reversesOnDate =
      proposal.accrualClass === "ESTIMATE" ? dayAfterPeriodEnd(periodKey) : null;

    // 4. Insert the journal and its lines, immutable from here.
    const entry = await tx.journalEntry.create({
      data: {
        entryDate: proposal.entryDate,
        periodKey,
        source: proposal.source,
        accrualClass: proposal.accrualClass,
        idempotencyKey: proposal.idempotencyKey,
        journalRef: proposal.journalRef ?? null,
        reversesOnDate,
        lateDiscovered,
        memo: proposal.memo,
        lines: {
          create: proposal.lines.map((line) => ({
            accountCode: line.accountCode,
            debitPaise: line.debitPaise,
            creditPaise: line.creditPaise,
            vendorId: line.vendorId ?? null,
            poLineId: line.poLineId ?? null,
          })),
        },
      },
    });

    // 5. The reversal, in this same transaction. Written directly rather than
    //    through post() — that is what makes infinite recursion impossible
    //    instead of merely guarded against.
    if (reversesOnDate !== null) {
      const reversalPeriod = await resolvePeriod(tx, reversesOnDate);
      await ensurePeriod(tx, reversalPeriod.periodKey);

      await tx.journalEntry.create({
        data: {
          entryDate: reversesOnDate,
          periodKey: reversalPeriod.periodKey,
          source: "REVERSAL",
          accrualClass: proposal.accrualClass,
          idempotencyKey: `${proposal.idempotencyKey}::reversal`,
          reversalOfId: entry.id,
          lateDiscovered: reversalPeriod.lateDiscovered,
          memo: `Reversal of: ${proposal.memo}`,
          lines: {
            create: proposal.lines.map((line) => ({
              accountCode: line.accountCode,
              debitPaise: line.creditPaise,
              creditPaise: line.debitPaise,
              vendorId: line.vendorId ?? null,
              poLineId: line.poLineId ?? null,
            })),
          },
        },
      });
    }

    // 6. Advance the watermark in the same transaction as the post it describes.
    //    Separately, a crash between the two replays the accrual forever.
    if (proposal.watermark !== undefined) {
      await advanceWatermark(tx, proposal.watermark);
    }

    // 7. Audit.
    await tx.auditEvent.create({
      data: {
        entityType: "JournalEntry",
        entityId: entry.id,
        action: "POSTED",
        actor: proposal.actor ?? "SYSTEM",
        reason: proposal.reason ?? proposal.memo,
        inputHash: hashProposal(proposal),
        payload: JSON.stringify({
          periodKey,
          lateDiscovered,
          reversesOnDate: reversesOnDate?.toISOString() ?? null,
          lineCount: proposal.lines.length,
        }),
      },
    });

    return entry;
  });
}
