/**
 * Gate 1 — a grep proves no I/O imports under /src/domain.
 *
 * ARCHITECTURE §3: "L0 imports nothing." This boundary is what makes the
 * financial logic property-testable at all. Enforced structurally rather than
 * by convention, because the first time someone reaches for `new Date()` inside
 * a deadline calculation the test will not be watching.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const DOMAIN_DIR = join(import.meta.dirname, "../../src/domain");

const FORBIDDEN: readonly { pattern: RegExp; why: string }[] = [
  { pattern: /\bfrom\s+["']@prisma\//, why: "imports Prisma" },
  { pattern: /\bfrom\s+["'][^"']*generated\/prisma/, why: "imports the generated Prisma client" },
  { pattern: /\bfrom\s+["']node:/, why: "imports a Node built-in" },
  { pattern: /\bfrom\s+["']\.\.\//, why: "imports from outside /src/domain" },
  { pattern: /\brequire\s*\(/, why: "uses require()" },
  { pattern: /\bfetch\s*\(/, why: "calls fetch()" },
  { pattern: /\bnew\s+Date\s*\(\s*\)/, why: "reads the clock — the clock must be injected" },
  { pattern: /\bDate\.now\s*\(/, why: "reads the clock — the clock must be injected" },
  { pattern: /\bprocess\.env\b/, why: "reads the environment" },
  { pattern: /\bMath\.random\s*\(/, why: "is non-deterministic" },
];

const sourceFiles = readdirSync(DOMAIN_DIR)
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
  .sort();

describe("L0 is pure", () => {
  test("the domain layer has source files to check", () => {
    // Guards against the suite passing because it found nothing.
    expect(sourceFiles.length).toBeGreaterThanOrEqual(7);
  });

  test.each(sourceFiles)("%s performs no I/O and reads no clock", (file) => {
    const source = readFileSync(join(DOMAIN_DIR, file), "utf8");

    const violations = FORBIDDEN.filter(({ pattern }) =>
      source
        .split("\n")
        .filter((line) => !line.trimStart().startsWith("*") && !line.trimStart().startsWith("//"))
        .some((line) => pattern.test(line)),
    ).map(({ why }) => why);

    expect(violations).toEqual([]);
  });
});
