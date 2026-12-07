// PA2-3: the revert status of every `merged` line, over a fake RepoHistory (the git port is tested in repo-history.test.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { finalTarget, revertsOf, WINDOW_MS, type Clone, type Commit, type RepoHistory } from "../core/analyse/reverts.ts";
import { iso, T0 } from "./world.ts";

const DAY = 86_400_000, BASE = "b0b0b0b", HEAD = "c1c1c1c", C1 = "c1c1c1c1c1c1", C0 = "a0a0a0a0a0a0";
const merged = (o: Record<string, unknown> = {}) => ({ v: 2, ts: iso(T0), event: "merge", taskId: "lm/x", outcome: "merged", base: BASE, commit: HEAD, target: "main", repo: "r", repoId: "rid", ...o });
const commit = (sha: string, at: number, body = ""): Commit => ({ sha, committed: iso(at), body });

type Facts = { c?: Commit[]; after?: Commit[]; onBranch?: boolean; patch?: Record<string, string | undefined>; range?: string; rangeFails?: boolean };
/**
 * A clone that knows the given facts; absent ranges answer undefined (as a clone without the commit, or a failing git, would). A patch id not
 * in `patch` is an id of its own (it matches nothing); one listed as undefined, or the range id with `rangeFails`, is a git failure.
 */
const clone = (f: Facts = {}): Clone => ({
  range: (from, to) => (from === BASE && to === HEAD ? f.c : from === HEAD && to === "refs/heads/main" ? f.after : undefined),
  onBranch: () => f.onBranch,
  patchId: (sha, inverse) => { const k = `${sha}${inverse ? "-" : "+"}`; return f.patch && Object.hasOwn(f.patch, k) ? f.patch[k] : `own:${k}`; },
  rangeId: (from, to, inverse) => (f.rangeFails ? undefined : f.range ?? `own:${from}..${to}${inverse}`),
});
const history = (...clones: Clone[]): RepoHistory => ({ has: (id) => id === "rid" && clones.length > 0, clones: (id) => (id === "rid" ? clones : []) });
const known = { c: [commit(C0, T0 - 2 * DAY), commit(C1, T0 - DAY)], onBranch: true, after: [] as Commit[] };
const statusOf = (line: object, h: RepoHistory | undefined, asOf?: string) => revertsOf([line], h, asOf).map((r) => r.status);

test("status: no base or repoId — a line before 0.3.0, or one whose repoId could not be read", () => {
  for (const k of ["base", "commit", "target", "repoId"]) assert.deepEqual(statusOf({ ...merged(), [k]: undefined }, history(clone(known))), ["no base"], k);
  assert.deepEqual(statusOf(merged({ ts: "yesterday" }), history(clone(known)), asOfAfter), ["no base"], "an unparsable ts has no window: never pending forever");
});

test("status: repository not configured — no history, or no clone of the repoId", () => {
  assert.deepEqual(statusOf(merged(), undefined), ["repository not configured"]);
  assert.deepEqual(statusOf(merged({ repoId: "other" }), history(clone(known))), ["repository not configured"]);
});

test("status: commits unknown — no clone returns the range; an invalid sha or ref is never handed to git", () => {
  assert.deepEqual(statusOf(merged(), history(clone({ onBranch: true }))), ["commits unknown"]);
  assert.deepEqual(statusOf(merged(), history(clone({ c: [], onBranch: true }))), ["commits unknown"]);
  const spy: string[] = [];
  const h = history({ ...clone(known), range: (...a) => (spy.push(a.join()), known.c) });
  for (const bad of [{ base: "--output=x" }, { commit: "zzzzzzz" }, { target: "-d" }, { target: "a..b" }, { target: "x y" }]) assert.deepEqual(statusOf(merged(bad), h), ["commits unknown"], JSON.stringify(bad));
  assert.deepEqual(spy, []);
});

test("status: not on target — the known clone does not hold the commit on the target branch", () => {
  assert.deepEqual(statusOf(merged(), history(clone({ ...known, onBranch: false }))), ["not on target"]);
  assert.deepEqual(statusOf(merged(), history(clone({ ...known, onBranch: undefined }))), ["not on target"]);
});

