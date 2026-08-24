/**
 * The policy that decides what clears. Everything here is configuration, not
 * logic — Gate 4 re-runs the same batch under different presets to show that
 * behaviour is driven by policy rather than baked into the code.
 *
 * Bands are wider where prices genuinely move. Fresh produce is quoted on the
 * day and a 4% swing between order and delivery is ordinary; a carton price that
 * moves 4% is somebody's error.
 */

import { paise, type Paise } from "../../domain/money";
import type { ToleranceBand } from "../../domain/tolerance";

export type MatchingMode =
  /** SKU string equality and nothing else. */
  | "EXACT_SKU"
  /** Weighted identity signals with quantitative corroboration. */
  | "SCORED"
  /** Everything pairs up in order; nothing is ever questioned. */
  | "ACCEPT_ALL";

export type GrIrPolicy = {
  readonly name: string;
  readonly description: string;
  readonly matching: MatchingMode;
  readonly bands: Readonly<Record<string, ToleranceBand>>;
  readonly defaultBand: ToleranceBand;
  /** An unmatched invoice line is an exception rather than an unmatched line. */
  readonly treatUnmatchedAsException: boolean;
  /** False means pay whatever arrives — no checks of any kind. */
  readonly raisesExceptions: boolean;
};

const band = (commodity: string, pctBps: number, floorRupees: number): ToleranceBand => ({
  commodity,
  pctBps,
  absFloorPaise: paise(floorRupees * 100),
});

const PRODUCTION_BANDS: Readonly<Record<string, ToleranceBand>> = {
  TOMATO: band("TOMATO", 500, 50),
  ONION: band("ONION", 500, 50),
  POTATO: band("POTATO", 500, 50),
  EDIBLE_OIL: band("EDIBLE_OIL", 300, 40),
  RICE: band("RICE", 200, 25),
  WHEAT_FLOUR: band("WHEAT_FLOUR", 200, 25),
  SUGAR: band("SUGAR", 200, 25),
  TEA: band("TEA", 200, 25),
  SPICES: band("SPICES", 200, 25),
  PACKAGING: band("PACKAGING", 100, 20),
};

const widen = (
  bands: Readonly<Record<string, ToleranceBand>>,
  factor: number,
): Readonly<Record<string, ToleranceBand>> =>
  Object.fromEntries(
    Object.entries(bands).map(([commodity, b]) => [
      commodity,
      {
        ...b,
        pctBps: b.pctBps * factor,
        absFloorPaise: paise(b.absFloorPaise * factor),
      },
    ]),
  );

const ZERO_BAND: ToleranceBand = {
  commodity: "*",
  pctBps: 0,
  absFloorPaise: paise(0),
};

const UNLIMITED_BAND: ToleranceBand = {
  commodity: "*",
  pctBps: 1_000_000,
  absFloorPaise: paise(2_147_483_647),
};

export const DEFAULT_POLICY: GrIrPolicy = {
  name: "default",
  description: "Scored matching, commodity tolerance bands",
  matching: "SCORED",
  bands: PRODUCTION_BANDS,
  defaultBand: band("*", 200, 25),
  treatUnmatchedAsException: true,
  raisesExceptions: true,
};

/** Baseline 1 — what a system with no judgement at all clears. */
export const EXACT_ONLY_POLICY: GrIrPolicy = {
  name: "exact-match-only",
  description: "SKU equality, zero tolerance",
  matching: "EXACT_SKU",
  bands: {},
  defaultBand: ZERO_BAND,
  treatUnmatchedAsException: true,
  raisesExceptions: true,
};

/** Baseline 2 — the cost of not looking. Clears everything, by construction. */
export const APPROVE_ALL_POLICY: GrIrPolicy = {
  name: "approve-everything",
  description: "No matching, no tolerance check",
  matching: "ACCEPT_ALL",
  bands: {},
  defaultBand: UNLIMITED_BAND,
  treatUnmatchedAsException: false,
  raisesExceptions: false,
};

/** Proves policy drives behaviour: same code, same batch, wider bands. */
export const LOOSE_POLICY: GrIrPolicy = {
  name: "loose",
  description: "Scored matching, tolerance bands widened 3x",
  matching: "SCORED",
  bands: widen(PRODUCTION_BANDS, 3),
  defaultBand: band("*", 600, 75),
  treatUnmatchedAsException: true,
  raisesExceptions: true,
};

export const POLICIES: readonly GrIrPolicy[] = [
  DEFAULT_POLICY,
  EXACT_ONLY_POLICY,
  APPROVE_ALL_POLICY,
  LOOSE_POLICY,
];

export function bandFor(policy: GrIrPolicy, commodity: string): ToleranceBand {
  return policy.bands[commodity] ?? policy.defaultBand;
}

export type { Paise };
