/**
 * Seeded PRNG — mulberry32.
 *
 * The generator must produce byte-identical output for a given seed, which rules
 * out Math.random and anything that reads the clock. Every draw in the dataset
 * comes through here.
 */

export type Rng = {
  /** [0, 1) */
  next(): number;
  /** Inclusive on both ends. */
  int(min: number, max: number): number;
  pick<T>(items: readonly T[]): T;
  bool(probability: number): boolean;
  /** Fisher-Yates against a copy; the input is untouched. */
  shuffle<T>(items: readonly T[]): T[];
};

export function makeRng(seed: number): Rng {
  let state = seed >>> 0;

  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };

  const int = (min: number, max: number): number => {
    if (!Number.isInteger(min) || !Number.isInteger(max)) {
      throw new Error(`rng.int: bounds must be integers, got [${min}, ${max}]`);
    }
    if (max < min) {
      throw new Error(`rng.int: empty range [${min}, ${max}]`);
    }
    return min + Math.floor(next() * (max - min + 1));
  };

  const pick = <T,>(items: readonly T[]): T => {
    if (items.length === 0) {
      throw new Error("rng.pick: nothing to pick from");
    }
    const chosen = items[int(0, items.length - 1)];
    if (chosen === undefined) {
      throw new Error("rng.pick: drew past the end of the list");
    }
    return chosen;
  };

  const shuffle = <T,>(items: readonly T[]): T[] => {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = int(0, i);
      const a = out[i];
      const b = out[j];
      if (a === undefined || b === undefined) {
        throw new Error("rng.shuffle: index out of range");
      }
      out[i] = b;
      out[j] = a;
    }
    return out;
  };

  return {
    next,
    int,
    pick,
    bool: (probability) => next() < probability,
    shuffle,
  };
}
