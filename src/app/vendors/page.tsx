import Link from "next/link";
import { db } from "@/db";

export const dynamic = "force-dynamic";

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

/**
 * Every vendor, with what a controller scans a supplier list for: who is
 * exposed, who is stuck, and who is on terms that bind early.
 *
 * Reads only. Every figure comes from the same tables the report reads, so a
 * number here that disagrees with `npm run metrics` is a bug in one of them
 * rather than a second opinion.
 */
export default async function Vendors() {
  const vendors = await db.vendor.findMany({
    orderBy: { name: "asc" },
    include: {
      invoices: {
        select: {
          totalPaise: true,
          exceptions: { select: { id: true, resolution: true } },
          payable: { select: { status: true, creditDueDate: true } },
        },
      },
    },
  });

  const rows = vendors.map((vendor) => {
    const open = vendor.invoices.filter((i) => i.payable?.status !== "PAID");
    return {
      id: vendor.id,
      name: vendor.name,
      msme: vendor.msmeStatus ? vendor.msmeCategory : null,
      creditDays: vendor.creditDays,
      creditBasis: vendor.creditBasis,
      invoices: vendor.invoices.length,
      openPaise: open.reduce((sum, i) => sum + i.totalPaise, 0),
      stranded: vendor.invoices.filter((i) =>
        i.exceptions.some((e) => e.resolution !== "AUTO"),
      ).length,
      blocked: vendor.invoices.filter(
        (i) => i.payable !== null && i.payable.creditDueDate === null,
      ).length,
    };
  });

  const totalOpen = rows.reduce((sum, r) => sum + r.openPaise, 0);

  return (
    <div className="space-y-6">
      <section>
        <h1 className="text-2xl font-semibold tracking-tight">Vendors</h1>
        <p className="mt-1 max-w-2xl text-sm text-neutral-400">
          {rows.length} suppliers, {rupees(totalOpen)} open. Pick one to see every order,
          receipt, invoice and payment behind it.
        </p>
      </section>

      <div className="overflow-x-auto rounded-lg border border-neutral-800">
        <table className="w-full min-w-[52rem] text-sm">
          <thead>
            <tr className="border-b border-neutral-800 text-left text-xs uppercase tracking-wide text-neutral-500">
              <th className="px-4 py-3 font-medium">Vendor</th>
              <th className="px-4 py-3 font-medium">Terms</th>
              <th className="px-4 py-3 font-medium">MSME</th>
              <th className="px-4 py-3 text-right font-medium">Invoices</th>
              <th className="px-4 py-3 text-right font-medium">Open</th>
              <th className="px-4 py-3 text-right font-medium">In exceptions</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {rows.map((row) => (
              <tr key={row.id} className="border-t border-neutral-900 hover:bg-neutral-900/40">
                <td className="px-4 py-3">
                  <Link href={`/vendors/${row.id}`} className="hover:text-emerald-400">
                    {row.name}
                  </Link>
                </td>
                <td className="px-4 py-3 text-xs text-neutral-400">
                  {row.creditDays}d from{" "}
                  <span className={row.creditBasis === "GRN_ACCEPTANCE" ? "text-amber-400" : ""}>
                    {row.creditBasis === "GRN_ACCEPTANCE" ? "acceptance" : "invoice"}
                  </span>
                  {row.blocked > 0 && (
                    <span className="ml-2 text-amber-400">· {row.blocked} undetermined</span>
                  )}
                </td>
                <td className="px-4 py-3 text-xs">
                  {row.msme === null ? (
                    <span className="text-neutral-600">—</span>
                  ) : (
                    <span className="text-neutral-300">{row.msme}</span>
                  )}
                </td>
                <td className="px-4 py-3 text-right text-neutral-400">{row.invoices}</td>
                <td className="px-4 py-3 text-right">{rupees(row.openPaise)}</td>
                <td
                  className={`px-4 py-3 text-right ${
                    row.stranded > 0 ? "text-amber-400" : "text-neutral-600"
                  }`}
                >
                  {row.stranded === 0 ? "—" : row.stranded}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="max-w-3xl text-xs leading-relaxed text-neutral-500">
        Two vendors on the same credit days can owe on different dates, because the term runs
        from whichever clock their contract names. The terms column shows which — it is the
        only screen where that difference is visible.
      </p>
    </div>
  );
}
