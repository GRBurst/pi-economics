// quota-wait's registry (its core/events.ts, contract v1), as far as cache-lifecycle reads it (spec R32).
// A consumer's copy: `iface-quota-wait-cache-lifecycle` proves the provider's type assignable to it.

export type QuotaWaitRegistryV1 = { readonly version: 1; waits(): readonly { sessionId: string; provider: string }[] };
