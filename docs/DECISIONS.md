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

**D16 — `reversesOnDate` is set when the original is created, never by an update**
The reversal needs a back-reference and the original needs a forward one. Writing
the original, then updating it to record its reversal date, would make journals
mutable at exactly the moment P2 says they must not be. The date is derivable from
the resolved period key before the insert, so both are written once.

**D17 — Periods are created OPEN on first use**
`post()` treats a period row that does not exist as open, and creates it at insert
time. The alternative is a bootstrap step that must run before the first entry of
every month; Phase 6 runs a daily job 30× across a month boundary and would trip on
it. A period becomes meaningful only once something is posted into it or it is
locked. Cost: no month can be pre-emptively closed before anything lands in it.

**D18 — `trialBalance.ts` is a fourth file in `/src/ledger`**
ARCHITECTURE §4 lists three. Gate 2 measures the trial balance, Gate 6 blocks the
period close on it, and §9.2 exposes it as `getTrialBalance` — one implementation
reading only from journal lines beats three. It derives every figure from
JournalLine rather than a cached balance column, because a cached balance drifting
from the journals is the exact failure a trial balance exists to detect.

**D19 — `DiscountOffer` added to the data model**
ARCHITECTURE §6 has no discount model, but Phase 3's generator scope names
discount offers and Phase 7a evaluates them against the hurdle. Modelled per
invoice as `{discountBps, payWithinDays, expiresOn}` rather than per vendor,
because a real offer is made on a specific invoice and expires.

**D20 — No unlabelled deviation in the generated batch**
Every difference between a PO, a GRN and an invoice is either planted and recorded
in GroundTruth, or absent. Realistic-looking noise nobody labelled — a stray
partial delivery, a rounding slip — would strand invoices in Phase 4 that no label
explains, and the clearance rate would silently be measuring the generator's
sloppiness rather than the system's judgement. Cost: the batch is cleaner than
reality. Tests assert it in both directions — clean invoices reconcile exactly,
and each structural discrepancy appears on exactly the invoices labelled with it.

**D21 — Description mismatch is modelled per vendor, not per line**
Ten of 25 vendors invoice from their own catalogue, so every line of their
invoices carries both a different SKU code and different wording from the order.
Per-vendor matches how real suppliers behave, and it means ~42% of the batch
cannot be matched on SKU equality at all. It is recorded as a GroundTruth flag
rather than an ExceptionType because a reworded invoice is not an exception — it
is a *clean* invoice that no rule engine can recognise as clean. That distinction
is the argument for the AI being load-bearing.

**D22 — Invoice-line-to-PO-line match is never generated**
`InvoiceLine.poLineId` is null for all 496 lines out of the generator. The match
is what Phase 4 and Phase 5 have to work out; writing it in the seed data would
hand the system its own answer key. A test asserts every line starts unmatched.

**D23 — Invoice line order is shuffled in the generator**
Emitting invoice lines in purchase-order sequence made "match line i to line i" a
rule that solves the entire matching problem, including every reworded invoice.
Shipping that would have made Phase 5 provably decorative. The alternative —
building a matcher that declines to use position — would be rigging the
comparison in the other direction. 73% of multi-line invoices now arrive out of
order. Reordering is presentation, not a discrepancy, so no label changes.

**D24 — An invoice that fails its own arithmetic is quarantined, never posted**
`Dr subtotal + Dr tax = Cr total` does not balance when the face total disagrees
with its own components, so `ledger.post` rejects it. That is the invariant
working. Rather than route around it with a suspense account, TOTAL_MISMATCH
invoices are quarantined before the ledger — matching the ingestion path in the
system flow ("Quarantine · never partial-post"). They count as unresolved, not
cleared. 10 of 200 in the current batch.

**D25 — One residual per PO line, aggregated across every invoice billing it**
Not one per invoice. A duplicate invoice bills the same PO line twice, and the
balance stranded in 2100 is receipts less *everything* billed against them.
Per-invoice residuals would let a line be invoiced twice and reconcile twice,
which is the failure GR/IR exists to catch. Surfaced as a unique-constraint
violation the first time the loop ran.

**D26 — Aging is dated from when the mismatch became visible**
The later of goods accepted and invoice received, not the moment the
reconciliation job ran. Dating from the run put all 65 stranded lines in the 0-7
bucket and made the register say nothing. Now spread 17 / 34 / 14 across
8-30 / 31-60 / 60+.

**D27 — Rules already achieve 100% detection on this batch; the AI's job is classification**
Measured, not assumed. Under the default policy the deterministic loop clears
110/200 with zero false clears and zero needless reviews — precision and recall
both 100% on *detecting* that something is wrong. On naming *what* is wrong it
gets 85.6% (77/90 invoices with an exactly correct type set). The 13 failures are
all the same shape: when a line fails to match, "a charge nobody ordered" and
"the vendor's wording for a price variance" are indistinguishable by rule.

