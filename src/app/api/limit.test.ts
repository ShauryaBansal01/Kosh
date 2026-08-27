import { beforeEach, describe, expect, test } from "vitest";
import { callerKey, LIMITS, rateLimit, resetLimits } from "./limit";

describe("rateLimit", () => {
  beforeEach(() => resetLimits());

  const now = 1_000_000;

  test("allows a caller up to the limit and then refuses", () => {
    for (let i = 0; i < LIMITS.MAX_REQUESTS; i++) {
      expect(rateLimit("a", now).allowed).toBe(true);
    }
    expect(rateLimit("a", now).allowed).toBe(false);
  });

  test("a refusal says how long to wait", () => {
    for (let i = 0; i < LIMITS.MAX_REQUESTS; i++) rateLimit("a", now);
    const verdict = rateLimit("a", now + 15_000);
    expect(verdict.allowed).toBe(false);
    expect(verdict.retryAfterSeconds).toBe(45);
  });

  test("the window reopens", () => {
    for (let i = 0; i < LIMITS.MAX_REQUESTS; i++) rateLimit("a", now);
    expect(rateLimit("a", now + LIMITS.WINDOW_MS + 1).allowed).toBe(true);
  });

  test("one caller exhausting the limit does not lock out another", () => {
    for (let i = 0; i < LIMITS.MAX_REQUESTS; i++) rateLimit("a", now);
    expect(rateLimit("a", now).allowed).toBe(false);
    expect(rateLimit("b", now).allowed).toBe(true);
  });
});

describe("callerKey", () => {
  const withHeaders = (headers: Record<string, string>) =>
    new Request("http://localhost/api/ask", { method: "POST", headers });

  test("prefers the first hop of x-forwarded-for", () => {
    // The chain is client, proxy, proxy — the client is the one being limited.
    expect(callerKey(withHeaders({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }))).toBe(
      "203.0.113.7",
    );
  });

  test("falls back to x-real-ip, then to a local bucket", () => {
    expect(callerKey(withHeaders({ "x-real-ip": "198.51.100.4" }))).toBe("198.51.100.4");
    expect(callerKey(withHeaders({}))).toBe("local");
  });
});
