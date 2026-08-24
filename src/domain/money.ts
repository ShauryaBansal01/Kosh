/**
 * Integer paise arithmetic. No floats reach a stored value.
 *
 * Two types deliberately, not one:
 *   Paise  — a single storable value. Bounded by Int32 because that is what the
 *            column holds (DECISIONS D11). Produced only by `paise()`.
 *   number — an intermediate or aggregate. A trial balance across a batch may
 *            legitimately exceed Int32; it is computed and reported, never stored.
 *
 * Calling `paise()` is the act of saying "this is going in a column".
 */

declare const paiseBrand: unique symbol;
export type Paise = number & { readonly [paiseBrand]: true };

export const MAX_PAISE = 2_147_483_647;
export const MIN_PAISE = -2_147_483_648;

export const BPS_SCALE = 10_000;

export function paise(n: number): Paise {
  if (!Number.isInteger(n)) {
    throw new Error(`paise: ${n} is not an integer — money never carries a fraction`);
  }
  if (n > MAX_PAISE || n < MIN_PAISE) {
    throw new Error(`paise: ${n} is outside the Int32 column bound [${MIN_PAISE}, ${MAX_PAISE}]`);
  }
  return n as Paise;
}

/** Aggregate. Returns a plain number: a sum may exceed what one column can hold. */
export function sumPaise(values: readonly number[]): number {
  const total = values.reduce((a, b) => a + b, 0);
  if (!Number.isSafeInteger(total)) {
    throw new Error(`sumPaise: total ${total} exceeded safe integer range`);
  }
  return total;
}

/**
 * Split `total` across `weights` so the parts provably re-sum to `total`.
 * Largest-remainder: floor every share, then hand the leftover paise to the
 * shares with the largest discarded remainders, ties going to the earlier line.
 */
export function allocate(total: Paise, weights: readonly number[]): Paise[] {
  if (weights.length === 0) {
    throw new Error("allocate: no weights given");
  }
  if (weights.some((w) => !Number.isInteger(w) || w < 0)) {
    throw new Error("allocate: weights must be non-negative integers");
  }

  const totalWeight = weights.reduce((a, b) => a + b, 0);
  if (totalWeight === 0) {
    throw new Error("allocate: weights sum to zero — nothing to allocate against");
  }

  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);

  if (!Number.isSafeInteger(abs * totalWeight)) {
    throw new Error("allocate: amount × weight exceeds exact integer arithmetic");
  }

  const floors = weights.map((w) => Math.floor((abs * w) / totalWeight));
  const leftover = abs - floors.reduce((a, b) => a + b, 0);

  const bump = new Set(
    weights
      .map((w, i) => ({ i, remainder: (abs * w) % totalWeight }))
      .sort((a, b) => b.remainder - a.remainder || a.i - b.i)
      .slice(0, leftover)
      .map((r) => r.i),
  );

  return weights.map((w, i) =>
    paise(sign * (Math.floor((abs * w) / totalWeight) + (bump.has(i) ? 1 : 0))),
  );
}

/**
 * Apply a basis-point rate, rounding halves away from zero.
 * Done in integer arithmetic throughout — `amount * bps / 10000` in floating
 * point is exactly the error D1 exists to prevent.
 */
export function applyBps(amount: Paise, bps: number): Paise {
  if (!Number.isInteger(bps)) {
    throw new Error(`applyBps: ${bps} bps is not an integer`);
  }
  const numerator = amount * bps;
  if (!Number.isSafeInteger(numerator)) {
    throw new Error("applyBps: amount × bps exceeds exact integer arithmetic");
  }

  const quotient = Math.trunc(numerator / BPS_SCALE);
  const remainder = Math.abs(numerator % BPS_SCALE);
  const roundsUp = remainder * 2 >= BPS_SCALE;

  return paise(quotient + (roundsUp ? Math.sign(numerator) : 0));
}

/**
 * Signed variance of `actual` against `expected`, in basis points.
 *
 * Returns null when `expected` is zero: the ratio is undefined, not zero.
 * Reporting 0 there would describe an invoice for goods nobody ordered as a
 * perfect match. Callers must decide what an undefined ratio means to them.
 */
export function varianceBps(expected: Paise, actual: Paise): number | null {
  if (expected === 0) return null;

  const numerator = (actual - expected) * BPS_SCALE;
  if (!Number.isSafeInteger(numerator)) {
    throw new Error("varianceBps: difference × scale exceeds exact integer arithmetic");
  }

  const quotient = Math.trunc(numerator / expected);
  const remainder = Math.abs(numerator % expected);
  const roundsUp = remainder * 2 >= Math.abs(expected);

  return quotient + (roundsUp ? Math.sign(numerator) * Math.sign(expected) : 0);
}