That is the honest brief for Phase 5, and it is narrower than CONTEXT.md assumes.
Detection should be deterministic — CONTEXT.md itself warns against the AI doing
arithmetic a rule could do. The measurable gap is 85.6% type accuracy, plus the
4.8% of reworded lines the scored matcher misses. If Phase 5 cannot beat 85.6%,
that is the finding and it gets reported.

**D28 — Gemini rather than Anthropic, behind a `TriageAgent` interface**
The available credential is a Gemini key. Nothing in CONTEXT.md or the Track 04
brief requires a particular provider — what is judged is the propose → verify →
apply discipline, not the vendor. The swap cost one file because the model was
always behind an interface. Cost: the structured-output call shape is Gemini's
(`responseSchema` / `responseMimeType`) rather than portable.

**D29 — Raw fetch, no SDK, for the model client**
The wire shape was verified live against the API before any code was written,
and retry/pacing had to be ours regardless — the endpoint returns transient 503s
and enforces a per-day quota with its own `RetryInfo`. `adapters/gemini.ts` is
~60 lines and adds no dependency to the AI layer.

**D30 — Structural exception types are never auto-applied**
PRICE_VARIANCE, QTY_VARIANCE_SHORT and QTY_VARIANCE_OVER can clear themselves
under a confidence and rupee limit. MISSING_PO, DUPLICATE_INVOICE, MISSING_GRN
and EXPIRED_PO never can, at any confidence: each is a question about whether the
invoice should be paid at all, and that is a person's decision. This lowers the
auto-apply rate, and the lower number is the correct one.

**D31 — The verifier rejects the impossible, not the merely wrong**
Each ExceptionType has a necessary condition decidable from the bundle — a price
variance requires the billed rate to differ from the agreed rate; an expired
order requires the invoice to post-date validity. The verifier checks those, plus
that every cited figure appears in the evidence and that the residual recomputes.
It cannot adjudicate between two types whose preconditions both hold — that
ambiguity is precisely the judgement the model is there for. Stated plainly
because a verifier claiming more than it does is worse than none: rejected
proposals therefore still reach a human rather than being discarded.

**D32 — The tests never call the API**
`TriageAgent` is an interface and the suite drives a deterministic stub. A suite
that needs a live key is a suite that stops being run — and the free-tier quota
below would make it flaky regardless.

**D33 — The evidence bundle was starving three exception types**
First measured run scored 75.6% against the rule engine's 85.6%. The cause was
not the model: for invoice-level exceptions the bundle carried a subtotal, a tax
figure and no lines at all, because `matchedInvoiceLineIds` was sourced from a
residual that is null whenever `poLineId` is null. It also never carried the twin
invoice (making DUPLICATE_INVOICE unidentifiable by construction) nor the
expected tax. TAX_MISMATCH and DUPLICATE_INVOICE both scored 0% recall. The
bundle now carries every invoice line, every order line with its GST rate,
`duplicateOf`, and `taxCheck`. Both types went to 90% and 100%.

The model's own rationales diagnosed this — "no line items are provided for
verification". Worth remembering: when the score is bad, read what it said, not
just what it scored.

**D34 — The prompt and the verifier disagreed about what "the evidence" meant**
The prompt said cite integers appearing verbatim in the evidence; the verifier
enforced membership of the `figures` array. A year read out of "2026-08-01" is
verbatim in the evidence and absent from `figures`, so correct EXPIRED_PO
classifications were being rejected for citing 2026. The prompt now names the
array as the complete allowlist. Same shape of defect as D33: the contract and
its enforcement drifted apart.

**D35 — Six rejections are the verifier's conservatism, and they stay**
In the final run the model proposed a correct type on 112 of 112 exceptions. The
verifier rejected six of them, costing 6.6 points of exact-set match:
 · 4 × PRICE_VARIANCE where matching failed, so there is no matched line to read
   a rate from and no way to confirm a rate difference.
 · 2 × a figure cited outside the allowlist.
Loosening either check would raise the headline number by weakening the guarantee
that makes it worth reporting. They are left in place, and the rejected
proposals go to the human queue where a person can see the model was right.

**D36 — Confidence calibration is not measurable on this batch**
Every one of 112 proposals landed in the 0.95–1.00 bucket at a mean of 0.98, and
every one named a correct type. The bucket is perfectly accurate, which sounds
good and is nearly useless: the model does not vary its confidence, so there is
no spread to calibrate against. Reported as a limitation rather than dressed up
as a 100% calibration result. Getting a real calibration curve needs harder or
ambiguous cases than a batch where the evidence determines the answer.

**D37 — Weekly cadence cut, its sources folded into monthly**
PHASES.md makes weekly conditional on Phase 5 finishing early. It did not. The
ESTIMATE sources weekly would have owned move to the monthly close, which already
reverses. No source is left unowned — `SOURCE_OWNER` in jobs/runner.ts is the
single register and `assertOwnedBy` throws if a cadence reaches for a source it
does not own.

**D38 — Prepaid balances are recognised before they are amortised**
The first daily replay drove account 1200 to *negative* ₹6.79L: the job credited
a prepaid asset every day that nothing had ever debited. Amortisation without
recognition is halfway through a transaction. The daily job now posts
Dr 1200 / Cr 1000 on the contract's start date (EVENT — the payment happened),
and 1200 holds the unconsumed remainder, ₹14,56,899 at the end of the window.

