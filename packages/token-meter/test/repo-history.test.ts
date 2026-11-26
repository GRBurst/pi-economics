// PA2-5: the git port over real repositories made in the test (a recording Git fake shows what runs).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { gitEnv, repoIdOf } from "../bin/repo-history.ts";
import { cleanup, commit, git, repo, scratch } from "./git-kit.ts";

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

test("gitEnv: the variables that redirect git are removed; the system configuration is off", () => {
  const e = gitEnv({ PATH: "p", GIT_DIR: "x", GIT_WORK_TREE: "x", GIT_INDEX_FILE: "x", GIT_OBJECT_DIRECTORY: "x", GIT_ALTERNATE_OBJECT_DIRECTORIES: "x" });
  assert.deepEqual(Object.keys(e).sort(), ["GIT_CONFIG_NOSYSTEM", "PATH"]);
  assert.equal(e.GIT_CONFIG_NOSYSTEM, "1");
});
