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

const SUGGESTIONS = [
  "How much can we safely spend this month?",
  "How much is stuck in GR/IR reconciliation?",
  "Are we late paying any small suppliers?",
  "Which vendor do we owe the most to?",
];

export default function Chat() {
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [replies, setReplies] = useState<{ question: string; reply: Reply }[]>([]);

  async function submit(text: string) {
    if (text.trim().length === 0 || busy) return;
    setBusy(true);
    setQuestion("");
    try {
      const response = await fetch("/api/ask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: text }),
      });
      const reply = (await response.json()) as Reply;
      setReplies((prior) => [...prior, { question: text, reply }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Ask</h1>
        <p className="mt-1 text-sm text-neutral-400">
          The model picks a query and phrases the result. Every figure is computed by the
          ledger, and any answer containing a number the ledger did not produce is suppressed.
        </p>
      </div>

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
          className="flex-1 rounded border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm outline-none focus:border-neutral-500"
        />
        <button
          type="submit"
          disabled={busy}
          className="rounded border border-neutral-700 px-4 py-2 text-sm hover:bg-neutral-900 disabled:opacity-40"
        >
          {busy ? "…" : "Ask"}
        </button>
      </form>

      <div className="flex flex-wrap gap-2">
        {SUGGESTIONS.map((suggestion) => (
          <button
            key={suggestion}
            onClick={() => void submit(suggestion)}
            className="rounded border border-neutral-800 px-3 py-1 text-xs text-neutral-400 hover:border-neutral-600 hover:text-neutral-200"
          >
            {suggestion}
          </button>
        ))}
      </div>

      <div className="space-y-4">
        {[...replies].reverse().map((entry, index) => (
          <div key={index} className="rounded-lg border border-neutral-800 p-4">
            <div className="text-sm text-neutral-400">{entry.question}</div>

            {entry.reply.suppressed ? (
              <div className="mt-2 rounded border border-red-900 bg-red-950/30 p-3 text-sm text-red-300">
                Answer withheld — {entry.reply.reason}
                <div className="mt-1 text-xs text-red-400/70">
                  A figure that cannot be traced to a query result is not shown at all.
                </div>
              </div>
            ) : (
              <div className="mt-2 text-base">{entry.reply.narration}</div>
            )}

            <div className="mt-3 border-t border-neutral-900 pt-2 text-xs text-neutral-500">
              {entry.reply.tool ?? "no tool"}
              {Object.keys(entry.reply.params).length > 0 &&
                ` (${JSON.stringify(entry.reply.params)})`}
              {" · "}
              {entry.reply.figuresChecked} figures verified
            </div>
            {entry.reply.summary !== null && (
              <div className="mt-1 text-xs text-neutral-600">{entry.reply.summary}</div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