**D39 — An idempotent no-op still advances the watermark**
`post()` returned the prior entry at step 3, before step 6. So when GR/IR events
had already been posted by another path, every daily replay hit the no-op and the
GRIR_EVENT watermark was never written at all — the job re-scanned the entire
window every day, 91 times, saved only by the key check. A no-op means the entry
exists, so the work the mark describes is genuinely done. The advance now happens
on both paths, and never moves a mark backwards.

**D40 — Job entry counts are measured from the ledger, not from attempts**
The daily runner reported 19,185 entries against 1,163 actual rows, because it
counted every `post()` call including no-ops. A replay that posts nothing is not
a workload. Counted before-and-after from the journal instead.

**D41 — `Settlement` is the Phase 7→8 seam, not a stub**
Gate 7 needs an overpayment, and overpayments come from payments — but payment
execution is Phase 8, which CONTEXT.md lists as cut-first. `Settlement` records
what the provider says it moved, which is exactly the input the hourly reconcile
job compares against the ledger in ARCHITECTURE §10. The generator writes them
today; Phase 8 populates them from real confirmations. Nothing downstream
changes.

**D42 — Compliance is a hard override, evaluated after yield**
`decide()` computes the APR, checks it against the hurdle, and only then asks
whether taking the offer would breach a statutory date. If it would, the offer is
forfeited outright — no weighting, no score. A scheduler that trades a compliance
breach for basis points looks clever until it is a penalty. Measured: 7 offers
forfeited, worth ₹5,661.

**D43 — What compliance costs is reported, not hidden**
The first run showed "given up for compliance ₹0" while forfeiting 7 offers,
because the forfeit branch never computed the value. That makes the override look
free. `discountForfeitedPaise` now records what was surrendered, so the P7
guarantee has a price attached to it.

**D44 — Deduction preserved is reported only where the regime binds**
₹7,59,838 is the tax effect over the 66 MSME-covered payables, not over all 190.
Quoting it batch-wide would credit the scheduler for invoices no regime was ever
going to disallow. The 100% compliance figure is also flagged as true *by
construction* — the gate forces it — rather than presented as an achievement.

**D45 — Three guards on netting, at three levels**
`UNIQUE(debitNoteId, payableId)` at the DB, `assertWithinFace` in the domain, and
a CAS claim on the note's applied total in the service. Belt and braces on SQLite
(D7), but written for Postgres where two schedulers really can reach one note.
Tested: three payables of ₹400 against a ₹500 note apply ₹400 + ₹100 and the
third gets nothing.

**D46 — The provider simulator is an idempotent sink, not a mock**
`adapters/razorpay.ts` keys payouts by idempotency key and returns the same
payout on a repeat. That is the property real providers guarantee and the one the
whole client design rests on. A mock returning whatever the test asked for would
let a client that pays twice pass Gate 8. Its injected timeout also records the
payout *before* failing — because that is the trap: a timeout means the outcome
is unknown, not that nothing happened.

**D47 — Recovery probes; it never re-sends**
After a crash an attempt in CREATED is indistinguishable from one in SUBMITTED —
the process died without recording what it did. There is no way to tell from our
own state, so the recovery path asks the provider. The only branch that permits
sending again is the one where the provider says it never heard of the key, and
that is legitimate because it was told to us rather than assumed.

**D48 — Gate 8 counts payouts at the provider, not in our own tables**
Our records agreeing with themselves proves nothing; the failure being guarded
against is money leaving twice while the books show one payment. Every chaos
assertion counts `provider.ledger()` and then requires our journal count to equal
it.

**D49 — A claimed-but-unattempted payable is released, not left in PAYING**
Found by the chaos test. A crash between the CAS claim and the attempt row
leaves a payable in PAYING that the CAS will not re-claim and the probe has no
key to ask about — stranded silently and never paid. Releasing it is safe because
submission happens strictly after the attempt is written, so nothing can have
gone out. Runs last in reconcile, after the probe pass has claimed everything it
owns.

**D50 — A hand-written index needs a test, because migrations forget it**
Dropping the unused `attemptCount` column silently deleted the partial unique
index that enforces one live payment attempt per payable. SQLite implements
DROP COLUMN by rebuilding the table, and Prisma restores only the indexes present
in the schema language — that index is raw SQL from the first migration, so it
vanished. The chaos suite caught it immediately. It is now re-created in the
offending migration and asserted by `tests/invariants/partial-index.test.ts`.
Any future rebuild of PaymentAttempt must re-add it.

The general lesson: a guarantee expressed outside the schema is a guarantee the
schema tool will eventually remove.

**D51 — The catalogue is an allowlist, and parameters are untrusted input**
Twelve functions, each with a closed schema and bounded fields. A tool name
outside `TOOL_NAMES` has no code path and there is no generated SQL to fall back
to. Parameters arrive from a language model, so they are validated exactly as any
other untrusted input: strictly, at the boundary, throwing with a message that
names what was wrong. `getGrIrAging({minDays})` selects among *fixed* buckets
rather than accepting an arbitrary window — the model chooses from a menu, it
does not compose a query.

