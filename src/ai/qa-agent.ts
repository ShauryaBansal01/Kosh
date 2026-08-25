/**
 * The Q&A agent: the model routes and phrases, the ledger computes.
 *
 *   question → tool name from the allowlist + typed parameters
 *            → CODE runs the tool, all arithmetic server-side
 *            → model narrates that result and nothing else
 *            → provenance gate, or the answer is suppressed
 *
 * Two model calls, neither of which can reach the database. The first picks from
 * a menu; the second is handed a finished result and asked only to put it into a
 * sentence. There is no step at which it could compute a figure even if it
 * wanted to.
 */

import { generateJson, type GeminiOptions, type GeminiUsage, type JsonSchema } from "../adapters/gemini";
import { checkProvenance, type ProvenanceVerdict } from "./provenance";
import { CATALOGUE, toolByName, TOOL_NAMES } from "./catalogue/registry";
import type { ToolResult } from "./catalogue/types";
import type { PrismaClient } from "../generated/prisma/client";

export type Selection = {
  readonly tool: string;
  readonly params: Record<string, unknown>;
  readonly reasoning: string;
};

export type Answer = {
  readonly question: string;
  readonly selection: Selection | null;
  readonly result: ToolResult | null;
  readonly narration: string | null;
  readonly provenance: ProvenanceVerdict | null;
  readonly suppressed: boolean;
  readonly reason: string;
  readonly usage: GeminiUsage[];
};

export type Router = {
  readonly name: string;
  select(question: string): Promise<{ selection: Selection; usage?: GeminiUsage }>;
};

export type Narrator = {
  narrate(
    question: string,
    result: ToolResult,
  ): Promise<{ narration: string; usage?: GeminiUsage }>;
};

const SELECTION_SCHEMA: JsonSchema = {
  type: "OBJECT",
  properties: {
    tool: { type: "STRING", enum: [...TOOL_NAMES] },
    params: {
      type: "OBJECT",
      properties: {
        periodKey: { type: "STRING" },
        accountCode: { type: "STRING" },
        minDays: { type: "INTEGER" },
        days: { type: "INTEGER" },
        vendorName: { type: "STRING" },
        limit: { type: "INTEGER" },
      },
    },
    reasoning: { type: "STRING" },
  },
  required: ["tool", "params", "reasoning"],
  propertyOrdering: ["tool", "params", "reasoning"],
};

function selectionPrompt(question: string): string {
  const menu = CATALOGUE.map((tool) => `  ${tool.name}\n    ${tool.description}`).join("\n\n");

  return `You route a finance controller's question to exactly one catalogued query.

You do not answer the question and you do not compute anything. You choose a
tool and its parameters. Every figure comes from the tool.

AVAILABLE QUERIES
${menu}

RULES
- Choose exactly one tool name from the list above.
- Supply only parameters that tool documents. Omit any you are unsure of; each
  has a sensible default.
- If the question mentions a specific account (bank, GR/IR, payables, prepaid),
  prefer getAccountBalance with its code.
- "How much can we spend" is getDisbursableCapacity, not getCashProjection:
  capacity subtracts accrued liabilities and the operating buffer.

QUESTION
${question}`;
}

function narrationPrompt(question: string, result: ToolResult): string {
  return `Answer the controller's question using ONLY the result below.

Every number you write must appear in "figures". Do not add, derive, round
beyond what is given, or estimate. If the result does not answer the question,
say so plainly rather than filling the gap.

Two sentences at most. No preamble.

QUESTION
${question}

RESULT
${JSON.stringify({ summary: result.summary, data: result.data, figures: result.figures }, null, 2)}`;
}

const NARRATION_SCHEMA: JsonSchema = {
  type: "OBJECT",
  properties: { answer: { type: "STRING" } },
  required: ["answer"],
};

export function createGeminiRouter(options: GeminiOptions = {}): Router {
  return {
    name: "gemini",
    async select(question) {
      const result = await generateJson(selectionPrompt(question), SELECTION_SCHEMA, options);
      const parsed = JSON.parse(result.text) as {
        tool: string;
        params?: Record<string, unknown>;
        reasoning?: string;
      };

      return {
        selection: {
          tool: parsed.tool,
          params: parsed.params ?? {},
          reasoning: parsed.reasoning ?? "",
        },
        usage: result.usage,
      };
    },
  };
}

export function createGeminiNarrator(options: GeminiOptions = {}): Narrator {
  return {
    async narrate(question, result) {
      const response = await generateJson(
        narrationPrompt(question, result),
        NARRATION_SCHEMA,
        options,
      );
      const parsed = JSON.parse(response.text) as { answer?: string };
      return { narration: parsed.answer ?? "", usage: response.usage };
    },
  };
}

export async function ask(
  db: PrismaClient,
  router: Router,
  narrator: Narrator,
  question: string,
): Promise<Answer> {
  const usage: GeminiUsage[] = [];
  const blank = { question, selection: null, result: null, narration: null, provenance: null };

  let selection: Selection;
  try {
    const routed = await router.select(question);
    selection = routed.selection;
    if (routed.usage !== undefined) usage.push(routed.usage);
  } catch (error) {
    return {
      ...blank,
      suppressed: true,
      reason: `routing failed: ${error instanceof Error ? error.message : String(error)}`,
      usage,
    };
  }

  // The allowlist. A name outside it has no code path at all.
  let result: ToolResult;
  try {
    result = await toolByName(selection.tool).run(db, selection.params);
  } catch (error) {
    return {
      ...blank,
      selection,
      suppressed: true,
      reason: `query rejected: ${error instanceof Error ? error.message : String(error)}`,
      usage,
    };
  }

  let narration: string;
  try {
    const narrated = await narrator.narrate(question, result);
    narration = narrated.narration;
    if (narrated.usage !== undefined) usage.push(narrated.usage);
  } catch (error) {
    return {
      ...blank,
      selection,
      result,
      suppressed: true,
      reason: `narration failed: ${error instanceof Error ? error.message : String(error)}`,
      usage,
    };
  }

  const provenance = checkProvenance(narration, result.figures);

  // Suppressed outright, not shown with a caveat. A figure a controller cannot
  // trace is worse than no answer, because it will be acted on.
  if (!provenance.passed) {
    return {
      question,
      selection,
      result,
      narration: null,
      provenance,
      suppressed: true,
      reason: `unsupported figures: ${provenance.unsupported.join(", ")}`,
      usage,
    };
  }

  return {
    question,
    selection,
    result,
    narration,
    provenance,
    suppressed: false,
    reason: "ok",
    usage,
  };
}
