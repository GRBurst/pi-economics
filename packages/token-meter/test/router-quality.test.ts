// PA2-1 reviews, PA2-2 merges (the lines of the router's merge gate).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mergesOf, reviewsOf, routerQuality } from "../core/analyse/router-quality.ts";
import { linksOf } from "../core/analyse/router-links.ts";
import { snapshots, treeOf } from "../core/analyse/router-sessions.ts";
import { type RevertRow, type RevertStatus } from "../core/analyse/reverts.ts";
import { iso, MIN, T0 } from "./world.ts";

let n = 0;
const review = (role: string, outcome: string, o: Record<string, unknown> = {}) => ({ v: 2, ts: iso(T0 + n++ * MIN), event: "review", taskId: `rv-${n}`, role, outcome, attempt: 1, ...o });
const merge = (branch: string, outcome: string, o: Record<string, unknown> = {}) => ({ v: 2, ts: iso(T0 + n++ * MIN), event: "merge", taskId: branch, outcome, ...o });
const row = (rs: ReturnType<typeof reviewsOf>["rows"], role: string) => rs.find((r) => r.role === role)!;

test("reviews: a retry is one review run and one retry attempt (attempt ≥ 2), each attempt with its own id", () => {
  const { rows } = reviewsOf([review("merge", "error", { attempt: 1 }), review("merge", "approve", { attempt: 2 }), review("merge", "approve")]);
  const m = row(rows, "merge");
  assert.deepEqual([m.attempts, m.runs, m.retries], [3, 2, 1]);
  assert.deepEqual(m.outcomes, { error: 1, approve: 2 });
  assert.deepEqual([m.firstApprove.k, m.firstApprove.n], [1, 2], "approve ÷ review runs: the first attempt only");
});

test("reviews: an absent attempt is attempt 1; roles come in the ROLES order, unknown roles (spot included) by name after them", () => {
  const { rows } = reviewsOf([review("zeta", "approve"), review("spot", "revise", { attempt: undefined }), review("steer", "approve"), review("merge", "revise"), review("plan-author", "approve")], ["merge", "plan-author", "steer"]);
  assert.deepEqual(rows.map((r) => r.role), ["merge", "plan-author", "steer", "spot", "zeta"]);
  assert.equal(row(rows, "spot").runs, 1);
});

test("reviews: a role's rows split by whether the verdict binds: binding, advisory (binding false), not logged, in that order", () => {
  const { rows } = reviewsOf([review("merge", "revise", { binding: false }), review("merge", "approve", { binding: true }), review("merge", "approve"),
    review("merge", "approve", { binding: false, attempt: 2 }), review("spot", "approve", { binding: false }), review("merge", "approve", { binding: "yes" })], ["merge", "spot"]);
  assert.deepEqual(rows.map((r) => [r.role, r.binding, r.attempts, r.runs, r.retries]),
    [["merge", "binding", 1, 1, 0], ["merge", "advisory", 2, 1, 1], ["merge", "–", 2, 2, 0], ["spot", "advisory", 1, 1, 0]]);
  const advisory = rows[1]!;
  assert.deepEqual([advisory.firstApprove.k, advisory.firstApprove.n], [0, 1], "an advisory revise is no approve, though the merge goes on");
});

