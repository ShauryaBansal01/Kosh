# CONTEXT

## What is being judged
Public repo + 5-min pitch video + architecture writeup. Shortlisted builders go to a panel. This is a hiring filter, not a leaderboard — the reviewer's question is *does this person build things that work and tell the truth about them?*

**Track 04 bar, verbatim in spirit:** close one finance-ops loop across a 50+ record batch of synthetic data, reporting **match rate** and the **exceptions it could not resolve**. Throughput plus measured accuracy plus an honest exception list. One cherry-picked match proves nothing.

Their stated reasoning: **verification capacity, not generation speed, is the bottleneck.** Our propose → verify → apply design is the direct answer to that. Say so in the README.

## The one loop
**GR/IR reconciliation.** Goods-received and invoice-received meet in clearing account 2100. Agreement nets to zero; disagreement strands a balance. That stranded balance is the exception, expressed as an accounting event rather than a bolt-on rules engine.

**Headline metric — GR/IR clearance rate:** of N receipt-invoice pairs, X% cleared autonomously, Y% required a human, Z% unresolved and listed in full.

Everything else in the system exists to make that loop possible or legible.

## Framing — this matters as much as the code
Lead with the **agent and the loop**, never the ledger.

> Kosh is an agent that reconciles goods-received against invoices across a 200-record batch, clearing 84% autonomously and publishing the 31 cases it could not.

Lead with the ledger and we read as accounting software with a chatbot attached.

## Why AI is load-bearing
A reviewer will ask whether the LLM could be deleted. It cannot, because **semantic line matching** has no rule-based solution: the PO says `Tomatoes – A grade`, the invoice says `Tomato Hybrid Grd-A 10kg crate`. No tolerance band matches those strings. The generator must plant description-mismatch cases specifically so triage has to earn its place.

If we ever find the AI is only doing arithmetic a rule could do, that is a design failure, not a feature.

## Throughput is in the bar
50 records is their floor. We run 200. Report **wall-clock time and cost per invoice** alongside accuracy. Most submissions will report accuracy and ignore throughput entirely.

## Cut order — if behind, cut in this sequence
1. Payment execution state machine (Phase 8) — impressive-sounding, least visible in a demo
2. Weekly accrual cadence — fold into daily
3. UI polish beyond three views
4. Netting / debit notes (Phase 7b)

**Never cut:** ground-truth labels in the generator, the verifier, or the metrics harness. Those three are the submission.

Raise the flag at a gate, not on day 11.

## Deliberate simplifications — state these, do not hide them
SQLite not Postgres · single hurdle rate not a term structure · statutory logic is decision support not tax advice · single legal entity · synthetic data with argued realism. A reviewer will find these anyway; naming them first reads as judgment.
