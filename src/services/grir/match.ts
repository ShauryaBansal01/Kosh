/**
 * Pairing invoice lines to purchase-order lines.
 *
 * This is the deterministic matcher, and it is deliberately a good one — a
 * weak baseline would flatter the AI in Phase 5 and prove nothing. It normalises
 * aggressively, scores on identity first, and uses quantities only as weak
 * corroboration.
 *
 * That last point is the design constraint that matters. Amount equality looks
 * like a powerful signal, but weighting it heavily means a line with a price
 * variance stops matching its own PO line — and an unmatched line cannot be
 * reported as a price variance. The matcher must survive the very discrepancies
 * it exists to surface, so identity carries the weight.
 */

import type { MatchingMode } from "./policy";

export type MatchablePoLine = {
  readonly id: string;
  readonly sku: string;
  readonly description: string;
  readonly qty: number;
  readonly ratePaise: number;
};

export type MatchableInvoiceLine = {
  readonly id: string;
  readonly sku: string;
  readonly description: string;
  readonly qty: number;
  readonly ratePaise: number;
};

export type MatchResult = {
  /** invoiceLineId → poLineId */
  readonly pairs: ReadonlyMap<string, string>;
  readonly unmatchedInvoiceLineIds: readonly string[];
  readonly unmatchedPoLineIds: readonly string[];
  readonly scores: ReadonlyMap<string, number>;
};

const SCORE_THRESHOLD = 30;

const SKU_EQUAL = 55;
const DESCRIPTION_WEIGHT = 30;
const QTY_EXACT = 8;
const QTY_CLOSE = 4;
const RATE_CLOSE = 7;

/** Units, packaging words and bare numbers carry no identity. */
const NOISE = new Set([
  "kg", "kgs", "g", "gm", "gms", "ltr", "ltrs", "l", "litre", "litres", "ml",
  "pc", "pcs", "no", "nos", "unit", "units", "pack", "packet", "box", "bag",
  "bags", "sack", "crate", "tin", "roll", "bundle", "bdl", "bora", "jute",
  "grade", "grd", "gr", "var", "the", "and", "of", "x",
]);

/** Plural and abbreviation folding, enough to see through vendor shorthand. */
function stem(token: string): string {
  if (token.length > 4 && token.endsWith("es")) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith("s")) return token.slice(0, -1);
  return token;
}

export function tokenise(description: string): Set<string> {
  const tokens = description
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, " ")
    .split(" ")
    .map((token) => token.replaceAll(/\d+/g, ""))
    .map(stem)
    .filter((token) => token.length > 1 && !NOISE.has(token));

  return new Set(tokens);
}

/**
 * Overlap coefficient rather than Jaccard. One side routinely carries packaging
 * detail the other omits — "Tomatoes – A grade" against "Tomato Hybrid Grd-A
 * 10kg crate" — and Jaccard punishes that extra detail as if it were a
 * disagreement, when it is only verbosity.
 */
export function descriptionSimilarity(a: string, b: string): number {
  const left = tokenise(a);
  const right = tokenise(b);
  if (left.size === 0 || right.size === 0) return 0;

  let shared = 0;
  for (const token of left) if (right.has(token)) shared++;

  return shared / Math.min(left.size, right.size);
}

function scorePair(poLine: MatchablePoLine, invoiceLine: MatchableInvoiceLine): number {
  let score = 0;

  if (poLine.sku === invoiceLine.sku) score += SKU_EQUAL;

  score += descriptionSimilarity(poLine.description, invoiceLine.description) * DESCRIPTION_WEIGHT;

  if (poLine.qty === invoiceLine.qty) {
    score += QTY_EXACT;
  } else if (Math.abs(poLine.qty - invoiceLine.qty) <= poLine.qty * 0.15) {
    score += QTY_CLOSE;
  }

  if (
    poLine.ratePaise !== 0 &&
    Math.abs(poLine.ratePaise - invoiceLine.ratePaise) <= poLine.ratePaise * 0.02
  ) {
    score += RATE_CLOSE;
  }

  return score;
}

export function matchLines(
  poLines: readonly MatchablePoLine[],
  invoiceLines: readonly MatchableInvoiceLine[],
  mode: MatchingMode,
): MatchResult {
  const pairs = new Map<string, string>();
  const scores = new Map<string, number>();

  if (mode === "ACCEPT_ALL") {
    // Pairs positionally and asks no questions — the "just pay it" baseline.
    invoiceLines.forEach((invoiceLine, index) => {
      const poLine = poLines[index];
      if (poLine !== undefined) {
        pairs.set(invoiceLine.id, poLine.id);
        scores.set(invoiceLine.id, 100);
      }
    });
  } else if (mode === "EXACT_SKU") {
    const takenPoLines = new Set<string>();
    for (const invoiceLine of invoiceLines) {
      const poLine = poLines.find(
        (candidate) => candidate.sku === invoiceLine.sku && !takenPoLines.has(candidate.id),
      );
      if (poLine !== undefined) {
        pairs.set(invoiceLine.id, poLine.id);
        takenPoLines.add(poLine.id);
        scores.set(invoiceLine.id, SKU_EQUAL);
      }
    }
  } else {
    const candidates = poLines
      .flatMap((poLine) =>
        invoiceLines.map((invoiceLine) => ({
          poLineId: poLine.id,
          invoiceLineId: invoiceLine.id,
          score: scorePair(poLine, invoiceLine),
        })),
      )
      .filter((candidate) => candidate.score >= SCORE_THRESHOLD)
      // Deterministic: score first, then ids, so no two runs disagree.
      .sort(
        (a, b) =>
          b.score - a.score ||
          a.poLineId.localeCompare(b.poLineId) ||
          a.invoiceLineId.localeCompare(b.invoiceLineId),
      );

    const takenPoLines = new Set<string>();
    for (const candidate of candidates) {
      if (pairs.has(candidate.invoiceLineId) || takenPoLines.has(candidate.poLineId)) continue;
      pairs.set(candidate.invoiceLineId, candidate.poLineId);
      takenPoLines.add(candidate.poLineId);
      scores.set(candidate.invoiceLineId, candidate.score);
    }
  }

  const matchedPoLines = new Set(pairs.values());

  return {
    pairs,
    scores,
    unmatchedInvoiceLineIds: invoiceLines
      .filter((line) => !pairs.has(line.id))
      .map((line) => line.id),
    unmatchedPoLineIds: poLines.filter((line) => !matchedPoLines.has(line.id)).map((l) => l.id),
  };
}
