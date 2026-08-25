# Kosh

**An agent that reconciles goods-received against invoices across a 200-record batch, clears 55% autonomously, and publishes the 90 cases it could not.**

Razorpay Buildathon, Track 04. One finance-ops loop — GR/IR reconciliation — closed end to end, with every number reported beside the baseline it should be read against.

The track's own framing is that **verification capacity, not generation speed, is the bottleneck**. This is built as a direct answer to that: the model proposes, a deterministic verifier recomputes, and a deterministic applier posts. There is no code path from model output to journal entry.

```bash
npm i && npm run metrics          # regenerates every number below from a clean database
npm run metrics -- --with-ai      # also re-runs AI triage live (~10 min, needs GEMINI_API_KEY)
npm run dev                       # three views: exceptions, close, ask
```

---

## The headline

**GR/IR clearance rate** — of 200 invoices, what cleared without a human, what did not, and what it cost.

| policy | cleared | wrongly cleared | ₹ at risk | needless review |
|---|---:|---:|---:|---:|
| **default** | **55.0%** | **0** | **₹0** | **0** |
| exact-match-only | 34.0% | 0 | ₹0 | 42 |
| approve-everything | 100.0% | 90 | ₹11,37,117 | 0 |
| loose bands | 58.0% | 6 | ₹4,390 | 0 |

Approve-everything tops the clearance column at 100%. It is the worst policy in the table, and only the ₹11.37L column shows it — which is why no number here appears alone.

```
cleared autonomously        110/200   55.0%
routed to a human            80
quarantined, never posted    10       failed their own arithmetic
exception precision/recall   100% / 100%
```

**The 90 unresolved exceptions are published in full** in the exception queue and in `npm run metrics` output. A count without the list is the easy half of the question.

---

## Where the AI earns its place, measured

Detection is a solved rules problem on this data — 100% precision and recall. Saying otherwise would be dishonest. The measurable gap is *classification*: naming which of ten exception types a stranded balance is.

| | rules | AI (propose → verify) |
|---|---:|---:|
| exact type-set match | 85.6% | **92.2%** |
| macro precision | 91.2% | **100.0%** |
| auto-applied | — | 22.3% |
| triage cost per invoice | — | **₹0.027** |

The model proposed a correct type on **112 of 112** exceptions. The six it lost were rejected by the *verifier* — four where matching failed so no rate could be confirmed, two citing a figure outside the evidence. Those rejections cost 6.6 points and are deliberately kept: loosening either check would raise the headline by weakening the guarantee that makes it worth reporting.

**Q&A**, 40 golden questions:

| | keyword baseline | AI |
|---|---:|---:|
| tool selection | 75.0% | **97.5%** |
| correct parameters | 57.5% | **95.0%** |
| answers passing the provenance gate | — | 40/40 |

The parameter gap is the real result. A keyword router matches `"aging"`; it cannot read *"more than 30 days"* and produce `minDays: 31`.

---

## How it works

```
L5  Interface      three views: exception queue, close dashboard, ask
L4  Adapters       Gemini · payout provider · synthetic generator
L3  Orchestration  daily · monthly · reconcile · watermarks · run ledger
L2  Services       grir · accrual · scheduling · netting · triage
L1  Ledger Core    ledger.post() — the sole journal writer
L0  Domain         pure functions, zero I/O, injected clock
```

**The loop.** Goods received posts `Dr Inventory / Cr GR/IR 2100`. Invoice received posts `Dr GR/IR 2100 + Dr Tax / Cr Accounts Payable`. Agreement nets 2100 to zero; disagreement strands a balance there. The exception *is* an accounting fact, not a flag raised by a rules engine sitting alongside the books.

**Triage.** Code assembles a bounded evidence bundle — the model gets no database handle, no SQL, no retrieval. It returns `{type, confidence, rationale, citedFigures}`. A zero-LLM verifier checks the enum, checks every cited figure appears in the bundle, recomputes the residual, and checks the proposed type is possible at all. Only then may a deterministic applier post, and only for value variances under a rupee limit — a duplicate invoice never auto-clears at any confidence.

