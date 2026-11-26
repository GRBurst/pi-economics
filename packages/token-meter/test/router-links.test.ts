// PA2-9: the session a `review` or `merge` line belongs to — logged, or a labelled heuristic.
import { test } from "node:test";
import assert from "node:assert/strict";
import { linksOf } from "../core/analyse/router-links.ts";
import { treeOf } from "../core/analyse/router-sessions.ts";
import { iso, MIN, T0 } from "./world.ts";

const spawn = (child: string, parent: string, at: number, o: Record<string, unknown> = {}) => ({ v: 2, ts: iso(at), event: "spawn", taskId: child, sessionId: child, parentSessionId: parent, ...o });
const ticket = (child: string, parent: string, at: number, role = "merge", member = "opus") => spawn(child, parent, at, { kind: "overseer", ticket: role, workerMember: member });
const review = (id: string, at: number, o: Record<string, unknown> = {}) => ({ v: 2, ts: iso(at), event: "review", taskId: id, role: "merge", member: "opus", outcome: "approve", durationMs: 3 * MIN, ...o });
const merge = (at: number, o: Record<string, unknown> = {}) => ({ v: 2, ts: iso(at), event: "merge", taskId: "b", outcome: "merged", ...o });
const linksFor = (outcomes: any[], meter: any[] = []) => linksOf(outcomes, treeOf(meter, outcomes));

test("logged: a sessionId on the line is its session, resolved to the root of the tree", () => {
  const outs = [spawn("child", "main", T0), spawn("grand", "child", T0 + 1)];
  const l = linksFor(outs);
  assert.deepEqual(l.review(review("rv-1", T0, { sessionId: "grand" })), { kind: "logged", session: "main" });
  assert.deepEqual(l.merge(merge(T0, { sessionId: "main" })), { kind: "logged", session: "main" });
  assert.deepEqual(l.merge(merge(T0, { sessionId: "" })), { kind: "none" }, "an empty id is absent");
  assert.deepEqual(l.merge(merge(T0, { sessionId: 7 })), { kind: "none" }, "a wrong type is absent");
});

test("heuristic: a review is the session whose ticket spawn of its role and member ran inside the review's window", () => {
  const rv = review("rv-1", T0 + 10 * MIN);
  const l = linksFor([ticket("o1", "s-a", T0 + 8 * MIN), rv]);
  assert.deepEqual(l.review(rv), { kind: "heuristic", session: "s-a" });
});

test("heuristic: the window is [ts − durationMs, ts] inclusive; role and member each narrow the candidates", () => {
  const rv = review("rv-1", T0 + 10 * MIN), at = (m: number) => T0 + m * MIN;
  const only = (spawnLine: object) => linksFor([spawnLine, rv]).review(rv).kind;
  assert.equal(only(ticket("o", "s", at(7))), "heuristic", "window start");
  assert.equal(only(ticket("o", "s", at(10))), "heuristic", "window end");
  assert.equal(only(ticket("o", "s", at(7) - 1)), "none", "before the window");
  assert.equal(only(ticket("o", "s", at(10) + 1)), "none", "after the window");
  assert.equal(only(ticket("o", "s", at(8), "plan-author")), "none", "another role");
  assert.equal(only(ticket("o", "s", at(8), "merge", "sonnet")), "none", "another member");
  assert.equal(only(spawn("o", "s", at(8), { kind: "implement" })), "none", "not a ticket spawn");
  const noMember = review("rv-2", at(10), { member: undefined });
  assert.equal(linksFor([ticket("o", "s", at(8), "merge", "x"), noMember]).review(noMember).kind, "heuristic", "member compared only when both are strings");
  const noDuration = review("rv-3", at(10), { durationMs: undefined });
  assert.equal(linksFor([ticket("o", "s", at(10)), noDuration]).review(noDuration).kind, "none", "no window without a duration");
});