const revert = (sha: string, at: number) => commit("d" + sha.slice(1), at, `Revert "x"\n\nThis reverts commit ${sha}.\n`);
const atDay = (d: number) => T0 + d * DAY;
const asOfAfter = iso(T0 + 8 * DAY);

test("status: reverted — a later commit says `This reverts commit` a sha of the merged range (a prefix is enough)", () => {
  for (const sha of [C1, C1.slice(0, 7), C0]) assert.deepEqual(statusOf(merged(), history(clone({ ...known, after: [revert(sha, atDay(2))] })), asOfAfter), ["reverted"], sha);
});

test("status: a revert after the window closes does not count; the line is clean, or pending while the window is open", () => {
  const h = history(clone({ ...known, after: [revert(C1, T0 + WINDOW_MS + 1)] }));
  assert.deepEqual(statusOf(merged(), h, iso(T0 + 9 * DAY)), ["clean"]);
  assert.deepEqual(statusOf(merged(), h, iso(T0 + 6 * DAY)), ["pending"]);
  assert.deepEqual(statusOf(merged(), h, undefined), ["pending"]);
  assert.deepEqual(statusOf(merged(), history(clone({ ...known, after: [revert(C1, T0 + WINDOW_MS)] })), undefined), ["reverted"], "day 7 exactly is inside; a revert found early is final");
  assert.deepEqual(statusOf(merged(), history(clone({ ...known, after: [revert(C1, T0)] })), asOfAfter), ["clean"], "the window opens after t");
});

test("status: a revert of a commit outside the merged range is not a revert", () => {
  assert.deepEqual(statusOf(merged(), history(clone({ ...known, after: [revert("f".repeat(12), atDay(1))] })), asOfAfter), ["clean"]);
  assert.deepEqual(statusOf(merged(), history(clone({ ...known, after: [commit("e1e1e1e1e1e1", atDay(1), "mentions c1c1c1c1c1c1 only")] })), asOfAfter), ["clean"]);
});

test("status: two clones of one repoId — a stale clone is passed over for the one that holds the commit on the target", () => {
  const stale = clone({ ...known, onBranch: false }), fresh = clone({ ...known, after: [revert(C1, atDay(1))] });
  assert.deepEqual(statusOf(merged(), history(stale, fresh), asOfAfter), ["reverted"]);
  assert.deepEqual(statusOf(merged(), history(clone({ onBranch: true }), fresh), asOfAfter), ["reverted"], "a clone without the commits is not known");
  assert.deepEqual(statusOf(merged(), history(fresh, stale), asOfAfter), ["reverted"]);
  assert.deepEqual(statusOf(merged(), history(stale, stale), asOfAfter), ["not on target"]);
});

test("P-f: every merged line gets exactly one status; other lines get none", () => {
  const lines = [merged({ taskId: "a" }), merged({ taskId: "a", ts: iso(T0 + 1) }), merged({ taskId: "b", repoId: undefined }), merged({ outcome: "revise" }), { ...merged(), event: "review" }, merged({ taskId: "c", repoId: "other" })];
  const rows = revertsOf(lines, history(clone(known)), asOfAfter);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((r) => r.id), [`a@${iso(T0)}`, `a@${iso(T0 + 1)}`, `b@${iso(T0)}`, `c@${iso(T0)}`]);
  assert.deepEqual(rows.map((r) => r.status), ["clean", "clean", "no base", "repository not configured"]);
  assert.deepEqual(rows.map((r) => [r.branch, r.repo, r.repoId]), [["a", "r", "rid"], ["a", "r", "rid"], ["b", "r", ""], ["c", "r", "other"]]);
});

const plain = (sha: string, at: number) => commit(sha, at, "undo it");
test("inverse: a commit whose diff is the inverse of a merged commit's diff is a revert without a message", () => {
  const f = { ...known, after: [plain("e1e1e1e1e1e1", atDay(1))], patch: { "e1e1e1e1e1e1+": "P1", [`${C1}-`]: "P1", [`${C0}-`]: "P0" } };
  assert.deepEqual(statusOf(merged(), history(clone(f)), asOfAfter), ["reverted"]);
});

