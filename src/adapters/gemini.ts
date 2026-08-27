/**
 * Gemini REST client.
 *
 * Raw fetch rather than an SDK: the wire shape here was verified live against
 * the API, retry behaviour has to be ours anyway (the endpoint returns transient
 * 503s under load), and this keeps the dependency list at zero for the AI layer.
 *
 * Pricing is sourced, not guessed — ai.google.dev/gemini-api/docs/pricing,
 * checked 2026-08-25. Introductory rates run to 2026-12-31.
 */

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";

export const GEMINI_MODEL = "gemini-3.1-flash-lite";

type Rate = { readonly inputPerMillionUsd: number; readonly outputPerMillionUsd: number };

/**
 * USD per 1M tokens, from ai.google.dev/gemini-api/docs/pricing, checked
 * 2026-08-25. Thinking tokens bill as output even though they never appear in
 * the response, so the cost figure must include them or it understates.
 */
export const PRICING: Readonly<Record<string, Rate>> = {
  "gemini-3.5-flash-lite": { inputPerMillionUsd: 0.3, outputPerMillionUsd: 2.5 },
  "gemini-3.1-flash-lite": { inputPerMillionUsd: 0.25, outputPerMillionUsd: 1.5 },
  "gemini-3.5-flash": { inputPerMillionUsd: 1.5, outputPerMillionUsd: 9.0 },
  "gemini-3.6-flash": { inputPerMillionUsd: 0.75, outputPerMillionUsd: 3.75 },
  "gemini-3.7-flash": { inputPerMillionUsd: 0.75, outputPerMillionUsd: 3.75 },
  "gemini-2.5-flash": { inputPerMillionUsd: 0.3, outputPerMillionUsd: 2.5 },
};

export function rateFor(model: string): Rate {
  const rate = PRICING[model];
  if (rate === undefined) {
    throw new Error(`gemini: no published rate on file for "${model}" — cost would be a guess`);
  }
  return rate;
}

export type JsonSchema = Record<string, unknown>;

export type GeminiUsage = {
  readonly promptTokens: number;
  readonly outputTokens: number;
  readonly thinkingTokens: number;
};

export type GeminiResult = {
  readonly text: string;
  readonly usage: GeminiUsage;
  readonly latencyMs: number;
};

export type GeminiOptions = {
  readonly model?: string;
  readonly thinkingLevel?: "low" | "high";
  readonly maxAttempts?: number;
};

export function costUsd(usage: GeminiUsage, model: string = GEMINI_MODEL): number {
  const rate = rateFor(model);
  const input = (usage.promptTokens / 1_000_000) * rate.inputPerMillionUsd;
  const output =
    ((usage.outputTokens + usage.thinkingTokens) / 1_000_000) * rate.outputPerMillionUsd;
  return input + output;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const RETRYABLE = new Set([429, 500, 502, 503, 504]);

/**
 * Distinct from a generic failure so callers can tell "try again later" from
 * "this request was wrong". The UI says which, instead of spinning.
 */
export class QuotaExhausted extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuotaExhausted";
  }
}

/**
 * Requests are paced rather than fired in a burst.
 *
 * The free tier allows 15 requests per minute per model (quotaId
 * GenerateRequestsPerMinutePerProjectPerModel-FreeTier, read off a 429). This
 * spacing is 13/min, deliberately under it: exceeding the limit and relying on
 * the retry costs a 9-second penalty per breach, so pacing correctly is far
 * faster than pacing fast and apologising.
 */
const MIN_REQUEST_INTERVAL_MS = 4_600;
let nextSlot = 0;

async function takeSlot(): Promise<void> {
  const now = Date.now();
  const slot = Math.max(now, nextSlot);
  nextSlot = slot + MIN_REQUEST_INTERVAL_MS;
  if (slot > now) await sleep(slot - now);
}

/**
 * A 429 means two entirely different things, and retrying the second is useless.
 *
 *   per-minute  — 15 requests/minute. Clears in seconds. Retrying is correct.
 *   per-day     — 500 requests/day. Clears at midnight Pacific. Retrying is not.
 *
 * Both arrive as RESOURCE_EXHAUSTED with a RetryInfo of a few seconds, so
 * obeying RetryInfo blindly means six attempts against a wall that will not move
 * for hours. That is what turned a 514-second triage pass into 5,325 seconds and
 * what makes the chat view hang for a minute before admitting failure.
 *
 * Google names the quota in the violation: `...PerDay...` or a metric ending
 * `_per_day`. Detected by name rather than by the limit value, because 500 is a
 * tier detail and the shape of the name is the contract (DECISIONS D70).
 */