**D52 — The provenance gate suppresses; it does not caveat**
An answer containing a figure absent from the tool result is withheld entirely.
Showing it with a warning would be worse than showing nothing, because a figure a
controller cannot trace will be acted on regardless of the warning attached to
it. The tool result survives suppression so the defect stays diagnosable.

**D53 — The gate's small-number allowance is a deliberate, narrow hole**
Ordinals up to 10, the number 100, and plausible years pass without support,
because "the top 3 vendors" is ordinary prose and suppressing it would reject
correct answers for saying "third". Nothing above 100 passes unsupported, so no
monetary amount can slip through. A test pins that: 4500 against figures [1,2,3]
is rejected.

**D54 — The gate was adjusted twice after measurement, and both times it was
number *extraction* that was wrong, not the rule**
Stated plainly because tuning a verifier against the eval that scores it is how
verifiers stop meaning anything.
 · Run 1 suppressed three correct answers: "31-60" read as 31 and −60, dates read
   as negatives, and "43B(h)" read as 43. The parser was treating separators as
   minus signs and identifiers as quantities.
 · Run 2 suppressed one: a tool truncates its row list to 20 without declaring
   that count as a figure, so a narration saying "20" was quoting the result.
Neither change loosened what counts as a figure — a bare amount is still checked
against the result, and the fabricated-figure tests still pass unchanged.

**D55 — One eval miss is an ambiguous golden, and it stays a miss**
q19 "What is the bank balance?" expects `getCashPosition`; the model chose
`getAccountBalance({accountCode: "1000"})`. Both return the identical figure,
because account 1000 *is* the bank. The golden set is ambiguous there, not the
model wrong — but relabelling the expected answer to match the output is how eval
sets stop measuring anything, so it is left scored as a miss.

**D56 — The suite is capped at 4 workers with generous timeouts**
Several suites drive a real SQLite database through `ledger.post`, one
transaction at a time, and each worker shells out to `prisma migrate deploy` to
seed its template. Under full parallelism they contended for the disk and blew
vitest's 5s default, producing failures that came and went between runs. Capped
and given room. A determinate suite is worth more than a fast one — a flaky red
is indistinguishable from a real regression, and Gate 10 asks for numbers
regenerated reproducibly from a clean database.

**D57 — Triage annotates the exception register, so metrics need no API calls**
`ExceptionRecord` carries aiProposedType, aiConfidenceBps, verifierResult and
resolution. Triage now writes them. Without that, every AI figure in the report
would require 112 live calls to regenerate, and Gate 10 asks for numbers
reproducible from a clean database. `--with-ai` re-runs triage when a fresh pass
is wanted.

**D58 — The metrics harness disagreed with Phase 5, and the harness was wrong**
Metrics reported AI and rules at an identical 89.2%; Phase 5 had independently
measured 92.2% against 85.6%. The cause: a line-level exception knows its PO, not
its invoice, and scoring resolved it via `poLine.poId` against ground truth keyed
on invoice id. Every line-level row fell out — 65 invoices scored instead of 90 —
and because AI and rules lost the same rows, they collapsed to the same figure.

Nothing crashed, no test failed, and 89.2% is a believable number. It was caught
only because the same quantity had been measured twice by different routes and
the two disagreed. That is the argument for computing a headline figure through
two independent paths: the disagreement is the signal.

**D59 — AI cost is reported per stage, never blended**
Triage costs ₹0.0273 per invoice over 200 invoices; Q&A costs ₹0.0513 per
question over 40. Summing them and dividing by invoice count gives a number that
answers neither question. The README carries both, labelled with what each covers.

**D60 — The 514s triage figure is rate limiting, not compute**
The free tier allows 15 requests per minute; the model answers in about a second.
Reporting 514s as throughput without that context would misrepresent the system's
speed by an order of magnitude, so the README says which of the two it is.

**D61 — The books are opened with a cash balance, because a cash position needs one**
Until Phase 11 nothing ever posted an opening balance, so account 1000 started at
zero and every payment drove it negative. The books balanced perfectly and the
cash position was meaningless: `getDisbursableCapacity` — the tool the Ask view
answers "how much can we safely spend?" with — returned minus ₹1.09 crore.
`JournalSource.OPENING_BALANCE` had been in the schema since Phase 0 and had
never been posted; this is what it was for. ₹1.5 crore, Dr Bank / Cr Equity,
classed EVENT because an opening balance is a fact carried forward, not an
estimate. Written first as `15_00_00_000` — which reads aloud as ₹1.5 crore and
is a tenth of it. Caught only because the bank stayed negative afterwards.

