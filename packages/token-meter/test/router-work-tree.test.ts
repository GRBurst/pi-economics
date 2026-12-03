// PE-2 (task-router 0.4.0): the work tree's lines of local-first sessions (`node`, `split`, `crossing`), counted in `## Router quality`.
// Reading and counting only: a node by its last outcome in the period, splits by reason, size stages by stage.
import { test } from "node:test";
import assert from "node:assert/strict";
import { workTreeOf } from "../core/analyse/work-tree.ts";
import { renderLfEvents, renderRouterQuality, renderWorkTree } from "../core/analyse/render-router.ts";
import { routerQuality } from "../core/analyse/router-quality.ts";
import { linksOf } from "../core/analyse/router-links.ts";
import { snapshots, treeOf } from "../core/analyse/router-sessions.ts";
import { LISTS } from "../core/contract.ts";
import { iso, MIN, T0 } from "./world.ts";

let n = 0;
const at = () => iso(T0 + n++ * MIN);
const node = (id: string, outcome: string, o: Record<string, unknown> = {}) => ({ v: 2, ts: at(), event: "node", taskId: id, depth: 1, kind: "leaf", fanout: 0, outcome,
  tier: "standard", profile: "local-first", sessionId: "s1", ...o });
const split = (id: string, reason: string, o: Record<string, unknown> = {}) => ({ v: 2, ts: at(), event: "split", taskId: id, node: id, reason, children: 2, depth: 0, planLines: 40, sessionId: "s1", ...o });
const crossing = (id: string, stage: number, o: Record<string, unknown> = {}) => ({ v: 2, ts: at(), event: "crossing", taskId: id, node: id, stage, lines: 120, budget: 150, estimate: 100,
  tier: "standard", class: "standard", depth: 1, kind: "code", turn: 3, call: 9, sinceStartMs: 1000, sessionId: "s1", ...o });

test("work tree: a node counts once, by its last outcome in ts order and its kind; one id in two sessions is two nodes", () => {
  const ls = [node("a", "started"), node("root", "started", { kind: "plan", depth: 0 }), node("root", "split", { kind: "plan", depth: 0 }), node("a", "merged"),
    node("a", "started", { sessionId: "s2" }), node("b", "started"), node("b", "blocked")];
  const t = workTreeOf([...ls].reverse());
  assert.equal(t.nodes, 4);
  assert.deepEqual(Object.entries(t.byOutcome), [["started", 1], ["split", 1], ["merged", 1], ["blocked", 1]], "the router's ENUMS_V2 order");
  assert.deepEqual(Object.entries(t.byKind), [["leaf", 3], ["plan", 1]]);
  assert.equal(t.sessions, 2);
});

test("work tree: splits by reason, size crossings by stage; a crossing of kind plan is a split plan above planLines", () => {
  const t = workTreeOf([split("r", "choice"), split("r.a", "check"), split("r.b", "choice"), crossing("r.a", 80), crossing("r.a", 100), crossing("r", 100, { kind: "plan", budget: 40, lines: 60 })]);
  assert.deepEqual([t.splits, Object.entries(t.byReason)], [3, [["check", 1], ["choice", 2]]]);
  assert.deepEqual([t.crossings, Object.entries(t.byStage), t.planSplits], [3, [["80", 1], ["100", 2]], 1]);
  assert.equal(t.nodes, 0);
});

test("work tree: values outside the router's lists come after them, by name; other events and lines without an id are left out", () => {
  const t = workTreeOf([node("a", "zz-new"), node("b", "merged"), node("", "merged"), split("s", "aa-new"), split("t", "estimate"),
    { v: 2, ts: at(), event: "review", taskId: "rv-1", role: "merge", outcome: "approve" }, null, "x"]);
  assert.deepEqual(Object.keys(t.byOutcome), ["merged", "zz-new"]);
  assert.deepEqual(Object.keys(t.byReason), ["estimate", "aa-new"]);
  assert.ok((LISTS.ENUMS_V2["split.reason"] as string[]).indexOf("estimate") >= 0, "the router's list holds estimate");
  assert.equal(t.nodes, 2);
});

test("work tree: renders the counts; a period without its lines says so, never with a line starting `_no `", () => {
  const empty = renderWorkTree(workTreeOf([]));
  assert.ok(empty.startsWith("### Work tree\n\n"));
  assert.ok(empty.split("\n").every((l) => !l.startsWith("_no ")));
  assert.ok(empty.endsWith("no node, split or crossing lines in the period (local-first, router ≥ 0.4.0)"));
  const text = renderWorkTree(workTreeOf([node("a", "started"), node("a", "merged"), split("r", "choice"), crossing("a", 80), crossing("r", 100, { kind: "plan" })]));
  assert.deepEqual(text.split("\n"), [
    "### Work tree",
    "",
    "nodes 1 in 1 session(s) (last outcome: merged 1; kind: leaf 1)",
    "splits 1 (reason: choice 1)",
    "size crossings 2 (stage 80: 1, 100: 1; split plans above planLines: 1)",
  ]);
});

test("work tree: routerQuality counts the period's lines; renderRouterQuality holds the subsection before Local-first events (PE-3)", () => {
  const ls = [node("a", "started"), split("r", "estimate"), { v: 2, ts: at(), event: "review", taskId: "rv-1", role: "merge", outcome: "approve", attempt: 1 }];
  const q = routerQuality(ls, [], snapshots(ls), linksOf(ls, treeOf([], ls)));
  assert.deepEqual([q.workTree.nodes, q.workTree.splits, q.reviews.length], [1, 1, 1]);
  assert.ok(renderRouterQuality(q).endsWith(`\n\n${renderWorkTree(q.workTree)}\n\n${renderLfEvents(q.lfEvents)}`));
});
