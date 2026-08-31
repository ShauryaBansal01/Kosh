# CONTEXT

## What is being judged
Public repo + 5-min pitch video + architecture writeup. Shortlisted builders go to a panel. This is a hiring filter, not a leaderboard — the reviewer's question is *does this person build things that work and tell the truth about them?*

**Track 04 bar:** close one finance-ops loop across a 50+ record batch of synthetic data, reporting **match rate** and the **exceptions it could not resolve**. Throughput plus measured accuracy plus an honest exception list. One cherry-picked match proves nothing.

Their stated reasoning: **verification capacity, not generation speed, is the bottleneck.** Our propose → verify → apply design is the direct answer. Say so in the README.

## The one loop
**GR/IR reconciliation.** Goods-received and invoice-received meet in clearing account 2100. Agreement nets to zero; disagreement strands a balance. That stranded balance is the exception, expressed as an accounting event rather than a bolt-on rules engine.

**Headline metric — GR/IR clearance rate:** of N receipt-invoice pairs, X% cleared autonomously, Y% required a human, Z% unresolved and listed in full.

## Framing — matters as much as the code
Lead with the **agent and the loop**, never the ledger.

> Kosh is an agent that reconciles goods-received against invoices across a 200-record batch, clearing 84% autonomously and publishing the 31 cases it could not.

Lead with the ledger and we read as accounting software with a chatbot attached.

## Why AI is load-bearing
A reviewer will ask whether the LLM could be deleted. It cannot, because **semantic line matching** has no rule-based solution: PO says `Tomatoes – A grade`, invoice says `Tomato Hybrid Grd-A 10kg crate`. No tolerance band matches those strings, and vendor SKU language varies endlessly in Indian B2B.

If we ever find the AI doing only arithmetic a rule could do, that is a design failure, not a feature.

## Throughput is in the bar
50 records is their floor. We run 200. Report **wall-clock time and cost per invoice** alongside accuracy. Most submissions will report accuracy and ignore throughput entirely.

## Data model additions beyond ARCHITECTURE.md §6

**`Vendor`** gains `creditBasis` (INVOICE_DATE | GRN_ACCEPTANCE) alongside `creditDays`. Both conventions exist in Indian B2B and it is a per-vendor contract term, not a global rule:

```
creditDueDate = (creditBasis === GRN_ACCEPTANCE
                   ? grn.acceptanceDate
                   : invoice.invoiceDate) + creditDays
```

If basis is GRN_ACCEPTANCE and no GRN exists yet, the due date is undetermined — surface it as such, do not silently fall back to invoice date.

**The statutory clock is unaffected.** It always runs from acceptance regardless of contract basis. So an INVOICE_DATE vendor can have a contractual due date *later* than their statutory deadline — the dual clock catches this, and it is the clearest demonstration of why two clocks exist.

**`CreditNote`** — vendorId, invoiceId?, facePaise, appliedPaise, status (OPEN | PARTIALLY_APPLIED | CLOSED), receivedDate. Mirrors `DebitNote`.

**`Payable.netAmountPaise`** — **already in the schema.** What is missing is the
credit-note half of the recompute. Mutation stays permitted only while status is
`SCHEDULED` (D10).

**`Period`** gains `startDate` and `endDate`. The model exists with `periodKey` and
`status`; its boundaries are still derived from the calendar by
`src/domain/period.ts`. Making them data is what allows a period to be anything
other than a month.

**`AccrualWatermark.cadence`** — **already in the schema**, unique on
`[sourceType, cadence]`. Forward-only is a rule to enforce, not a column to add.

## Not built — and stated as such
Period reopen flow · invoice OCR · **multiple buying entities with separate books** ·
learned (non-LLM) classifier.

"Multi-entity" means separate books per buying entity, and it is not built. It is
**not** the vendor drill-down — picking one company in the system and seeing
everything about them — which is Phase 14 and is being built. The two got confused
once; they are different features.

Named in the writeup as designed-but-descoped, with the design included. A
considered scope decision beats a half-built feature.

**Do not confuse this list with the built system.** Payment execution
(`src/services/payment/`), the Q&A layer and query catalogue (`src/ai/qa-agent.ts`,
`src/ai/catalogue/`, 40 golden questions) and dynamic discounting with APR and
hurdle rate (`src/domain/discount.ts`) are all **built, tested and measured**. The
Q&A routing numbers — 97.5% tool selection against a 75% keyword baseline, 95%
parameter extraction against 57.5% — are the evidence that the model is
load-bearing. Removing any of them would remove the answer to "could you delete
the LLM?"

## Deliberate simplifications — state these, do not hide them
SQLite not Postgres · single hurdle rate not a term structure · statutory logic is
decision support not tax advice · accrual period changes forward-only, reopen
unimplemented · in-process rate limiting, no auth or tenant boundary · single legal
entity · synthetic data with argued realism, plus a CSV importer for real batches.

A reviewer will find these anyway. Naming them first reads as judgment.

## Where this stands
Phases 0–10 are complete and pushed: 390 tests, the full GR/IR loop, AI triage with
a verifier, Q&A, cash forecasting with a backtest, and a CSV importer. Remaining
work is the data-model extension above — `creditBasis`, `CreditNote`, dated
accrual periods — tracked in PHASES.md.

Scope is the main risk, not difficulty. Every feature added past this document
costs a day. Raise the flag at a gate, not at the deadline.
