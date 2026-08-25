/**
 * The partial unique index is hand-written SQL, invisible to the Prisma schema.
 *
 * SQLite implements DROP COLUMN by rebuilding the table, and Prisma restores
 * only the indexes it knows about — so an unrelated column change silently
 * removed the guarantee that at most one payment attempt per payable can be
 * live. It happened once already. This test is why it will not happen quietly
 * again.
 */

import { afterAll, beforeAll, expect, test } from "vitest";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { makeTestDb, type TestDb } from "../helpers/testDb";

let harness: TestDb;
let db: PrismaClient;

beforeAll(() => {
  harness = makeTestDb();
  db = harness.db;
}, 120_000);

afterAll(async () => {
  await harness.cleanup();
});

test("the one-live-attempt-per-payable index survives every migration", async () => {
  const rows = await db.$queryRawUnsafe<{ name: string }[]>(
    `SELECT name FROM sqlite_master WHERE type='index' AND name='PaymentAttempt_one_live_per_payable'`,
  );
  expect(rows).toHaveLength(1);
});
