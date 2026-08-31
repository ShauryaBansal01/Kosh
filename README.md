# Kosh

**An agent that closes the accounts-payable loop end to end: it reconciles goods-received against invoices, clears 55% of a 200-invoice batch autonomously, then reconciles the bank statement against what it paid — and publishes every case it could not resolve.**

Razorpay Buildathon, Track 04. **Two reconciliations, both measured against baselines**, with a double-entry accrual engine underneath them:

| loop | what it proves | cleared automatically | published unresolved |
|---|---|---:|---:|
| **GR/IR** | the invoice agreed with the goods | **55.0%** of 200 invoices | 90 exceptions |
| **Bank** | the money agreed with the invoice | **81.8%** of 66 statement lines | 15 breaks |

The second exists because the first is not enough. A system can forecast cash, schedule a payment and execute it while never establishing that the money actually left — a payment run is a claim, and a bank statement is the evidence.

The track's own framing is that **verification capacity, not generation speed, is the bottleneck**. This is built as a direct answer: the model proposes, a deterministic verifier recomputes, and a deterministic applier posts. There is no code path from model output to journal entry.

**Scope, stated up front.** This is the purchase-to-pay side of a ledger, done completely — not a general ERP. There is no receivables cycle, no revenue recognition and no depreciation, and the accounts for them sit unused in the chart rather than half-filled. What is here is closed end to end and measured; what is not here is named in *Deliberate simplifications* below rather than left for a reviewer to discover.

```bash
npm i && npm run metrics          # regenerates every number below from a clean database
npm run metrics -- --with-ai      # also re-runs AI triage + evals live (~16 min, needs GEMINI_API_KEY)
npm run dev                       # vendors, exceptions, close, ask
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
exception precision/recall   100% / 100%   (seed 42; see the seed sweep below)
```

**The 90 unresolved exceptions are published in full** in the exception queue and in `npm run metrics` output. A count without the list is the easy half of the question.

## The second loop — bank reconciliation

The books say 60 payments went out. The statement has 66 lines. Reconciling the two is what turns "we paid it" into "the money left".

| policy | matched | match rate | wrongly matched | recall |
|---|---:|---:|---:|---:|
| **default** | **54** | **81.8%** | **0** | **100%** |
| amount-only baseline | 54 | 81.8% | 0 | 100% |

**The baseline ties, and that is reported rather than engineered away.** Every settlement in this batch has a distinct amount, so pairing on rupees alone never meets the ambiguity it would mishandle. What differs is *confidence*: the default knows 46 of them from the provider's own reference — identity, not coincidence — while the baseline infers all 54 from matching numbers. Planting amount collisions purely so the baseline loses would be writing the exam to suit the answer (D67).

```
BANK_FEE            4      MISSING_FROM_BANK   3
DUPLICATE_PAYMENT   2      PARTIAL_PAYMENT     3
UNEXPECTED_DEBIT    3

money out with no invoice behind it   ₹1,52,556
23 planted breaks: 15 reported as exceptions, 8 absorbed by the matcher
```

That last line is the distinction the first version of the scorer got wrong. A timing difference the matcher reconciles *through* is the matcher working, not a miss — scoring it as one reported 65.2% recall for succeeding.

---

## Is this an agent, or a rules engine with a model bolted on?

Worth answering directly, because the architecture invites the question. There is no planning loop here, no iterative tool use, no autonomy over multi-step decisions. Two model call sites, both on rails: one classifies a stranded balance from a bounded evidence bundle, one picks a query name from a twelve-item allowlist.

**That is the design, not a shortfall in it.** The track's own premise is that verification capacity is the bottleneck, and an agent that can be verified is one whose action space you can enumerate. Every capability removed from the model — no database handle, no SQL, no arithmetic, no free-text tool arguments — is a capability the verifier no longer has to check. The system is agentic where it pays and deterministic where it must be.

The claim is only worth making if the cost is on the table:

| | exact type-set match |
|---|---:|
| AI, taken on its word | 96.7% |
| AI, after the verifier | **92.2%** |
| rules baseline | 85.6% |

