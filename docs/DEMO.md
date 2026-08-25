# Demo script — 5 minutes

The order matters: lead with the loop and the number, not with the ledger.
A reviewer who hears "double-entry accounting system" in the first ten seconds
files this as accounting software with a chatbot attached.

---

## 0:00 — The claim (20s)

> Kosh reconciles goods-received against invoices across a 200-invoice batch.
> It clears 55% autonomously with zero false clears, and publishes the 90 cases
> it could not resolve.

Show the README table on screen. Say nothing about architecture yet.

---

## 0:20 — Why the baselines are on the same table (40s)

Point at `approve-everything: 100% cleared`.

> That row tops the clearance column. It is the worst policy in the table, and
> only the ₹11.37 lakh column tells you so. Every number in this submission is
> reported beside the baseline it should be read against, because a clearance
> rate on its own is not an argument.

Then `exact-match-only: 34%, 42 needless reviews` — the cost of no judgement at
all.

---

## 1:00 — The loop, live (60s)

```bash
npm run metrics
```

Talk over the ~30 seconds it takes:

> Goods received posts a debit to inventory and a credit to GR/IR clearing.
> The invoice posts the other side. When they agree the account nets to zero.
> When they disagree, a balance is stranded there — and that stranded balance
> *is* the exception. Not a flag from a rules engine sitting next to the books.
> An accounting fact.

Land on: `trial balance difference 0`, `GR/IR 2100 stranded ₹6,44,544`.

---

## 2:00 — The exception queue (60s)

`npm run dev` → `/exceptions`. Expand one row.

> Every unresolved exception is published. This panel is the evidence the
> decision rested on — the order line, expected against invoiced, the residual,
> how long it has been stranded, and what the model proposed.

Expand a row where the verifier rejected the proposal.

> The model was right here. The verifier rejected it anyway, because with no
> matched line there is no rate to recompute against. Unverifiable never
> auto-clears. That costs us 6.6 points of accuracy and we keep it.

---

## 3:00 — Where the AI earns its place (60s)

> Detection is a solved rules problem on this data — 100% precision and recall.
> Saying otherwise would be dishonest. The measurable gap is classification.

Show: rules **85.6%** → AI **92.2%**, macro precision **100%**.

> The model proposed a correct type on 112 of 112. Six were lost to the
> verifier, not to the model.

Then `/chat`. Ask **"How much can we safely spend this month?"**

> This is the question the accrual engine exists to answer. Disbursable capacity
> subtracts liabilities that have been incurred but not yet invoiced — the ones
> no bank statement shows.

Then ask something that forces suppression, and show the red panel.

> A figure that cannot be traced back to a query result is not shown at all.
> Not shown with a caveat. Not shown.

---

## 4:00 — What is guaranteed, and what is simulated (45s)

> `ledger.post` is the only function that writes journals. A test greps the
> codebase and fails the build on any bypass — verified by planting one.
> Ground truth never reaches the services that are scored against it, enforced
> the same way. A payment survives a crash at any of five transitions and pays
> exactly once, counted at the provider rather than in our own tables.

Then, plainly:

> No real payout was made — the provider is simulated. The batch is synthetic
> with planted, labelled discrepancies, which is what makes the clearance rate
> measurable at all. Both are in the README, not in a footnote.

---

## 4:45 — Close (15s)

> Verification capacity is the bottleneck, not generation. The model proposes,
> a deterministic verifier recomputes, a deterministic applier posts. There is
> no code path from model output to a journal entry.

---

## If asked

**"What happens when the AI is wrong?"** — Six times it was rejected by the
verifier and queued for a human with the objection attached. Rejected proposals
are never discarded; hiding them would flatter every metric downstream.

**"Why is triage 514 seconds?"** — Free-tier rate limiting at 15 requests a
minute. The model answers in about a second. A paid key runs the batch in under
two minutes.

**"Is 100% detection real?"** — On this data, yes, and it is a property of clean
synthetic data with no unlabelled noise. It is not a claim about production.
