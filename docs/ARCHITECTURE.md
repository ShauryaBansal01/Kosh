# Kosh — Architecture

**AI Finance Controller · Razorpay Buildathon Track 04**

---

## 1. Thesis

A cash balance tells you what you have. It does not tell you what you can spend, because goods accepted on 28 August with an invoice arriving 6 September are a real liability that no bank statement shows.

Kosh runs a double-entry ledger with a continuous accrual engine, and closes one finance-ops loop end to end: **GR/IR reconciliation** — the clearing account where goods-received and invoice-received meet, and where every mismatch strands a balance that a controller must resolve. An AI layer triages those stranded balances; a deterministic verifier decides whether its proposals are allowed to touch the books.

The headline metric is the **GR/IR clearance rate**: of N receipt-invoice pairs, what fraction cleared automatically, what required a human, and what remains unresolved.

---

## 2. Design principles

These are enforced structurally, not by convention.

**P1 · One write path.** No subsystem posts journals directly. Everything goes through the ledger core, which enforces balance, period state, and idempotency. There is no bypass, including for jobs.

**P2 · Immutability.** Journals are append-only. Corrections are reversing entries. No update, no delete. The books must be able to show what was believed at a point in time.

**P3 · The LLM never writes.** It proposes. A deterministic verifier recomputes and validates; a deterministic applier posts. There is no code path from model output to journal entry.

**P4 · Estimates reverse, events do not.** A GR/IR entry records something that happened. A month-end accrual records something believed. Only the latter gets an auto-reversal. Conflating the two is the defining bug of this class of system.

**P5 · Money moves once.** At-least-once delivery into an idempotent sink. Indeterminate states resolve by querying the provider, never by re-sending.

**P6 · Every number has a baseline.** No metric is reported alone.

**P7 · Compliance overrides optimisation.** The scheduler may not choose a date past a statutory deadline, regardless of yield.

---

## 3. Layering

Dependencies point inward only. L0 imports nothing.

```
L5  Interface      Next.js routes · React UI · chart rendering
L4  Adapters       Razorpay client · Anthropic client · generator
L3  Orchestration  Job runners · run ledger · watermarks
L2  Services       grir · accrual · scheduling · netting · triage
L1  Ledger Core    the sole journal writer · invariant enforcement
L0  Domain         pure functions · zero I/O
```

**L0 contains** money arithmetic (integer paise), date and period math, double-entry validation, tolerance evaluation, APR conversion, MSME deadline computation, netting arithmetic. Every one of these is a pure function with exhaustive unit tests. No database, no clock, no network — the clock is injected.

This boundary is what makes the system testable. Financial logic that reaches for `new Date()` or a DB handle cannot be property-tested, and property tests are what prove the invariants hold.

---

## 4. Repo structure

```
/prisma
  schema.prisma
/src
  /domain                 L0 · pure
    money.ts              paise arithmetic, no floats
    period.ts             period keys, boundaries, locks
    doubleEntry.ts        balance validation
    tolerance.ts          commodity variance bands
    discount.ts           APR conversion, hurdle comparison
    statutory.ts          MSME 15/45-day deadline from acceptance
    netting.ts            advance application arithmetic
  /ledger                 L1 · sole writer
    post.ts               the single entry point
    invariants.ts         balance, period, idempotency guards
    accounts.ts           chart of accounts
  /services               L2
    grir/                 residual computation, aging
    accrual/              cadence runners, watermarks, reversals
    scheduling/           dual clock, discount selection
    payment/              state machine, CAS, probe
    netting/              debit notes, application
    triage/               evidence bundling, verifier, applier
  /ai                     L2 · adapters at edge
    catalogue/            typed query functions
    triage-agent.ts       proposal generation
    qa-agent.ts           intent → tool → narrate
    verifier.ts           deterministic, zero LLM
    provenance.ts         figure traceability gate
  /jobs                   L3
    daily.ts weekly.ts monthly.ts reconcile.ts
    runner.ts             idempotency, run ledger
  /adapters               L4
    razorpay.ts anthropic.ts
  /generator              L4 · synthetic data + ground truth
  /app                    L5 · Next.js
/evals
  questions.jsonl         40 golden Q&A cases
  triage-cases.jsonl
/tests
  invariants/             property tests
  chaos/                  crash-restart scenarios
/scripts
  seed.ts metrics.ts
/docs
  ARCHITECTURE.md CONTEXT.md PHASES.md DECISIONS.md
```

