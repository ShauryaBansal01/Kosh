/**
 * Scoring triage from the register, after the run has finished.
 *
 * Both `metrics` and `robustness` need the same figure — exact type-set match,
 * AI against rules, on identical data — and computing it twice is how the two
 * would eventually disagree. D58 was exactly that: a second implementation of a
 * headline number that quietly resolved line-level exceptions through the wrong
 * key and dropped 25 invoices from both sides.
 *
 * Reads GroundTruth, so it lives in /scripts.
 */

import type { PrismaClient } from "../src/generated/prisma/client";
import type { ExceptionType } from "../src/generated/prisma/enums";

export type SetScore = { readonly exact: number; readonly total: number };

export type ReadbackScore = {
  readonly rules: SetScore;
  readonly ai: SetScore;
  /**
   * The same proposals with the verifier switched off — every type the model
   * offered, accepted on its word. The gap between this and `ai` is what the
   * guarantee costs, and it is the number the "is this really an agent?"
   * question turns on (D68).
   */
  readonly aiUnverified: SetScore;
  readonly annotated: number;
  readonly autoApplied: number;
  readonly rejected: number;
  readonly confidentCount: number;
  readonly confidentCorrect: number;
};

export async function scoreFromRegister(db: PrismaClient): Promise<ReadbackScore> {
  const [exceptions, invoices, truth] = await Promise.all([
    db.exceptionRecord.findMany({
      include: { residual: { include: { poLine: true } } },
      orderBy: [{ type: "asc" }, { id: "asc" }],
    }),
    db.invoice.findMany({ select: { id: true, poId: true } }),
    db.groundTruth.findMany(),
  ]);

  const planted = new Map<string, ExceptionType[]>(
    truth.map((record) => {
      const parsed = JSON.parse(record.plantedDiscrepancies) as {
        discrepancies: { type: ExceptionType }[];
      };
      return [record.invoiceId, [...new Set(parsed.discrepancies.map((d) => d.type))]];
    }),
  );

  // A line-level exception knows its PO, not its invoice. Ground truth is keyed
  // on the invoice, so resolving it any other way silently drops those rows.
  const invoiceByPo = new Map(
    invoices.filter((i) => i.poId !== null).map((i) => [i.poId as string, i.id]),
  );
  const invoiceOf = (e: (typeof exceptions)[number]): string | null =>
    e.invoiceId ?? invoiceByPo.get(e.residual?.poLine.poId ?? "") ?? null;

  const scoreSet = (pick: (e: (typeof exceptions)[number]) => string | null): SetScore => {
    const perInvoice = new Map<string, { proposed: Set<string>; truth: Set<string> }>();
    for (const exception of exceptions) {
      const key = invoiceOf(exception);
      if (key === null || !planted.has(key)) continue;
      const entry = perInvoice.get(key) ?? {
        proposed: new Set<string>(),
        truth: new Set<string>(planted.get(key) ?? []),
      };
      const value = pick(exception);
      if (value !== null) entry.proposed.add(value);
      perInvoice.set(key, entry);
    }

    let exact = 0;
    for (const entry of perInvoice.values()) {
      if (
        entry.truth.size === entry.proposed.size &&
        [...entry.truth].every((type) => entry.proposed.has(type))
      ) {
        exact++;
      }
    }
    return { exact, total: perInvoice.size };
  };

  const annotatedRows = exceptions.filter((e) => e.aiProposedType !== null);
  const confident = annotatedRows.filter((e) => (e.aiConfidenceBps ?? 0) >= 9_500);

  return {
    rules: scoreSet((e) => e.type),
    ai: scoreSet((e) => (e.verifierResult === "PASS" ? e.aiProposedType : null)),
    aiUnverified: scoreSet((e) => e.aiProposedType),
    annotated: annotatedRows.length,
    autoApplied: exceptions.filter((e) => e.resolution === "AUTO").length,
    rejected: exceptions.filter((e) => e.verifierResult === "REJECT").length,
    confidentCount: confident.length,
    confidentCorrect: confident.filter((e) =>
      (planted.get(invoiceOf(e) ?? "") ?? []).includes(e.aiProposedType as ExceptionType),
    ).length,
  };
}
