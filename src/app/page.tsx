import Link from "next/link";
import { db } from "@/db";
import { trialBalance } from "@/ledger/trialBalance";
import { policyScores } from "./baselines";

export const dynamic = "force-dynamic";

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

const LOOP = [
  {
    step: "Goods received",
    entry: "Dr Inventory / Cr GR/IR 2100",
    note: "The receipt is booked before anyone has seen an invoice.",
  },
  {
    step: "Invoice received",
    entry: "Dr GR/IR 2100 + Dr Tax / Cr Accounts Payable",
    note: "The invoice lands on the other side of the same clearing account.",
  },
  {
    step: "They meet in 2100",
    entry: "Agreement nets to zero",
    note: "Disagreement strands a balance. That stranded balance is the exception.",
  },
];

export default async function Home() {
  const [invoices, unresolved, tb, scores] = await Promise.all([
    db.invoice.count(),
    db.exceptionRecord.count({ where: { resolution: { not: "AUTO" } } }),
    trialBalance(db),
    policyScores(),
  ]);

  const stranded = Math.abs(tb.rows.find((r) => r.accountCode === "2100")?.balancePaise ?? 0);
  const operating = scores[0];
  const worstRisk = Math.max(...scores.map((s) => s.falseClearPaise), 1);

  // Imported data has no answer key, so the three judgement columns have nothing
  // behind them. Rendering their zeros would turn "nothing was checked" into
  // "nothing was wrong" — the most flattering possible misreading of this table.
  const unlabelled = scores[0]!.labelledCount === 0;

  return (
    <div className="space-y-10">
      <section>
        <h1 className="text-2xl font-semibold tracking-tight">GR/IR reconciliation</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-neutral-400">
          {invoices} invoices matched against orders and goods receipts. What agrees clears
          without a human. What does not is published below — a clearance rate without its
          exceptions is the easy half of the number.
        </p>
      </section>

      {operating !== undefined && (
        <section className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-neutral-800 bg-neutral-800 sm:grid-cols-4">
          <Tile
            label="Cleared autonomously"
            value={pct(operating.clearanceRate)}
            sub={`${operating.clearedCount} of ${operating.invoiceCount}`}
          />
          <Tile
            label="Routed to a human"
            value={String(operating.strandedCount)}
            sub="published in full"
          />
          <Tile
            label="Quarantined"
            value={String(operating.quarantinedCount)}
            sub="failed their own arithmetic"
          />
          <Tile
            label="Trial balance"
            value={String(tb.differencePaise)}
            sub={tb.isBalanced ? "balanced" : "OUT OF BALANCE"}
            tone={tb.isBalanced ? "good" : "bad"}
          />
        </section>
      )}

      {/* The comparison is the argument. A clearance rate alone ranks the worst
          policy first, which is exactly the mistake this table exists to stop. */}
      <section>
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-medium uppercase tracking-wide text-neutral-400">
            Measured against baselines
          </h2>
          <span className="text-xs text-neutral-600">same batch, same matcher</span>
        </div>

        <div className="mt-3 overflow-x-auto rounded-lg border border-neutral-800">
          <table className="w-full min-w-[42rem] text-sm">
            <thead>
              <tr className="border-b border-neutral-800 text-left text-xs uppercase tracking-wide text-neutral-500">
                <th className="px-4 py-3 font-medium">Policy</th>
                <th className="px-4 py-3 font-medium">Cleared</th>
                <th className="px-4 py-3 text-right font-medium">Wrongly cleared</th>
                <th className="px-4 py-3 text-right font-medium">₹ at risk</th>
                <th className="px-4 py-3 text-right font-medium">Needless review</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {scores.map((score, index) => {
                const isOperating = index === 0;
                return (
                  <tr
                    key={score.policy}
                    className={`border-t border-neutral-900 ${
                      isOperating ? "bg-emerald-950/20" : ""
                    }`}
                  >
                    <td className="px-4 py-3">
                      <span className={isOperating ? "font-medium" : "text-neutral-300"}>
                        {score.policy}
                      </span>
                      {isOperating && (
                        <span className="ml-2 rounded border border-emerald-900 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-emerald-400">
                          operating
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-24 overflow-hidden rounded-full bg-neutral-800">
                          <div
                            className={`h-full ${
                              score.falseClearCount > 0 ? "bg-red-500/70" : "bg-emerald-500/70"
                            }`}
                            style={{ width: `${score.clearanceRate * 100}%` }}
                          />
                        </div>
                        <span className="w-12 text-right">{pct(score.clearanceRate)}</span>
                      </div>
                    </td>
                    <td
                      className={`px-4 py-3 text-right ${
                        !unlabelled && score.falseClearCount > 0
                          ? "text-red-400"
                          : "text-neutral-500"
                      }`}
                    >
                      {unlabelled ? "—" : score.falseClearCount}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-2">
                        {!unlabelled && score.falseClearPaise > 0 && (
                          <div className="h-1.5 w-16 overflow-hidden rounded-full bg-neutral-800">
                            <div
                              className="h-full bg-red-500/70"
                              style={{ width: `${(score.falseClearPaise / worstRisk) * 100}%` }}
                            />
                          </div>
                        )}
                        <span
                          className={
                            !unlabelled && score.falseClearPaise > 0
                              ? "text-red-400"
                              : "text-neutral-500"
                          }
                        >
                          {unlabelled ? "—" : rupees(score.falseClearPaise)}
                        </span>
                      </div>
                    </td>
                    <td
                      className={`px-4 py-3 text-right ${
                        !unlabelled && score.falseStrandCount > 0
                          ? "text-amber-400"
                          : "text-neutral-500"
                      }`}
                    >
                      {unlabelled ? "—" : score.falseStrandCount}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <p className="mt-3 max-w-3xl text-xs leading-relaxed text-neutral-500">
          {unlabelled ? (
            <>
              This batch carries no ground truth, so the three judgement columns are blank
              rather than zero —{" "}
              <span className="text-neutral-400">
                nothing was checked, which is not the same as nothing being wrong
              </span>
              . Clearance is still real: it is what the matcher did, and needs no answer key.
              This is exactly what the table looks like in production, which is why the caption
              below has always said it could not be produced there.
            </>
          ) : (
            <>
              Approve-everything tops the clearance column at 100%. It is the worst policy in
              the table, and only the ₹ column shows it — which is why no number here appears
              alone. These baselines are computed from labelled synthetic data and{" "}
              <span className="text-neutral-400">could not be produced in production</span>,
              which has no answer key. Nothing in this table reaches the matcher or the ledger.
            </>
          )}
        </p>
      </section>

      <section>
        <h2 className="text-sm font-medium uppercase tracking-wide text-neutral-400">
          Why a stranded balance is an accounting fact
        </h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          {LOOP.map((stage, index) => (
            <div key={stage.step} className="rounded-lg border border-neutral-800 p-4">
              <div className="flex items-baseline gap-2">
                <span className="text-xs text-neutral-600">{index + 1}</span>
                <span className="text-sm font-medium">{stage.step}</span>
              </div>
              <code className="mt-2 block text-xs leading-relaxed text-emerald-400/80">
                {stage.entry}
              </code>
              <p className="mt-2 text-xs leading-relaxed text-neutral-500">{stage.note}</p>
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs text-neutral-500">
          Currently stranded in 2100:{" "}
          <span className="tabular-nums text-neutral-300">{rupees(stranded)}</span> across{" "}
          {unresolved} unresolved exceptions. The exception is not a flag raised beside the
          books — it is a balance sitting in them.
        </p>
      </section>

      <section className="flex flex-wrap gap-3 text-sm">
        <Action href="/exceptions" label="Exception queue" hint={`${unresolved} unresolved`} />
        <Action href="/close" label="Close dashboard" hint="trial balance, aging, accruals" />
        <Action href="/chat" label="Ask" hint="every figure traced or suppressed" />
      </section>
    </div>
  );
}

function Tile({
  label,
  value,
  sub,
  tone = "neutral",
}: {
  label: string;
  value: string;
  sub: string;
  tone?: "neutral" | "good" | "bad";
}) {
  const subTone =
    tone === "good" ? "text-emerald-400" : tone === "bad" ? "text-red-400" : "text-neutral-500";
  return (
    <div className="bg-neutral-950 p-4">
      <div className="text-xs uppercase tracking-wide text-neutral-500">{label}</div>
      <div className="mt-2 text-2xl font-semibold tabular-nums">{value}</div>
      <div className={`mt-1 text-xs ${subTone}`}>{sub}</div>
    </div>
  );
}

function Action({ href, label, hint }: { href: string; label: string; hint: string }) {
  return (
    <Link
      href={href}
      className="group rounded-lg border border-neutral-800 px-4 py-3 transition-colors hover:border-neutral-600 hover:bg-neutral-900"
    >
      <div className="font-medium">
        {label} <span className="text-neutral-600 transition-colors group-hover:text-neutral-300">→</span>
      </div>
      <div className="mt-0.5 text-xs text-neutral-500">{hint}</div>
    </Link>
  );
}
