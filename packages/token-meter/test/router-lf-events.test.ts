// PE-3 (task-router 0.5.0): the local-first lines router 0.5.0 added (contact, ladder, lqueue, mqueue, the router's quota lines), the
// hints and the review fields 0.5.0 writes, counted for `## Router quality` › Local-first events. Counts only: values in the order of the
// router's lists (core/router-lists.json), others by name after them (P6); each by-count sums to its lines (P5).
import { test } from "node:test";
import assert from "node:assert/strict";
import { lfEventsOf } from "../core/analyse/lf-events.ts";
import { renderLfEvents } from "../core/analyse/render-router.ts";
import { LISTS } from "../core/contract.ts";
import { iso, MIN, T0 } from "./world.ts";

let n = 0;
const at = () => iso(T0 + n++ * MIN);
const contact = (node: string, o: Record<string, unknown> = {}) => ({ v: 2, ts: at(), event: "contact", taskId: node, node, kind: "review", shape: "bounded", member: "opus",
  model: "anthropic/claude-opus-5-5", class: "standard", tier: "standard", round: 1, durationMs: MIN, reviewId: "rv-1", outcome: "approve", sessionId: "s1", ...o });
const ladder = (node: string, o: Record<string, unknown> = {}) => ({ v: 2, ts: at(), event: "ladder", taskId: node, node, step: "retry-xhigh", reason: "breaker", trip: "turns",
  outcome: "started", sessionId: "s1", ...o });
const sum = (c: Record<string, number>) => Object.values(c).reduce((a, b) => a + b, 0);
/** P6: the keys of `c` follow `order`, the values outside it after them by name. */
const inOrder = (c: Record<string, number>, order: readonly (string | number)[]) => {
  const ks = Object.keys(c), known = ks.filter((k) => order.map(String).includes(k)), other = ks.filter((k) => !order.map(String).includes(k));
  return JSON.stringify(ks) === JSON.stringify([...order.map(String).filter((k) => known.includes(k)), ...[...other].sort()]);
};

test("PE-3 contacts, ladder: counted by kind, shape, outcome and step, reason, trip, outcome; a node is one (session, node); values in list order, unknown after (P5, P6)", () => {
  const lines = [
    contact("r.a", { kind: "worker", shape: "open", outcome: "done", reviewId: undefined }), contact("r.a"), contact("r.a", { kind: "integration", sessionId: "s2" }),
    contact("r.b", { kind: "x-new", outcome: "revise" }), contact("r.b", { kind: "fit" }),
    ladder("r.a"), ladder("r.a", { step: "split", reason: "check", trip: undefined, outcome: "done" }), ladder("r.c", { step: "stop", trip: "uncached", sessionId: "s2" }),
    { v: 2, ts: at(), event: "review", taskId: "rv-1", role: "merge", member: "opus", model: "m", outcome: "approve" }, "garbage", null,
  ];
  const e = lfEventsOf(lines);
  assert.deepEqual(e.contacts, { n: 5, nodes: 3, byKind: { review: 1, integration: 1, fit: 1, worker: 1, "x-new": 1 }, byShape: { bounded: 4, open: 1 },
    byOutcome: { approve: 3, revise: 1, done: 1 } });
  assert.deepEqual(e.ladder, { n: 3, nodes: 2, byStep: { "retry-xhigh": 1, split: 1, stop: 1 }, byReason: { breaker: 2, check: 1 }, byTrip: { turns: 1, uncached: 1 },
    byOutcome: { started: 2, done: 1 } });
  for (const k of ["byKind", "byShape", "byOutcome"] as const) assert.equal(sum(e.contacts[k]), e.contacts.n, `P5 contacts.${k}`);
  for (const k of ["byStep", "byReason", "byOutcome"] as const) assert.equal(sum(e.ladder[k]), e.ladder.n, `P5 ladder.${k}`);
  assert.equal(sum(e.ladder.byTrip), lines.filter((l: any) => l?.event === "ladder" && l.trip !== undefined).length, "P5 byTrip: the lines with a trip");
  assert.ok(inOrder(e.contacts.byKind, LISTS.ENUMS_V2["contact.kind"]!) && inOrder(e.ladder.byStep, LISTS.ENUMS_V2["ladder.step"]!), "P6");
  assert.equal(e.sessions, 2);
});

