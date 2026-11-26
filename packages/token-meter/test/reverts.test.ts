// PA2-3: the revert status of every `merged` line, over a fake RepoHistory (the git port is tested in repo-history.test.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { revertsOf, WINDOW_MS, type Clone, type Commit, type RepoHistory } from "../core/analyse/reverts.ts";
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
