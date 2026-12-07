// PA2-5: the git port over real repositories made in the test (a recording Git fake shows what runs).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { git as realGit, gitArgv, gitEnv, gitHistory, repoIdOf, repoState, type Git } from "../bin/repo-history.ts";
import { cleanup, commit, fakeGpg, git, repo, scratch, signedCommit } from "./git-kit.ts";

after(cleanup);

test("repoId: the router's rule — first of the sorted root commits, 12 hex", () => {
  const a = repo(), roots = git(a, "rev-list", "--max-parents=0", "HEAD").trim().split("\n");
  assert.equal(repoIdOf(a), roots[0].slice(0, 12));
  // two roots: the sorted first is taken, whichever commit is last
  git(a, "checkout", "-q", "--orphan", "other");
  commit(a, "b.txt", "b\n");
  git(a, "checkout", "-q", "main");
  git(a, "merge", "-q", "--allow-unrelated-histories", "-m", "join", "other");
  const two = git(a, "rev-list", "--max-parents=0", "HEAD").trim().split("\n").sort();
  assert.equal(two.length, 2);
  assert.equal(repoIdOf(a), two[0].slice(0, 12));
});

test("repoId: a plain directory or a subdirectory inside a repository has none", () => {
  const a = repo();
  mkdirSync(join(a, "sub"));
  assert.equal(repoIdOf(join(a, "sub")), undefined);
  assert.equal(typeof repoIdOf(a), "string");
});

test("repoId: a missing path, or a runner that cannot start git (status null), has none", () => {
  assert.equal(repoIdOf(join(scratch(), "missing")), undefined);
  assert.equal(repoIdOf(repo(), () => ({ status: null, stdout: "" })), undefined);
});