---

## 5. Chart of accounts

| Code | Account | Type | Notes |
|---|---|---|---|
| 1000 | Bank | Asset | |
| 1100 | Inventory | Asset | |
| 1200 | Prepaid Expenses | Asset | amortised daily |
| 1300 | **Vendor Advances** | Asset | overpayment recoverable |
| 1400 | Accounts Receivable | Asset | drives cash projection |
| 2000 | Accounts Payable | Liability | |
| 2100 | **GR/IR Clearing** | Liability | the spine |
| 2200 | Accrued Expenses | Liability | |
| 2300 | Tax Payable | Liability | GST |
| 3000 | Equity | Equity | |
| 4000 | Revenue | Revenue | |
| 5000 | Purchases / COGS | Expense | |
| 5100 | Freight | Expense | |
| 5200 | Shrinkage & Write-offs | Expense | |
| 5300 | Bad Debt | Expense | written-off advances |
| 6000 | Operating Expenses | Expense | |

---

## 6. Data model

Money is **integer paise** everywhere. Floats accumulate error across line sums and tax, manufacture false tolerance breaks, and corrupt the clearance rate.

**Vendor** — id, name, gstin, creditDays, `msmeStatus`, `msmeCategory` (MICRO | SMALL | MEDIUM | NONE | TRADER), `hasWrittenAgreement`, hurdleOverride?

**PurchaseOrder / POLine** — poNumber, vendorId, orderDate, validUntil, status · lineNo, sku, commodity, qty, ratePaise, amountPaise

**Grn / GrnLine** — grnNumber, poId, `acceptanceDate` ← *drives the statutory clock*, partialDelivery · poLineId, qtyReceived, qtyDamaged

**Invoice / InvoiceLine** — invoiceNumber (unique **per vendor**), vendorId, poId?, invoiceDate, creditDays, subtotal, tax, total · lineNo, sku, qty, rate, amount

**JournalEntry / JournalLine** — id, entryDate, periodKey, source, `idempotencyKey` (unique), `reversalOfId?`, `reversesOnDate?`, immutable · accountCode, debitPaise, creditPaise, dimensions (vendorId, poLineId)

**GrIrResidual** — poLineId, expectedPaise, invoicedPaise, residualPaise, variancePct, status (CLEARED | STRANDED | RESOLVED), firstStrandedAt

**ExceptionRecord** — grIrResidualId, type, severity, `aiProposedType?`, `aiConfidence?`, `verifierResult`, resolution (AUTO | HUMAN | UNRESOLVED), reason, evidenceHash

**AccrualWatermark** — sourceType, cadence, `accruedThrough`, updated in the same transaction as the post

**Payable** — invoiceId, amountPaise, `creditDueDate`, `statutoryDueDate?`, scheduledPayDate, netAmountPaise, status

**PaymentAttempt** — payableId, `idempotencyKey` (deterministic, unique), status, attemptCount, providerRef?
> Partial unique index: one live attempt per payable where status ∈ (CREATED, SUBMITTED, INDETERMINATE, CONFIRMED)

**DebitNote** — vendorId, sourcePaymentId, facePaise, appliedPaise, status (OPEN | PARTIALLY_APPLIED | CLOSED | WRITTEN_OFF)

**DebitNoteApplication** — debitNoteId, payableId, amountPaise
> Unique on (debitNoteId, payableId). Check: Σ applications ≤ facePaise

**AuditEvent** — entityType, entityId, action, actor (SYSTEM | HUMAN | AI_PROPOSED), reason, inputHash, payload, createdAt. Append-only.

**GroundTruth** — invoiceId, plantedDiscrepancies JSON
> **Test and metrics only.** A test greps `/src/services` and `/src/ai` for imports of this module and fails if any exist.