`npm run metrics` prints all three. **The verifier costs 4.4 points** — six proposals refused, and *kept* refused. Four failed because matching could not confirm a rate; two cited a figure absent from the evidence. Relaxing either check would raise the headline by removing the reason the headline is worth reporting. A number you would act on and a number you would merely quote are not the same number (D68).

That 4.4 replaces a 6.6 this README carried until it was measured. 6.6 is the AI-vs-rules delta, not the verifier's cost — two different subtractions that happen to look alike, and the kind of error that survives indefinitely in a document nobody regenerates.

## Where the AI earns its place, measured

**The controller is deterministic. The model is a classifier and a router.** Worth saying plainly, because "AI Finance Controller" implies more than that, and the parts a finance team would actually be betting on — the ledger, the matcher, the verifier, the payment path, the accrual engine — contain no model at all.

Here is the whole of what the model contributes, measured as a delta against the deterministic alternative:

| what the model does | without it | with it | delta |
|---|---:|---:|---:|
| classify a stranded balance | 85.6% | **92.2%** | **+6.6pt** |
| pick the right query for a question | 75.0% | **97.5%** | **+22.5pt** |
| extract the right parameters | 57.5% | **95.0%** | **+37.5pt** |
| detect that something is wrong | 100% | 100% | **0** |
| decide anything, post anything, compute any figure | — | — | **never** |

The bottom two rows are the honest ones. **Detection is a solved rules problem on this data** — 100% precision and recall on seed 42, 96.7–100% across unseen seeds — so the model adds nothing there, and a system that routed detection through it would be slower, dearer and worse. And no model output reaches a journal at any point.

That leaves a narrow contribution, and a real one. The largest gap is parameter extraction, which is exactly where language stops being decoration: a keyword router matches `"aging"`, but it cannot read *"more than 30 days"* and produce `minDays: 31`. The measurable gap in triage is *classification*: naming which of ten exception types a stranded balance is.

| | rules | AI (propose → verify) |
|---|---:|---:|
| exact type-set match | 85.6% | **92.2%** |
| macro precision | 91.2% | **100.0%** |
| auto-applied | — | 22.3% |
| triage cost per invoice | — | **₹0.027** |

The model proposed a correct type on **112 of 112** exceptions. The six it lost were rejected by the *verifier* — four where matching failed so no rate could be confirmed, two citing a figure outside the evidence. Those rejections are deliberately kept; `npm run metrics` prints what they cost, measured rather than remembered (see the agent section above).

**Q&A**, 40 golden questions:

| | keyword baseline | AI |
|---|---:|---:|
| tool selection | 75.0% | **97.5%** |
| correct parameters | 57.5% | **95.0%** |
| answers passing the provenance gate | — | 40/40 |

The last row is the one with teeth. All 40 answers survived the provenance gate — every figure in every sentence traced back to a query result — and any that had not would have been **suppressed outright**, not shown with a caveat.

---

## Does it survive data it has not seen?

Every headline above is measured on seed 42 — the batch the matcher was developed against. The fair objection is that the discrepancies were planted where the code already knew to look. `npm run robustness` regenerates under other seeds, changes nothing else, and prints the same figures:

| seed | cleared | wrongly cleared | ₹ at risk | needless review | precision | recall |
|---|---:|---:|---:|---:|---:|---:|
| **42** (development) | 55.0% | 0 | ₹0 | 0 | 100.0% | 100.0% |
| 7 | 54.5% | 0 | ₹0 | 1 | 98.9% | 100.0% |
| 99 | 54.0% | 0 | ₹0 | 2 | 97.8% | 100.0% |
| 2026 | 54.0% | **1** | **₹462** | 3 | 96.7% | 98.9% |

**What moves is needless review — 0 to 3 invoices out of 200. What does not move is money at risk:** three of the four batches clear nothing they should not, and clearance itself holds inside a point.

The single exception is worth naming precisely rather than hiding or excusing. Seed 2026's one wrongly-cleared invoice is a **375 bps price variance on onions** — against a policy band that accepts **500 bps** on volatile produce, because onion prices move that much in a week. The system cleared it because it is configured to clear it. Ground truth counts any planted variance as a discrepancy regardless of materiality, so the two disagree about what "wrong" means.

