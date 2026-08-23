# PHASES

12 days. Read only the phase you are on. Stop at every gate.

---

## Phase 0 — Scaffold · Day 1 (half)
Next.js 15 + TS strict + Tailwind + Prisma/SQLite + Vitest. Prisma schema from `ARCHITECTURE.md` §6, migrated. Scripts: `db:reset`, `gen`, `run:daily`, `run:monthly`, `metrics`, `evals`.

Create the folder skeleton from `ARCHITECTURE.md` §4 — empty directories only, no placeholder files.

**Gate 0:** fresh clone → `npm i && npm run db:reset` succeeds · `tsc --noEmit` clean · one trivial test passes.

---

## Phase 1 — Domain core (L0) · Days 1–2
Pure functions, zero I/O, injected clock. `money.ts` `period.ts` `doubleEntry.ts` `tolerance.ts` `discount.ts` `statutory.ts` `netting.ts`.

Nothing here may import Prisma, `fetch`, or call `new Date()`. If it needs the time, it takes it as an argument.

Property tests, not just examples: paise arithmetic never loses a rupee across splits; APR conversion is monotonic in days accelerated; statutory deadline derives from acceptance date and never from invoice date.

**Gate 1:** all L0 tests green · a grep proves no I/O imports under `/src/domain`.

---

## Phase 2 — Ledger core (L1) · Days 2–3
`ledger.post()` — the sole writer. The seven steps in `ARCHITECTURE.md` §7, in one transaction.

The critical one: if class is `ESTIMATE`, the auto-reversal is inserted **in the same transaction**, dated period-end + 1. Not by a later job.

**Gate 2:** post 100 mixed entries → trial balance = 0 · re-post identical idempotency key → no-op, count unchanged · post to a locked period → routed forward and flagged · post an `ESTIMATE` → reversal row exists immediately · post an `EVENT` → no reversal row.

---

## Phase 3 — Generator + ground truth · Days 3–4  ← **foundation, do not rush**
Seeded generator: vendors (with MSME status, category, written-agreement flag), POs, GRNs with acceptance dates, invoices, discount offers.

Planted labelled discrepancies. Target across 200 invoices: ~55% clean, remainder spread across every `ExceptionType`, **minimum 8 instances of each**, ~5 invoices carrying two simultaneous discrepancies.

**Must include description-mismatch cases** — same item, different vendor wording — because these are what make the AI load-bearing (see `CONTEXT.md`).

**Gate 3:** 200 invoices generated · discrepancy distribution table printed by type · same seed → byte-identical output · `GroundTruth` rows exist for every invoice.

---

## Phase 4 — GR/IR loop (L2) · Day 5  ← **the spine**
Post GRN and invoice events through `ledger.post`. Compute residual per PO line. Apply commodity tolerance bands. Classify `CLEARED` vs `STRANDED`. Aging register.

**Gate 4:** run the 200-batch. Report clearance rate under the default policy **plus both baselines** — exact-match-only, and approve-everything. Three numbers side by side. Then re-run under a looser policy config to prove policy drives behaviour.

---

## Phase 5 — AI triage · Days 6–7  ← **where the AI earns its place**
`evidence.ts` (deterministic bundling) → `triage-agent.ts` (structured output only) → `verifier.ts` (zero LLM) → `applier.ts` (posts via ledger core).

The verifier independently recomputes every figure in the model's rationale. Disagreement rejects and logs a defect. Rejected proposals still route to the human queue.

**Gate 5:** confusion matrix of proposed type vs planted type · per-type precision and recall · auto-apply rate · **confidence calibration table** (is the 0.9 bucket ~90% right?) · the list of misclassifications, not just the score.

---

## Phase 6 — Accrual engine (L3) · Day 8
Daily and monthly runners. Single-owner partitioning, per-source watermarks advanced in the same transaction as the post. Monthly sweep, trial balance, period lock.

Weekly cadence only if Phase 5 finished early — otherwise fold into daily.

**Gate 6:** run daily 30× over a synthetic month → trial balance = 0 throughout · run any job twice → identical ledger state · skip three days then run → three separate entries, per-day amortisation correct · month close blocked when trial balance ≠ 0.

---

## Phase 7 — Scheduling + netting · Day 9
**7a:** dual clock (creditDue vs statutoryDue from GRN acceptance), discount APR evaluation against hurdle, compliance gate that overrides optimisation.
**7b:** debit notes and netting — overpayment reclassification to Vendor Advances 1300, application against next payable with `UNIQUE(debitNoteId, payableId)` and `Σ ≤ face`.

**Gate 7:** discount captured + deduction preserved, in rupees, against a pay-at-credit-term baseline · 5 sampled per-invoice decisions shown with reasoning · a planted overpayment recovered end to end.

---

## Phase 8 — Payment execution · Day 10  ← **CUT FIRST if behind**
CAS claim, deterministic idempotency key, partial unique index, INDETERMINATE probe, journal only after confirmation.

**Gate 8:** chaos test — inject a crash at each state transition, restart, assert exactly one payment.

---

## Phase 9 — Q&A layer + evals · Days 10–11
Twelve typed query functions from `ARCHITECTURE.md` §9.2. Intent → allowlisted tool → typed params → server-side arithmetic → narrate → provenance gate.

`evals/questions.jsonl` — 40 golden questions, each with expected tool and expected numeric answer.

**Gate 9:** tool-selection accuracy and numeric exactness over the 40 · every figure in every answer traceable to a tool result.

---

## Phase 10 — Metrics, UI, submission · Days 11–12
`scripts/metrics.ts` producing one report: clearance rate, unresolved exception list, AI precision/recall, calibration, false-positive cost in ₹, accrual accuracy, discount captured, **throughput — wall clock and cost per invoice**. Every number beside its baseline.

Three UI views only: exception queue with evidence panel, close dashboard, chat.

README leading with the metrics table. Architecture writeup. Demo script.

**Gate 10:** `npm run metrics` regenerates every number in the README from a fresh DB.
