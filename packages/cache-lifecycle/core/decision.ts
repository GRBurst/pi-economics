// The warming decision as cache-lifecycle publishes it (CW R7, R8): its wire (channel and payload, held to token-meter's
// copy by iface-warming-decision-meter) and the pure helpers the shell's handler reads.
import type { Phase, Reason, Retention, Role, WarmState } from "./warm.ts";

/** One warming question pi asked (cache_warming_decision) and both answers, pi's and this extension's. */
export type WarmingDecision = {
  sessionId: string;
  /** ctx.model's provider and id, "unknown" when absent. */
  provider: string;
  model: string;
  role: Role;
  state: WarmState;
  phase: Phase;
  /** The retention the decision used (R1): what the session's requests carry on this provider. */
  retention: Retention;
  /** The tier pi times its pings by: long iff PI_CACHE_RETENTION=long. */
  piTier: "short" | "long";
  /** pi's delay between pings for that tier (ms); absent when the model's lifetime is unknown or ≤ 10 s. */
  delayMs?: number;
  /** Decisions of the session since its last message_end (1-based). */
  ping: number;
  /** pi's prompt size: input + cacheRead + cacheWrite of the last assistant message. */
  tokens: number;
  /** Time since the session's last message_end (ms, ≥ 0; 0 without one). */
  idleMs: number;
  /** Running children (non-main agents) in the actor's list; 0 without it. */
  running: number;
  policy: "native" | "orchestrator-aware";
  /** pi's own answer, and this extension's (defer = leave pi's). */
  piAction: "warm" | "stop";
  action: "warm" | "stop" | "defer";
  reason: Reason;
  /** pi's estimates, copied from the event when numbers (continuation = continuationProbability). */
  warmCost?: number;
  missCost?: number;
  continuation?: number;
};
/** The wire: channel name and payload, compared by iface-warming-decision-meter. */
export type WarmingDecisionWire = { readonly channel: "pi-economics:warming-decision:v1"; readonly payload: WarmingDecision };
export const WARMING_DECISION: WarmingDecisionWire["channel"] = "pi-economics:warming-decision:v1";

/** idle iff pi says it is (ctx.isIdle(), pi's `!agentRunActive && !compacting`); without isIdle, iff pi's own estimate
 * continuationProbability (0.15 idle, 1 streaming in pi's run.phase) is below 1; unknown ⇒ streaming, today's rule (CW R2). */
export function phaseOf(e: { continuationProbability?: unknown }, ctx: { isIdle?: () => boolean }): Phase {
  if (typeof ctx.isIdle === "function") return ctx.isIdle() ? "idle" : "streaming";
  return typeof e.continuationProbability === "number" && e.continuationProbability < 1 ? "idle" : "streaming";
}

const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** pi's lastPromptTokens: the LAST {type:"message", message:{role:"assistant"}} entry, whatever its usage (no skipping);
 * input + cacheRead + cacheWrite of its usage, 0 when it has none or there is no such entry. */
export function promptTokensOf(branch: readonly unknown[]): number {
  for (let i = branch.length - 1; i >= 0; i--) {
    const e = branch[i] as { type?: unknown; message?: { role?: unknown; usage?: { input?: unknown; cacheRead?: unknown; cacheWrite?: unknown } } } | null;
    if (e?.type === "message" && e.message?.role === "assistant") {
      const u = e.message.usage;
      return u ? n(u.input) + n(u.cacheRead) + n(u.cacheWrite) : 0;
    }
  }
  return 0;
}

/** pi's getCacheWarmingDelayMs for a lifetime of `ttlSeconds`: none for ≤ 10 s or unknown. */
export function delayMsOf(ttlSeconds: number | undefined): number | undefined {
  if (ttlSeconds === undefined) return undefined;
  const t = ttlSeconds * 1000;
  return t <= 10_000 ? undefined : Math.max(1, Math.floor(Math.min(t * 0.9, t - 10_000)));
}
