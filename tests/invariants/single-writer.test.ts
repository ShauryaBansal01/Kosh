/**
 * ARCHITECTURE P1 — "No subsystem posts journals directly. There is no bypass,
 * including for jobs."
 *
 * A convention that says so is worth nothing on day 9, when a job needs one
 * quick correcting entry and post() is inconvenient. This is the test that makes
 * it structural: any write to JournalEntry or JournalLine from outside
 * /src/ledger fails the build.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test } from "vitest";

const SRC = join(import.meta.dirname, "../../src");
const LEDGER = join(SRC, "ledger");

/** Generated Prisma output is machine-written and defines the client itself. */
const EXEMPT = [join(SRC, "generated")];

const WRITE_CALL =
  /\b(?:tx|db|client|prisma)\s*\.\s*journal(?:Entry|Line)\s*\.\s*(create|createMany|update|updateMany|upsert|delete|deleteMany)\b/;

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (EXEMPT.some((e) => full.startsWith(e))) continue;
    if (entry.isDirectory()) {
      yield* walk(full);
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      yield full;
    }
  }
}

const outsideLedger = [...walk(SRC)].filter((f) => !f.startsWith(LEDGER));

describe("ledger.post is the only writer", () => {
  test("there is source outside /src/ledger to check", () => {
    expect(outsideLedger.length).toBeGreaterThan(0);
  });

  test("no module outside /src/ledger writes a journal", () => {
    const offenders = outsideLedger
      .filter((file) => WRITE_CALL.test(readFileSync(file, "utf8")))
      .map((file) => relative(SRC, file));

    expect(offenders).toEqual([]);
  });

  test("the guard would catch a real bypass", () => {
    // Proves the pattern matches what it claims to, so an empty offender list
    // means "nobody bypasses" rather than "the regex never matched anything".
    expect(WRITE_CALL.test("await tx.journalEntry.create({ data })")).toBe(true);
    expect(WRITE_CALL.test("db.journalLine.createMany({ data })")).toBe(true);
    expect(WRITE_CALL.test("await prisma.journalEntry.deleteMany()")).toBe(true);
    expect(WRITE_CALL.test("await db.journalEntry.findUnique({ where })")).toBe(false);
  });
});
