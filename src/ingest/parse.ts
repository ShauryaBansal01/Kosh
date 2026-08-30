/**
 * Turning CSV strings into the types the ledger will accept.
 *
 * Every parser here returns `null` on failure and appends to a problem list
 * instead of throwing. An import should report all thirty things wrong with a
 * file in one pass, not make the operator rediscover them one run at a time.
 *
 * The important one is `rupeesToPaise`. Money enters this system exactly once,
 * here, and the obvious implementation is wrong:
 *
 *     Math.round(parseFloat("1234.55") * 100)     // 123455 — fine
 *     Math.round(parseFloat("8.115") * 100)       // 811, not 812
 *
 * Binary floating point cannot hold most decimal fractions, so the multiply is
 * already wrong before the rounding gets a chance. This project's whole premise
 * is that money is integer paise; letting a float decide the last digit at the
 * one boundary where money is created would undo that everywhere downstream.
 * So the conversion is string arithmetic: split on the point, pad to two
 * places, concatenate. No float is constructed at any stage.
 */

import { MAX_PAISE, MIN_PAISE } from "../domain/money";

export type Problem = {
  readonly file: string;
  readonly line: number;
  readonly message: string;
};

export type Sink = {
  readonly file: string;
  readonly line: number;
  readonly problems: Problem[];
};

function fail(sink: Sink, message: string): null {
  sink.problems.push({ file: sink.file, line: sink.line, message });
  return null;
}

export function text(sink: Sink, column: string, value: string): string | null {
  if (value.length === 0) return fail(sink, `${column} is blank`);
  return value;
}

export function integer(sink: Sink, column: string, value: string): number | null {
  if (value.length === 0) return fail(sink, `${column} is blank`);
  if (!/^-?\d+$/.test(value)) return fail(sink, `${column} "${value}" is not a whole number`);
  return Number(value);
}

export function count(sink: Sink, column: string, value: string): number | null {
  const parsed = integer(sink, column, value);
  if (parsed === null) return null;
  if (parsed < 0) return fail(sink, `${column} is ${parsed}; a quantity cannot be negative`);
  return parsed;
}

export function boolean(sink: Sink, column: string, value: string): boolean | null {
  const normalised = value.toLowerCase();
  if (["true", "yes", "y", "1"].includes(normalised)) return true;
  if (["false", "no", "n", "0"].includes(normalised)) return false;
  return fail(sink, `${column} "${value}" is not a yes/no value`);
}

export function oneOf<T extends string>(
  sink: Sink,
  column: string,
  value: string,
  allowed: readonly T[],
): T | null {
  const normalised = value.toUpperCase();
  if ((allowed as readonly string[]).includes(normalised)) return normalised as T;
  return fail(sink, `${column} "${value}" is not one of ${allowed.join(", ")}`);
}

/** ISO `YYYY-MM-DD`, kept as a string because that is what Dataset rows carry. */
export function isoDate(sink: Sink, column: string, value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return fail(sink, `${column} "${value}" is not a date in YYYY-MM-DD form`);
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return fail(sink, `${column} "${value}" is not a real date`);
  // Date.parse accepts 2026-02-31 and silently rolls it into March.
  if (parsed.toISOString().slice(0, 10) !== value) {
    return fail(sink, `${column} "${value}" is not a real date`);
  }
  return value;
}

/**
 * Rupees as written in a spreadsheet — "1,23,456.78", "₹450", "-12.05" — into
 * integer paise, without constructing a float. See the note at the top.
 */
export function rupeesToPaise(sink: Sink, column: string, value: string): number | null {
  const cleaned = value.replace(/[₹,\s]/g, "");
  if (cleaned.length === 0) return fail(sink, `${column} is blank`);

  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (match === null) {
    return fail(
      sink,
      `${column} "${value}" is not an amount in rupees with at most two decimal places`,
    );
  }

  const [, sign, whole, fraction = ""] = match;
  const paise = Number(`${sign}${whole}${fraction.padEnd(2, "0")}`);

  if (paise > MAX_PAISE || paise < MIN_PAISE) {
    return fail(
      sink,
      `${column} "${value}" is outside what a money column holds ` +
        `(±₹${(MAX_PAISE / 100).toLocaleString("en-IN")})`,
    );
  }
  return paise;
}

/**
 * A GST rate in basis points — 1800 for 18%. Percentages are integer bps
 * everywhere in this project for the same reason money is integer paise: 18.5%
 * as a float is not 18.5%. Capped at 100%, which no tax rate exceeds and which
 * catches the operator who typed 18 meaning eighteen percent.
 */
export function basisPoints(sink: Sink, column: string, value: string): number | null {
  const parsed = integer(sink, column, value);
  if (parsed === null) return null;
  if (parsed < 0) return fail(sink, `${column} is ${parsed}; a rate cannot be negative`);
  if (parsed > 10_000) {
    return fail(sink, `${column} is ${parsed} basis points, over 100% — 1800 means 18%`);
  }
  return parsed;
}