test("reviews: a shadow line (sample shadow, the E17 measurement of a gate review) is no review run of its role", () => {
  const { rows, inconsistent } = reviewsOf([review("merge", "approve", { binding: true }), review("merge", "revise", { binding: false, sample: "shadow", of: "rv-1" }),
    review("merge", "revise", { binding: false, sample: "shadow", of: "rv-2", inconsistent: true })]);
  assert.deepEqual(rows.map((r) => [r.role, r.binding, r.attempts, r.runs]), [["merge", "binding", 1, 1]], "the shadows are E17's, not the gate's");
  assert.equal(inconsistent, 0);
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

// PA2-7, PA2-3 table: the same lines with their own arms, a logged session id, a heuristic link, an ambiguous link, none.

const at = (m: number) => T0 + m * MIN;
const session = (id: string, arms: string[]) => ({ v: 2, ts: iso(at(-60)), event: "session", taskId: id, profile: "cloud-first", routerVersion: "0.3.0", arms });
const ticket = (child: string, parent: string, m: number, role: string) => ({ v: 2, ts: iso(at(m)), event: "spawn", taskId: child, sessionId: child, parentSessionId: parent, kind: "overseer", ticket: role, workerMember: "opus" });
const rv = (id: string, m: number, o: Record<string, unknown>) => ({ v: 2, ts: iso(at(m)), event: "review", taskId: id, role: "merge", member: "opus", outcome: "approve", attempt: 1, durationMs: 3 * MIN, ...o });
const mg = (branch: string, m: number, o: Record<string, unknown>) => ({ v: 2, ts: iso(at(m)), event: "merge", taskId: branch, outcome: "merged", repo: "r", repoId: "rid", ...o });

const lines = [
  session("s-main", ["E0=cloud-only"]),
  ticket("o1", "s-main", 9, "merge"), ticket("o2", "s-x", 30, "plan-author"), ticket("o3", "s-y", 31, "plan-author"),
  rv("rv-1", 1, { arms: ["E2=small"] }), rv("rv-2", 2, { arms: ["E2=small"], outcome: "revise" }), rv("rv-3", 3, { sessionId: "s-main" }),
  rv("rv-4", 10, { outcome: "revise" }), rv("rv-5", 4, { sessionId: "s-main", attempt: 2 }),
  rv("rv-6", 32, { role: "plan-author" }), rv("rv-7", 50, { role: "steer" }),
  mg("a", 20, { sessionId: "s-main" }), mg("b", 21, { arms: ["E2=small"] }),
  mg("c", 22, { outcome: "revise", reviewId: "rv-4" }), mg("c", 23, { reviewId: "rv-4" }), mg("d", 24, { outcome: "refused", reason: "size" }),
];
const rev = (branch: string, m: number, status: RevertStatus, repo = "r", repoId = "rid"): RevertRow => ({ id: `${branch}@${iso(at(m))}`, branch, repo, repoId, ts: iso(at(m)), status });
const reverts = [rev("a", 20, "reverted"), rev("b", 21, "clean"), rev("c", 23, "pending"), rev("x", 1, "no base", "q", ""), rev("y", 1, "repository not configured", "q", "qid"), rev("z", 1, "commits unknown", "q", "qid"), rev("w", 1, "not on target", "q", "qid"), rev("u", 1, "unknown", "q", "qid")];
const quality = () => { const snaps = snapshots(lines); return routerQuality(lines, reverts, snaps, linksOf(lines, treeOf([], lines))); };
const arm = (q: ReturnType<typeof quality>, name: string) => q.byArm.find((a) => a.arm === name)!;

test("by arm: own arms, a logged id and a heuristic link attribute lines; cells count units and mark heuristic lines", () => {
  const q = quality();
  assert.deepEqual(q.byArm.map((a) => a.arm), ["E0=cloud-only", "E2=small"]);
  const e0 = arm(q, "E0=cloud-only");
  assert.deepEqual([e0.reviewRuns, e0.firstApprove.k, e0.firstApprove.n, e0.branches, e0.mergedFirst.k, e0.mergedFirst.n, e0.reverted.k, e0.reverted.n], [2, 1, 2, 2, 1, 2, 1, 1]);
  assert.deepEqual(e0.heuristic, { reviews: 1, branches: 1, reverts: 0 });
  const e2 = arm(q, "E2=small");
  assert.deepEqual([e2.reviewRuns, e2.firstApprove.k, e2.branches, e2.mergedFirst.k, e2.reverted.k, e2.reverted.n], [2, 1, 1, 1, 0, 1]);
  assert.deepEqual(e2.heuristic, { reviews: 0, branches: 0, reverts: 0 });
});

test("by arm: lines without arms or a session with arms are counted in the footer, never in a cell (P-h)", () => {
  const q = quality(), a = q.attribution;
  assert.deepEqual(a, { own: 3, logged: 3, heuristic: 3, ambiguous: 1, none: 2, reviews: 2, merges: 1 });
  const total = lines.filter((l) => l.event === "review" || l.event === "merge").length;
  assert.equal(a.own + a.logged + a.heuristic + a.reviews + a.merges, total);
  assert.equal(a.ambiguous + a.none, a.reviews + a.merges);
});

test("by arm: a session id of a session without arms, or without a snapshot, attributes nothing", () => {
  const ls = [session("s-empty", []), rv("rv-1", 1, { sessionId: "s-empty" }), rv("rv-2", 2, { sessionId: "s-unknown" })];
  const q = routerQuality(ls, [], snapshots(ls), linksOf(ls, treeOf([], ls)));
  assert.deepEqual(q.byArm, []);
  assert.deepEqual([q.attribution.logged, q.attribution.none, q.attribution.reviews], [0, 2, 2]);
});

test("by arm: a session whose lines disagree on arms (X_arms) attributes nothing", () => {
  const ls = [session("s", ["E0=cloud-only"]), { ...session("s", ["E0=as-used"]), ts: iso(at(-30)) }, rv("rv-1", 1, { sessionId: "s" })];
  assert.deepEqual(routerQuality(ls, [], snapshots(ls), linksOf(ls, treeOf([], ls))).byArm, []);
});

test("reverts: a table per repository, the rate over clean + reverted, not on target and the other gaps counted apart", () => {
  const r = quality().reverts;
  assert.deepEqual(r.byRepo.map((x) => [x.repo, x.repoId, x.merged, x.clean, x.reverted, x["pending"]]), [["q", "", 1, 0, 0, 0], ["q", "qid", 4, 0, 0, 0], ["r", "rid", 3, 1, 1, 1]]);
  assert.deepEqual([r.rate.k, r.rate.n, r.notOnTarget], [1, 2, 1]);
  assert.deepEqual(r.notMeasurable, { "no base": 1, "repository not configured": 1, "commits unknown": 1, "not on target": 1, unknown: 1 });
  assert.equal(r.byRepo[1].unknown, 1);
  assert.equal(r.byRepo[1]["not on target"], 1);
});

test("quality: reviews and merges are those of reviewsOf and mergesOf", () => {
  const q = quality();
  assert.deepEqual(q.reviews, reviewsOf(lines).rows);
  assert.deepEqual(q.merges, mergesOf(lines));
  assert.equal(q.inconsistent, 0);
});

// mi3: a branch (merge episode) is attributed by all of its lines; mi4: with a period, an episode with any line in it is kept whole.

test("by arm: a branch counts in an arm when its attributable lines agree, a refusal without a link included; its revert follows it", () => {
  const ls = [session("s-main", ["E0=cloud-only"]), ticket("o1", "s-main", 9, "merge"), rv("rv-4", 10, { outcome: "approve" }),
    mg("c", 22, { outcome: "refused", reason: "behind" }), mg("c", 23, { reviewId: "rv-4" })];
  const q = routerQuality(ls, [rev("c", 23, "reverted")], snapshots(ls), linksOf(ls, treeOf([], ls)));
  const e0 = q.byArm.find((a) => a.arm === "E0=cloud-only")!;
  assert.deepEqual([e0.branches, e0.mergedFirst.k, e0.reverted.k, e0.reverted.n], [1, 0, 1, 1], "the branch and its revert are in the same row");
  assert.deepEqual(e0.heuristic, { reviews: 1, branches: 1, reverts: 1 });
  assert.deepEqual([q.attribution.heuristic, q.attribution.none, q.attribution.merges], [2, 1, 1], "the footer still counts lines");
});

test("by arm: a branch whose lines name different arms is in no row (ambiguous), nor is its revert", () => {
  const ls = [session("s-main", ["E0=cloud-only"]), mg("c", 22, { outcome: "revise", arms: ["E2=small"] }), mg("c", 23, { sessionId: "s-main" })];
  const q = routerQuality(ls, [rev("c", 23, "clean")], snapshots(ls), linksOf(ls, treeOf([], ls)));
  assert.deepEqual(q.byArm, []);
  assert.equal(q.merges.branches, 1);
});

test("merges: an episode with a line in the period is kept whole (its earlier lines too); one wholly before it is not", () => {
  const before = { ...merge("a", "revise"), ts: iso(T0 - 3 * 86_400_000) }, gone = { ...merge("z", "merged"), ts: iso(T0 - 3 * 86_400_000) };
  const inside = merge("a", "merged"), all = [gone, before, inside];
  const m = mergesOf([inside], all);
  assert.deepEqual([m.branches, m.merged, m.firstMerged.k, m.requestsPerMerged], [1, 1, 0, 2], "not merged on the first request");
  assert.deepEqual(m.byOutcome, [{ outcome: "merged", reason: "–", requests: 1 }], "requests are the period's");
  const ls = [session("s", ["E0=as-used"]), { ...before, sessionId: "s" }, inside], q = routerQuality([inside], [], snapshots(ls), linksOf(ls, treeOf([], ls)), [...ls, gone]);
  assert.deepEqual(q.byArm.map((a) => [a.arm, a.branches, a.mergedFirst.k]), [["E0=as-used", 1, 0]], "attributed by its line before the period");
  assert.deepEqual(q.merges, mergesOf([inside], [...ls, gone]));
});

test("by arm (PA2-7): the same lines with and without sessionId give the same cells; only the heuristic mark differs", () => {
  const base = [session("s-main", ["E0=cloud-only"]), ticket("o1", "s-main", 9, "merge")];
  const reviewsMerges = [rv("rv-1", 10, {}), rv("rv-2", 11, { outcome: "revise", attempt: 2 }), mg("c", 20, { outcome: "revise", reviewId: "rv-1" }), mg("c", 21, { reviewId: "rv-1" })];
  const withId = reviewsMerges.map((l) => ({ ...l, sessionId: "o1" })); // a child's id: root-resolved to s-main
  const cells = (ls: any[]) => { const q = routerQuality(ls, [rev("c", 21, "reverted")], snapshots(ls), linksOf(ls, treeOf([], ls))); return { q, rows: q.byArm.map((a) => [a.arm, a.reviewRuns, a.firstApprove.k, a.branches, a.mergedFirst.k, a.reverted.k, a.reverted.n]) }; };
  const heur = cells([...base, ...reviewsMerges]), logged = cells([...base, ...withId]);
  assert.deepEqual(heur.rows, [["E0=cloud-only", 1, 1, 1, 0, 1, 1]]);
  assert.deepEqual(logged.rows, heur.rows);
  assert.deepEqual(heur.q.byArm[0].heuristic, { reviews: 1, branches: 1, reverts: 1 });
  assert.deepEqual(logged.q.byArm[0].heuristic, { reviews: 0, branches: 0, reverts: 0 });
  assert.deepEqual([heur.q.attribution.heuristic, logged.q.attribution.logged], [4, 4]);
});

test("merges: only a merged line names its repository: a refused or revised request before it is the same branch (one episode, requests counted)", () => {
  const m = mergesOf([merge("a", "revise"), merge("a", "refused", { reason: "dirty" }), merge("a", "merged", { repoId: "x", repo: "app" }), merge("b", "revise"), merge("b", "merged", { repoId: "y" })]);
  assert.deepEqual([m.branches, m.merged, m.firstMerged.k, m.requestsPerMerged], [2, 2, 0, 2.5]);
  // another repository's request of the same branch name is none of it: a request with a repository of its own opens its own episode
  const two = mergesOf([merge("a", "revise", { repoId: "x" }), merge("a", "revise", { repoId: "y" }), merge("a", "merged", { repoId: "x" }), merge("a", "merged", { repoId: "y" })]);
  assert.deepEqual([two.branches, two.merged, two.firstMerged.k, two.requestsPerMerged], [2, 2, 0, 2]);
  // a request without a repository, then a merge in one repository, then the branch name again in another: two episodes
  const reuse = mergesOf([merge("a", "revise"), merge("a", "merged", { repoId: "x" }), merge("a", "revise"), merge("a", "merged", { repoId: "y" })]);
  assert.deepEqual([reuse.branches, reuse.merged, reuse.firstMerged.k, reuse.requestsPerMerged], [2, 2, 0, 2]);
});
