// PE-3 (task-router 0.5.0): the local-first lines router 0.5.0 added (contact, ladder, lqueue, mqueue, the router's quota lines), the
// hints and the review fields 0.5.0 writes, counted for `## Router quality` › Local-first events. Counts only: values in the order of the
// router's lists (core/router-lists.json), others by name after them (P6); each by-count sums to its lines (P5).
import { test } from "node:test";
import assert from "node:assert/strict";
import { lfEventsOf } from "../core/analyse/lf-events.ts";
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
