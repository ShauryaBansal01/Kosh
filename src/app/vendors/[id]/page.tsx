import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/db";

export const dynamic = "force-dynamic";

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const day = (date: Date | null) =>
  date === null ? "undetermined" : date.toISOString().slice(0, 10);

/**
 * One supplier, everything about them.
 *
 * Reads. Decides nothing, writes nothing, posts nothing, and never touches the
 * answer key, so no figure here can be informed by a planted label. Everything
 * comes from the same tables the report reads.
 */
export default async function Vendor({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const vendor = await db.vendor.findUnique({
    where: { id },
    include: {
      purchaseOrders: {
        orderBy: { poNumber: "asc" },
        include: {
          lines: { orderBy: { lineNo: "asc" } },
          grns: { include: { lines: true } },
        },
      },
      invoices: {
        orderBy: { invoiceDate: "asc" },
        include: {
          exceptions: true,
          payable: { include: { settlements: true } },
        },
      },
      debitNotes: true,
    },
  });

  if (vendor === null) notFound();

  const open = vendor.invoices.filter((i) => i.payable?.status !== "PAID");
  const openPaise = open.reduce((sum, i) => sum + i.totalPaise, 0);
  const strandedPaise = vendor.invoices
    .filter((i) => i.exceptions.some((e) => e.resolution !== "AUTO"))
    .reduce((sum, i) => sum + i.totalPaise, 0);
  const statutoryDates = vendor.invoices
    .map((i) => i.payable?.statutoryDueDate)
    .filter((d): d is Date => d != null)
    .sort((a, b) => a.getTime() - b.getTime());

  return (
    <div className="space-y-6">
      <section>
        <Link href="/vendors" className="text-xs text-neutral-500 hover:text-neutral-300">
          ← all vendors
        </Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">{vendor.name}</h1>
        <p className="mt-1 font-mono text-xs text-neutral-500">{vendor.gstin}</p>
      </section>

      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Open" value={rupees(openPaise)} sub={`${open.length} invoices`} />
        <Stat
          label="In exceptions"
          value={rupees(strandedPaise)}
          sub={`${vendor.invoices.filter((i) => i.exceptions.length > 0).length} invoices`}
          tone={strandedPaise > 0 ? "warn" : "plain"}
        />
        <Stat
          label="Credit term"
          value={`${vendor.creditDays} days`}
          sub={vendor.creditBasis === "GRN_ACCEPTANCE" ? "from acceptance" : "from invoice date"}
        />
        <Stat
          label="Earliest statutory"
          value={statutoryDates[0] === undefined ? "—" : day(statutoryDates[0])}
          sub={vendor.msmeStatus ? `MSME ${vendor.msmeCategory}` : "not MSME"}
        />
      </div>

      <Panel title="Terms">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-xs sm:grid-cols-4">
          <Field label="Credit days" value={String(vendor.creditDays)} />
          <Field
            label="Runs from"
            value={vendor.creditBasis === "GRN_ACCEPTANCE" ? "Goods acceptance" : "Invoice date"}
          />
          <Field label="Written agreement" value={vendor.hasWrittenAgreement ? "Yes" : "No"} />
          <Field
            label="Hurdle override"
            value={vendor.hurdleOverrideBps === null ? "default" : `${vendor.hurdleOverrideBps} bps`}
          />
        </dl>
        {vendor.creditBasis === "GRN_ACCEPTANCE" && (
          <p className="mt-3 text-xs leading-relaxed text-neutral-500">
            This vendor&apos;s term starts when the goods are accepted, not when the invoice
            arrives. An invoice with no goods receipt has{" "}
            <span className="text-neutral-300">no due date at all</span> — it is blocked rather
            than scheduled against a guessed one.
          </p>
        )}
      </Panel>

      <Panel title={`Orders and receipts — ${vendor.purchaseOrders.length}`}>
        <div className="space-y-2">
          {vendor.purchaseOrders.length === 0 && <Empty>No purchase orders.</Empty>}
          {vendor.purchaseOrders.map((po) => {
            const received = new Map(
              po.grns.flatMap((g) => g.lines.map((l) => [l.poLineId, l.qtyReceived])),
            );
            return (
              <details key={po.id} className="rounded border border-neutral-800 bg-neutral-900/30">
                <summary className="flex cursor-pointer flex-wrap items-center gap-3 px-3 py-2 text-xs">
                  <span className="font-mono text-neutral-400">{po.poNumber}</span>
                  <span className="text-neutral-500">
                    {po.lines.length} line{po.lines.length === 1 ? "" : "s"}
                  </span>
                  <span className={po.grns.length === 0 ? "text-amber-400" : "text-neutral-600"}>
                    {po.grns.length === 0 ? "no goods receipt" : `received ${day(po.grns[0]!.acceptanceDate)}`}
                  </span>
                  <span className="ml-auto text-neutral-600">
                    valid to {day(po.validUntil)}
                  </span>
                </summary>
                <table className="w-full border-t border-neutral-800 text-xs">
                  <tbody className="tabular-nums">
                    {po.lines.map((pl) => {
                      const got = received.get(pl.id) ?? null;
                      return (
                        <tr key={pl.id} className="border-t border-neutral-900">
                          <td className="px-3 py-1.5 font-mono text-neutral-500">{pl.sku}</td>
                          <td className="px-3 py-1.5 text-neutral-400">{pl.description}</td>
                          <td className="px-3 py-1.5 text-right text-neutral-500">
                            {pl.qty} ordered
                          </td>
                          <td
                            className={`px-3 py-1.5 text-right ${
                              got === null || got < pl.qty ? "text-amber-400" : "text-neutral-500"
                            }`}
                          >
                            {got === null ? "none received" : `${got} received`}
                          </td>
                          <td className="px-3 py-1.5 text-right">{rupees(pl.amountPaise)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </details>
            );
          })}
        </div>
      </Panel>

      <Panel title={`Invoices — ${vendor.invoices.length}`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[46rem] text-xs">
            <thead className="text-left uppercase tracking-wide text-neutral-600">
              <tr>
                <th className="px-3 py-2 font-medium">Invoice</th>
                <th className="px-3 py-2 font-medium">Dated</th>
                <th className="px-3 py-2 text-right font-medium">Total</th>
                <th className="px-3 py-2 font-medium">Credit due</th>
                <th className="px-3 py-2 font-medium">Statutory</th>
                <th className="px-3 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {vendor.invoices.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-4 text-center text-neutral-600">
                    No invoices.
                  </td>
                </tr>
              )}
              {vendor.invoices.map((invoice) => {
                const openEx = invoice.exceptions.filter((e) => e.resolution !== "AUTO");
                const undetermined =
                  invoice.payable !== null && invoice.payable.creditDueDate === null;
                return (
                  <tr key={invoice.id} className="border-t border-neutral-900">
                    <td className="px-3 py-2 font-mono text-neutral-400">
                      {invoice.invoiceNumber}
                    </td>
                    <td className="px-3 py-2 text-neutral-500">{day(invoice.invoiceDate)}</td>
                    <td className="px-3 py-2 text-right">{rupees(invoice.totalPaise)}</td>
                    <td className={`px-3 py-2 ${undetermined ? "text-amber-400" : "text-neutral-500"}`}>
                      {invoice.payable === null ? "—" : day(invoice.payable.creditDueDate)}
                    </td>
                    <td className="px-3 py-2 text-neutral-500">
                      {invoice.payable?.statutoryDueDate == null
                        ? "—"
                        : day(invoice.payable.statutoryDueDate)}
                    </td>
                    <td className="px-3 py-2">
                      {openEx.length > 0 ? (
                        <span className="text-amber-400">
                          {openEx.map((e) => e.type).join(", ")}
                        </span>
                      ) : (
                        <span className="text-emerald-400">cleared</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Money">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-xs sm:grid-cols-4">
          <Field
            label="Scheduled"
            value={String(vendor.invoices.filter((i) => i.payable?.status === "SCHEDULED").length)}
          />
          <Field
            label="Blocked"
            value={String(vendor.invoices.filter((i) => i.payable?.status === "BLOCKED").length)}
          />
          <Field
            label="Settled"
            value={String(
              vendor.invoices.reduce((n, i) => n + (i.payable?.settlements.length ?? 0), 0),
            )}
          />
          <Field label="Debit notes" value={String(vendor.debitNotes.length)} />
        </dl>
      </Panel>
    </div>
  );
}

function Stat({
  label,
  value,
  sub,
  tone = "plain",
}: {
  label: string;
  value: string;
  sub: string;
  tone?: "plain" | "warn";
}) {
  return (
    <div className="rounded-lg border border-neutral-800 bg-neutral-900/40 p-4">
      <div className="text-xs uppercase tracking-wide text-neutral-500">{label}</div>
      <div
        className={`mt-1 text-lg tabular-nums ${
          tone === "warn" ? "text-amber-400" : "text-neutral-100"
        }`}
      >
        {value}
      </div>
      <div className="text-xs text-neutral-600">{sub}</div>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-neutral-800 p-5">
      <h2 className="mb-3 text-sm uppercase tracking-wide text-neutral-500">{title}</h2>
      {children}
    </section>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-neutral-600">{label}</dt>
      <dd className="mt-0.5 text-neutral-200">{value}</dd>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-3 text-center text-xs text-neutral-600">{children}</p>;
}
