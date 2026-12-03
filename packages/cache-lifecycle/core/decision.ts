// The warming decision as cache-lifecycle publishes it (CW R7, R8): the pure helpers the shell's handler reads.
import type { Phase } from "./warm.ts";

/**
 * idle iff pi says it is (ctx.isIdle(), pi's `!agentRunActive && !compacting`); without isIdle, iff pi's own estimate
 * continuationProbability (0.15 idle, 1 streaming in pi's run.phase) is below 1; unknown ⇒ streaming, today's rule (CW R2).
 */
export function phaseOf(e: { continuationProbability?: unknown }, ctx: { isIdle?: () => boolean }): Phase {
  if (typeof ctx.isIdle === "function") return ctx.isIdle() ? "idle" : "streaming";
  return typeof e.continuationProbability === "number" && e.continuationProbability < 1 ? "idle" : "streaming";
}
