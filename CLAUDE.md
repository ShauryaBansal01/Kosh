# CLAUDE.md

**Kosh** — AI Finance Controller. Razorpay Buildathon Track 04. Deadline **5 Sept**.
An agent that reconciles goods-received against invoices across a 200-record batch, clears what it can, and publishes what it cannot.

## Read on demand — not every turn
- `docs/CONTEXT.md` — what is judged, scope discipline, cut order · **read once at session start**
- `docs/PHASES.md` — **read only the current phase**
- `docs/ARCHITECTURE.md` — full spec: layering, data model, invariants · **read the relevant section only**
- `docs/DECISIONS.md` — append every non-obvious decision

## Stack
Next.js 15 App Router · TypeScript strict · Prisma + SQLite · Tailwind · Vitest.
One language, one repo. **Ask before adding any dependency.**

## Working rules
1. **One phase at a time.** Stop at the gate. Never start the next phase unprompted.
2. **Plan before code.** Max 10 lines: files to touch, what each does. Wait for my OK.
3. **Verify before showing.** Run `npx tsc --noEmit` then `npx vitest run`. Then re-read your own diff and fix what is wrong. Never present code you have not type-checked and tested.
4. **No wasteful code.** No speculative abstraction, no unused exports, no defensive branches for impossible cases, no comments restating the code, no barrel files, no `index.ts` re-exports. If it is not needed for the current gate, do not write it.
5. **Small diffs.** Edit in place. Never rewrite a file to change a few lines.
6. **Preserve my structure.** Keep my approach, names, organisation. If my approach is fundamentally wrong, say so with a concrete counterexample before changing anything.
7. **Token discipline.** Do not re-read files already in context. Do not restate the brief or architecture back to me. Do not print whole files — show only the parts that carry logic.

## End of every phase — always in this order
1. **What we built** — 3–5 bullets, plain language
2. **The code that matters** — the 2–3 files carrying real logic, shown inline, with *why* it works that way. Skip boilerplate.
3. **Gate result** — the gate number from PHASES.md with the actual measured number
4. **What is now possible** that was not before
5. **Risk** — anything that will bite us later

## Non-negotiable invariants
- `ledger.post()` is the **only** function that writes journals. No exceptions, including jobs.
- Journals are immutable. Corrections are reversing entries.
- Reversals are created **in the same transaction** as the original post, not by a later job.
- Only `ESTIMATE`-class accruals reverse. `EVENT` and `SYSTEMATIC` never do.
- The LLM never writes to the ledger. It proposes; a deterministic verifier and applier decide.
- `GroundTruth` is never imported by `/src/services` or `/src/ai`. A test enforces this.
- Money is integer paise. No floats, anywhere.
- Every automated decision writes an `AuditEvent` with actor and reason.
- No metric is reported without its baseline.
