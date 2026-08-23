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
