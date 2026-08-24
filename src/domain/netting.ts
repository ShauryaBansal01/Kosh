/**
 * Debit note application arithmetic.
 *
 * The invariant that matters: Σ applications ≤ face value, and a vendor advance
 * never goes negative. The database enforces uniqueness of (debitNoteId,
 * payableId); this enforces the amounts.
 */

import { paise, sumPaise, type Paise } from "./money";

export function remainingFace(facePaise: Paise, appliedPaise: Paise): Paise {
  if (facePaise < 0) {
    throw new Error(`netting: face value ${facePaise} is negative`);
  }
  if (appliedPaise < 0) {
    throw new Error(`netting: applied total ${appliedPaise} is negative`);
  }
  if (appliedPaise > facePaise) {
    throw new Error(
      `netting: ${appliedPaise} already applied against a face of ${facePaise} — the advance is over-drawn`,
    );
  }
  return paise(facePaise - appliedPaise);
}

/** How much of an open advance this payable can absorb. */
export function applicable(remainingFacePaise: Paise, payablePaise: Paise): Paise {
  if (remainingFacePaise < 0 || payablePaise < 0) {
    throw new Error("netting: cannot apply a negative amount");
  }
  return paise(Math.min(remainingFacePaise, payablePaise));
}

/**
 * Checked before an application row is written. Throws rather than clamping:
 * silently reducing an over-drawn application would hide the bug that produced it.
 */
export function assertWithinFace(
  facePaise: Paise,
  existingApplications: readonly Paise[],
  proposedPaise: Paise,
): void {
  if (proposedPaise <= 0) {
    throw new Error(`netting: proposed application of ${proposedPaise} moves nothing`);
  }

  const applied = sumPaise(existingApplications);
  const total = applied + proposedPaise;

  if (total > facePaise) {
    throw new Error(
      `netting: applications would total ${total} against a face of ${facePaise} (over by ${total - facePaise})`,
    );
  }
}
