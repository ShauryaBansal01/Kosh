import { db } from "@/db";
import { trialBalance } from "@/ledger/trialBalance";
import { grIrAging } from "@/services/grir/aging";

export const dynamic = "force-dynamic";

const AS_OF = new Date("2026-09-01T00:00:00.000Z");
const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

export default async function Close() {
  const [tb, june, aging, periods, estimates, undetermined] = await Promise.all([
    trialBalance(db),
    trialBalance(db, { asOf: new Date("2026-06-30T00:00:00.000Z") }),
    grIrAging(db, AS_OF),
    db.period.findMany({ orderBy: { periodKey: "asc" } }),
    db.journalEntry.count({ where: { accrualClass: "ESTIMATE", reversalOfId: null } }),
    // Payables whose credit term runs from goods acceptance where nothing has
    // been accepted. They have no due date and are not in any payment plan, so a
    // close dashboard that omits them shows a schedule that looks complete.
    db.payable.findMany({
      where: { creditDueDate: null },
      include: { invoice: { include: { vendor: true, exceptions: true } } },
      orderBy: { id: "asc" },
    }),
  ]);

  const accruedJune = Math.abs(june.rows.find((r) => r.accountCode === "2200")?.balancePaise ?? 0);
  const accruedNow = Math.abs(tb.rows.find((r) => r.accountCode === "2200")?.balancePaise ?? 0);

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold">Close dashboard</h1>

      {undetermined.length > 0 && (
        <section className="rounded-lg border border-amber-900 bg-amber-950/20 p-5">
          <div className="flex items-baseline justify-between">
            <h2 className="text-sm uppercase tracking-wide text-amber-400">
              Credit term undetermined
            </h2>
            <span className="text-sm text-amber-400">
              {undetermined.length} payable{undetermined.length === 1 ? "" : "s"} blocked
            </span>
          </div>
          <p className="mt-2 max-w-3xl text-xs leading-relaxed text-neutral-400">
            These vendors&apos; credit terms run from goods acceptance, and nothing has been
            accepted — so the term has not started and there is no due date to schedule
            against. They are <span className="text-neutral-200">blocked, not scheduled</span>,
            and carry no invented date. Every one already sits in the exception queue as a
            missing receipt or missing order, which is the same fact seen from the
            reconciliation side.
          </p>
          <ul className="mt-3 space-y-1 text-xs">
            {undetermined.map((payable) => (
              <li key={payable.id} className="flex flex-wrap items-center gap-3">
                <span className="font-mono text-neutral-500">{payable.invoiceId}</span>
                <span className="text-neutral-300">{payable.invoice.vendor.name}</span>
                <span className="text-neutral-600">{rupees(payable.amountPaise)}</span>
                <span className="text-amber-400">
                  {payable.invoice.exceptions.map((e) => e.type).join(", ") || "no exception"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="rounded-lg border border-neutral-800 p-5">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm uppercase tracking-wide text-neutral-500">Trial balance</h2>
          <span
            className={`text-sm ${tb.isBalanced ? "text-emerald-400" : "text-red-400"}`}
          >
            {tb.isBalanced ? "balanced — period may close" : "OUT OF BALANCE — close blocked"}
          </span>
        </div>
        <table className="mt-4 w-full text-sm">
          <thead className="text-left text-xs uppercase text-neutral-500">
            <tr>
              <th className="pb-2">Account</th>
              <th className="pb-2 text-right">Debit</th>
              <th className="pb-2 text-right">Credit</th>
              <th className="pb-2 text-right">Balance</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {tb.rows.map((row) => (
              <tr
                key={row.accountCode}
                className={`border-t border-neutral-900 ${
                  row.accountCode === "2100" ? "bg-emerald-950/20" : ""
                }`}
              >
                <td className="py-1.5">
                  <span className="text-neutral-500">{row.accountCode}</span> {row.name}
                  {row.accountCode === "2100" && (
                    <span className="ml-2 text-xs text-emerald-500/80">where the loop closes</span>
                  )}
                </td>
                <td className="py-1.5 text-right text-neutral-400">{rupees(row.debitPaise)}</td>
                <td className="py-1.5 text-right text-neutral-400">{rupees(row.creditPaise)}</td>
                <td
                  className={`py-1.5 text-right ${
                    row.balancePaise === 0 ? "text-neutral-600" : ""
                  }`}
                >
                  {rupees(row.balancePaise)}
                </td>
              </tr>
            ))}
            <tr className="border-t border-neutral-700 font-medium">
              <td className="py-2">Difference</td>
              <td />
              <td />
              <td className="py-2 text-right">{tb.differencePaise}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <div className="grid gap-6 sm:grid-cols-2">
        <section className="rounded-lg border border-neutral-800 p-5">
          <h2 className="text-sm uppercase tracking-wide text-neutral-500">GR/IR aging</h2>
          <table className="mt-3 w-full text-sm tabular-nums">
            <tbody>
              {aging.rows.map((row) => (
                <tr key={row.bucket} className="border-t border-neutral-900">
                  <td className="py-1.5">{row.bucket} days</td>
                  <td className="w-24 py-1.5">
                    {/* Older money is worse money — the bar makes the shape of the
                        backlog readable without doing arithmetic in your head. */}
                    <div className="h-1.5 overflow-hidden rounded-full bg-neutral-800">
                      <div
                        className="h-full bg-amber-500/60"
                        style={{
                          width: `${
                            aging.totalStrandedPaise === 0
                              ? 0
                              : (row.strandedPaise / aging.totalStrandedPaise) * 100
                          }%`,
                        }}
                      />
                    </div>
                  </td>
                  <td className="py-1.5 text-right text-neutral-400">{row.count} lines</td>
                  <td className="py-1.5 text-right">{rupees(row.strandedPaise)}</td>
                </tr>
              ))}
              <tr className="border-t border-neutral-700 font-medium">
                <td className="py-2">Total</td>
                <td />
                <td className="py-2 text-right">{aging.totalCount}</td>
                <td className="py-2 text-right">{rupees(aging.totalStrandedPaise)}</td>
              </tr>
            </tbody>
          </table>
        </section>

        <section className="rounded-lg border border-neutral-800 p-5">
          <h2 className="text-sm uppercase tracking-wide text-neutral-500">Accruals</h2>
          <dl className="mt-3 space-y-2 text-sm">
            <Line label="ESTIMATE entries posted" value={String(estimates)} />
            <Line label="Accrued at 30 June" value={rupees(accruedJune)} />
            <Line label="After reversal" value={rupees(accruedNow)} />
          </dl>
          <p className="mt-3 text-xs text-neutral-500">
            Only ESTIMATE reverses. An EVENT records something that happened; reversing it
            would erase a fact.
          </p>
        </section>
      </div>

      <section className="rounded-lg border border-neutral-800 p-5">
        <h2 className="text-sm uppercase tracking-wide text-neutral-500">Periods</h2>
        <div className="mt-3 flex flex-wrap gap-2 text-sm">
          {periods.map((period) => (
            <span
              key={period.periodKey}
              className={`rounded border px-3 py-1 ${
                period.status === "LOCKED"
                  ? "border-neutral-700 text-neutral-400"
                  : "border-emerald-900 text-emerald-400"
              }`}
            >
              {period.periodKey} · {period.status}
            </span>
          ))}
        </div>
      </section>
    </div>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between border-t border-neutral-900 pt-2">
      <dt className="text-neutral-400">{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