**D62 — Forecast timing is not scored, because this batch cannot score it**
The generator draws `settledOn` as invoice date plus a uniform 10–45 days,
independently of the scheduling decision; measured against `scheduledPayDate` the
spread is mean −5.2 days, sd 21.3. Any week-accuracy figure would therefore be
measuring the generator's random number source, and any margin over the baseline
would be luck. The first version of this report showed the scheduler beating the
baseline on weekly timing error by 25% — a win that was pure noise, and would
have been the most quotable number in the section. Amount is scoreable on this
data; timing is not, and the report says so rather than banking the margin.

**D63 — A forecast is scored on the population that has an outcome, and says so**
Only 60 of 200 payables are ever settled, so scoring the whole forecast against
the settled total charges the forecaster for outcomes the batch never produced —
it read as 65.4% error when most of that was absence, not inaccuracy. The scorer
restricts both sides to payables that settled, and reports coverage (33% of
forecast value) beside the error so the restriction is visible rather than
flattering. The residual, ₹6,316, is five of the six planted overpayments; the
sixth sits on a payable the scheduler dated outside the window. Reconciling that
₹456 gap is what proved the measurement was doing what it claimed.

**D64 — The backtest origin is 1 July, not the as-of date**
Forecasting from 1 September leaves 23 days of realised settlements and a sample
of four, which is a number rather than a result. The position is reported as at
1 September because that is when the question is asked; accuracy is backtested
from 1 July over 90 days, where 58 settlements exist. Two origins, because
"where is cash now" and "is the forecast any good" are different questions and
only the second needs outcomes ahead of it.

**D65 — Cost is measured by the run that spent it, never pasted into the report**
The two AI cost figures were constants in the metrics harness: `triageUsd = 0.0621`,
`evalsUsd = 0.0233`. They printed unconditionally, so a run where 35 of 112
exceptions were triaged still reported a price labelled "112 exceptions", and a
run that asked no questions still quoted a Q&A cost. The README's own claim that
`npm run metrics` "regenerates every number below" had exactly two exceptions,
and they were the two nobody would check.

Token counts now live in `ModelUsage`, written by the run that spent them and
keyed on stage so a re-run replaces rather than accumulates. The report converts
to rupees using the published rate in `adapters/gemini`. Three consequences, all
deliberate: a stage that has not run has no row and no price is quoted for it;
`calls` records how many requests actually reached the model, so a quota-starved
run cannot be priced as a complete one; and `db:reset` clears it, because after
a reset no AI has run and there is nothing to claim.

The alternative was a JSON artifact outside the database. Rejected: it would
survive `db:reset` and let the report quote a cost for work that no longer had
any results to show for it.

**D66 — Eval accuracy is persisted, because the report could not regenerate it either**
Fixing the hardcoded cost constants (D65) surfaced the same defect one layer up.
`npm run metrics -- --with-ai` runs evals as a child process with piped stdio, so
its accuracy went to a stream nobody read. The README quoted 97.5% tool selection
and 95.0% correct parameters, and the report that claims to regenerate every
number in the README regenerated neither.

Results now go to `EvalRun`, one row per router. The keyword baseline is written
*before* the `--router keyword` early return, so a run that spends no API calls
still leaves the baseline on record — a model score with nothing to read it
against is the one thing P6 does not allow. `answered` and `suppressed` are
nullable and null for the baseline, which routes but never narrates and therefore
has nothing to pass or fail the provenance gate. Recording zero there would read
as "suppressed everything" rather than "was never asked to".

**D67 — The system is measured on seeds it has never seen**
Every headline in this project is measured on seed 42, and seed 42 is the batch
the matcher was developed against. "You planted discrepancies your own code knew
where to find" is the fair objection, and it cannot be answered by argument.
`npm run robustness` regenerates under other seeds, changes nothing else, and
prints the same figures side by side.

    seed   cleared  wrongly cleared  ₹ at risk  needless  precision  recall
    42*      55.0%                0         ₹0         0     100.0%  100.0%
    7        54.5%                0         ₹0         1      98.9%  100.0%
    99       54.0%                0         ₹0         2      97.8%  100.0%
    2026     54.0%                1       ₹462         3      96.7%   98.9%

What moves is needless review: 0 to 3 invoices in 200. What does not move is
money at risk — three of four batches clear nothing they should not.

The first write-up of this called the precision drop "what mild overfit looks
like". That was wrong, and it was wrong because the sweep printed precision
without printing the false-strand count that explains it. Adding the column
showed the drop is entirely needless review, not money escaping. Seed 2026's one
false clear is a 375 bps price variance on onions against a 500 bps band for
volatile produce: the system cleared it because it is configured to, and ground
truth calls any planted variance a discrepancy regardless of materiality. A
disagreement about what "wrong" means, not a matcher failure.

It is still counted against the system in the table, because grading yourself on
your own definition of the answer produces a number nobody can argue with.

The AI's classification margin does shrink on unseen data: +6.7pt on seed 42,
+3.3pt on seed 7. Still ahead, half the margin, and 3.3 is the safer expectation
to quote.

The sweep restores seed 42 in a `finally`, because the first run died partway
through on a transient 429 and left the database generated but half-built — no
schedule, no accruals — which every later command would have read as the real
state of the project.