test("inverse: one commit that undoes the whole base..commit range is a revert though no single commit matches", () => {
  const f = { ...known, after: [plain("e1e1e1e1e1e1", atDay(1))], patch: { "e1e1e1e1e1e1+": "PR", [`${C1}-`]: "P1", [`${C0}-`]: "P0" }, range: "PR" };
  assert.deepEqual(statusOf(merged(), history(clone(f)), asOfAfter), ["reverted"]);
});

test("inverse: a partial undo, a patch that equals the merged diff itself, or an unknown patch id is not a revert", () => {
  const after = [plain("e1e1e1e1e1e1", atDay(1))];
  assert.deepEqual(statusOf(merged(), history(clone({ ...known, after, patch: { "e1e1e1e1e1e1+": "PX", [`${C1}-`]: "P1", [`${C0}-`]: "P0" }, range: "PR" })), asOfAfter), ["clean"]);
  assert.deepEqual(statusOf(merged(), history(clone({ ...known, after, patch: { "e1e1e1e1e1e1+": "P1", [`${C1}+`]: "P1", [`${C1}-`]: "N1" } })), asOfAfter), ["clean"], "same patch, not the inverse");
  assert.deepEqual(statusOf(merged(), history(clone({ ...known, after, patch: { "e1e1e1e1e1e1+": "" } })), asOfAfter), ["clean"], "an empty diff (\"\") is no patch: it matches nothing");
});

test("status: unknown — git fails inside the chosen clone (the commits after the merge, a patch id, the range id): never clean", () => {
  const after = [plain("e1e1e1e1e1e1", atDay(1))];
  assert.deepEqual(statusOf(merged(), history(clone({ ...known, after: undefined })), asOfAfter), ["unknown"], "range(commit, target) fails");
  assert.deepEqual(statusOf(merged(), history(clone({ ...known, after: undefined })), undefined), ["unknown"], "not pending either");
  assert.deepEqual(statusOf(merged(), history(clone({ ...known, after, patch: { "e1e1e1e1e1e1+": undefined } })), asOfAfter), ["unknown"], "the candidate's patch id fails");
  assert.deepEqual(statusOf(merged(), history(clone({ ...known, after, patch: { [`${C1}-`]: undefined } })), asOfAfter), ["unknown"], "an inverse patch id fails");
  assert.deepEqual(statusOf(merged(), history(clone({ ...known, after, rangeFails: true })), asOfAfter), ["unknown"], "the range's inverse id fails");
  const both = [plain("e1e1e1e1e1e1", atDay(1)), revert(C1, atDay(2))];
  assert.deepEqual(statusOf(merged(), history(clone({ ...known, after: both, patch: { "e1e1e1e1e1e1+": undefined } })), asOfAfter), ["reverted"], "a revert found is final");
});

// ── pa34 H2 (T3c): a node's merge targets its parent node's branch, which the router deletes after the parent merges up (removeAfterMerge) ──
// The check follows the `merged` lines to the branch the chain ends on (the main branch), where the leaf's commits and a revert are.

const leaf = merged({ taskId: "lm/p.a", target: "lm/p", sessionId: "s1", node: "p.a" });
const parentLine = (o: Record<string, unknown> = {}) => merged({ taskId: "lm/p", target: "main", sessionId: "s1", ts: iso(T0 + DAY / 2), base: "e0e0e0e", commit: "e1e1e1e", node: "p", ...o });
/** The parent's branch is gone (the router deleted it): only `main` answers. */
const goneClone = (f: Facts): Clone => ({ ...clone(f), onBranch: (_s, target) => (target === "main" ? f.onBranch : undefined) });
const withRevert = history(goneClone({ ...known, after: [revert(C1, atDay(2))] }));