**It is still counted against the system in the table above.** Grading yourself against your own definition of the answer is how you produce a number nobody can argue with, which is the opposite of the point (D67).

**And the AI classification advantage does shrink on unseen data:**

| seed | rules | AI | delta |
|---|---:|---:|---:|
| 42 (development) | 85.6% | 92.2% | **+6.7pt** |
| 7 | 86.8% | 90.1% | **+3.3pt** |

Still ahead, and half the margin. If the headline is read as "the model buys you 6.6 points", one unseen batch says 3.3 is the safer expectation. That is the number worth quoting, and it exists only because `--seed` was in the generator the whole time and running it was the obvious thing to do.

## Bring your own data

The fair challenge to any figure above is that Kosh generated the batch it is
scored on. So it reads real batches too:

```bash
npm run import -- data/sample --dry-run    # validate, write nothing
npm run import -- data/sample --replace    # load it
npm run run:grir                           # reconcile, post, publish exceptions
npm run metrics -- --no-regen              # report on what you loaded
```

Seven CSVs in a directory — vendors, purchase orders and their lines, goods
receipts and their lines, invoices and their lines. Business keys, not database
ids: a PO line cites `po_number` and a line number, an invoice cites a vendor's
GSTIN. `data/sample` is a 13-invoice batch that loads cleanly and is worth
running first.

**Your commodities are not this project's commodities.** The built-in GST table
covers the ten a grocery wholesaler buys. Anything else — steel, textiles, a
freight line — loads by declaring its own rate in an optional `gst_bps` column:

```csv
po_number,line_no,sku,description,commodity,qty,rate,gst_bps
PO-2026-009,1,FRT-ROAD-FTL,Road freight full truck load,FREIGHT,12,18500.00,1800
```

Blank for a commodity the table knows, and if you give a rate that contradicts
the table the import stops rather than guessing which of you is right. The rate
is stored on the line, not looked up, because real GST is per-HSN and moves.

**What changes on real data is the scoring, and only the scoring.** Every
accuracy figure in this README is measured against `GroundTruth`, which exists
because the batch was generated. Real invoices have no answer key, so those
columns come back as a dash:

```
KOSH — 12 invoices, imported, unlabelled

  policy                cleared   wrongly cleared     ₹ at risk  needless review
  default                 33.3%                 —             —                —
  approve-everything     100.0%                 —             —                —

  exception precision / recall                   — / —
```

Clearance is still real — it is what the matcher did, and needs no answer key.
So is every exception. What is gone is the claim that a clearance was *correct*,
because nothing can establish that without labels. The dash is the point: this
used to print `0 wrongly cleared, ₹0 at risk, 100% precision`, which is a clean
bill of health issued by a system that had checked nothing (D73).

The importer refuses what would break the pipeline — a line citing an order that
is not in the file, a commodity with no GST rate on record, an amount too large
for the column, `2026-02-31` — and reports every one of them in a single pass
with its file and line. It does **not** refuse bad accounting. An invoice whose
total contradicts its own subtotal and tax loads happily, because catching that
is the job; rejecting it at the door would filter out exactly the rows this
system exists to find.

On the sample batch it finds nine kinds of problem in twelve invoices —
duplicate, expired order, missing receipt, missing order, price and quantity
variances, wrong tax rate, and one invoice that fails its own arithmetic and is
quarantined rather than posted.

## The cash position, measured the same way

The books half is measured to the paise. So is the cash half — against a realised outcome, beside a baseline.

```
bank balance                     ₹1,28,64,000
committed outflow, next 30d         ₹9,79,028    23 payables
disbursable headroom               ₹40,26,715    after a ₹5,00,000 buffer
```

**Forecast accuracy is backtested**, not asserted. Forecasting from 1 September leaves 23 days of realised settlements and a sample of four — a number, not a result. So the position is reported as at 1 September, and accuracy is measured from 1 July over 90 days, where 58 settlements exist:

| | scheduler | pay-at-credit-term |
|---|---:|---:|
| amount error | **0.2%** | 0.2% |
| scored on | 55 payables | 33% of forecast value |

**The forecaster may read settlements dated on or before the as-of date, and never one after.** History is fair; the future is the answer key. The scorer lives in `/scripts` and reads exactly what the forecaster cannot — the same wall that keeps `GroundTruth` out of the services tree, and a test asserts the source never filters `settledOn` forward.

