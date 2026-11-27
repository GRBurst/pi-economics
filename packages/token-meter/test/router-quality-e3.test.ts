// E3 in `## Router quality` (router 0.4.0, LF14 review H1/M2): E3 is drawn per review and decides the reviewer only for class
// standard at actualTier standard, so its cells count review UNITS of those reviews: one (session, node, commit), whose attempts and
// retries are several lines; the router (22ffb72) names no unit field: the key is the line's (sessionId, branch, commit). Every other factor of a review line is counted per review run as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { routerQuality } from "../core/analyse/router-quality.ts";
import { reviewUnitKey } from "../core/analyse/review-unit.ts";
import { renderRouterQuality } from "../core/analyse/render-router.ts";
import { linksOf } from "../core/analyse/router-links.ts";
import { snapshots, treeOf } from "../core/analyse/router-sessions.ts";
import { iso, MIN, T0 } from "./world.ts";

const at = (m: number) => iso(T0 + m * MIN);
const SHA = (c: string) => c.repeat(7);
/** A local-first review line of the unit (s, branch, commit) at minute `m`. */
const rv = (id: string, m: number, o: Record<string, unknown> = {}) => ({ v: 2, ts: at(m), event: "review", taskId: id, role: "merge", member: "qwen", model: "local/qwen",
  outcome: "approve", attempt: 1, durationMs: MIN, class: "standard", tier: "standard", actualTier: "standard", reviewer: "sonnet", binding: true,
  classBy: [], commit: SHA("a"), branch: "lm/a", sessionId: "s1", arms: ["E2=small", "E3=sonnet"], ...o });
const quality = (ls: any[]) => routerQuality(ls, [], snapshots(ls), linksOf(ls, treeOf([], ls)));
const cell = (q: ReturnType<typeof quality>, arm: string) => q.byArm.find((a) => a.arm === arm);

test("reviewUnitKey: one key per (sessionId, branch, commit), LF14's unit; a `node` field is no part of it; a line without a commit is its own unit", () => {
  const a1 = rv("rv-1", 1), a2 = rv("rv-2", 2, { attempt: 2 }), a3 = rv("rv-3", 3, { attempt: 3, fallback: "transient" });
  assert.equal(new Set([a1, a2, a3].map(reviewUnitKey)).size, 1, "attempts and retries are one unit");
  assert.notEqual(reviewUnitKey(rv("rv-4", 4, { commit: SHA("b") })), reviewUnitKey(a1), "another commit");
  assert.notEqual(reviewUnitKey(rv("rv-5", 5, { sessionId: "s2" })), reviewUnitKey(a1), "another session");
  assert.notEqual(reviewUnitKey(rv("rv-6", 6, { branch: "lm/b" })), reviewUnitKey(a1), "another branch");
  assert.notEqual(reviewUnitKey(rv("rv-7", 7, { node: "a", branch: "lm/x" })), reviewUnitKey(rv("rv-8", 8, { node: "a", branch: "lm/y" })), "the branch, not a node field");
  assert.equal(reviewUnitKey(rv("rv-9", 9, { node: "x" })), reviewUnitKey(a1), "a node field changes nothing");
  const bare = (id: string) => (({ commit, ...r }) => r)(rv(id, 9));
  assert.notEqual(reviewUnitKey(bare("rv-9")), reviewUnitKey(bare("rv-10")), "no commit: the review id");
});

test("E3 cells count units of class standard at actualTier standard; a unit's first attempt decides first-attempt approve", () => {
  const ls = [
    rv("rv-1", 1, { outcome: "error" }), rv("rv-2", 2, { attempt: 2 }), // one sonnet unit: a transient error, then a retry approves
    rv("rv-3", 3, { commit: SHA("b"), reviewer: "opus", arms: ["E2=small", "E3=opus"] }), // one opus unit, approved at once
    rv("rv-4", 4, { commit: SHA("c"), class: "elevated", reviewer: "opus", arms: ["E2=small", "E3=opus"] }), // E3 did not decide: no E3 unit
    rv("rv-5", 5, { commit: SHA("d"), actualTier: "large", arms: ["E2=small", "E3=sonnet"] }), // nor here
  ];
  const q = quality(ls), sonnet = cell(q, "E3=sonnet")!, opus = cell(q, "E3=opus")!;
  assert.deepEqual([sonnet.reviewRuns, sonnet.firstApprove.k, sonnet.firstApprove.n], [1, 0, 1]);
  assert.deepEqual([opus.reviewRuns, opus.firstApprove.k, opus.firstApprove.n], [1, 1, 1]);
  assert.deepEqual(q.e3, { units: 2, outside: 2, disagree: 0 });
  const e2 = cell(q, "E2=small")!;
  assert.deepEqual([e2.reviewRuns, e2.firstApprove.k], [4, 3], "another factor counts review runs (attempt-1 lines), every class");
});

test("E3: a unit whose lines disagree on the level is in no E3 cell; lines without an E3 arm add no E3 unit", () => {
  const ls = [rv("rv-1", 1, { outcome: "error" }), rv("rv-2", 2, { attempt: 2, arms: ["E2=small", "E3=opus"] }), rv("rv-3", 3, { commit: SHA("b"), arms: ["E2=small"] })];
  const q = quality(ls);
  assert.equal(cell(q, "E3=opus"), undefined);
  assert.equal(cell(q, "E3=sonnet"), undefined);
  assert.deepEqual(q.e3, { units: 0, outside: 0, disagree: 1 });
});

test("E3: the footer names the unit and the filter when a line carries E3; none without", () => {
  const text = renderRouterQuality(quality([rv("rv-1", 1), rv("rv-2", 2, { commit: SHA("c"), class: "elevated" })]));
  assert.ok(text.split("\n").includes("E3 counts review units (session, branch, commit: attempts and retries are one), class standard at actualTier standard only: 1 units; 1 review lines with E3 outside them; 0 units whose lines disagree on E3"), text);
  assert.ok(!renderRouterQuality(quality([rv("rv-1", 1, { arms: ["E2=small"] })])).includes("E3 counts"));
});
