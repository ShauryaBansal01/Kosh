# Kosh — Architecture

**AI Finance Controller · Razorpay Buildathon Track 04**

---

## 1. Thesis

A cash balance tells you what you have. It does not tell you what you can spend, because goods accepted on 28 August with an invoice arriving 6 September are a real liability that no bank statement shows.

Kosh runs a double-entry ledger with a continuous accrual engine, and closes **two reconciliation loops** end to end.

**GR/IR** is the clearing account where goods-received and invoice-received meet, and where every mismatch strands a balance a controller must resolve. An AI layer triages those stranded balances; a deterministic verifier decides whether its proposals may touch the books.

**Bank reconciliation** is the second, and it exists because the first is not enough. A system can forecast cash, schedule a payment and execute it while never establishing that the money actually left the account. A payment run is a claim; a statement is the evidence.

The headline metrics are the **GR/IR clearance rate** — of N receipt-invoice pairs, what cleared automatically, what needed a human, what remains unresolved — and the **bank match rate** beside it, each reported with the baseline it should be read against.

---

## System flow

Every node below corresponds to code that runs. Where this diagram once described
intent rather than implementation, the node was deleted rather than left to imply
a feature that does not exist — the `SCOPE` box at the bottom names what is
deliberately absent.

This block is generated from [`kosh_system_flow.mermaid`](kosh_system_flow.mermaid),
which stays the editable source. `tests/invariants/diagram-drift.test.ts` fails the
build if the two disagree, because two copies of a diagram is two diagrams the
moment someone edits one.

