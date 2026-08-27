import { db } from "@/db";
import { ask, createGeminiNarrator, createGeminiRouter } from "@/ai/qa-agent";
import { QuotaExhausted } from "@/adapters/gemini";
import { callerKey, rateLimit } from "../limit";

export const dynamic = "force-dynamic";

/**
 * Long enough for any real finance question, short enough that the prompt cannot
 * be used as a payload. The router only ever picks a tool name from a fixed
 * list, so nothing longer than this can buy the caller anything.
 */
const MAX_QUESTION_CHARS = 500;

export async function POST(request: Request): Promise<Response> {
  // Every call reaches a paid API, so the limit comes before any work.
  const limit = rateLimit(callerKey(request));
  if (!limit.allowed) {
    return Response.json(
      { error: `too many questions — try again in ${limit.retryAfterSeconds}s` },
      { status: 429, headers: { "retry-after": String(limit.retryAfterSeconds) } },
    );
  }

  let body: { question?: unknown };
  try {
    body = (await request.json()) as { question?: unknown };
  } catch {
    return Response.json({ error: "body must be JSON" }, { status: 400 });
  }

  if (typeof body.question !== "string") {
    return Response.json({ error: "question must be a string" }, { status: 400 });
  }

  const question = body.question.trim();

  if (question.length === 0) {
    return Response.json({ error: "ask something" }, { status: 400 });
  }

  if (question.length > MAX_QUESTION_CHARS) {
    return Response.json(
      { error: `question is ${question.length} characters; the limit is ${MAX_QUESTION_CHARS}` },
      { status: 413 },
    );
  }

  try {
    const answer = await ask(db, createGeminiRouter({}), createGeminiNarrator({}), question);

    return Response.json({
      tool: answer.selection?.tool ?? null,
      params: answer.selection?.params ?? {},
      summary: answer.result?.summary ?? null,
      narration: answer.narration,
      suppressed: answer.suppressed,
      reason: answer.reason,
      figuresChecked: answer.provenance?.checked ?? 0,
      chartHint: answer.result?.chartHint ?? "NONE",
    });
  } catch (error) {
    // A spent daily quota is a state, not a bug. Saying so beats a 500 that
    // reads as "the system is broken" when the books are perfectly fine.
    if (error instanceof QuotaExhausted) {
      return Response.json(
        {
          error:
            "The model's daily quota is spent, so questions cannot be answered until it " +
            "resets. Every other view is unaffected — they read the ledger directly.",
        },
        { status: 503 },
      );
    }
    throw error;
  }
}
