import { describe, expect, test } from "vitest";
import { isDailyQuotaExhausted } from "./gemini";

/**
 * Both bodies below are real responses from the API, kept verbatim. The
 * per-minute one is what the pacing in gemini.ts was tuned against; the per-day
 * one is what a triage run hit after 500 calls and then retried six times
 * against, turning a 514-second pass into 5,325 seconds (D70).
 */

const PER_DAY = JSON.stringify({
  error: {
    code: 429,
    message:
      "You exceeded your current quota, please check your plan and billing details. " +
      "* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, " +
      "limit: 500, model: gemini-3.1-flash-lite\nPlease retry in 8.204057761s.",
    status: "RESOURCE_EXHAUSTED",
    details: [
      {
        "@type": "type.googleapis.com/google.rpc.QuotaFailure",
        violations: [
          {
            quotaMetric: "generativelanguage.googleapis.com/generate_content_free_tier_requests",
            quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier",
          },
        ],
      },
      { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "8s" },
    ],
  },
});

const PER_MINUTE = JSON.stringify({
  error: {
    code: 429,
    message: "Resource has been exhausted (e.g. check quota).",
    status: "RESOURCE_EXHAUSTED",
    details: [
      {
        "@type": "type.googleapis.com/google.rpc.QuotaFailure",
        violations: [
          {
            quotaMetric: "generativelanguage.googleapis.com/generate_content_requests",
            quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier",
          },
        ],
      },
      { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "9s" },
    ],
  },
});

describe("isDailyQuotaExhausted", () => {
  test("a per-day violation is not worth retrying", () => {
    expect(isDailyQuotaExhausted(PER_DAY)).toBe(true);
  });

  test("a per-minute violation is, and must not be mistaken for the other", () => {
    // Both are 429 RESOURCE_EXHAUSTED with a single-digit RetryInfo. Only the
    // quota name separates "wait nine seconds" from "wait until tomorrow".
    expect(isDailyQuotaExhausted(PER_MINUTE)).toBe(false);
  });

  test("a 500 or a malformed body is not a quota verdict", () => {
    expect(isDailyQuotaExhausted("upstream connect error")).toBe(false);
    expect(isDailyQuotaExhausted("")).toBe(false);
    expect(isDailyQuotaExhausted("{}")).toBe(false);
  });

  test("detection is by quota name, not by the limit value", () => {
    // 500 is a tier detail and changes on a paid key. The name is the contract.
    const renamedLimit = PER_DAY.replace("limit: 500", "limit: 10000");
    expect(isDailyQuotaExhausted(renamedLimit)).toBe(true);
  });
});
