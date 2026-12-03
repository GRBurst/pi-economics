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

/** 0.5.0 values of old events, by group (P4b, D19), keyed to `spawns`' names and main sessions; `ts(i)` inside the fixture's outcome span:
 *  (a) spot reviews `sample: ungated` whose `of` is a spawn's name, one `approve`, one `revise`; (b) a `role: integration` and a
 *  `role: fit` review, both class and actualTier standard with `arms: ["E3=opus"]`, and a `rereview: true` round on a new commit;
 *  (c) a batch review (`batch`: two leaves) and the two batched `merge` lines without `reviewId`; (d) merge lines `refused` with
 *  `conflict` and `failed` with `aborted-queue`; (e) a `node` of kind `fix` and a `split` of reason `review`. */
export function pe3OldValues(spawns: readonly any[], ts: (i: number) => string): Record<"a" | "b" | "c" | "d" | "e", Record<string, unknown>[]> {
  const names = spawns.map((s) => String(s.taskId)), sid = String(spawns.find((s) => typeof s.parentSessionId === "string")?.parentSessionId ?? "s-main");
  let k = 0;
  const at = () => ts(k++), sha = (c: string) => c.repeat(7);
  const review = (id: string, o: Record<string, unknown>) => ({ v: 2, ts: at(), event: "review", taskId: id, role: "merge", member: "opus", model: "anthropic/claude-opus-5-5",
    outcome: "approve", attempt: 1, durationMs: 60000, sessionId: sid, ...o });
  const gate = { class: "standard", tier: "standard", actualTier: "standard", reviewer: "opus", binding: true, classBy: [], arms: ["E3=opus"] };
  const merge = (branch: string, outcome: string, o: Record<string, unknown> = {}) => ({ v: 2, ts: at(), event: "merge", taskId: branch, outcome, sessionId: sid, ...o });
  return {
    a: [review("rv-spot-1", { role: "spot", reviewer: "opus", binding: false, sample: "ungated", of: pick(names, 0) }),
      review("rv-spot-2", { role: "spot", reviewer: "opus", binding: false, sample: "ungated", of: pick(names, 1), outcome: "revise" })],
    b: [review("rv-int-1", { role: "integration", ...gate, commit: sha("a"), branch: "lm/r", node: "r" }),
      review("rv-fit-1", { role: "fit", ...gate, commit: sha("b"), branch: "lm/r.a", node: "r.a" }),
      review("rv-rr-1", { ...gate, commit: sha("c"), branch: "lm/r.b", node: "r.b" }),
      review("rv-rr-2", { ...gate, commit: sha("d"), branch: "lm/r.b", node: "r.b", rereview: true })],
    c: [review("rv-batch-1", { ...gate, commit: sha("e"), branch: "lm/r.c", node: "r.c", batch: ["r.c", "r.d"] }),
      merge("lm/r.c", "merged", { node: "r.c", commit: sha("e") }), merge("lm/r.d", "merged", { node: "r.d", commit: sha("f") })],
    d: [merge("lm/r.e", "refused", { reason: "conflict", node: "r.e" }), merge("lm/r.f", "failed", { reason: "aborted-queue", node: "r.f" })],
    e: [{ v: 2, ts: at(), event: "node", taskId: "r.g", depth: 1, kind: "fix", fanout: 0, outcome: "started", tier: "small", profile: "local-first", parent: "r", sessionId: sid },
      { v: 2, ts: at(), event: "split", taskId: "r", node: "r", reason: "review", children: 2, depth: 0, planLines: 40, sessionId: sid }],
  };
}
