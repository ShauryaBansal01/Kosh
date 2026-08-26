"use client";

import { useState } from "react";

type Reply = {
  tool: string | null;
  params: Record<string, unknown>;
  summary: string | null;
  narration: string | null;
  suppressed: boolean;
  reason: string;
  figuresChecked: number;
};

type Entry =
  | { state: "pending"; question: string }
  | { state: "answered"; question: string; reply: Reply }
  | { state: "failed"; question: string; error: string };

const SUGGESTIONS = [
  "How much can we safely spend this month?",
  "How much is stuck in GR/IR reconciliation?",
  "Are we late paying any small suppliers?",
  "Which vendor do we owe the most to?",
];

export default function Chat() {
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);

  async function submit(text: string) {
    const asked = text.trim();
    if (asked.length === 0 || busy) return;

    setBusy(true);
    setQuestion("");
    const index = entries.length;
    setEntries((prior) => [...prior, { state: "pending", question: asked }]);

    const settle = (entry: Entry) =>
      setEntries((prior) => prior.map((item, i) => (i === index ? entry : item)));

    try {
      const response = await fetch("/api/ask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: asked }),
      });

      // A non-2xx used to fall through as a Reply with every field undefined,
      // which rendered as a blank card. An exhausted API quota looked exactly
      // like a working system with nothing to say.
      if (!response.ok) {
        const detail = await response.text();
        settle({
          state: "failed",
          question: asked,
          error: `${response.status} ${response.statusText} — ${detail.slice(0, 300)}`,
        });
        return;
      }

      settle({ state: "answered", question: asked, reply: (await response.json()) as Reply });
    } catch (error) {
      settle({
        state: "failed",
        question: asked,
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <section>
        <h1 className="text-2xl font-semibold tracking-tight">Ask</h1>
        <p className="mt-1 max-w-2xl text-sm leading-relaxed text-neutral-400">
          The model picks a query from a fixed catalogue and phrases the result. Every figure is
          computed by the ledger, and any answer containing a number the ledger did not produce
          is suppressed rather than shown with a caveat.
        </p>
      </section>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit(question);
        }}
        className="flex gap-2"
      >
        <input
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder="Ask about the books…"
          className="flex-1 rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm outline-none transition-colors placeholder:text-neutral-600 focus:border-neutral-500"
        />
        <button
          type="submit"
          disabled={busy || question.trim().length === 0}
          className="rounded-lg border border-neutral-700 px-4 py-2 text-sm transition-colors hover:bg-neutral-900 disabled:opacity-40"
        >
          {busy ? "Asking…" : "Ask"}
        </button>
      </form>

      <div className="flex flex-wrap gap-2">
        {SUGGESTIONS.map((suggestion) => (
          <button
            key={suggestion}
            onClick={() => void submit(suggestion)}
            disabled={busy}
            className="rounded-full border border-neutral-800 px-3 py-1 text-xs text-neutral-400 transition-colors hover:border-neutral-600 hover:text-neutral-200 disabled:opacity-40"
          >
            {suggestion}
          </button>
        ))}
      </div>

      <div className="space-y-3">
        {[...entries].reverse().map((entry, index) => (
          <div key={entries.length - index} className="rounded-lg border border-neutral-800 p-4">
            <div className="text-sm text-neutral-400">{entry.question}</div>

            {entry.state === "pending" && (
              <div className="mt-3 flex items-center gap-2 text-sm text-neutral-500">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-neutral-500" />
                routing, querying, narrating…
              </div>
            )}

            {entry.state === "failed" && (
              <div className="mt-2 rounded border border-amber-900 bg-amber-950/30 p-3 text-sm text-amber-300">
                Request failed
                <div className="mt-1 font-mono text-xs wrap-break-word text-amber-400/70">
                  {entry.error}
                </div>
              </div>
            )}

            {entry.state === "answered" &&
              (entry.reply.suppressed ? (
                <div className="mt-2 rounded border border-red-900 bg-red-950/30 p-3 text-sm text-red-300">
                  Answer withheld — {entry.reply.reason}
                  <div className="mt-1 text-xs text-red-400/70">
                    A figure that cannot be traced to a query result is not shown at all.
                  </div>
                </div>
              ) : (
                <div className="mt-2 text-base leading-relaxed">{entry.reply.narration}</div>
              ))}

            {entry.state === "answered" && (
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-neutral-900 pt-2 text-xs text-neutral-500">
                <span className="rounded bg-neutral-900 px-2 py-0.5 font-mono text-neutral-400">
                  {entry.reply.tool ?? "no tool"}
                  {Object.keys(entry.reply.params).length > 0 &&
                    `(${JSON.stringify(entry.reply.params)})`}
                </span>
                <span>{entry.reply.figuresChecked} figures verified against the result</span>
                {entry.reply.summary !== null && (
                  <span className="w-full text-neutral-600">{entry.reply.summary}</span>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
