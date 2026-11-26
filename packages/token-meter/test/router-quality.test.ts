// PA2-1 reviews, PA2-2 merges (the lines of the router's merge gate).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mergesOf, reviewsOf } from "../core/analyse/router-quality.ts";
import { iso, MIN, T0 } from "./world.ts";

let n = 0;
const review = (role: string, outcome: string, o: Record<string, unknown> = {}) => ({ v: 2, ts: iso(T0 + n++ * MIN), event: "review", taskId: `rv-${n}`, role, outcome, attempt: 1, ...o });
const merge = (branch: string, outcome: string, o: Record<string, unknown> = {}) => ({ v: 2, ts: iso(T0 + n++ * MIN), event: "merge", taskId: branch, outcome, ...o });
const row = (rs: ReturnType<typeof reviewsOf>["rows"], role: string) => rs.find((r) => r.role === role)!;

test("reviews: a retry is one review run and one fallback attempt, each attempt with its own id", () => {
  const { rows } = reviewsOf([review("merge", "error", { attempt: 1 }), review("merge", "approve", { attempt: 2 }), review("merge", "approve")]);
  const m = row(rows, "merge");
  assert.deepEqual([m.attempts, m.runs, m.fallback], [3, 2, 1]);
  assert.deepEqual(m.outcomes, { error: 1, approve: 2 });
  assert.deepEqual([m.firstApprove.k, m.firstApprove.n], [1, 2], "approve ÷ review runs: the first attempt only");
});

test("reviews: an absent attempt is attempt 1; roles come in the ROLES order, unknown roles (spot included) by name after them", () => {
  const { rows } = reviewsOf([review("zeta", "approve"), review("spot", "revise", { attempt: undefined }), review("steer", "approve"), review("merge", "revise"), review("plan-author", "approve")], ["merge", "plan-author", "steer"]);
  assert.deepEqual(rows.map((r) => r.role), ["merge", "plan-author", "steer", "spot", "zeta"]);
  assert.equal(row(rows, "spot").runs, 1);
});

test("reviews: inconsistent verdicts are counted; other events and non-review lines are ignored", () => {
  const out = reviewsOf([review("merge", "approve", { inconsistent: true }), review("merge", "revise", { inconsistent: false }), merge("b", "merged")]);
  assert.equal(out.inconsistent, 1);
  assert.equal(out.rows.length, 1);
  assert.deepEqual(reviewsOf([]), { rows: [], inconsistent: 0 });
});

test("merges: requests per (outcome, reason), an absent reason is –", () => {
  const m = mergesOf([merge("a", "refused", { reason: "dirty" }), merge("a", "refused", { reason: "dirty" }), merge("a", "revise"), merge("a", "merged")]);
  assert.deepEqual(m.byOutcome, [{ outcome: "merged", reason: "–", requests: 1 }, { outcome: "refused", reason: "dirty", requests: 2 }, { outcome: "revise", reason: "–", requests: 1 }]);
});

test("merges: a two-request branch is one branch; merged on the first request counts only a first-request merge", () => {
  const m = mergesOf([merge("a", "revise"), merge("a", "merged"), merge("b", "merged"), merge("c", "refused", { reason: "size" })]);
  assert.deepEqual([m.branches, m.merged, m.firstMerged.k, m.firstMerged.n], [3, 2, 1, 3]);
  assert.equal(m.requestsPerMerged, 1.5);
});

test("merges: a branch name reused after a merged line is a second episode; an empty taskId and another repo are not the same branch", () => {
  const m = mergesOf([merge("a", "merged", { repoId: "x" }), merge("a", "revise", { repoId: "x" }), merge("a", "merged", { repoId: "x" }), merge("a", "merged", { repoId: "y" }), merge("", "merged")]);
  assert.deepEqual([m.branches, m.merged, m.firstMerged.k], [3, 3, 2]);
  assert.equal(m.requestsPerMerged, 4 / 3);
});

test("merges: lines are ordered by ts, whatever the log order; no merged branch gives no mean", () => {
  const late = merge("a", "merged"), early = { ...merge("a", "revise"), ts: iso(T0 - MIN) };
  assert.deepEqual([mergesOf([late, early]).firstMerged.k, mergesOf([late, early]).requestsPerMerged], [0, 2]);
  const none = mergesOf([merge("z", "refused", { reason: "size" })]);
  assert.ok(Number.isNaN(none.requestsPerMerged));
  assert.equal(mergesOf([]).branches, 0);
});
