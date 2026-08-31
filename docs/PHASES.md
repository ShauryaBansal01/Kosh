# PHASES

Phases 0–10 are **complete and pushed**: the GR/IR loop, ledger core, generator with
ground truth, AI triage with a verifier, Q&A with a query catalogue, scheduling and
netting, accruals, payment execution, the metrics harness, the three views, and a
CSV importer for real batches. 390 tests.

What follows is the data-model extension described in `CONTEXT.md`. Read only the
phase you are on. Stop at every gate. If a phase overruns, say so **at the gate**.

---

## Phase 11 — Credit basis per vendor

`Vendor.creditBasis` — `INVOICE_DATE | GRN_ACCEPTANCE`. Both are real contract terms
in Indian B2B; hardcoding either is wrong for half the vendors.

```
creditDueDate = (creditBasis === GRN_ACCEPTANCE
                   ? grn.acceptanceDate
                   : invoice.invoiceDate) + creditDays
```

`dualClock()` in `src/services/scheduling/payables.ts` is the only place this may be
computed. The statutory clock is **unaffected** — it always runs from acceptance,
so an `INVOICE_DATE` vendor can have a contractual due date *later* than their
statutory deadline. That divergence is the clearest justification for two clocks
existing at all.

**The hard part is the undetermined state.** Basis `GRN_ACCEPTANCE` with no GRN
means the credit due date does not yet exist. It must surface as undetermined —
never silently fall back to the invoice date, which would report a compliant plan
for a payable whose terms have not started. `Payable.creditDueDate` is currently
non-null; that has to give, and every reader of it has to say what it does when the
date is absent.

Generator plants both bases, including vendors with identical `creditDays` and
different bases so the divergence is visible.

**Gate 11:** a `GRN_ACCEPTANCE` vendor's due date moves when the GRN date moves and
does not when the invoice date moves · an `INVOICE_DATE` vendor is the reverse ·
a payable with basis `GRN_ACCEPTANCE` and no GRN reports undetermined, and the
scheduler refuses to schedule it rather than guessing · at least 2 generated cases
where statutory falls before contractual · `npm run metrics` unchanged on seed 42
except where the basis genuinely moves a date.

---

## Phase 12 — Credit notes

`CreditNote` — vendorId, invoiceId?, facePaise, appliedPaise, status
(`OPEN | PARTIALLY_APPLIED | CLOSED`), receivedDate. Mirrors `DebitNote`, which
already exists with its own application table; follow that shape rather than
inventing a second one.

A credit note reduces what is owed. `Payable.netAmountPaise` already exists and is
already recomputed for debit notes — this is the other half of that recompute, not
a new mechanism.

**Mutation only while `SCHEDULED` (D10).** The payment idempotency key derives from
the net amount, so re-netting a payable in flight leaves the key describing a figure
that no longer exists — the direct route to a double payment. A note arriving
against a non-`SCHEDULED` payable queues against the vendor's next one.

**Gate 12:** a credit note re-nets a `SCHEDULED` payable and the ledger balances ·
the same note against a `PAYING` payable queues instead and is visible as queued ·
partial application leaves `PARTIALLY_APPLIED` with the remainder intact · full
application closes it · trial balance 0 throughout.

---

## Phase 13 — Dated accrual periods

`Period` gains `startDate` and `endDate`. The model exists with `periodKey` and
`status`; its boundaries are still derived from the calendar by
`src/domain/period.ts`. Making them data is what allows a period to be anything
other than a month.

`AccrualWatermark.cadence` already exists and is already unique per
`[sourceType, cadence]`. Forward-only is a **rule to enforce**, not a column to add:
retroactively moving a closed period's boundary orphans its auto-reversal date and
breaks two trial balances, and journals are immutable so it cannot be repaired by
editing (D11).

**Gate 13:** period boundaries come from the row, not the calendar · a cadence
change applies forward and is refused backward, with the refusal stating why · a
closed period's boundaries cannot move · run daily 30× → trial balance 0 throughout ·
run any job twice → identical ledger state.

---

## Phase 14 — Vendor drill-down

Pick a company in the system, see everything about them. **Not** multiple buying
entities with separate books — that is multi-entity, it is a different feature, and
it is not being built (`CONTEXT.md`). The two got confused once; the distinction is
that this view changes who you are *looking at*, not whose books you are *keeping*.

`/vendors` lists every vendor with what a controller scans for: MSME status and
category, credit terms, how much is open, how much is stranded in exceptions, and
whether any statutory deadline is close. `/vendors/[id]` is the drill-down:

- **Terms** — credit days and basis (Phase 11), written agreement, MSME category,
  hurdle override. The basis matters here: it is the only screen where a reader can
  see why two vendors on 45 days have different due dates.
- **Orders and receipts** — POs with their lines, each showing ordered against
  received, and the orders with no GRN at all.
- **Invoices** — every one, cleared and stranded alike, with residual and the
  exceptions raised against it. This is also the answer to "where do I browse all
  invoices", which today has no page.
- **Money** — payables with both clocks, what is scheduled, what is undetermined,
  settlements, and credit and debit notes with what remains unapplied (Phase 12).
- **Exposure** — total open, total stranded, and the earliest statutory deadline.

It reads. It decides nothing, writes nothing, and posts nothing — every figure comes
from the same services the report uses, so a number here that disagrees with
`npm run metrics` is a bug in one of them rather than a second opinion.

Depends on 11 and 12 for the terms and notes panels; the rest can be built before
them and will simply show less.

**Gate 14:** every vendor in the batch reachable and rendering · totals per vendor
re-sum to the batch totals `npm run metrics` prints · a vendor with no invoices, no
GRN, or no exceptions renders rather than erroring · the page reads no `GroundTruth`
and posts no journal.

---

## After each phase

`npx tsc --noEmit` · `npx vitest run` · `npm run metrics` regenerates seed 42
unchanged, or the change is explained and expected. Then `docs/DECISIONS.md` gains
an entry for anything non-obvious.

**Never cut:** ground-truth labels, the verifier, the metrics harness. Those three
are the submission.
