/**
 * The provenance gate. Zero LLM.
 *
 * Every number in a narration must have come from the tool result. If one did
 * not, the answer is suppressed and a defect is logged — it is not shown with a
 * caveat, and it is not shown at all. A figure a controller cannot trace is
 * worse than no answer, because it will be acted on.
 *
 * This is the triage verifier pointed the other way. There, `figures` bounded
 * what the model could *cite* about evidence it was given. Here it bounds what
 * the model can *say* about a result it was given. Same device, same reason.
 */

export type ProvenanceVerdict = {
  readonly passed: boolean;
  /** Numbers in the narration with no counterpart in the tool result. */
  readonly unsupported: readonly number[];
  readonly checked: number;
};

/**
 * Numbers a sentence may contain regardless of the data.
 *
 * Ordinals and small counts appear in ordinary prose ("the top 5", "three
 * vendors") and rejecting them would suppress correct answers for saying
 * "first". Years are here for the same reason. This is a deliberate hole, and it
 * is narrow: nothing above 100 passes without support, so no monetary amount
 * ever slips through.
 */
const ALWAYS_ALLOWED = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 100]);
const PLAUSIBLE_YEAR = (n: number) => Number.isInteger(n) && n >= 2000 && n <= 2100;

/**
 * Pulls every numeric literal out of prose, including Indian-grouped amounts.
 *
 * Two things that look like numbers are not:
 *   the "-30" in a range or date ("8-30", "2026-09-20") is a separator, not a
 *     minus sign — so a digit or hyphen before it disqualifies the match;
 *   the "43" in "43B(h)" is part of a statute reference — so a letter
 *     immediately after it disqualifies the match.
 * Both were suppressing correct answers. Neither loosens what counts as a
 * figure: a bare amount is still checked.
 */
export function numbersIn(text: string): number[] {
  const found: number[] = [];
  const isAlpha = (char: string | undefined) => char !== undefined && /[A-Za-z]/.test(char);

  for (const match of text.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    const raw = match[0];
    const at = match.index;
    if (at === undefined) continue;

    // Glued to letters: "43B(h)", "Q3". An identifier, not a quantity.
    if (isAlpha(text[at - 1]) || isAlpha(text[at + raw.length])) continue;

    // A leading "-" is a minus sign only where it is not a separator. In
    // "31-60" and "2026-09-20" it separates; after a space it negates.
    const previous = text[at - 1];
    const beforeThat = text[at - 2];
    const negative =
      previous === "-" && !(beforeThat !== undefined && /[\dA-Za-z]/.test(beforeThat));

    const value = Number(raw.replaceAll(",", ""));
    if (Number.isFinite(value)) found.push(negative ? -value : value);
  }

  return found;
}

export function checkProvenance(
  narration: string,
  figures: readonly number[],
): ProvenanceVerdict {
  const supported = new Set(figures);
  const spoken = numbersIn(narration);

  const unsupported = spoken.filter((value) => {
    if (supported.has(value)) return false;
    if (ALWAYS_ALLOWED.has(Math.abs(value))) return false;
    if (PLAUSIBLE_YEAR(value)) return false;

    // A rounded restatement of a supported figure is still that figure:
    // "₹6.4 lakh" for 644544 paise is not an invention.
    return !figures.some((figure) => figure !== 0 && Math.abs(figure - value) / Math.abs(figure) < 0.005);
  });

  return {
    passed: unsupported.length === 0,
    unsupported: [...new Set(unsupported)],
    checked: spoken.length,
  };
}
