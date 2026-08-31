import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

/**
 * The system flow exists twice: as an editable `.mermaid` source, and as a fenced
 * block inside ARCHITECTURE.md so GitHub renders it without a second click.
 *
 * Two copies of a diagram is two diagrams the moment someone edits one, and the
 * failure is silent — the source gets updated, the rendered copy a reviewer
 * actually sees goes stale, and nothing complains. That is the same defect as a
 * report quoting a figure it cannot regenerate (D65), in a different medium.
 *
 * So the copies are compared. If this fails, paste the `.mermaid` file into the
 * fence in ARCHITECTURE.md — the source file is the one to edit.
 */

const ROOT = join(import.meta.dirname, "..", "..");

/**
 * Git converts line endings on checkout in this repo, so the two copies can
 * differ by CRLF alone on one machine and not another. Comparing normalised
 * means the guard catches real edits rather than the checkout.
 */
const normalise = (text: string) => text.replace(/\r\n/g, "\n").trimEnd();
const SOURCE = join(ROOT, "docs", "kosh_system_flow.mermaid");
const ARCHITECTURE = join(ROOT, "docs", "ARCHITECTURE.md");

function fencedDiagram(markdown: string): string | null {
  const match = /```mermaid\n([\s\S]*?)\n```/.exec(markdown);
  return match?.[1] ?? null;
}

/**
 * The diagram without its `%%` comments. The header comment names the features
 * that were deleted, deliberately, as the record of what went and why — and a
 * guard that trips on its own documentation teaches people to weaken the guard.
 */
function nodeText(diagram: string): string {
  return diagram
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("%%"))
    .join("\n");
}

describe("the system flow diagram", () => {
  const source = normalise(readFileSync(SOURCE, "utf8"));
  const architecture = readFileSync(ARCHITECTURE, "utf8");
  const embedded = fencedDiagram(architecture);

  test("ARCHITECTURE.md carries a mermaid block", () => {
    expect(embedded).not.toBeNull();
  });

  test("the embedded copy is identical to the source", () => {
    expect(embedded === null ? null : normalise(embedded)).toBe(source);
  });

  test("the embed names the source, so the next editor knows which to change", () => {
    expect(architecture).toContain("kosh_system_flow.mermaid");
  });

  test("the diagram is structurally balanced", () => {
    // Not a parser, but it catches the edit that silently breaks rendering: an
    // unclosed subgraph turns the whole block into an error box on GitHub.
    const lines = source.split("\n").filter((line) => !line.trimStart().startsWith("%%"));
    const opens = lines.filter((line) => /^\s*subgraph\b/.test(line)).length;
    const closes = lines.filter((line) => /^\s*end\s*$/.test(line)).length;
    expect(opens).toBe(closes);
  });

  test("no node label contains a bracket, which breaks the parser", () => {
    for (const label of source.matchAll(/"([^"]*)"/g)) {
      expect(label[1], `label: ${label[1]}`).not.toMatch(/[[\]{}]/);
    }
  });

  test("the diagram does not describe features that were removed", () => {
    // Each of these was drawn once and never built. Checked against the nodes
    // only: the file's header comment names them deliberately, as the record of
    // what was deleted and why, and a guard that trips on its own documentation
    // teaches people to weaken the guard.
    for (const ghost of ["WEEKLY", "RBI", "rebate receivable", "hourly"]) {
      expect(nodeText(source), `"${ghost}" is back in the diagram`).not.toContain(ghost);
    }
  });

  test("the guard would catch a real regression", () => {
    // The ghost check is only worth having if it fires on the node it targets,
    // rather than only ever passing because the file happens to be clean.
    const regressed = [
      "%% a comment mentioning WEEKLY is fine",
      'AC0 -->|"WEEKLY Mon"| AC2["rebate receivable"]',
    ].join("\n");

    expect(nodeText(regressed)).toContain("WEEKLY");
    expect(nodeText("%% only a comment mentioning WEEKLY")).not.toContain("WEEKLY");
  });
});
