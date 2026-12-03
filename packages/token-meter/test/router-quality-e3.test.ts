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
import { type RevertRow } from "../core/analyse/reverts.ts";
import { iso, MIN, T0 } from "./world.ts";

const at = (m: number) => iso(T0 + m * MIN);
const SHA = (c: string) => c.repeat(7);
/** A local-first review line of the unit (s, branch, commit) at minute `m`. */
const rv = (id: string, m: number, o: Record<string, unknown> = {}) => ({ v: 2, ts: at(m), event: "review", taskId: id, role: "merge", member: "qwen", model: "local/qwen",
  outcome: "approve", attempt: 1, durationMs: MIN, class: "standard", tier: "standard", actualTier: "standard", reviewer: "sonnet", binding: true,
  classBy: [], commit: SHA("a"), branch: "lm/a", sessionId: "s1", arms: ["E2=small", "E3=sonnet"], ...o });
const quality = (ls: any[], reverts: RevertRow[] = [], all: any[] = ls, period: any[] = ls) => routerQuality(period, reverts, snapshots(all), linksOf(all, treeOf([], all)), all);
/** A merge line of the branch (`taskId`) in session s1. */
const mg = (branch: string, m: number, outcome: string, o: Record<string, unknown> = {}) => ({ v: 2, ts: at(m), event: "merge", taskId: branch, outcome, sessionId: "s1", arms: ["E2=small"], class: "standard", ...o });
const revert = (branch: string, m: number, status: RevertRow["status"]): RevertRow => ({ id: `${branch}@${at(m)}`, branch, repo: "r", repoId: "x", ts: at(m), status });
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
  assert.deepEqual(q.e3, { units: 2, outside: 2, disagree: 0, branches: 0, mixed: 0 });
  const e2 = cell(q, "E2=small")!;
  assert.deepEqual([e2.reviewRuns, e2.firstApprove.k], [4, 3], "another factor counts review runs (attempt-1 lines), every class");
});

test("E3: a unit whose lines disagree on the level counts at its first line's level (intention-to-treat) and in `disagree`; lines without an E3 arm add no E3 unit", () => {
  const ls = [rv("rv-1", 1, { outcome: "error" }), rv("rv-2", 2, { attempt: 2, arms: ["E2=small", "E3=opus"] }), rv("rv-3", 3, { commit: SHA("b"), arms: ["E2=small"] })];
  const q = quality(ls), sonnet = cell(q, "E3=sonnet")!;
  assert.deepEqual([sonnet.reviewRuns, sonnet.firstApprove.k, sonnet.firstApprove.n], [1, 0, 1], "the unit's first line decides its level and its first attempt");
  assert.equal(cell(q, "E3=opus"), undefined);
  assert.deepEqual(q.e3, { units: 1, outside: 0, disagree: 1, branches: 0, mixed: 0 });
});

test("E3: the footer names the unit and the filter when a line carries E3; none without", () => {
  const text = renderRouterQuality(quality([rv("rv-1", 1), rv("rv-2", 2, { commit: SHA("c"), class: "elevated" })]));
  assert.ok(text.split("\n").includes("E3 counts review units (session, branch, commit: attempts and retries are one), class standard at actualTier standard only: 1 unit(s); 1 review lines with E3 outside them; 0 units whose lines disagree on E3"), text);
  assert.ok(!renderRouterQuality(quality([rv("rv-1", 1, { arms: ["E2=small"] })])).includes("E3 counts"));
  // the by-arm table's count column says that E3's cells hold units, not review runs; without an E3 cell it keeps its plain name
  assert.ok(text.split("\n").includes("| factor=level | review runs (E3: units) | first-attempt approve | branches | merged first | reverted / measurable |"), text);
  assert.ok(renderRouterQuality(quality([rv("rv-1", 1, { arms: ["E2=small"] })])).split("\n").includes("| factor=level | review runs | first-attempt approve | branches | merged first | reverted / measurable |"));
});