**D68 — What the verifier costs is printed, not asserted**
"Is this really an agent?" is a fair question about this architecture: two model
call sites, both constrained, no planning loop, no iterative tool use. The answer
is that constraining the model is the point — the track's premise is that
verification capacity is the bottleneck, and an action space you can enumerate is
one you can verify. But that is a principle, and a principle with no number
attached is indistinguishable from an excuse.

So the report now prints the AI score with the verifier switched off beside the
score with it on. The difference is what the guarantee costs: six proposals
refused, and kept refused — four where matching could not confirm a rate, two
citing a figure absent from the evidence. Relaxing either check raises the
headline by removing the reason the headline is worth quoting.

Implemented as a third scoring pass in readback.ts rather than a remembered
figure, so it moves when the model or the checks move.

Measuring it immediately caught an error. The README had claimed "those rejections
cost 6.6 points" for weeks. The measured cost is 4.4: unverified scores 96.7%
(87/90) against 92.2% (83/90) verified. 6.6 is the AI-vs-rules delta — 92.2 less
85.6 — which had been conflated with the verifier's cost. Two different
subtractions that look alike, wrong in the direction that flattered the argument,
and undetectable in a document nothing regenerates. That is D65 wearing different
clothes, and it is why the figure is now computed on every run.

**D69 — The model's contribution is stated as a delta, including where it is zero**
"AI Finance Controller" promises more than this system delivers, and the parts a
finance team would be betting on — ledger, matcher, verifier, payment path,
accrual engine — contain no model at all. Left implicit, that reads as a hole a
reviewer found. Stated first, it reads as scope.

The README now carries the whole contribution as a table of deltas against the
deterministic alternative: classification +6.6pt, tool selection +22.5pt,
parameter extraction +37.5pt, detection +0, decisions never. The two rows worth
more than the other three are the last two. Detection is a solved rules problem
here, so routing it through a model would be slower, dearer and worse; and no
model output reaches a journal at any point.

Parameter extraction is the largest gap and the clearest argument for using a
model at all: a keyword router matches "aging" but cannot read "more than 30
days" and produce minDays: 31. A narrow contribution, honestly bounded, beats a
broad one nobody can check.

**D70 — A 429 means two things, and only one of them is worth retrying**
Per-minute throttling (15/min) clears in seconds; daily exhaustion (500/day)
clears at midnight Pacific. Both arrive as HTTP 429 RESOURCE_EXHAUSTED carrying a
RetryInfo of a few seconds, so obeying RetryInfo blindly means six attempts
against a wall that will not move for hours. That is what turned a 514-second
triage pass into 5,325 seconds, and what made the chat view hang for a minute
before admitting failure.

The two are separated by the quota's name — `...PerDay...` or a metric ending
`_per_day` — not by the limit value, because 500 is a tier detail that changes on
a paid key while the name is the contract. Daily exhaustion now throws
`QuotaExhausted` immediately and the API returns 503 with an explanation rather
than a 500 that reads as "the system is broken" when the books are fine.

Tested against both real response bodies, kept verbatim, because the whole risk
is that the two look identical at a glance.

**D71 — The endpoint that spends money is rate-limited; the rest is stated as open**
`/api/ask` reaches a paid model on every call, so an unbounded endpoint is a
cost-amplification hole rather than merely a load problem — a loop against it
burns the day's quota in minutes and takes the demo with it. Ten requests per
minute per caller, 500 characters per question, both refused before any work.

What it is not: security. The limit is in-process, dies with the instance, would
not hold across replicas, and keys on a forwarded IP that anyone can set. There
is no authentication anywhere in this project and no tenant boundary. The README
says so in the simplifications section instead of leaving a reviewer to find it,
because an unstated gap reads as an oversight and a stated one reads as scope.

**D72 — An unknown filter shows everything; an unbounded map is named, not fixed**
Two judgement calls from the verification pass, both about what a guard should
do when it cannot do the obvious thing.

`?type=` on the exception queue was cast straight into the Prisma query, so any
value that was not an `ExceptionType` returned a 500. Checked against the
generated enum instead, and an unrecognised value falls back to the unfiltered
queue rather than 404 — a stale link after an enum rename should show the queue,
not an error, and the queue is the page's whole point. Checked with
`Object.hasOwn`, not `in`: `in` walks the prototype chain, so `?type=toString`
would have passed the guard and 500ed exactly as before.

`MAX_TRACKED_KEYS` in the rate limiter was commented as a bound and is not one —
the sweep reclaims expired windows, so a burst of live keys grows the map past
it. Bounding it properly means evicting a live caller, which hands an attacker a
way to clear someone else's window: a worse failure than the memory it saves,
for a guard already stated as per-instance and spoofable (D71). The comment now
says what the number does. Same principle as D65 and D68 — the fix for a claim
the code does not support is usually the claim.

**D73 — An empty confusion matrix is not a perfect one**
Asked what happens if an evaluator loads real data, the answer turned out to be
that the report lies. `scoreEvaluation` skipped unlabelled invoices before it
counted anything, so 200 real invoices produced `0.0% cleared, 0 wrongly
cleared, ₹0 at risk, 100% precision, 100% recall`. Measured, not reasoned: the
true clearance on that same batch is 55.0%.

