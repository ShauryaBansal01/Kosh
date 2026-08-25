/**
 * The contract every catalogued query obeys.
 *
 * A tool receives typed, validated parameters and returns typed data plus the
 * complete set of figures the narration is permitted to use. The model chooses
 * *which* tool and *what* parameters; it never computes, and it never sees the
 * database.
 *
 * `figures` is the same device as the evidence bundle in triage. There it
 * bounded what the model could cite; here it bounds what the model can say.
 * Both turn "the answer sounds right" into "the answer is checkable".
 */

export type ChartHint = "NONE" | "SINGLE_VALUE" | "TABLE" | "BAR" | "LINE" | "STACKED_BAR";

export type ToolResult = {
  /** Deterministic one-liner, written by code. The model rephrases; it does not add. */
  readonly summary: string;
  readonly data: unknown;
  /** Every number the narration may contain. The provenance gate enforces it. */
  readonly figures: readonly number[];
  readonly chartHint: ChartHint;
};

/**
 * Expands paise amounts into the forms a sentence might legitimately use.
 *
 * A narration says "₹6,44,544", not "64454400 paise". Both are the same fact, so
 * both are permitted — but nothing else is. Counts and percentages pass through
 * as they are.
 */
export function figuresFrom(input: {
  readonly paise?: readonly number[];
  readonly plain?: readonly number[];
}): number[] {
  const out = new Set<number>();

  for (const amount of input.paise ?? []) {
    out.add(amount);
    out.add(Math.round(amount / 100));
    out.add(Math.trunc(amount / 100));
    // Lakhs and crores, as an Indian report would quote them.
    out.add(Math.round(amount / 100_00_000));
    out.add(Math.round(amount / 100_000) / 100);
  }

  for (const value of input.plain ?? []) out.add(value);

  return [...out].filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
}

// ── Parameter guards ────────────────────────────────────────────────────────
// Parameters arrive from a language model. They are untrusted input and are
// validated exactly as any other untrusted input would be: strictly, at the
// boundary, with an error that says what was wrong.

export function requireString(params: Record<string, unknown>, name: string): string {
  const value = params[name];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${name} must be a non-empty string, got ${JSON.stringify(value)}`);
  }
  return value.trim();
}

export function optionalString(
  params: Record<string, unknown>,
  name: string,
): string | undefined {
  const value = params[name];
  if (value === undefined || value === null || value === "") return undefined;
  return requireString(params, name);
}

export function optionalInt(
  params: Record<string, unknown>,
  name: string,
  bounds: { min: number; max: number },
): number | undefined {
  const value = params[name];
  if (value === undefined || value === null) return undefined;

  const parsed = typeof value === "string" ? Number(value) : value;
  if (typeof parsed !== "number" || !Number.isInteger(parsed)) {
    throw new Error(`${name} must be a whole number, got ${JSON.stringify(value)}`);
  }
  if (parsed < bounds.min || parsed > bounds.max) {
    throw new Error(`${name} must be between ${bounds.min} and ${bounds.max}, got ${parsed}`);
  }
  return parsed;
}

const PERIOD_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;

export function optionalPeriodKey(
  params: Record<string, unknown>,
  name: string,
): string | undefined {
  const value = optionalString(params, name);
  if (value === undefined) return undefined;
  if (!PERIOD_KEY.test(value)) {
    throw new Error(`${name} must look like 2026-06, got "${value}"`);
  }
  return value;
}
