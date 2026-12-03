// Cache TTL: every cache_control breakpoint of a request payload gets the same ttl
// (Anthropic requires longer-lived breakpoints to precede shorter ones, so all or none).

/** Copy of `payload` with `cache_control.ttl = ttl` wherever a breakpoint is set. */
export function applyTtl(payload: unknown, ttl: "5m" | "1h"): unknown {
  if (Array.isArray(payload)) return payload.map((v) => applyTtl(v, ttl));
  if (payload === null || typeof payload !== "object") return payload;
  return Object.fromEntries(
    Object.entries(payload).map(([k, v]) => [k, k === "cache_control" && v !== null && typeof v === "object" ? { ...v, ttl } : applyTtl(v, ttl)]),
  );
}

/** "1h" iff some cache_control has ttl "1h"; "5m" iff some cache_control exists without it; undefined without any (CW R1). */
export function ttlOfPayload(payload: unknown): "5m" | "1h" | undefined {
  let seen: "5m" | "1h" | undefined;
  const walk = (v: unknown): void => {
    if (seen === "1h" || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach(walk);
    for (const [k, x] of Object.entries(v)) {
      if (k === "cache_control" && x !== null && typeof x === "object") seen = (x as { ttl?: unknown }).ttl === "1h" ? "1h" : "5m";
      else walk(x);
      if (seen === "1h") return;
    }
  };
  walk(payload);
  return seen;
}