test("heuristic: two sessions' overseers overlapping in time are ambiguous; two spawns of one session are not", () => {
  const rv = review("rv-1", T0 + 10 * MIN);
  assert.deepEqual(linksFor([ticket("o1", "s-a", T0 + 8 * MIN), ticket("o2", "s-b", T0 + 9 * MIN), rv]).review(rv), { kind: "ambiguous" });
  assert.deepEqual(linksFor([ticket("o1", "s-a", T0 + 8 * MIN), ticket("o2", "s-a", T0 + 9 * MIN), rv]).review(rv), { kind: "heuristic", session: "s-a" });
  const child = spawn("c", "s-a", T0), same = linksFor([child, ticket("o1", "c", T0 + 8 * MIN), ticket("o2", "s-a", T0 + 9 * MIN), rv]);
  assert.deepEqual(same.review(rv), { kind: "heuristic", session: "s-a" }, "a spawn from a child session counts for its root");
});

test("heuristic: a merge takes the link of the review it names, as a heuristic; without a review id it has none", () => {
  const rv = review("rv-1", T0 + 10 * MIN), lone = review("rv-2", T0 + 40 * MIN), l = linksFor([ticket("o1", "s-a", T0 + 8 * MIN), rv, lone]);
  assert.deepEqual(l.merge(merge(T0 + 11 * MIN, { reviewId: "rv-1" })), { kind: "heuristic", session: "s-a" });
  assert.deepEqual(l.merge(merge(T0 + 11 * MIN)), { kind: "none" });
  assert.deepEqual(l.merge(merge(T0 + 11 * MIN, { reviewId: "rv-9" })), { kind: "none" }, "no such review");
  assert.deepEqual(l.merge(merge(T0 + 41 * MIN, { reviewId: "rv-2" })), { kind: "none" }, "the review has no candidate");
  const amb = linksFor([ticket("o1", "s-a", T0 + 8 * MIN), ticket("o2", "s-b", T0 + 9 * MIN), rv]);
  assert.deepEqual(amb.merge(merge(T0 + 11 * MIN, { reviewId: "rv-1" })), { kind: "ambiguous" });
  const logged = linksFor([review("rv-1", T0 + 10 * MIN, { sessionId: "s-c" })]);
  assert.deepEqual(logged.merge(merge(T0 + 11 * MIN, { reviewId: "rv-1" })), { kind: "heuristic", session: "s-c" }, "inferred through the review: a heuristic");
});

test("a logged id wins over a conflicting heuristic", () => {
  const rv = review("rv-1", T0 + 10 * MIN, { sessionId: "s-logged" }), l = linksFor([ticket("o1", "s-a", T0 + 8 * MIN), rv]);
  assert.deepEqual(l.review(rv), { kind: "logged", session: "s-logged" });
  assert.deepEqual(l.merge(merge(T0, { sessionId: "s-m", reviewId: "rv-1" })), { kind: "logged", session: "s-m" });
});

test("P-h: every review and merge line gets exactly one kind", () => {
  const outs: any[] = [ticket("o1", "s-a", T0 + 8 * MIN), review("rv-1", T0 + 10 * MIN), review("rv-2", T0 + 50 * MIN, { sessionId: "s" }), review("rv-3", T0 + 90 * MIN, { role: "steer" }),
    merge(T0, { reviewId: "rv-1" }), merge(T0), merge(T0, { sessionId: "s" }), merge(T0, { reviewId: "none" })];
  const l = linksFor(outs), kinds = outs.filter((x) => x.event === "review").map((x) => l.review(x)).concat(outs.filter((x) => x.event === "merge").map((x) => l.merge(x)));
  assert.equal(kinds.length, 7);
  for (const k of kinds) assert.ok(["logged", "heuristic", "ambiguous", "none"].includes(k.kind));
  assert.deepEqual(kinds.map((k) => k.kind), ["heuristic", "logged", "none", "heuristic", "none", "logged", "none"]);
});
