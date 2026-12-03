// PE-3 (router 0.5.0): one valid line per event the router added (its docs/outcome-log.md rows and examples), as the contract
// tests' BASE lines and the analyser's non-interference fixture.
export const PE3_EVENTS = ["refuse", "lqueue", "contact", "ladder", "quota", "mqueue"] as const;
export type Pe3Event = (typeof PE3_EVENTS)[number];

export const pe3Base = (ts: string, sid = "s-main", task = "t3", node = "r.a"): Record<Pe3Event, Record<string, unknown>> => ({
  refuse: { v: 2, ts, event: "refuse", taskId: task, kind: "implement", importance: "normal", ability: "write", sessionId: sid, reason: "no-member-up",
    planned: "qwen-local", localUp: true, triggered: true, estTokens: 4200, arms: ["E0b=cloud-only"] },
  lqueue: { v: 2, ts, event: "lqueue", taskId: "main", waiter: "main", holder: "child", waitedMs: 1200, outcome: "granted", sessionId: sid },
  contact: { v: 2, ts, event: "contact", taskId: node, node, kind: "review", shape: "bounded", member: "opus", model: "anthropic/claude-opus-5-5",
    class: "standard", tier: "standard", round: 1, durationMs: 60000, reviewId: "rv-1", outcome: "approve", sessionId: sid },
  ladder: { v: 2, ts, event: "ladder", taskId: node, node, step: "retry-xhigh", reason: "breaker", trip: "turns", outcome: "started", sessionId: sid },
  // a fallback with its reading: valid for every quota.kind value the per-value loop sets (threshold needs utilization, fallback outcome)
  quota: { v: 2, ts, event: "quota", taskId: "main", provider: "anthropic", window: "5h", source: "headers", kind: "fallback", utilization: 0.85,
    outcome: "deny", sessionId: sid },
  mqueue: { v: 2, ts, event: "mqueue", taskId: node, target: "lm/r", branch: "lm/r.a", waitMs: 0, outcome: "merged", rereview: false, sessionId: sid },
});