Two faults compounded. `clearedCount` was incremented below the label check
while `clearanceRate` divided by every outcome — a filtered numerator over an
unfiltered denominator. And `precision`/`recall` fell back to `1` when nothing
was flagged, which is a fine convention for a labelled batch that happened to
flag nothing and a catastrophic one for a batch with no answer key at all.

The split now follows what is knowable. What the policy DID — cleared, stranded,
quarantined — needs no labels and is counted for every invoice. Whether it was
RIGHT is `null` without them, and every display renders that as an em dash
rather than a zero. `labelledCount` is on the score so a caller cannot print an
accuracy figure without first seeing how much of the batch it covers, the same
way `coveragePct` works in score-cash.ts (D62).

It never crashed. That is what made it dangerous: silence would have been
honest, and instead the most flattering possible reading was the default one.
Guarded by tests/scoring/unlabelled.test.ts, including the partial-labelling
case, where clearance must count the whole batch and precision only the labelled
part.

**D74 — Real data goes in through the front door, and takes its labels' absence with it**
An evaluator's first question about a reconciliation engine is whether it will
read their data. Until now the honest answer was no: rows entered only through
`npm run gen`, and there was no other door.

`npm run import -- <dir>` takes seven CSVs keyed on business identifiers — a PO
line cites `po_number` and a line number, an invoice cites a vendor's GSTIN —
and produces the same `Dataset` the generator does, so `persist()` writes it and
nothing downstream learns where the rows came from. `groundTruth` comes back
empty, which is the whole reason D73 had to land first.

What it refuses is what would break the pipeline, and the sharp one is
commodity. `gstBpsFor` throws on an unknown value and runs while loading every
batch, so a single unrecognised commodity would take down the entire GR/IR pass
rather than one row. Also refused: references to rows not in the file, amounts
past the Int32 money column, and dates like 2026-02-31, which `Date.parse`
otherwise accepts and silently rolls into March. Every problem is reported in one
pass with its file and line, because making an operator rediscover them one run
at a time turns a ten-minute import into an afternoon.

What it deliberately does not refuse is bad accounting. An invoice whose total
contradicts its own subtotal and tax loads happily — detecting that is the
system's job, and an importer that only accepts clean data proves nothing about
a reconciliation engine. `partialDelivery` is derived from the quantities rather
than asked for, on the principle that a field the operator can contradict is a
field that will eventually be wrong.

Two things fell out of building it. `npm run metrics` always began with
`db:reset` and `gen`, so running it after an import would silently replace the
imported batch with seed 42 and produce a report that was correct about entirely
the wrong data; `--no-regen` reports on what is loaded. And `scripts/grir.ts`
turned out to carry its own copy of the D73 fault in its policy table — found
only by running the importer end to end, which is the argument for doing so
rather than trusting that a fix applied in one place was applied everywhere.

The CSV reader is written rather than installed: forty lines against a transitive
tree, handling quoted fields, embedded newlines, CRLF, and the UTF-8 BOM Excel
writes by default, which silently corrupts the first column name if nobody
strips it. Rupees convert to paise by string arithmetic, never a float —
`Math.round(parseFloat("8.115") * 100)` is 811, and money is created exactly
once, here.

**D75 — The GST rate is a fact about the line, not a lookup from a table of ten**
The importer landed refusing any commodity outside `COMMODITY_GST` — the ten a
grocery wholesaler buys. The reasoning was sound and the result was useless: an
evaluator with steel, textiles, pharmaceuticals or a freight line would have had
every purchase-order line rejected, which is most evaluators. An importer nobody
can import into answers the question it was built for in the negative.

The block was real, though. `gstBpsFor` throws on an unknown commodity and is
called while loading every batch, so the rate genuinely had to come from
somewhere. It had nowhere to come from because it was never stored — derived
fresh from the commodity on each load.

So `POLine.gstBps` now holds it. That is the more honest model anyway: real GST
is per-HSN and changes by notification, so a rate is a fact about a line at a
point in time rather than a property of the word "RICE" forever. The generator
fills it from the same table it always used, `loadBatch` reads the column instead
of calling the lookup, and one throw leaves the batch-load path.

An imported line takes the table's rate when the commodity is known, its own
`gst_bps` when it is not, and is refused when it declares one that contradicts
the table — a contradiction is not a preference, and which side is right is not
the importer's to guess. Rates are basis points and capped at 10,000, which
catches the operator who typed 18 meaning eighteen percent.

`data/sample` carries a FREIGHT line at 1800 bps precisely so the capability is
demonstrated rather than merely tested. It reconciles clean, which is the proof
that matters: the declared rate reaches the tax check, and a wrong one there
would raise TAX_MISMATCH on an invoice that is correct.

