/**
 * A fixed-window rate limit for the one endpoint that spends money.
 *
 * `/api/ask` reaches an paid API on every call, so an unbounded endpoint is a
 * cost-amplification hole, not just a load problem: a loop against it burns the
 * day's quota in minutes and takes the demo down with it.
 *
 * In-process and per-instance, which is honest about what it is. It stops a
 * stuck retry loop and casual abuse; it does not survive a restart and would not
 * hold across replicas. Real deployment wants this in Redis or at the edge — the
 * README says so rather than implying this is more than it is (DECISIONS D71).
 */

const WINDOW_MS = 60_000;
const MAX_REQUESTS = 10;

/**
 * The size at which expired entries get swept, so the map tracks live callers
 * rather than every key ever seen. It is a reclaim trigger, not a hard cap: if
 * every tracked window is still open the map does grow past it. Bounding it
 * properly means evicting live callers, which would hand an attacker a way to
 * clear someone else's window — worse than the memory it saves, for a guard
 * that is already per-instance and already spoofable.
 */
const MAX_TRACKED_KEYS = 10_000;

type Window = { count: number; resetAt: number };

const windows = new Map<string, Window>();

export type RateLimitVerdict = {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly retryAfterSeconds: number;
};

export function rateLimit(key: string, now = Date.now()): RateLimitVerdict {
  // Sweep expired entries before inserting, so the map tracks live callers only.
  if (windows.size >= MAX_TRACKED_KEYS) {
    for (const [existing, window] of windows) {
      if (window.resetAt <= now) windows.delete(existing);
    }
  }

  const window = windows.get(key);

  if (window === undefined || window.resetAt <= now) {
    windows.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return { allowed: true, remaining: MAX_REQUESTS - 1, retryAfterSeconds: 0 };
  }

  if (window.count >= MAX_REQUESTS) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((window.resetAt - now) / 1000)),
    };
  }

  window.count++;
  return {
    allowed: true,
    remaining: MAX_REQUESTS - window.count,
    retryAfterSeconds: 0,
  };
}

/**
 * Behind a proxy the socket address is the proxy, so the forwarded header is the
 * only caller identity available. It is spoofable — which is why this is a cost
 * guard rather than a security control.
 */
export function callerKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  return first !== undefined && first.length > 0
    ? first
    : (request.headers.get("x-real-ip") ?? "local");
}

/** Exported for the test, which must not depend on wall-clock timing. */
export const LIMITS = { WINDOW_MS, MAX_REQUESTS } as const;

export function resetLimits(): void {
  windows.clear();
}
