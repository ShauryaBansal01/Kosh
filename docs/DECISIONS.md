# DECISIONS

Append only. One entry per non-obvious choice: what, why, what it costs.

---
**D1 — Money as integer paise**
Floats accumulate error across line sums and tax, manufacture false tolerance breaks, and corrupt the clearance rate — the one number the submission rests on. Cost: conversion at every UI boundary.

**D2 — Single-language TypeScript stack**
12-day budget. One toolchain, one test runner, no Python bridge. Cost: no scikit-learn if we later want a learned classifier. Acceptable — triage is LLM + rules by design.

**D3 — Reversals created at posting time, not by the next run**
If the reversal is generated when the September job runs, a crashed or skipped September job double-counts forever. Same-transaction creation makes double-counting structurally impossible rather than dependent on a cron firing. Cost: none.

**D4 — Only ESTIMATE-class accruals reverse**
A GR/IR entry records something that happened; reversing it would erase a real event. Prepaid amortisation and depreciation allocate an asset that genuinely exists. Conflating event and estimate accruals is the defining bug of this class of system.

**D5 — Ground truth walled off by a test**
A test greps `/src/services` and `/src/ai` for imports of the GroundTruth module and fails on any hit. Without it, something eventually reads a label during triage and the clearance rate becomes circular.

**D6 — LLM proposes, never writes**
Deterministic evidence bundling in, structured output out, independent recompute in the verifier, deterministic applier posts. Directly answers the track's own framing that verification is the bottleneck. Cost: more moving parts than text-to-SQL.

**D7 — SQLite over Postgres**
Build-window choice. SQLite serialises writes, so concurrency guards are belt-and-braces at demo scale. CAS and unique-index design works correctly under both. Stated openly in the writeup.

**D8 — Statutory logic is decision support, not tax advice**
Section 43B(h) has edge cases: GST treatment, trader exclusion, deemed-acceptance disputes. System flags deadline and exposure; human decides. ITC reversal never automated.

**D9 — TypeScript 6, not 7**
Next.js 15 refuses to build against TypeScript 7: the native compiler drops the
JavaScript compiler API that Next uses for config loading and type checking. The
choice was TS 7 + Next 16, or TS 6 + Next 15. CLAUDE.md fixes Next 15, so
TypeScript moves. Cost: no native-compiler speedup on typecheck.

**D10 — Percentages are integer basis points**
D1 removed floats from money; the same argument applies to every ratio the ledger
stores. `varianceBps`, `aiConfidenceBps`, `hurdleOverrideBps` are integers 0–10000.
A tolerance band compared as a float manufactures the same false breaks D1 rules out,
and confidence calibration buckets must be exact to be reportable. Cost: divide by 100
at every display boundary.

**D11 — Paise stored as Int, capped at Int32**
SQLite stores 8-byte integers, but Prisma's `Int` is 32-bit and Postgres would enforce
it. Ceiling is ₹2,14,74,836.47 per stored value. Aggregates are computed in JS Numbers
(safe to 2^53) and never stored, so only a single journal line could breach it.
`money.ts` will assert the bound and throw rather than truncate. Cost: a hard limit on
any one posted line, asserted loudly instead of discovered silently.

**D12 — Three additions to the §6 data model**
`POLine.description` / `InvoiceLine.description` — §6 lists only `sku`, but the
description-mismatch cases that make the AI load-bearing (CONTEXT.md) cannot exist
without differing vendor wording to compare.
`InvoiceLine.poLineId` nullable — the invoice-line-to-PO-line match is an *output* of
matching, not an input. Null means unmatched, which is a state the loop must represent.
`Period` — §6 omits it, but §7 step 2 routes around locked periods and Gate 6 blocks
close on a non-zero trial balance. The lock needs somewhere to live.

**D13 — Generated Prisma client is gitignored, rebuilt on postinstall**
Prisma 7 emits TypeScript source rather than compiled JS, so a committed client would
be ~40 files of generated code in every diff. `postinstall: prisma generate` rebuilds
it, which is what makes `npm i && npm run db:reset` work on a fresh clone. Cost: the
repo does not typecheck until dependencies are installed.

**D14 — L0 declares its own MsmeCategory union, guarded by a drift test**
ARCHITECTURE §3 says L0 imports nothing, so `statutory.ts` cannot pull the
category from the generated Prisma enums. That leaves one fact declared twice.
`tests/invariants/enum-drift.test.ts` lives outside L0, imports both, and fails
to compile if either union grows a member the other lacks. Cost: one test file to
keep a boundary that would otherwise be honoured only by convention.

**D15 — MSMED §16 interest deferred to Phase 7**
`statutory.ts` computes the deadline only. The interest exposure at 3× the RBI
bank rate is not needed for Gate 1, and the choice between simple interest and
the monthly rests the Act actually specifies changes the number materially in the
direction of understating a compliance exposure. That choice wants the Phase 7
context of what is being reported and to whom, so it is made there rather than
guessed here.
