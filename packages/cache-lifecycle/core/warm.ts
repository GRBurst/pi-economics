// Idle prompt-cache warming policy: pure decision table.

export type Role = "main" | "child";
export type Reason = "quota-wait" | "native-policy" | "no-actor" | "finished" | "running-children" | "awaiting-reply" | "none";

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
