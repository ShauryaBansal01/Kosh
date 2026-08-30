import Link from "next/link";
import { db } from "@/db";
import { ExceptionType } from "@/generated/prisma/enums";

export const dynamic = "force-dynamic";

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

const SEVERITY: Record<string, string> = {
  HIGH: "text-red-400 border-red-900 bg-red-950/30",
  MEDIUM: "text-amber-400 border-amber-900 bg-amber-950/30",
  LOW: "text-neutral-400 border-neutral-700 bg-neutral-900",
};

export default async function Exceptions({
  searchParams,
}: {
  searchParams: Promise<{ type?: string }>;
}) {
  // The filter arrives from the URL, so it is not known to be an ExceptionType.
  // Casting it straight into the query turned `?type=anything` into a 500;
  // checked against the generated enum, an unknown value simply shows the
  // unfiltered queue. The enum is generated from the schema, so this cannot
  // drift from the database the way a hand-written list would.
  const { type: requested } = await searchParams;
  const selected =
    requested !== undefined && Object.hasOwn(ExceptionType, requested)
      ? (requested as ExceptionType)
      : undefined;

  const open = { resolution: { not: "AUTO" } } as const;

  const [counts, exceptions, triagedCount, agreedCount] = await Promise.all([
    db.exceptionRecord.groupBy({ by: ["type"], where: open, _count: { _all: true } }),
    db.exceptionRecord.findMany({
      where: selected === undefined ? open : { ...open, type: selected as ExceptionType },
      include: {
        invoice: { include: { vendor: true } },
        residual: { include: { poLine: { include: { po: { include: { vendor: true } } } } } },
      },
      orderBy: [{ severity: "asc" }, { type: "asc" }, { id: "asc" }],
      take: 150,
    }),
    db.exceptionRecord.count({ where: { ...open, verifierResult: { not: "NOT_RUN" } } }),
    db.exceptionRecord.count({ where: { ...open, verifierResult: "PASS" } }),
  ]);

  const total = counts.reduce((sum, row) => sum + row._count._all, 0);
  const sorted = [...counts].sort((a, b) => b._count._all - a._count._all);

  return (
    <div className="space-y-6">
      <section>
        <h1 className="text-2xl font-semibold tracking-tight">Exception queue</h1>
        <p className="mt-1 max-w-2xl text-sm text-neutral-400">
          {total} unresolved. Every one is published — the exceptions the system could not
          resolve are the honest half of the number.
        </p>
      </section>

      {/* Triage state is worth stating outright: a queue with no AI column looks
          broken, when in fact triage simply has not been run against this batch. */}
      <div className="rounded-lg border border-neutral-800 bg-neutral-900/40 px-4 py-3 text-xs">
        {triagedCount === 0 ? (
          <span className="text-neutral-400">
            No AI triage recorded against this batch. The queue below is the deterministic
            engine&apos;s output. Run{" "}
            <code className="text-neutral-300">npm run metrics -- --with-ai</code> to add
            proposals and verifier verdicts.
          </span>
        ) : (
          <span className="text-neutral-400">
            <span className="text-neutral-200">{triagedCount}</span> triaged by the model,{" "}
            <span className="text-emerald-400">{agreedCount}</span> passed the verifier,{" "}
            <span className="text-amber-400">{triagedCount - agreedCount}</span> rejected. A
            rejected proposal still reaches a human — it is never silently dropped.
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <Chip href="/exceptions" label="All" count={total} active={selected === undefined} />
        {sorted.map((row) => (
          <Chip
            key={row.type}
            href={`/exceptions?type=${row.type}`}
            label={row.type}
            count={row._count._all}
            active={selected === row.type}
          />
        ))}
      </div>

      <div className="space-y-2">
        {exceptions.length === 0 && (
          <div className="rounded-lg border border-neutral-800 p-8 text-center text-sm text-neutral-500">
            Nothing unresolved of this type.
          </div>
        )}

        {exceptions.map((exception) => {
          const vendor =
            exception.invoice?.vendor.name ?? exception.residual?.poLine.po.vendor.name ?? "—";
          const ref = exception.invoiceId ?? exception.residual?.poLineId ?? exception.id;
          const disagrees =
            exception.aiProposedType !== null && exception.aiProposedType !== exception.type;

          return (
            <details
              key={exception.id}
              className="group rounded-lg border border-neutral-800 bg-neutral-900/40 open:bg-neutral-900/70"
            >
              <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 p-4 text-sm hover:bg-neutral-900/60">
                <span className="text-neutral-600 transition-transform group-open:rotate-90">
                  ›
                </span>
                <span
                  className={`rounded border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide ${
                    SEVERITY[exception.severity] ?? SEVERITY["LOW"]
                  }`}
                >
                  {exception.severity}
                </span>
                <span className="font-medium">{exception.type}</span>
                <span className="font-mono text-xs text-neutral-500">{ref}</span>
                <span className="text-neutral-400">{vendor}</span>

                {exception.aiProposedType !== null && (
                  <span className="ml-auto flex items-center gap-2 text-xs">
                    <span className={disagrees ? "text-amber-400" : "text-neutral-500"}>
                      AI: {exception.aiProposedType}
                    </span>
                    {exception.aiConfidenceBps !== null && (
                      <span className="tabular-nums text-neutral-600">
                        {(exception.aiConfidenceBps / 100).toFixed(0)}%
                      </span>
                    )}
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] uppercase ${
                        exception.verifierResult === "PASS"
                          ? "border-emerald-900 text-emerald-400"
                          : exception.verifierResult === "REJECT"
                            ? "border-red-900 text-red-400"
                            : "border-neutral-700 text-neutral-500"
                      }`}
                    >
                      {exception.verifierResult}
                    </span>
                  </span>
                )}
              </summary>

              {/* Evidence panel — everything the decision rested on. */}
              <div className="space-y-4 border-t border-neutral-800 p-4 text-sm">
                <div className="text-neutral-300">{exception.reason}</div>

                {exception.residual !== null && (
                  <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-xs sm:grid-cols-4">
                    <Field label="SKU" value={exception.residual.poLine.sku} />
                    <Field label="Ordered" value={String(exception.residual.poLine.qty)} />
                    <Field label="Expected" value={rupees(exception.residual.expectedPaise)} />
                    <Field label="Invoiced" value={rupees(exception.residual.invoicedPaise)} />
                    <Field
                      label="Residual"
                      value={rupees(exception.residual.residualPaise)}
                      tone="strong"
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
                      value={exception.residual.firstStrandedAt?.toISOString().slice(0, 10) ?? "—"}
                    />
                    <Field label="Description" value={exception.residual.poLine.description} />
                  </dl>
                )}

                {exception.invoice !== null && (
                  <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-xs sm:grid-cols-4">
                    <Field label="Invoice" value={exception.invoice.invoiceNumber} />
                    <Field
                      label="Dated"
                      value={exception.invoice.invoiceDate.toISOString().slice(0, 10)}
                    />
                    <Field label="Subtotal" value={rupees(exception.invoice.subtotalPaise)} />
                    <Field label="Total" value={rupees(exception.invoice.totalPaise)} />
                  </dl>
                )}

                <div className="border-t border-neutral-900 pt-2 font-mono text-[11px] text-neutral-600">
                  evidence {exception.evidenceHash.slice(0, 16) || "—"} · verifier{" "}
                  {exception.verifierResult} · resolution {exception.resolution}
                </div>
              </div>
            </details>
          );
        })}
      </div>

      {exceptions.length === 150 && (
        <p className="text-xs text-neutral-600">
          Showing the first 150. `npm run metrics` prints the complete list.
        </p>
      )}
    </div>
  );
}

function Chip({
  href,
  label,
  count,
  active,
}: {
  href: string;
  label: string;
  count: number;
  active: boolean;
}) {
  return (
    <Link
      href={href}
      className={`rounded-full border px-3 py-1 text-xs transition-colors ${
        active
          ? "border-neutral-500 bg-neutral-800 text-neutral-100"
          : "border-neutral-800 text-neutral-400 hover:border-neutral-600 hover:text-neutral-200"
      }`}
    >
      {label} <span className="tabular-nums text-neutral-500">{count}</span>
    </Link>
  );
}

function Field({
  label,
  value,
  tone = "normal",
}: {
  label: string;
  value: string;
  tone?: "normal" | "strong";
}) {
  return (
    <div>
      <dt className="text-neutral-500">{label}</dt>
      <dd
        className={`tabular-nums ${tone === "strong" ? "font-medium text-neutral-100" : "text-neutral-200"}`}
      >
        {value}
      </dd>
    </div>
  );
}