test("E3 branches: a unit's merge (merge.reviewId, else the commit) puts its branch episode, merged-first and revert in the unit's E3 cell", () => {
  const ls = [
    rv("rv-1", 1, { branch: "lm/a" }), mg("lm/a", 2, "merged", { reviewId: "rv-1", commit: SHA("a") }), // sonnet, merged on the first request, reverted
    rv("rv-2", 3, { branch: "lm/b", commit: SHA("b"), outcome: "revise", reviewer: "opus", arms: ["E2=small", "E3=opus"] }), mg("lm/b", 4, "revise", { reviewId: "rv-2", commit: SHA("b") }),
    rv("rv-3", 5, { branch: "lm/b", commit: SHA("c"), reviewer: "opus", arms: ["E2=small", "E3=opus"] }), mg("lm/b", 6, "merged", { reviewId: "rv-3", commit: SHA("c") }), // opus: second request, clean
    rv("rv-4", 7, { branch: "lm/c", commit: SHA("d") }), mg("lm/c", 8, "merged", { commit: SHA("d") }), // no reviewId: joined by the commit (and session, branch)
    mg("lm/z", 9, "merged", { reviewId: "rv-none", commit: SHA("f") }), // joins no unit
  ];
  const q = quality(ls, [revert("lm/a", 2, "reverted"), revert("lm/b", 6, "clean"), revert("lm/c", 8, "clean")]);
  const sonnet = cell(q, "E3=sonnet")!, opus = cell(q, "E3=opus")!;
  assert.deepEqual([sonnet.branches, sonnet.mergedFirst.k, sonnet.mergedFirst.n, sonnet.reverted.k, sonnet.reverted.n], [2, 2, 2, 1, 2], "lm/a and lm/c");
  assert.deepEqual([opus.branches, opus.mergedFirst.k, opus.mergedFirst.n, opus.reverted.k, opus.reverted.n], [1, 0, 1, 0, 1], "lm/b: revised first, merged on the second request");
  assert.deepEqual(q.e3, { units: 4, outside: 0, disagree: 0, branches: 3, mixed: 0 });
  assert.equal(cell(q, "E2=small")!.branches, 4, "the other factors count every branch");
});

test("E3 branches: a branch takes the level of its first unit (intention-to-treat); a later unit of another level is counted in `mixed`; a unit outside E3's filter joins nothing", () => {
  const ls = [
    rv("rv-1", 1, { branch: "lm/a", outcome: "revise" }), mg("lm/a", 2, "revise", { reviewId: "rv-1", commit: SHA("a") }),
    rv("rv-2", 3, { branch: "lm/a", commit: SHA("b"), reviewer: "opus", arms: ["E2=small", "E3=opus"] }), mg("lm/a", 4, "merged", { reviewId: "rv-2", commit: SHA("b") }),
    rv("rv-3", 5, { branch: "lm/e", commit: SHA("e"), class: "elevated" }), mg("lm/e", 6, "merged", { reviewId: "rv-3", commit: SHA("e") }),
  ];
  const q = quality(ls);
  assert.deepEqual([cell(q, "E3=sonnet")!.branches, cell(q, "E3=opus")!.branches], [1, 0], "lm/a is in its first unit's (sonnet) cell");
  assert.deepEqual(q.e3, { units: 2, outside: 1, disagree: 0, branches: 1, mixed: 1 });
});

test("E3 branches: the unit's review comes from the whole log; the cell counts the period's branches", () => {
  const review = rv("rv-1", 1), merged = mg("lm/a", 2 * 24 * 60, "merged", { reviewId: "rv-1", commit: SHA("a") });
  const q = quality([], [], [review, merged], [merged]);
  const sonnet = cell(q, "E3=sonnet");
  assert.deepEqual([sonnet?.branches, sonnet?.mergedFirst.k, sonnet?.reviewRuns], [1, 1, 0], "a branch of the period; its unit is before the period, so no unit is counted");
});

test("E3 branches: the by-arm table prints the E3 merge columns from the join, the join's counts and that intervals are not clustered", () => {
  const ls = [rv("rv-1", 1), mg("lm/a", 2, "merged", { reviewId: "rv-1", commit: SHA("a") })];
  const text = renderRouterQuality(quality(ls));
  const row = text.split("\n").find((l) => l.startsWith("| E3=sonnet |"))!;
  assert.equal(row.split("|")[4]!.trim(), "1", row);
  assert.ok(text.split("\n").includes("E3 branches: 1 joined to a unit (merge.reviewId, else commit), in its first unit's cell; 0 with later units of another E3 level"), text);
  assert.ok(text.split("\n").includes("_E3 intervals count units and branches as independent: no clustering by node or session._"), text);
});

test("PE-3 E3 roles (router 0.5.0): E3's draw picks the reviewer of merge and integration reviews (router core/local/merge.ts); a fit review with the arm is no unit", () => {
  const ls = [rv("rv-1", 1, { role: "integration", reviewer: "opus", arms: ["E3=opus"] }), rv("rv-2", 2, { role: "fit", commit: SHA("b"), reviewer: "opus", arms: ["E3=opus"] }),
    rv("rv-3", 3, { role: "plan-review", commit: SHA("c"), arms: ["E3=sonnet"] })];
  const q = quality(ls);
  assert.deepEqual(q.e3, { units: 1, outside: 2, disagree: 0, branches: 0, mixed: 0 });
  assert.deepEqual([cell(q, "E3=opus")?.reviewRuns, cell(q, "E3=sonnet")], [1, undefined]);
});
