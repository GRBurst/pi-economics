// PE-3 (router 0.5.0): one valid line per event the router added (its docs/outcome-log.md rows and examples), as the contract
// tests' BASE lines and the analyser's non-interference fixture.
import { LISTS, TRIPS } from "../core/contract.ts";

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

const pick = <T>(xs: readonly T[], k: number): T => xs[k % xs.length]!;

/** Every value of every ENUMS_V2 key of the PE-3 events (and each event's base line), and every TRIPS value as a hint line, keyed
 *  to `spawns`' names and one other (taskId, node: collisions on purpose) and main sessions (their `parentSessionId`); `ts(i)` must lie inside the
 *  fixture's outcome span (P4a). */
export function pe3Lines(spawns: readonly any[], ts: (i: number) => string): Record<string, unknown>[] {
  // the spawn names and one name of none (a node, a refused task without a spawn line)
  const names = [...spawns.map((s) => String(s.taskId)), "r.unspawned"], mains = [...new Set(spawns.map((s) => s.parentSessionId).filter((x) => typeof x === "string"))] as string[];
  const out: Record<string, unknown>[] = [];
  const line = (e: Pe3Event, over: Record<string, unknown>): void => {
    const k = out.length, task = pick(names, k), l = { ...pe3Base(ts(k), pick(mains, k), task, pick(names, k + 1))[e], ...over };
    out.push(e === "lqueue" && l.waiter !== "main" ? { ...l, taskId: task } : l); // a child's wait: taskId is its name
  };
  for (const e of PE3_EVENTS) {
    line(e, {});
    for (const [key, values] of Object.entries(LISTS.ENUMS_V2)) {
      const [event, field] = key.split(".") as [string, string];
      if (event === e) for (const v of values) line(e, { [field]: v });
    }
  }
  TRIPS.forEach((trip, j) => {
    const k = out.length;
    out.push({ v: 2, ts: ts(k), event: "hint", taskId: j % 2 ? pick(names, k) : "main", trip, stage: pick(["hint", "steer", "parent"], j), sessionId: pick(mains, k) });
  });
  return out;
}
