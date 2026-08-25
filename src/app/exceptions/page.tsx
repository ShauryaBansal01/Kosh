import { db } from "@/db";

export const dynamic = "force-dynamic";

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

const SEVERITY: Record<string, string> = {
  HIGH: "text-red-400 border-red-900",
  MEDIUM: "text-amber-400 border-amber-900",
  LOW: "text-neutral-400 border-neutral-700",
};

export default async function Exceptions() {
  const exceptions = await db.exceptionRecord.findMany({
    where: { resolution: { not: "AUTO" } },
    include: {
      invoice: { include: { vendor: true } },
      residual: { include: { poLine: { include: { po: { include: { vendor: true } } } } } },
    },
    orderBy: [{ severity: "asc" }, { type: "asc" }, { id: "asc" }],
    take: 120,
  });

  const total = await db.exceptionRecord.count({ where: { resolution: { not: "AUTO" } } });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Exception queue</h1>
        <p className="mt-1 text-sm text-neutral-400">
          {total} unresolved. Every one is published — the exceptions the system could not
          resolve are the honest half of the number.
        </p>
      </div>

      <div className="space-y-3">
        {exceptions.map((exception) => {
          const vendor =
            exception.invoice?.vendor.name ?? exception.residual?.poLine.po.vendor.name ?? "—";
          const ref = exception.invoiceId ?? exception.residual?.poLineId ?? exception.id;

          return (
            <details
              key={exception.id}
              className="rounded-lg border border-neutral-800 bg-neutral-900/40"
            >
              <summary className="flex cursor-pointer flex-wrap items-center gap-3 p-4 text-sm">
                <span
                  className={`rounded border px-2 py-0.5 text-xs ${SEVERITY[exception.severity] ?? SEVERITY["LOW"]}`}
                >
                  {exception.severity}
                </span>
                <span className="font-medium">{exception.type}</span>
                <span className="text-neutral-500">{ref}</span>
                <span className="text-neutral-400">{vendor}</span>
                {exception.aiProposedType !== null && (
                  <span className="ml-auto text-xs text-neutral-500">
                    AI: {exception.aiProposedType}
                    {exception.aiConfidenceBps !== null &&
                      ` @${(exception.aiConfidenceBps / 10_000).toFixed(2)}`}
                    {exception.verifierResult === "REJECT" && " · verifier rejected"}
                  </span>
                )}
              </summary>

              {/* Evidence panel — everything the decision rested on. */}
              <div className="space-y-3 border-t border-neutral-800 p-4 text-sm">
                <div className="text-neutral-300">{exception.reason}</div>

                {exception.residual !== null && (
                  <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs sm:grid-cols-4">
                    <Field label="SKU" value={exception.residual.poLine.sku} />
                    <Field label="Ordered" value={String(exception.residual.poLine.qty)} />
                    <Field
                      label="Expected"
                      value={rupees(exception.residual.expectedPaise)}
                    />
                    <Field
                      label="Invoiced"
                      value={rupees(exception.residual.invoicedPaise)}
                    />
                    <Field
                      label="Residual"
                      value={rupees(exception.residual.residualPaise)}
                    />
                    <Field
                      label="Variance"
                      value={
                        exception.residual.varianceBps === null
                          ? "undefined"
                          : `${exception.residual.varianceBps} bps`
                      }
                    />
                    <Field
                      label="Stranded since"
                      value={
                        exception.residual.firstStrandedAt?.toISOString().slice(0, 10) ?? "—"
                      }
                    />
                    <Field label="Description" value={exception.residual.poLine.description} />
                  </dl>
                )}

                {exception.invoice !== null && (
                  <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs sm:grid-cols-4">
                    <Field label="Invoice" value={exception.invoice.invoiceNumber} />
                    <Field
                      label="Dated"
                      value={exception.invoice.invoiceDate.toISOString().slice(0, 10)}
                    />
                    <Field label="Subtotal" value={rupees(exception.invoice.subtotalPaise)} />
                    <Field label="Total" value={rupees(exception.invoice.totalPaise)} />
                  </dl>
                )}

                <div className="text-xs text-neutral-600">
                  evidence {exception.evidenceHash.slice(0, 16) || "—"} · verifier{" "}
                  {exception.verifierResult} · resolution {exception.resolution}
                </div>
              </div>
            </details>
          );
        })}
      </div>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-neutral-500">{label}</dt>
      <dd className="tabular-nums text-neutral-200">{value}</dd>
    </div>
  );
}