test("PE-3 queues, quota, hints, reviews: local-queue waits, merge-queue turns, the router's quota lines, hints by trip and stage, the review fields 0.5.0 writes", () => {
  const lq = (o: Record<string, unknown>) => ({ v: 2, ts: at(), event: "lqueue", taskId: "main", waiter: "main", holder: "child", waitedMs: 100, outcome: "granted", sessionId: "s1", ...o });
  const mq = (o: Record<string, unknown>) => ({ v: 2, ts: at(), event: "mqueue", taskId: "r.a", target: "lm/r", branch: "lm/r.a", waitMs: 0, outcome: "merged", sessionId: "s1", ...o });
  const qu = (o: Record<string, unknown>) => ({ v: 2, ts: at(), event: "quota", taskId: "main", provider: "anthropic", window: "5h", source: "headers", kind: "threshold",
    utilization: 0.9, sessionId: "s3", ...o });
  const hint = (trip: string, stage: string) => ({ v: 2, ts: at(), event: "hint", taskId: "main", trip, stage, sessionId: "s1" });
  const rv = (o: Record<string, unknown>) => ({ v: 2, ts: at(), event: "review", taskId: `rv-${n}`, role: "merge", member: "opus", model: "m", outcome: "approve", ...o });
  const lines = [
    lq({}), lq({ waiter: "child", taskId: "c1", outcome: "timeout" }), lq({ waiter: "review", outcome: "aborted" }),
    mq({}), mq({ outcome: "revise", rereview: true }), mq({ outcome: "x-new", rereview: false }),
    qu({}), qu({ kind: "fallback", outcome: "deny" }), qu({ kind: "fallback", outcome: "downgrade" }), qu({ source: "quota-wait", kind: "end", window: undefined, utilization: undefined, waitedMs: 5 }),
    hint("uncached", "hint"), hint("churn", "steer"), hint("uncached", "parent"), hint("context-fold", "hint"),
    rv({ rereview: true }), rv({ role: "spot", sample: "ungated", of: "c1" }), rv({ role: "spot", sample: "shadow", of: "rv-1" }), rv({ role: "spot", sample: "ungated", of: "c2" }),
    rv({ batch: ["r.a", "r.b", "r.c"] }), rv({}),
  ];
  const e = lfEventsOf(lines);
  assert.deepEqual(e.lqueue, { n: 3, byWaiter: { main: 1, child: 1, review: 1 }, byOutcome: { granted: 1, aborted: 1, timeout: 1 } });
  assert.deepEqual(e.mqueue, { n: 3, byOutcome: { merged: 1, revise: 1, "x-new": 1 }, rereview: 1 });
  assert.deepEqual(e.quota, { n: 4, bySource: { headers: 3, "quota-wait": 1 }, byKind: { end: 1, threshold: 1, fallback: 2 }, fallbacks: { deny: 1, downgrade: 1 } });
  assert.deepEqual(e.hints, { n: 4, byTrip: { churn: 1, "context-fold": 1, uncached: 2 }, byStage: { hint: 2, steer: 1, parent: 1 } });
  assert.deepEqual(e.reviews, { rereview: 1, spotBySample: { ungated: 2, shadow: 1 }, batches: 1, batchLeaves: 3 });
  assert.ok(inOrder(e.hints.byTrip, LISTS.TRIPS) && inOrder(e.quota.byKind, LISTS.ENUMS_V2["quota.kind"]!), "P6: TRIPS' order, quota.kind's");
  assert.equal(e.sessions, 2, "s1 (queues, hints) and s3 (quota)");
  const none = lfEventsOf([]);
  assert.deepEqual([none.sessions, none.contacts.n, none.ladder.n, none.lqueue.n, none.mqueue, none.quota, none.hints, none.reviews],
    [0, 0, 0, 0, { n: 0, byOutcome: {}, rereview: 0 }, { n: 0, bySource: {}, byKind: {}, fallbacks: {} }, { n: 0, byTrip: {}, byStage: {} },
      { rereview: 0, spotBySample: {}, batches: 0, batchLeaves: 0 }]);
});

test("PE-3 render: a period whose only 0.5.0 trace is a review field (a spot-check of an ungated child, no contact) shows its counts, not the empty state", () => {
  const spot = { v: 2, ts: at(), event: "review", taskId: "rv-9", role: "spot", member: "opus", model: "m", outcome: "approve", sample: "ungated", of: "c9" };
  for (const lines of [[spot], [{ ...spot, role: "merge", sample: undefined, of: undefined, rereview: true }], [{ ...spot, role: "merge", sample: undefined, of: undefined, batch: ["a", "b"] }]]) {
    const text = renderLfEvents(lfEventsOf(lines));
    assert.ok(text.split("\n").some((l) => l.startsWith("reviews: re-reviews ")), text);
    assert.ok(!text.includes("no contact, ladder"), text);
  }
  assert.ok(renderLfEvents(lfEventsOf([])).endsWith("\n\nno contact, ladder, lqueue, mqueue, quota or hint lines and no review fields of router 0.5.0 in the period (local-first)"));
});
