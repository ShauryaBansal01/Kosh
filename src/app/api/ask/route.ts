import { db } from "@/db";
import { ask, createGeminiNarrator, createGeminiRouter } from "@/ai/qa-agent";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const body = (await request.json()) as { question?: string };
  const question = body.question?.trim() ?? "";

  if (question.length === 0) {
    return Response.json({ error: "ask something" }, { status: 400 });
  }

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
}