**D76 — The credit term runs from whichever clock the contract names, and may not have started**
`Vendor.creditBasis` is `INVOICE_DATE` or `GRN_ACCEPTANCE`. Both are ordinary
terms in Indian B2B, so hardcoding either is wrong for half the vendors. The
statutory clock is deliberately *not* part of the choice — it always runs from
acceptance — and that asymmetry is the point: an `INVOICE_DATE` vendor can owe by
law before they owe by contract, which is the reason two clocks exist at all. On
seed 42 the statutory date binds first on 51 payables.

The hard part is not the branch, it is the absence. A `GRN_ACCEPTANCE` vendor
whose goods have not arrived has **no** credit due date. Not a far-future date,
and emphatically not the invoice date: the term has not started. Defaulting it
would produce a payment plan that reads as compliant for a clock that is not
running — the most dangerous kind of wrong number, because it looks like an
answer.

So `Payable.creditDueDate` is nullable and `DualClock` is a discriminated union
rather than a record of nullable fields. The invariant is real: no acceptance
means neither clock has started, so when the credit date is absent the statutory
one is too. Encoding that in the type means a caller who has ruled out the
undetermined case gets real Dates from then on, with no assertion to forget and
no `??` that could quietly invent one.

Every reader states what it does with the absence. The scheduler refuses the
payable and says why; it becomes `BLOCKED`, not `SCHEDULED`, and keeps a null pay
date. Payment claims only `SCHEDULED` rows, so a blocked payable is structurally
unreachable rather than merely unlikely. The cash forecast already skipped
payables with no date and now skips these for the same reason. The close
dashboard shows them in full, and `npm run metrics` counts them.

**They were already in the exception queue, and that is not a coincidence.** An
undetermined term requires no acceptance, which requires no receipt — which is
exactly what `MISSING_GRN` and `MISSING_PO` detect. On seed 42 all 7 undetermined
payables carry one of those two, 4 and 3 respectively, with zero orphans. So this
needed no eleventh `ExceptionType`: adding one would have disturbed the model's
type enum, the verifier's preconditions and the measured triage accuracy, to
publish a fact reconciliation had already published from the other side.

Cost: one enum, one nullable column, and a union that every date reader has to
narrow. Reconciliation is untouched — clearance, precision, recall and every
exception count are byte-identical on seed 42.

**D77 — The bank gets its own exception vocabulary, and its own answer key**
GR/IR proves the invoice agreed with the goods. Until this existed nothing proved
the money agreed with the invoice: the system could forecast cash, schedule a
payment and execute it while never establishing that anything left the account. A
payment run is a claim; a statement is evidence.

`BankExceptionType` is a separate enum from `ExceptionType`, deliberately. Folding
seven bank breaks into the GR/IR enum would have changed the type list the triage
model chooses from, the verifier's preconditions, and the measured 92.2% — all to
describe a population those ten types never touch. Same reasoning as D76, applied
before rather than after.

Three passes, narrowing: the provider's reference quoted in the narration
(identity), then amount inside a tight date window, then amount inside a wider
one. Each consumes what it claims, so a weaker rule cannot take a line a stronger
one owns. Amount is never approximate — one paisa out is a PARTIAL_PAYMENT, not a
match with a rounding note, because the whole value of "reconciled" is that the
rupees agreed exactly.

**Two bugs worth recording, both found by running it rather than reading it.**

The first was in the scorer. It counted a planted TIMING_DIFFERENCE as missed
whenever no exception was raised against it — but a slipped value date the matcher
reconciles *through* is the matcher working. Recall read 65.2% for succeeding.
Planted breaks are now `reported` or `absorbed`, and only a break that is neither
counts as missed.

The second was in the matcher. The bank-fee test ran before the near-miss test, so
a ₹499.99 payment against a ₹500 invoice — below the fee ceiling — was filed as a
bank charge and the shortfall vanished. Near-miss now runs first, bounded by
`nearMissBps` so a ₹250 fee is not reported as a ₹49,750 shortfall against whatever
settlement happens to be open.

**The baseline ties, and it is published tied.** Every settlement in this batch has
a distinct amount, so amount-only matching never meets the ambiguity it would
mishandle: 54 matched either way, zero wrong either way. What separates them is
confidence — the default knows 46 from the provider's reference, the baseline
infers all 54 from coincidence. Planting amount collisions so the baseline would
lose was available and refused: that is writing the exam to suit the answer, which
is the thing D67 exists to prevent.

**D78 — The vendor page is a lens, never a second opinion**
`/vendors` and `/vendors/[id]` answer "show me this supplier" — every order,
receipt, invoice, clock and payment in one place. It also absorbs the missing
invoice register, because browsing invoices is nearly always browsing one vendor's
invoices.

It reads and does nothing else: no writes, no posts, no answer key. Its figures come
from the same tables the report reads, so a number here that disagrees with
`npm run metrics` is a bug in one of them rather than a competing view. This is the
only screen where `creditBasis` is visible, and therefore the only place a reader
can see why two vendors on identical 45-day terms owe on different dates.

Scoped as a lens on one company's books, not multiple buying entities with separate
books. Those are different features and were confused once; the distinction is that
this changes who you are looking at, not whose books you are keeping.
