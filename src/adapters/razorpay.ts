/**
 * Payout provider — a simulator with the one property that matters.
 *
 * It is an **idempotent sink**: submitting the same idempotency key twice
 * returns the same payout, and moves money once. That is the guarantee real
 * providers give, and the entire client design rests on it. A mock that paid
 * out twice on a repeated key would let a broken client pass Gate 8, so this is
 * modelled faithfully rather than stubbed.
 *
 * Failures are injectable because the chaos test needs them, not because
 * production would want them.
 */

export type PayoutRequest = {
  readonly idempotencyKey: string;
  readonly payableId: string;
  readonly amountPaise: number;
};

export type PayoutResponse =
  | { readonly outcome: "CONFIRMED"; readonly providerRef: string }
  | { readonly outcome: "REJECTED"; readonly reason: string };

/** A timeout tells you nothing about whether the money moved. */
export class ProviderTimeout extends Error {
  constructor(readonly idempotencyKey: string) {
    super(`provider: timed out on ${idempotencyKey} — outcome unknown`);
    this.name = "ProviderTimeout";
  }
}

export type ProviderBehaviour = {
  /** Keys that time out on submit. The payout still lands — that is the trap. */
  readonly timeoutOn?: ReadonlySet<string>;
  /** Keys the provider declines outright. */
  readonly declineOn?: ReadonlySet<string>;
};

export type Payout = {
  readonly idempotencyKey: string;
  readonly payableId: string;
  readonly amountPaise: number;
  readonly providerRef: string;
  readonly outcome: "CONFIRMED" | "REJECTED";
};

export type Provider = {
  submit(request: PayoutRequest): Promise<PayoutResponse>;
  /** Ask what happened to a key. Never moves money. */
  probe(idempotencyKey: string): Promise<PayoutResponse | null>;
  /** Everything the provider believes it has paid — the settlement report. */
  ledger(): readonly Payout[];
};

export function createProvider(behaviour: ProviderBehaviour = {}): Provider {
  const payouts = new Map<string, Payout>();
  let sequence = 0;

  const record = (request: PayoutRequest): Payout => {
    const existing = payouts.get(request.idempotencyKey);
    if (existing !== undefined) return existing;

    sequence++;
    const payout: Payout = {
      idempotencyKey: request.idempotencyKey,
      payableId: request.payableId,
      amountPaise: request.amountPaise,
      providerRef: `pout_${String(sequence).padStart(6, "0")}`,
      outcome: behaviour.declineOn?.has(request.idempotencyKey) === true
        ? "REJECTED"
        : "CONFIRMED",
    };
    payouts.set(request.idempotencyKey, payout);
    return payout;
  };

  return {
    submit(request) {
      const payout = record(request);

      // The timeout happens *after* the payout is recorded. A client that
      // treats a timeout as a failure and re-sends is the bug this models.
      if (behaviour.timeoutOn?.has(request.idempotencyKey) === true) {
        return Promise.reject(new ProviderTimeout(request.idempotencyKey));
      }

      return Promise.resolve(
        payout.outcome === "CONFIRMED"
          ? { outcome: "CONFIRMED" as const, providerRef: payout.providerRef }
          : { outcome: "REJECTED" as const, reason: "declined by provider" },
      );
    },

    probe(idempotencyKey) {
      const payout = payouts.get(idempotencyKey);
      if (payout === undefined) return Promise.resolve(null);

      return Promise.resolve(
        payout.outcome === "CONFIRMED"
          ? { outcome: "CONFIRMED" as const, providerRef: payout.providerRef }
          : { outcome: "REJECTED" as const, reason: "declined by provider" },
      );
    },

    ledger: () => [...payouts.values()],
  };
}