Two things this table deliberately does *not* claim:

- **The two bases tie on amount by construction** — what is owed does not depend on when it is paid. The residual is five of the six planted overpayments; the sixth sits on a payable the scheduler dated outside the window.
- **Timing is not scored at all.** The batch draws settlement dates as invoice date plus a uniform 10–45 days, independently of the scheduling decision. An earlier version of this report showed the scheduler beating the baseline by 25% on weekly timing error — the most quotable number in the section, and pure noise. It was removed rather than banked (D62).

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
| a spent daily quota is not retried | the two kinds of 429 are told apart by quota name, tested on both real bodies |
| exactly one payment after a crash | chaos test at all five state transitions, counted at the provider |

**417 tests**, including property tests (money never loses a rupee across splits), a chaos suite, and structural guards.

---

## Deliberate simplifications — stated, not hidden

- **This is the purchase-to-pay side of a ledger, not a general one.** There is no receivables cycle, no revenue recognition, no depreciation and no provisions. Accounts 1400, 4000, 5000, 5200 and 5300 exist in the chart and carry **zero postings** — left unused rather than half-filled, because a half-built revenue cycle would be worth less than an honest absence. Two loops are closed and measured; the rest is named here.
- **There is no authentication, and this runs single-tenant on localhost.** Naming it rather than implying otherwise: there is no login, no session, no tenant boundary, and no per-user authorisation anywhere. Every view is read-only against one company's books, and the one endpoint that writes nothing but *spends money* — `/api/ask`, which reaches a paid model on each call — is rate-limited to 10 requests per minute per caller with a 500-character cap, so a stuck loop cannot burn the day's quota. That limit is in-process and per-instance: it is a **cost guard, not a security control**, and the forwarded IP it keys on is spoofable. Exposing this to a network needs real auth, an entity dimension on every account, and the limit moved to Redis or the edge.
- **No real payout was made.** The payout provider is simulated. It is modelled as an idempotent sink — the property real providers guarantee and the one the client design rests on — so a client that pays twice cannot pass the chaos test. Real Razorpay adds auth, webhooks and settlement timing.
- **The batch is synthetic**, with planted and labelled discrepancies. That is what makes the clearance rate measurable at all. The governing rule is *no unlabelled deviation*: every difference between order, receipt and invoice is either recorded in ground truth or does not exist. The batch is consequently cleaner than reality.
- **Detection at 100% is a property of the development seed**, not a claim about production. Across three unseen seeds the cost is 1–3 needless reviews per 200 invoices, and one clearance that ground truth calls a miss and the tolerance policy calls correct. `npm run robustness` regenerates the range.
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
npm run metrics -- --with-ai      # adds live triage + evals, ~16 min
npm run robustness                # same code on three unseen seeds, no API calls
npm run import -- data/sample --dry-run   # validate a real batch, write nothing
npm test                          # 417 tests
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
| Q&A evals, 40 questions | 401s |
| **total** | **940s** |

**Cost is reported per stage, not blended.** Triage is ₹0.0273 per invoice across 200 invoices; Q&A is ₹0.0514 per question across 40. Adding them and dividing would give a number that answers neither question.

Both are **measured, not remembered**. Each run writes its own token counts, and the report converts them at the published rate — so a stage that has not run shows `not measured` rather than a price, and the call count sits beside the cost. These two figures were constants until Phase 11, which meant a run that triaged 35 of 112 exceptions still printed a price labelled "112 exceptions" (D65).

The 514s for triage is **rate limiting, not compute** — the free tier allows 15 requests/minute, and the model itself answers in about a second. A paid key runs the same 112 exceptions in under two minutes.

`npm run metrics` resets the database, regenerates the batch from seed 42, runs the GR/IR loop, scheduling, netting, 91 daily jobs and the monthly close, then prints every figure in this README.

AI figures come from **gemini-3.1-flash-lite**. The free tier caps at 15 requests/minute and 500/day per model, which is why a full triage pass takes about ten minutes — the run is rate-limit-bound, not compute-bound. A paid key runs the same batch in well under a minute.
