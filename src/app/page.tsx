import Link from "next/link";
import { db } from "@/db";
import { trialBalance } from "@/ledger/trialBalance";

export const dynamic = "force-dynamic";

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

export default async function Home() {
  const [invoices, unresolved, tb] = await Promise.all([
    db.invoice.count(),
    db.exceptionRecord.count({ where: { resolution: { not: "AUTO" } } }),
    trialBalance(db),
  ]);

  const stranded = Math.abs(tb.rows.find((r) => r.accountCode === "2100")?.balancePaise ?? 0);
  const cleared = invoices - unresolved;

  const tiles = [
    { label: "Invoices in batch", value: String(invoices) },
    { label: "Cleared autonomously", value: `${((cleared / invoices) * 100).toFixed(1)}%` },
    { label: "Stranded in GR/IR 2100", value: rupees(stranded) },
    { label: "Trial balance", value: String(tb.differencePaise) },
  ];

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold">GR/IR reconciliation</h1>
        <p className="mt-2 max-w-2xl text-neutral-400">
          Goods received and invoices received meet in clearing account 2100. Agreement nets to
          zero; disagreement strands a balance, and that stranded balance is the exception.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {tiles.map((tile) => (
          <div key={tile.label} className="rounded-lg border border-neutral-800 p-4">
            <div className="text-xs uppercase tracking-wide text-neutral-500">{tile.label}</div>
            <div className="mt-2 text-2xl font-semibold tabular-nums">{tile.value}</div>
          </div>
        ))}
      </div>

      <div className="flex gap-4 text-sm">
        <Link href="/exceptions" className="rounded border border-neutral-700 px-4 py-2 hover:bg-neutral-900">
          Exception queue →
        </Link>
        <Link href="/close" className="rounded border border-neutral-700 px-4 py-2 hover:bg-neutral-900">
          Close dashboard →
        </Link>
      </div>
    </div>
  );
}