**Q&A.** Twelve typed query functions behind an allowlist. The model picks a name from a menu and supplies parameters against a closed schema; code runs the query and does all arithmetic; the model phrases the result. Any answer containing a number the ledger did not produce is **suppressed outright**, not shown with a caveat.

---

## Invariants, enforced structurally

Each of these is a test that fails the build, not a convention:

| invariant | how it is enforced |
|---|---|
| `ledger.post()` is the only journal writer | a grep test over `/src`, verified to fail with a real bypass planted |
| GroundTruth never reaches `/src/services` or `/src/ai` | a grep test, verified likewise |
| L0 performs no I/O and reads no clock | a grep test over `/src/domain` |
| Σ debits = Σ credits, always | rejected in `post()` before a transaction opens |
| only ESTIMATE reverses | reversal written in the same transaction, dated period-end + 1 |
| a period cannot close on a non-zero trial balance | tested by corrupting the journal directly |
| one live payment attempt per payable | a partial unique index, plus a test that it survives migrations |
| exactly one payment after a crash | chaos test at all five state transitions, counted at the provider |

**343 tests**, including property tests (money never loses a rupee across splits), a chaos suite, and structural guards.

---

## Deliberate simplifications — stated, not hidden

- **No real payout was made.** The payout provider is simulated. It is modelled as an idempotent sink — the property real providers guarantee and the one the client design rests on — so a client that pays twice cannot pass the chaos test. Real Razorpay adds auth, webhooks and settlement timing.
- **The batch is synthetic**, with planted and labelled discrepancies. That is what makes the clearance rate measurable at all. The governing rule is *no unlabelled deviation*: every difference between order, receipt and invoice is either recorded in ground truth or does not exist. The batch is consequently cleaner than reality.
- **Detection at 100% is a property of clean synthetic data**, not a claim about production.
- **The 40 golden questions are self-authored.** The baseline comparison carries the weight, not the absolute number.
- **SQLite, not Postgres.** Concurrency guards are designed for both; three call sites would need advisory locks under real load.
- **Single hurdle rate**; real treasury uses a term structure.
- **Statutory logic is decision support, not tax advice.** §43B(h) has edge cases — GST treatment, the trader exclusion, deemed acceptance. The system flags a date and an exposure; a human decides. ITC reversal is never automated.
- **Single legal entity.** Multi-entity needs an entity dimension on every account.

Every non-obvious choice, and every bug found by measuring rather than by reading, is recorded in [`docs/DECISIONS.md`](docs/DECISIONS.md) — 60 entries, including the four occasions a measurement disagreed with another measurement and the disagreement turned out to be the useful part.

## Documents

| | |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | layering, data model, the single write path, invariants |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | every non-obvious decision, with what it costs |
| [`docs/DEMO.md`](docs/DEMO.md) | five-minute demo script |
| [`docs/PHASES.md`](docs/PHASES.md) | the twelve-day build plan and its gates |

---

## Reproducing

```bash
npm i
npm run metrics                   # ~30s, deterministic pipeline, no API calls
npm run metrics -- --with-ai      # adds a live triage pass, ~9 min
npm test                          # 343 tests
```

Measured on a full `--with-ai` run:

| stage | wall clock |
|---|---:|
| generate 200 invoices | 1.9s |
| GR/IR loop | 7.2s |
| scheduling + netting | 3.4s |
| 91 daily jobs | 12.8s |
| monthly close | 1.8s |
| **deterministic pipeline** | **~30s** |
| AI triage, 112 exceptions | 514s |
| **total** | **545s** |

**Cost is reported per stage, not blended.** Triage is ₹0.0273 per invoice across 200 invoices; Q&A is ₹0.0513 per question across 40. Adding them and dividing would give a number that answers neither question.

The 514s for triage is **rate limiting, not compute** — the free tier allows 15 requests/minute, and the model itself answers in about a second. A paid key runs the same 112 exceptions in under two minutes.

`npm run metrics` resets the database, regenerates the batch from seed 42, runs the GR/IR loop, scheduling, netting, 91 daily jobs and the monthly close, then prints every figure in this README.

AI figures come from **gemini-3.1-flash-lite**. The free tier caps at 15 requests/minute and 500/day per model, which is why a full triage pass takes about ten minutes — the run is rate-limit-bound, not compute-bound. A paid key runs the same batch in well under a minute.