### Key enums

```
AccrualClass    EVENT | SYSTEMATIC | ESTIMATE     ← only ESTIMATE reverses
ExceptionType   PRICE_VARIANCE | QTY_VARIANCE_SHORT | QTY_VARIANCE_OVER
                | TAX_MISMATCH | TOTAL_MISMATCH | UNAUTHORISED_LINE
                | MISSING_PO | EXPIRED_PO | MISSING_GRN | DUPLICATE_INVOICE
AttemptStatus   CREATED | SUBMITTED | CONFIRMED | REJECTED | INDETERMINATE
```

---

## 7. The single write path

```ts
// src/ledger/post.ts — the only function that writes journals
async function post(proposal: JournalProposal): Promise<JournalEntry>
```

Executes in one transaction:

1. Validate `Σ debits === Σ credits` → reject on breach, alert
2. Resolve target period → if locked, route to next open period, flag late-discovered
3. Check `idempotencyKey` → if seen, return the prior entry as a no-op
4. Insert journal + lines, immutable
5. If class is ESTIMATE, insert the reversal entry **in the same transaction**, dated period-end + 1
6. Advance any supplied watermark
7. Write AuditEvent

Step 5 is the one that matters most. Creating the reversal at posting time rather than at the next run makes double-counting structurally impossible instead of dependent on a cron job firing.

---

## 8. Concurrency and consistency

| Risk | Mechanism |
|---|---|
| Two schedulers claim one payable | CAS: `UPDATE ... WHERE status='SCHEDULED'`, require 1 row affected |
| Retry causes double payout | Deterministic key `sha256(payableId\|date\|netAmount)`, sent to provider |
| Application bug creates second attempt | Partial unique index — fails at the DB |
| Timeout leaves state unknown | INDETERMINATE → probe by key. **Never re-send** |
| Duplicate webhook posts journal twice | Unique on `journalRef` |
| Job runs twice | Idempotency key + watermark → no-op |
| Job skipped for three days | Watermark replays as three separate daily entries; per-day amortisation stays correct |
| Advance applied to two payables | Unique `(debitNoteId, payableId)` + `Σ ≤ face` check |
| Journal posted to closed period | Period lock enforced in `post()`, not the UI |

**Stack note, stated plainly:** SQLite serialises writes, so at build-window scale the concurrency guards are belt-and-braces. Production would run Postgres with row-level locking and advisory locks around the payment claim and the netting claim. The CAS and unique-index design is written to work correctly under both.

---

## 9. AI subsystem

Two agents, one shared discipline: **the model routes and phrases, the ledger computes.**

### 9.1 Triage agent — resolves stranded GR/IR

```
residual
  → deterministic evidence retrieval (bounded bundle)
  → LLM structured output { type, rationale, confidence }
  → VERIFIER (zero LLM):
       valid enum? · figures present in bundle?
       · independent recompute agrees? · rule engine passes?
  → confidence ≥ threshold AND amount ≤ limit
       ? deterministic APPLIER → ledger.post()
       : human queue with proposal shown as suggestion
```

The evidence bundle is assembled by code — PO line, GRN line, invoice line, tolerance band, vendor's recent variance history. The model has no database access, no SQL, no retrieval of its own. This eliminates hallucination at the source rather than detecting it afterwards.

The verifier recomputes every figure in the model's rationale. Disagreement rejects the proposal and logs a defect.

### 9.2 Q&A agent — the controller's interface

```
question → intent → tool selection from an ALLOWLIST
         → typed parameter binding (no generated SQL)
         → ledger executes all arithmetic server-side
         → typed result + chartHint
         → LLM narrates the result only
         → PROVENANCE GATE: every figure traceable to tool output
         → render, or suppress and log a defect
```

**Query catalogue** — twelve typed functions:

`getTrialBalance` · `getAccountBalance` · `getGrIrAging` · `getPayablesSchedule` · `getCashPosition` · `getCashProjection` · **`getDisbursableCapacity`** · `getVendorExposure` · `getAccrualAccuracy` · `getExpenseByAccount` · `getDiscountOpportunities` · **`getStatutoryExposure`**

