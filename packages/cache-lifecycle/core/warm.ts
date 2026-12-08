// Idle prompt-cache warming policy: pure decision table.

export type Role = "main" | "child";
/** idle: no agent run (ctx.isIdle()); streaming: a turn or tool call still runs. */
export type Phase = "idle" | "streaming";
/** The cache lifetime the session's requests carry (observed, CW R1). */
export type Retention = "5m" | "1h";
export type Reason = "quota-wait" | "retention-1h-idle" | "retention-1h-streaming" | "native-policy" | "no-actor" | "finished" | "running-children" | "awaiting-reply" | "none";

export type WarmInput = {
  policy: "native" | "orchestrator-aware";
  /** The actor-subagents API is there: without it no session's state is known. */
  actor: boolean;
  /** quota-wait waits on the session's provider (QW5.T6, spec R32). */
  quotaWait: boolean;
  role: Role;
  runningChildren: number;
  /** A child has sent a message and waits for the answer. */
  awaitingReply: boolean;
  /** Paused or killed child: nothing will use its cache. */
  finished: boolean;
  retention: Retention;
  phase: Phase;
};

/** action "warm" / "stop" overrides pi's native rule; undefined defers to it. The reason names the rule that decided. */
export type WarmDecision = { action: "warm" | "stop" | undefined; reason: Reason };

/**
 * First match wins (CW R3). No cap of our own (CW R5): pi's deadlines (30 min idle, 60 min streaming) run from the
 * request start, ours ran from the later message_end and never bound.
 */
export function decideWarm(w: WarmInput): WarmDecision {
  const d = (action: WarmDecision["action"], reason: Reason): WarmDecision => ({ action, reason });
  // R32: a ping would only meet the exhausted quota.
  if (w.quotaWait) return d(undefined, "quota-wait");
  // R3b: pi times its pings by the 5m tier. With the 1 h tier its first ping (54 min) lies past its 30-min idle limit, so
  // pi stops: an idle 1 h session gets exactly that outcome, for every role, state and policy.
  // D135: a streaming 1 h session stops too: its 1 h write covers any wait shorter than 60 min, and pi's 60-min streaming
  // age cap ends its pings anyway (children run as 1 h sessions under childCacheTtl, and all their decisions stream).
  // A decision whose phase is unknown counts as streaming (decision.ts phaseOf), so a truly idle stop may carry
  // retention-1h-streaming: the action is the same.
  if (w.retention === "1h") return d("stop", w.phase === "idle" ? "retention-1h-idle" : "retention-1h-streaming");
  if (w.policy === "native") return d(undefined, "native-policy");
  // spec D5: without the patched actor only the warming of sessions that wait on children is off.
  if (!w.actor) return d(undefined, "no-actor");
  if (w.finished) return d("stop", "finished");
  if (w.role === "main" && w.runningChildren > 0) return d("warm", "running-children");
  if (w.role === "child" && w.awaitingReply) return d("warm", "awaiting-reply");
  return d(undefined, "none");
}

/** The session's state for the decision line: what the actor API says of it (unknown without it). */
export type WarmState = "awaiting" | "running-parent" | "finished" | "none" | "unknown";
export function stateOf(w: Pick<WarmInput, "actor" | "role" | "runningChildren" | "awaitingReply" | "finished">): WarmState {
  if (!w.actor) return "unknown";
  if (w.finished) return "finished";
  if (w.role === "child" && w.awaitingReply) return "awaiting";
  if (w.role === "main" && w.runningChildren > 0) return "running-parent";
  return "none";
}