test("repoId: an exported GIT_DIR of another repository does not redirect", () => {
  const a = repo([["a.txt", "a\n"]]), b = repo([["b.txt", "b\n"]]), want = repoIdOf(b);
  assert.notEqual(repoIdOf(a), want);
  const saved = process.env.GIT_DIR;
  process.env.GIT_DIR = join(a, ".git");
  try { assert.equal(repoIdOf(b), want); } finally { if (saved === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = saved; }
});

test("gitEnv: every GIT_* variable is removed (redirects, injected config, replace refs); no system config, no lazy fetch, no prompt", () => {
  const e = gitEnv({ PATH: "p", HOME: "h", GIT_DIR: "x", GIT_WORK_TREE: "x", GIT_INDEX_FILE: "x", GIT_OBJECT_DIRECTORY: "x", GIT_ALTERNATE_OBJECT_DIRECTORIES: "x", GIT_COMMON_DIR: "x",
    GIT_CONFIG_PARAMETERS: "'log.showsignature'='true'", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "log.showSignature", GIT_CONFIG_VALUE_0: "true", GIT_REPLACE_REF_BASE: "x", GIT_CONFIG_NOSYSTEM: "0", GIT_NO_LAZY_FETCH: "0" });
  assert.deepEqual(Object.keys(e).sort(), ["GIT_CONFIG_NOSYSTEM", "GIT_NO_LAZY_FETCH", "GIT_TERMINAL_PROMPT", "HOME", "PATH"]);
  assert.deepEqual([e.GIT_CONFIG_NOSYSTEM, e.GIT_NO_LAZY_FETCH, e.GIT_TERMINAL_PROMPT], ["1", "1", "0"]);
});

test("history: config injected through the environment (GIT_CONFIG_COUNT) does not reach git", () => {
  const d = repo([["a.txt", "1\n"]]), base = sha(d, "HEAD"), gpg = fakeGpg(), s = signedCommit(d, gpg, "a.txt", "2\n");
  const saved = { ...process.env };
  Object.assign(process.env, { GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "gpg.program", GIT_CONFIG_VALUE_0: gpg, GIT_CONFIG_KEY_1: "log.showSignature", GIT_CONFIG_VALUE_1: "true" });
  try { assert.deepEqual(realGit(d, ["config", "--get", "gpg.program"]).stdout, ""); assert.deepEqual(one(d).range(base, s)?.map((c) => c.sha), [s]); }
  finally { for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; }
});

const sha = (d: string, rev: string) => git(d, "rev-parse", rev).trim();
const one = (d: string) => gitHistory([d]).clones(repoIdOf(d)!)[0];

test("history: range lists the commits of from..to, newest first, with date and message", () => {
  const d = repo([["a.txt", "1\n"]]), base = sha(d, "HEAD"), c2 = commit(d, "a.txt", "2\n", "two\n\nbody"), c3 = commit(d, "a.txt", "3\n", "three");
  const r = one(d).range(base, c3)!;
  assert.deepEqual(r.map((c) => c.sha), [c3, c2]);
  assert.match(r[1].committed, /^2026-10-05T10:\d\d:00(Z|\+00:00)$/);
  assert.equal(r[1].body.trim(), "two\n\nbody");
  assert.deepEqual(one(d).range(c3, c3), []);
  assert.equal(one(d).range(base, "refs/heads/nothing"), undefined);
});

test("history: onBranch is true on the branch, false off it, undefined for an unknown ref or commit", () => {
  const d = repo(), c1 = sha(d, "HEAD");
  git(d, "checkout", "-q", "-b", "side");
  const off = commit(d, "s.txt", "s\n");
  git(d, "checkout", "-q", "main");
  const c = one(d);
  assert.equal(c.onBranch(c1, "main"), true);
  assert.equal(c.onBranch(off, "main"), false);
  assert.equal(c.onBranch(c1, "gone"), undefined);
  assert.equal(c.onBranch("0".repeat(40), "main"), undefined);
});

test("history: a git revert commit has the inverse patch id of the reverted commit, and not its own", () => {
  const d = repo([["a.txt", "1\n"]]), x = commit(d, "a.txt", "2\n");
  git(d, "revert", "--no-edit", x);
  const r = sha(d, "HEAD"), c = one(d);
  assert.equal(c.patchId(r, false), c.patchId(x, true));
  assert.notEqual(c.patchId(x, false), c.patchId(x, true));
  assert.equal(c.patchId("0".repeat(40), false), undefined);
  git(d, "commit", "-q", "--allow-empty", "-m", "nothing");
  assert.equal(c.patchId(sha(d, "HEAD"), false), "", "an empty diff is no patch, not a failure");
});

test("history: one commit undoing a three-commit branch has the inverse range id of base..commit", () => {
  const d = repo([["a.txt", "0\n"]]), base = sha(d, "HEAD");
  commit(d, "a.txt", "1\n"); commit(d, "a.txt", "2\n");
  const head = commit(d, "a.txt", "3\n"), undo = commit(d, "a.txt", "0\n"), c = one(d);
  assert.equal(c.patchId(undo, false), c.rangeId(base, head, true));
  assert.notEqual(c.patchId(undo, false), c.rangeId(base, head, false));
});

test("history: two clones of one repository share a repoId and are both kept; a path without a repoId is listed by index", () => {
  const a = repo(), b = join(scratch(), "clone");
  git(scratch(), "clone", "-q", a, b);
  const h = gitHistory([a, join(scratch(), "nothing"), b]), id = repoIdOf(a)!;
  assert.equal(repoIdOf(b), id);
  assert.equal(h.clones(id).length, 2);
  assert.equal(h.has(id), true);
  assert.equal(h.has("0".repeat(12)), false);
  assert.deepEqual(h.missing, [1]);
});

test("history: a repository whose own config sets log.showSignature still gives the commits of a range (signed ones too)", () => {
  const d = repo([["a.txt", "1\n"]]), base = sha(d, "HEAD"), gpg = fakeGpg(), s = signedCommit(d, gpg, "a.txt", "2\n");
  git(d, "config", "gpg.program", gpg);
  git(d, "config", "log.showSignature", "true");
  assert.match(git(d, "log", "--format=%H", "-1"), /^gpg: /, "the stand-in signature shows in a plain log");
  assert.deepEqual(one(d).range(base, s)?.map((c) => c.sha), [s]);
});

test("history: range is undefined unless every record's sha is 40 hex (a gpg line or a pager cannot pass as a commit)", () => {
  const good = `${"a".repeat(40)}\x1f2026-10-05T10:00:00+00:00\x1fm\n\x1e`;
  const fake = (stdout: string): Git => (_cwd, args) => (args[0] === "log" ? { status: 0, stdout } : realGit(_cwd, args));
  const d = repo(), c = (stdout: string) => gitHistory([d], fake(stdout)).clones(repoIdOf(d)!)[0];
  assert.equal(c(good).range("a", "b")?.length, 1);
  assert.equal(c(`gpg: Signature made\n${good}`).range("a", "b"), undefined);
  assert.equal(c(`${"a".repeat(39)}\x1fx\x1fm\x1e`).range("a", "b"), undefined);
});

test("history: every run turns signatures and the pager off; every log asks for no signature", () => {
  assert.deepEqual(gitArgv("/r", ["log", "x"]).slice(0, 6), ["-c", "log.showSignature=false", "-c", "core.pager=cat", "-C", "/r"]);
  const d = repo([["a.txt", "1\n"]]), base = sha(d, "HEAD"), x = commit(d, "a.txt", "2\n"), calls: string[][] = [];
  const rec: Git = (cwd, args, input) => (calls.push(args), realGit(cwd, args, input));
  const c = gitHistory([d], rec).clones(repoIdOf(d)!)[0];
  c.range(base, x);
  const logs = calls.filter((a) => a[0] === "log");
  assert.ok(logs.length > 0);
  for (const a of logs) assert.ok(a.includes("--no-show-signature"), a.join(" "));
});

test("history: only read-only commands run, diff-tree never starts a diff driver, no path comes back", () => {
  const d = repo([["a.txt", "1\n"]]), base = sha(d, "HEAD"), x = commit(d, "a.txt", "2\n"), calls: string[][] = [];
  const rec: Git = (cwd, args, input) => (calls.push(args), realGit(cwd, args, input));
  const c = gitHistory([d], rec).clones(repoIdOf(d)!)[0];
  const out = [c.range(base, x), c.onBranch(x, "main"), c.patchId(x, false), c.patchId(x, true), c.rangeId(base, x, true)];
  assert.ok(calls.length >= 5);
  for (const a of calls) assert.ok(["rev-list", "log", "merge-base", "diff-tree", "patch-id", "rev-parse"].includes(a[0]), a[0]);
  for (const a of calls.filter((a) => a[0] === "diff-tree")) assert.ok(a.includes("--no-ext-diff") && a.includes("--no-textconv"), a.join(" "));
  assert.equal(JSON.stringify(out).includes(d), false);
});

// mi9 (a): the git port and revertsOf composed on real output (record format, %cI dates, messages, patch ids).
import { revertsOf } from "../core/analyse/reverts.ts";

test("end to end: a merged branch reverted on main by `git revert` of its commit (message) or of the merge (whole range), or by an inverse commit without a message, is reverted; untouched is clean", () => {
  const cases = { message: "reverted", merge: "reverted", inverse: "reverted", none: "clean" } as const;
  for (const [how, want] of Object.entries(cases)) {
    const d = repo([["a.txt", "0\n"]]), gpg = fakeGpg();
    git(d, "config", "gpg.program", gpg);
    git(d, "config", "log.showSignature", "true"); // the owner's config may print gpg lines into a log
    const base = sha(d, "HEAD");
    git(d, "checkout", "-q", "-b", "lm/x");
    commit(d, "b.txt", "b\n");
    const head = signedCommit(d, gpg, "a.txt", "1\n");
    git(d, "checkout", "-q", "main");
    git(d, "merge", "-q", "--no-ff", "-m", "merge lm/x", "lm/x");
    const ts = git(d, "log", "--no-show-signature", "-1", "--format=%cI").trim();
    if (how === "message") git(d, "revert", "--no-edit", head);
    if (how === "merge") git(d, "revert", "--no-edit", "-m", "1", "HEAD");
    if (how === "inverse") commit(d, "a.txt", "0\n", "back to 0");
    if (how === "none") commit(d, "c.txt", "c\n");
    const line = { v: 2, ts, event: "merge", taskId: "lm/x", outcome: "merged", base, commit: head, target: "main", repo: "r", repoId: repoIdOf(d) };
    const asOf = new Date(Date.parse(ts) + 8 * 86_400_000).toISOString();
    assert.deepEqual(revertsOf([line], gitHistory([d]), asOf).map((r) => r.status), [want], how);
  }
});

test("repoState (sched REP-4 a–c): HEAD of the checkout (not main), refs moved by a branch move, {} for a plain directory", () => {
  const r = repo();
  const c1 = git(r, "rev-parse", "HEAD").trim();
  git(r, "checkout", "-q", "-b", "b");
  const c2 = commit(r, "a.txt", "2\n");
  const refsBefore = repoState(r).refs;
  assert.equal(repoState(r).head, git(r, "rev-parse", "HEAD").trim(), "pi-economics: head is not HEAD's commit");
  assert.equal(repoState(r).head, c2);
  assert.notEqual(repoState(r).head, git(r, "rev-parse", "main").trim(), "pi-economics: head taken from main");
  git(r, "update-ref", "refs/heads/main", c2);
  const after = repoState(r);
  assert.notEqual(after.refs, refsBefore, "pi-economics: moving main did not change refs");
  assert.equal(after.head, c2, "pi-economics: moving main changed head");
  assert.match(after.refs!, /^[0-9a-f]{64}$/);
  assert.notEqual(c1, c2);
  const plain = scratch();
  assert.deepEqual(repoState(plain), {}, "pi-economics: a plain directory has state");
});
