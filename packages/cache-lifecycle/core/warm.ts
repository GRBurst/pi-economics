// Idle prompt-cache warming policy: pure decision table.

export type WarmInput = {
  role: "main" | "child";
  runningChildren: number;
  /** A child has sent a message and waits for the answer. */
  awaitingReply: boolean;
  /** Paused or killed child: nothing will use its cache. */
  finished: boolean;
};

/**
 * "warm" / "stop" override pi's native rule; undefined defers to it. No cap of our own (CW R5): pi's deadlines (30 min
 * idle, 60 min streaming) run from the request start, ours ran from the later message_end and never bound.
 */
export function decideWarm(w: WarmInput): "warm" | "stop" | undefined {
  if (w.finished) return "stop";
  if (w.role === "main" && w.runningChildren > 0) return "warm";
  if (w.role === "child" && w.awaitingReply) return "warm";
  return undefined;
}
