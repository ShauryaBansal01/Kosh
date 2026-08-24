/**
 * DECISIONS D5 / ARCHITECTURE §6 — GroundTruth is test and metrics only.
 *
 * Without this wall, something in triage eventually reads a planted label to
 * decide what an exception is, and the clearance rate becomes circular: the
 * system scores well because it was told the answer. CONTEXT.md lists ground
 * truth among the three things that must never be cut. This is what keeps it
 * meaningful.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test } from "vitest";

const SRC = join(import.meta.dirname, "../../src");
const WALLED = [join(SRC, "services"), join(SRC, "ai")];

/** Any access to the model, its module, or a column that carries a label. */
const GROUND_TRUTH_REFERENCE = /\bgroundTruth\b|\bGroundTruth\b|\bplantedDiscrepancies\b/;

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      yield* walk(full);
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      yield full;
    }
  }
}

const walledFiles = WALLED.flatMap((dir) => [...walk(dir)]);

describe("GroundTruth never reaches the systems it is meant to score", () => {
  test("no file under /src/services or /src/ai references it", () => {
    const offenders = walledFiles
      .filter((file) => GROUND_TRUTH_REFERENCE.test(readFileSync(file, "utf8")))
      .map((file) => relative(SRC, file));

    expect(offenders).toEqual([]);
  });

  test("the guard would catch a real read", () => {
    // So an empty offender list means "nobody reads it", not "the regex is wrong".
    expect(GROUND_TRUTH_REFERENCE.test("await db.groundTruth.findMany()")).toBe(true);
    expect(GROUND_TRUTH_REFERENCE.test('import type { GroundTruth } from "../generated"')).toBe(
      true,
    );
    expect(GROUND_TRUTH_REFERENCE.test("JSON.parse(row.plantedDiscrepancies)")).toBe(true);
    expect(GROUND_TRUTH_REFERENCE.test("await db.exceptionRecord.findMany()")).toBe(false);
  });

  test("the generator, which legitimately writes labels, is outside the wall", () => {
    // Guards the wall's own scope: /src/generator must not be swept in, and the
    // walled directories must actually be the ones triage will live in.
    expect(WALLED.some((dir) => dir.endsWith("generator"))).toBe(false);
    expect(WALLED.map((dir) => relative(SRC, dir)).sort()).toEqual(["ai", "services"]);
  });
});