test("final target: a leaf merged into its parent's branch is checked on main once the parent's line says it merged up (without the chain: not on target)", () => {
  assert.deepEqual(revertsOf([leaf], withRevert, asOfAfter, [leaf, parentLine()]).map((r) => r.status), ["reverted"], "the parent's line is only in the chain");
  assert.deepEqual(revertsOf([leaf, parentLine()], withRevert, asOfAfter).map((r) => r.status), ["reverted", "commits unknown"], "the default chain is the lines given (the parent's own range is unknown to the fake)");
  assert.deepEqual(statusOf(leaf, withRevert, asOfAfter), ["not on target"], "no parent line: the deleted branch cannot be asked");
});

test("final target: a parent line of another session or repository, or before the leaf's merge, is not followed", () => {
  for (const [what, p] of [["session", { sessionId: "s2" }], ["repository", { repoId: "other" }], ["earlier", { ts: iso(T0 - DAY) }]] as const)
    assert.deepEqual(revertsOf([leaf], withRevert, asOfAfter, [leaf, parentLine(p)]).map((r) => r.status), ["not on target"], what);
  const bare = { ...leaf, sessionId: undefined };
  assert.deepEqual(revertsOf([bare], withRevert, asOfAfter, [bare, parentLine()]).map((r) => r.status), ["reverted"], "the sessions are compared only when both lines name one");
});

test("final target (m5): only a local-first node merge (`node`) is followed up its chain; a legacy merge into a long-lived branch is checked on its logged target", () => {
  const legacy = { ...leaf, node: undefined };
  assert.deepEqual(revertsOf([legacy], withRevert, asOfAfter, [legacy, parentLine()]).map((r) => r.status), ["not on target"], "no node: the parent's line is not followed");
  assert.deepEqual(revertsOf([leaf], withRevert, asOfAfter, [leaf, parentLine()]).map((r) => r.status), ["reverted"], "node: followed");
});

test("M1: a leaf whose parent's line exists but whose commit is not on main (the parent was rebased, MQ-2) is not on target, never clean", () => {
  const rebased = history(goneClone({ ...known, onBranch: false, after: [revert(C1, atDay(2))] }));
  assert.deepEqual(revertsOf([leaf], rebased, asOfAfter, [leaf, parentLine()]).map((r) => r.status), ["not on target"]);
});

test("final target: the chain ends (P12) — 40 hops, a cycle, any order of the lines", () => {
  const link = (k: number) => merged({ taskId: `n${k}`, target: `n${k + 1}`, ts: iso(T0 + k * 1000), node: `n${k}` });
  const chain = Array.from({ length: 41 }, (_, k) => link(k));
  assert.equal(finalTarget(chain[0], chain), "n17", "16 hops, then the target of the last line reached");
  assert.equal(finalTarget(chain[0], [...chain].reverse()), "n17", "the order of the lines is irrelevant");
  assert.equal(finalTarget(chain[30], chain), "n41", "a short chain ends at its top: the target of the last line");
  const a = merged({ taskId: "a", target: "b", ts: iso(T0), node: "a" }), b = merged({ taskId: "b", target: "a", ts: iso(T0), node: "b" });
  assert.equal(finalTarget(a, [a, b]), "a", "a cycle at one instant: a visited line is not taken twice");
  assert.equal(finalTarget(merged({ target: "main" }), []), "main", "no merged line of the target: the target itself");
});

test("as of: a revert committed after the analysis instant is not seen (pa34 M6: a past run is reproducible)", () => {
  const h = history(clone({ ...known, after: [revert(C1, atDay(5))] }));
  assert.deepEqual(statusOf(merged(), h, iso(atDay(3))), ["pending"], "committed after asOf: not seen, the window is still open");
  assert.deepEqual(statusOf(merged(), h, iso(atDay(5))), ["reverted"], "exactly at asOf: seen");
  assert.deepEqual(statusOf(merged(), h, iso(atDay(8))), ["reverted"]);
  assert.deepEqual(statusOf(merged(), history(clone({ ...known, after: [revert(C1, atDay(2))] })), iso(atDay(3))), ["reverted"], "before asOf: seen");
});