export function isDailyQuotaExhausted(body: string): boolean {
  try {
    const parsed = JSON.parse(body) as {
      error?: {
        message?: string;
        details?: { violations?: { quotaId?: string; quotaMetric?: string }[] }[];
      };
    };

    const violations = (parsed.error?.details ?? []).flatMap((d) => d.violations ?? []);
    if (violations.some((v) => /per_?day/i.test(`${v.quotaId ?? ""} ${v.quotaMetric ?? ""}`))) {
      return true;
    }

    // Free-tier daily exhaustion sometimes arrives with the quota named only in
    // the prose, e.g. "generate_content_free_tier_requests, limit: 500".
    return /free_tier_requests/i.test(parsed.error?.message ?? "");
  } catch {
    return false;
  }
}

/** The API says how long to wait; obey it instead of guessing. */
function serverRetryDelayMs(body: string): number | null {
  try {
    const parsed = JSON.parse(body) as {
      error?: { details?: { "@type"?: string; retryDelay?: string }[] };
    };
    const info = parsed.error?.details?.find((detail) =>
      detail["@type"]?.includes("RetryInfo"),
    );
    const match = /^(\d+(?:\.\d+)?)s$/.exec(info?.retryDelay ?? "");
    return match?.[1] === undefined ? null : Math.ceil(Number(match[1]) * 1_000);
  } catch {
    return null;
  }
}

export function apiKey(): string {
  const key = process.env["GEMINI_API_KEY"];
  if (key === undefined || key.trim().length === 0) {
    throw new Error(
      "GEMINI_API_KEY is not set. Add it to .env (gitignored) — see .env.example.",
    );
  }
  return key.trim();
}

/**
 * One structured-output call. `schema` constrains the response, so the model
 * cannot return a type outside the enum — malformed output is prevented at the
 * decode step rather than validated afterwards.
 */
export async function generateJson(
  prompt: string,
  schema: JsonSchema,
  options: GeminiOptions = {},
): Promise<GeminiResult> {
  const model = options.model ?? GEMINI_MODEL;
  const maxAttempts = options.maxAttempts ?? 6;

  const generationConfig: Record<string, unknown> = {
    responseMimeType: "application/json",
    responseSchema: schema,
    temperature: 0,
  };
  if (options.thinkingLevel !== undefined) {
    generationConfig["thinkingConfig"] = { thinkingLevel: options.thinkingLevel };
  }

  const body = JSON.stringify({
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig,
  });

  let lastError = "";

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    await takeSlot();
    const startedAt = Date.now();

    const response = await fetch(`${ENDPOINT}/${model}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": apiKey(), "content-type": "application/json" },
      body,
    });

    const raw = await response.text();

    if (response.ok) {
      const parsed = JSON.parse(raw) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          thoughtsTokenCount?: number;
        };
      };

      const text = parsed.candidates?.[0]?.content?.parts?.[0]?.text;
      if (text === undefined) {
        throw new Error(`gemini: ${model} returned no content`);
      }

      return {
        text,
        latencyMs: Date.now() - startedAt,
        usage: {
          promptTokens: parsed.usageMetadata?.promptTokenCount ?? 0,
          outputTokens: parsed.usageMetadata?.candidatesTokenCount ?? 0,
          thinkingTokens: parsed.usageMetadata?.thoughtsTokenCount ?? 0,
        },
      };
    }

    lastError = `HTTP ${response.status}: ${raw.slice(0, 200)}`;

    // Fail fast on the quota that will not clear today. Retrying it costs ~50
    // seconds per call and cannot succeed.
    if (response.status === 429 && isDailyQuotaExhausted(raw)) {
      throw new QuotaExhausted(
        `gemini: daily quota exhausted for ${model} — resets at midnight Pacific. ` +
          `Not retried: this limit cannot clear within the run.`,
      );
    }

    if (!RETRYABLE.has(response.status) || attempt === maxAttempts) {
      throw new Error(`gemini: ${lastError}`);
    }

    // The server's own RetryInfo where it gives one, exponential backoff where
    // it does not. Guessing shorter than the stated delay just burns an attempt.
    const stated = serverRetryDelayMs(raw);
    await sleep(stated ?? 1_000 * 2 ** (attempt - 1));
  }

  throw new Error(`gemini: exhausted ${maxAttempts} attempts — ${lastError}`);
}
