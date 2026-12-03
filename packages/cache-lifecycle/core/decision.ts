// The warming decision as cache-lifecycle publishes it (CW R7, R8): the pure helpers the shell's handler reads.
import type { Phase } from "./warm.ts";

/** idle iff pi says it is (ctx.isIdle(), pi's `!agentRunActive && !compacting`); unknown ⇒ streaming, today's rule (CW R2). */
export function phaseOf(_e: { continuationProbability?: unknown }, ctx: { isIdle?: () => boolean }): Phase {
  return typeof ctx.isIdle === "function" && ctx.isIdle() ? "idle" : "streaming";
}