Each returns typed data plus a `chartHint`, so chart selection is deterministic rather than an LLM guess.

**`getDisbursableCapacity`** is the marquee answer:

```
  opening cash
+ expected receipts, risk-adjusted by historical collection rate
− committed payables scheduled in window
− accrued liabilities expected to be invoiced and fall due in window   ← only accruals know this
− fixed commitments
− minimum operating buffer
──────────────────────────────
= disbursable headroom
```

The fourth line is the product. Strip accruals and you overstate capacity by every liability not yet invoiced.

---

## 10. Job orchestration

| Job | Cadence | Owns |
|---|---|---|
| daily | 02:00 | GR/IR event accruals (EVENT, no reversal), prepaid amortisation (SYSTEMATIC, no reversal) |
| weekly | Mon 02:00 | part-period recurring (ESTIMATE), rebate receivable (ESTIMATE), GR/IR aging report |
| monthly | period end | incurred-not-invoiced sweep (ESTIMATE, reverses), trial balance, period lock |
| reconcile | hourly | INDETERMINATE probe, bank vs provider settlement comparison |

**Single-owner partitioning:** every accrual source belongs to exactly one cadence. No source is eligible for two runs. Combined with per-source watermarks, this makes the overlap bug — the same expense booked twice by two cadences, invisible because both entries balance — impossible.

---

## 11. Measurement

| Metric | Baseline compared against |
|---|---|
| **GR/IR clearance rate** ★ | exact-match-only, and approve-everything |
| Unresolved exception list | published in full, by type |
| AI classification precision/recall per type | vs planted ground truth |
| **Confidence calibration** | is the 0.9 bucket actually 90% right? |
| **AI false-positive cost in ₹** | recovered via debit notes, with days-to-recover |
| Accrual accuracy | estimate vs actual variance % by account |
| Discount captured + deduction preserved | vs pay-at-credit-term |
| Q&A tool-selection accuracy, numeric exactness | 40 golden questions in CI |

### Invariants — property tests, run after every operation

- Σ debits = Σ credits, always
- Trial balance = 0 before any period may close
- ≤ 1 CONFIRMED attempt per payable
- Bank credits total = confirmed payout value total
- PAID never transitions back to PAYING
- Σ debit note applications ≤ face value; vendor advance never negative
- Any job run twice → identical ledger state
- **Chaos test:** crash injected at each state transition, restart → exactly one payment

---

## 12. Deliberate simplifications

Stated so a reviewer doesn't have to find them.

- **SQLite, not Postgres.** Build-window choice. Concurrency guards are designed for both; three call sites would need advisory locks under real load.
- **Single hurdle rate.** Real treasury uses a term structure. One configured rate here.
- **Statutory logic is decision support, not tax advice.** Section 43B(h) has edge cases — GST treatment, the trader exclusion, deemed-acceptance disputes. The system flags the deadline and the exposure; a human makes the call. ITC reversal on vendor credit notes is never automated.
- **MSMED 45-day term derived from the written-agreement flag alone.** §15 sets the ceiling at the *agreed* date, capped at 45 days. The vendor record carries a boolean, not an agreed-days field, so a written agreement is read as the full 45. This can only overstate the deadline, never understate it — the safe direction for a compliance flag — but a vendor with a 30-day agreement would be scheduled 15 days later than the statute permits.
- **Single legal entity.** Multi-entity would add an entity dimension to every account and require intercompany elimination.
- **Synthetic data.** Sanctioned by the track, and labels are what make the clearance rate measurable at all. Realism of the generator is argued, not assumed.
- **Out of scope:** tiered discount ladders, spoilage estimation, invoice OCR breadth, reverse factoring.

---

## 13. What would change at 100× volume

- Postgres with advisory locks on payment and netting claims
- Journal lines partitioned by period; balances materialised incrementally rather than aggregated on read
- Job runners moved to a durable queue with visibility timeouts
- Evidence bundling cached per PO line; triage batched
- Ledger reads served from a read replica; writes stay single-path