```mermaid
%% Kosh — system flow, as built.
%%
%% Every node here corresponds to code that runs. Where an earlier version of this
%% diagram described intent rather than implementation — a weekly accrual cadence,
%% statutory interest at 3x the RBI rate, an hourly settlement poll — the node has
%% been removed rather than left to imply a feature that does not exist. What is
%% deliberately not built is named in the SCOPE box at the bottom.

flowchart TD

%% ======================= L4 · SOURCES · two ways in =======================
    subgraph SRC["L4 · Sources"]
        S1["Synthetic generator<br/>seeded · reproducible<br/>200 invoices · 25 vendors"]
        S2["PO · GRN · Invoice · settlements"]
        S3["Vendor discount offers"]
        S4["GROUND TRUTH labels<br/>/scripts only · wall enforced by test"]
        S5["Bank statement<br/>66 lines · derived from settlements"]
        S1 --> S2
        S1 --> S3
        S1 --> S4
        S1 --> S5

        S6["CSV import · npm run import<br/>7 files · business keys<br/>REAL DATA · no labels"]
    end

    S2 --> IN1
    S6 --> IN1
    S3 --> SC5
    S5 --> BK1

%% ======================= L4 · INGESTION =======================
    subgraph ING["L4 · Ingestion · rupees become integer paise exactly once"]
        IN1["Normalise · string arithmetic<br/>never parseFloat"] --> IN2{"Referential integrity<br/>+ GST rate establishable?"}
        IN2 -->|"fail"| IN3["Refuse whole batch<br/>every problem, one pass<br/>file:line"]
        IN2 -->|"pass"| IN4{"Invoice arithmetic<br/>self-consistent?"}
        IN4 -->|"no"| IN5["LOADS ANYWAY<br/>detecting this is the job"]
        IN4 -->|"yes"| IN6["Persist"]
        IN5 --> IN6
    end

    IN6 --> LP

%% ======================= L1 · LEDGER CORE =======================
    subgraph LED["L1 · Ledger Core · ledger.post is the ONLY writer"]
        LP["Journal proposal"] --> LP1{"Σ debits = Σ credits?"}
        LP1 -->|"no"| LPX["Reject · invariant breach"]
        LP1 -->|"yes"| LP2{"Target period open?"}
        LP2 -->|"no"| LP3["Route to next open period<br/>flag late-discovered"]
        LP2 -->|"yes"| LP4{"Idempotency key seen?"}
        LP4 -->|"yes"| LP5["No-op · return prior entry"]
        LP4 -->|"no"| LP6["INSERT immutable journal"]
        LP3 --> LP6
        LP6 --> LP7{"Class = ESTIMATE?"}
        LP7 -->|"yes"| LP8["Insert auto-reversal<br/>SAME TRANSACTION<br/>dated period-end + 1"]
        LP7 -->|"no · EVENT/SYSTEMATIC"| LP9["No reversal"]
        LP8 --> LP10["Advance watermark<br/>same transaction"]
        LP9 --> LP10
        LP10 --> LP11["Write AuditEvent"]
    end

    LP6 --> EV

%% ======================= LOOP 1 · GR/IR =======================
    subgraph GRIR["L2 · LOOP 1 · GR/IR — did the invoice agree with the goods?"]
        EV{"Event type"}
        EV -->|"GRN accepted"| GR1["Dr Expense/Inventory<br/>Cr GR/IR Clearing 2100"]
        EV -->|"Invoice received"| GR2["Dr GR/IR Clearing 2100<br/>Cr Accounts Payable 2000"]
        GR1 --> GR3["Residual per PO line<br/>expected vs invoiced"]
        GR2 --> GR3
        GR3 --> GR4{"Within commodity<br/>tolerance band?"}
        GR4 -->|"yes"| GR5["CLEARED · nets to zero<br/>55.0% of 200"]
        GR4 -->|"no"| GR6["STRANDED · 90 published<br/>10 exception types"]
    end

    GR6 --> TR1
    GR2 --> PB1

%% ======================= L2 · AI TRIAGE =======================
    subgraph TRI["L2 · AI Triage ★ propose · verify · apply"]
        TR1["Deterministic evidence bundling"]
        TR1 --> TR2["LLM · structured output only<br/>type · rationale · confidence<br/>NO db access · NO sql"]
        TR2 --> TR3["VERIFIER · zero LLM"]
        TR3 --> TR4{"Valid enum?"}
        TR4 -->|"no"| TRX["Reject · log defect"]
        TR4 -->|"yes"| TR5{"Figures present<br/>in bundle?"}
        TR5 -->|"no"| TRX
        TR5 -->|"yes"| TR6{"Independent recompute<br/>agrees?"}
        TR6 -->|"no"| TRX
        TR6 -->|"yes"| TR7{"Type precondition<br/>possible at all?"}
        TR7 -->|"no"| TRX
        TR7 -->|"yes"| TR10["APPLIER · deterministic<br/>22.3% auto-applied"]
        TRX --> TR8["Human queue<br/>rejected ≠ discarded"]
        TR8 --> TR9["Accept · amend · reject"]
        TR9 --> TR10
    end

    TR10 --> LP

%% ======================= L2 · SCHEDULING =======================
    subgraph SCH["L2 · Scheduling · dual clock, compliance overrides yield"]
        PB1["Payable created"] --> SC1{"Vendor creditBasis"}
        SC1 -->|"INVOICE_DATE"| SC2["creditDueDate =<br/>invoiceDate + creditDays"]
        SC1 -->|"GRN_ACCEPTANCE"| SC2b{"Goods accepted?"}
        SC2b -->|"yes"| SC2c["creditDueDate =<br/>acceptanceDate + creditDays"]
        SC2b -->|"no"| SC2x["UNDETERMINED · null<br/>BLOCKED, never scheduled<br/>no date is invented"]
        SC3["statutoryDueDate · MSME<br/>15 or 45 days<br/>ALWAYS FROM ACCEPTANCE<br/>unaffected by basis"]
        SC2 --> SC4["latestLegalPayDate<br/>= earlier of the two"]
        SC2c --> SC4
        SC3 --> SC4
        SC4 --> SC5{"Live discount offer?"}
        SC5 -->|"yes"| SC6["APR = d/(1−d) × 365/daysEarly"]
        SC6 --> SC7{"APR > hurdle rate?"}
        SC7 -->|"yes"| SC9["payDate = offer date"]
        SC5 -->|"no"| SC11["payDate = latestLegal"]
        SC7 -->|"no"| SC11
        SC9 --> NET0
        SC11 --> NET0
    end

    SC2x -.->|"root cause already published<br/>as MISSING_GRN / MISSING_PO"| GR6

%% ======================= L2 · NETTING =======================
    subgraph NTG["L2 · Netting · apply open debit notes"]
        NET0{"Open debit notes<br/>for this vendor?"}
        NET0 -->|"no"| NET5["netAmount = gross"]
        NET0 -->|"yes"| NET1["CAS claim debit notes"]
        NET1 --> NET2{"Advance ≥ payable?"}
        NET2 -->|"yes"| NET3["Full offset · no cash moves"]
        NET2 -->|"no"| NET4["Partial offset<br/>netAmount = gross − advance"]
        NET3 --> NET6
        NET4 --> NET6["DebitNoteApplication row<br/>UNIQUE(debitNoteId, payableId)<br/>Σ applications ≤ face"]
        NET6 --> NET5
    end

    NET5 --> CMP

%% ======================= COMPLIANCE GATE =======================
    CMP{"payDate exceeds<br/>statutoryDueDate?"}
    CMP -->|"yes"| CMP1["FORCE to statutory date<br/>forfeit the discount<br/>report deduction at risk"]
    CMP -->|"no"| CMP2["Compliant · 66/66"]
    CMP1 --> EX1
    CMP2 --> EX1

%% ======================= L2 · PAYMENT EXECUTION =======================
    subgraph EXE["L2 · Payment Execution · at-least-once into idempotent sink"]
        EX1["CAS claim<br/>UPDATE WHERE status='SCHEDULED'<br/>affected rows must = 1<br/>BLOCKED is unreachable here"]
        EX1 --> EX2["Deterministic key<br/>sha256(payableId|date|NET amount)"]
        EX2 --> EX3["Partial unique index<br/>one live attempt per payable"]
        EX3 --> EX4["Submit payout · simulated"]
        EX4 --> EX5{"Provider response"}
        EX5 -->|"2xx"| EX6["CONFIRMED"]
        EX5 -->|"4xx decline"| EX7["REJECTED"]
        EX5 -->|"timeout / 5xx"| EX8["INDETERMINATE"]
        EX8 --> EX9["PROBE by idempotency key<br/>NEVER re-send the payout"]
        EX9 --> EX6
        EX9 --> EX7
        EX6 --> EX10["ledger.post<br/>Dr AP · Cr Bank<br/>ONLY after confirmation"]
        EX10 --> EX11["PAID · Settlement row"]
    end

    EX10 --> LP
    EX11 --> BK1

%% ======================= LOOP 2 · BANK RECONCILIATION =======================
    subgraph BNK["L2 · LOOP 2 · BANK — did the money agree with the invoice?"]
        BK1["Statement lines vs settlements<br/>money out is negative on one side"]
        BK1 --> BK2["Duplicate scan<br/>same amount + same day"]
        BK2 --> BK3{"Pass 1 · provider ref<br/>in narration AND amount equal"}
        BK3 -->|"match"| BKM["MATCHED · 81.8%<br/>46 by reference = identity"]
        BK3 -->|"no"| BK4{"Pass 2 · amount equal<br/>within 3 days"}
        BK4 -->|"one candidate"| BKM
        BK4 -->|"none"| BK5{"Pass 3 · amount equal<br/>within 7 days"}
        BK4 -->|"two or more"| BKA["AMBIGUOUS · refuse to guess<br/>becomes a break"]
        BK5 -->|"one candidate"| BKM
        BK5 -->|"no"| BK6["UNRECONCILED"]
        BKA --> BK6
        BK6 --> BK7{"Near an open settlement<br/>within 25%?"}
        BK7 -->|"yes · short"| BKB1["PARTIAL_PAYMENT"]
        BK7 -->|"yes · over"| BKB2["AMOUNT_MISMATCH"]
        BK7 -->|"no · small debit"| BKB3["BANK_FEE"]
        BK7 -->|"no · large debit"| BKB4["UNEXPECTED_DEBIT<br/>money gone, nothing behind it"]
        BK5 -->|"settlement never appears"| BK8["Settlement with no line<br/>MISSING_FROM_BANK"]
        BK2 -.->|"second line"| BKB5["DUPLICATE_PAYMENT"]
    end

    BKM -.-> M10
    BKB4 -.-> M11
    BKB5 -.-> M11

%% ======================= L3 · ACCRUAL ENGINE =======================
    subgraph ACR["L3 · Accrual Engine · single-owner + watermarks"]
        AC0{"Cadence"}
        AC0 -->|"DAILY"| AC1["Prepaid amortisation · SYSTEMATIC<br/>largest-remainder allocation<br/>does not reverse"]
        AC0 -->|"MONTHLY close"| AC3["Sweep incurred-not-invoiced<br/>ESTIMATE · only class that reverses"]
        AC1 --> AC4["ledger.post"]
        AC3 --> AC4
        AC4 --> AC5["Trial balance snapshot"]
        AC5 --> AC6{"= zero?"}
        AC6 -->|"no"| AC7["BLOCK CLOSE<br/>surface imbalance"]
        AC6 -->|"yes"| AC8["LOCK PERIOD<br/>enforced at write layer"]
    end

    GR5 --> AC0
    GR6 --> AC0
    AC4 -.-> LP

%% ======================= L2 · OVERPAYMENT RECOVERY =======================
    subgraph OVP["L2 · Overpayment Recovery"]
        REC["Scan settlements vs true liability"]
        REC --> OV1{"paid > liability?"}
        OV1 -->|"no"| OV2["Matched · closed"]
        OV1 -->|"yes"| OV3{"Above materiality floor?"}
        OV3 -->|"no"| OV4["Rounding tolerance · log only"]
        OV3 -->|"yes"| OV5["Dr Vendor Advances 1300<br/>Cr Expense / GR/IR"]
        OV5 --> OV6["Raise DebitNote · OPEN"]
    end

    EX11 --> REC
    OV6 --> NET0
    OV5 -.-> LP

%% ======================= L5 · INTERFACE =======================
    subgraph UI["L5 · Interface · reads only, decides nothing"]
        U1["/ Overview<br/>clearance vs 3 baselines"]
        U2["/vendors · /vendors/:id<br/>one supplier, everything<br/>the only view of creditBasis"]
        U3["/exceptions<br/>every unresolved one, AI column"]
        U4["/close<br/>trial balance · undetermined terms"]
        U5["/chat → /api/ask<br/>rate-limited, 10/min"]
    end

%% ======================= L2 · Q&A LAYER =======================
    subgraph QA["L2 · Q&A · LLM routes, ledger computes"]
        Q1["Controller question"] --> Q3{"Maps to a catalogued<br/>query function?"}
        Q3 -->|"no"| Q4["Decline · offer nearest"]
        Q3 -->|"yes"| Q5["Bind typed params<br/>ALLOWLIST · no generated SQL"]
        Q5 --> Q6["Ledger executes<br/>ALL arithmetic server-side"]
        Q6 --> Q7["Typed result + chartHint"]
        Q7 --> Q8["LLM narrates result only"]
        Q8 --> Q9{"PROVENANCE GATE<br/>every figure traceable?"}
        Q9 -->|"no"| Q10["SUPPRESS whole answer<br/>never shown with a caveat"]
        Q9 -->|"yes"| Q11["Render chart + narrative"]
    end

    U5 --> Q1

    subgraph CAT["Query catalogue · 12 typed functions"]
        CT["getTrialBalance · getAccountBalance<br/>getGrIrAging · getPayablesSchedule<br/>getCashPosition · getCashProjection<br/>getDisbursableCapacity · getVendorExposure<br/>getAccrualAccuracy · getExpenseByAccount<br/>getDiscountOpportunities · getStatutoryExposure"]
    end

    Q5 --> CT
    CT --> DB[("Ledger DB")]
    LP6 --> DB
    DB --> UI

%% ======================= MEASUREMENT =======================
    subgraph MET["Measurement ★ what is judged · every figure beside its baseline"]
        M1["LOOP 1 · GR/IR clearance 55.0%<br/>vs exact-only 34% · approve-all 100%<br/>0 wrongly cleared · ₹0 at risk"]
        M2["90 exceptions published by type"]
        M3["AI 92.2% vs rules 85.6%<br/>verifier costs 4.4pt, kept"]
        M4["Confidence calibration · 100% at ≥0.95"]
        M6["Accrual · ESTIMATE reverses to ₹0"]
        M7["Discount captured · deduction protected"]
        M8["Q&A 40 golden questions<br/>97.5% routing vs 75% keyword"]
        M9["INVARIANTS: TB=0 · single writer<br/>ground-truth wall · no I/O in domain"]
        M10["LOOP 2 · bank match 81.8%<br/>0 wrongly matched · 15 breaks<br/>baseline TIES, published tied"]
        M11["Money out with no invoice<br/>behind it · ₹1,52,556"]
        M12["4 unseen seeds · 96.7–100% precision"]
    end

    GR5 -.-> M1
    GR6 -.-> M2
    TR10 -.-> M3
    TR2 -.-> M4
    AC4 -.-> M6
    EX11 -.-> M7
    Q11 -.-> M8

    AUD["APPEND-ONLY AUDIT TRAIL<br/>actor SYSTEM | HUMAN | AI_PROPOSED<br/>reason · inputHash"]
    LP11 -.-> AUD
    TR10 -.-> AUD
    EX11 -.-> AUD
    OV6 -.-> AUD

%% ======================= SCOPE =======================
    SCOPE["NOT BUILT — named, not implied<br/>no receivables · no revenue recognition<br/>no depreciation · no provisions<br/>accounts 1400 · 4000 · 5000 · 5200 · 5300 carry ZERO postings<br/>no auth, no tenant boundary · period reopen unimplemented<br/>weekly accrual cadence folded into daily"]

%% ======================= STYLING =======================
    classDef spine fill:#0b3d2e,stroke:#1db954,stroke-width:3px,color:#ffffff
    classDef loop2 fill:#0b2d3d,stroke:#1d9fb9,stroke-width:3px,color:#ffffff
    classDef measure fill:#3d2e0b,stroke:#ffb020,stroke-width:3px,color:#ffffff
    classDef guard fill:#3d0b1e,stroke:#ff4d6d,stroke-width:2px,color:#ffffff
    classDef truth fill:#1a2f4d,stroke:#4a9eff,stroke-width:2px,color:#ffffff
    classDef scope fill:#2a2a2a,stroke:#777777,stroke-width:2px,color:#dddddd

    class EV,GR1,GR2,GR3,GR4,GR5,GR6 spine
    class TR1,TR2,TR3,TR10 spine
    class BK1,BK2,BK3,BK4,BK5,BKM,BK6 loop2
    class M1,M2,M3,M4,M6,M7,M8,M9,M10,M11,M12 measure
    class LP1,LP2,LP4,LP7,TR6,TR7,AC6,CMP,Q9,EX9,OV3,SC2b,BKA,BK7 guard
    class S4,AUD truth
    class SCOPE scope
```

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
