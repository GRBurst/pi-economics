// The git port of the revert analysis (PA2-5): read-only git commands, run with a scrubbed environment.
import { realpathSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { type Clone, type Commit, type RepoHistory } from "../core/analyse/reverts.ts";
import { push } from "../core/analyse/logs.ts";

export type Git = (cwd: string, args: string[], input?: string) => { status: number | null; stdout: string };

// `git -C <dir>` obeys GIT_* variables (P7): they redirect the repository (GIT_DIR, GIT_COMMON_DIR), inject config (GIT_CONFIG_PARAMETERS,
// GIT_CONFIG_COUNT) or alter history (GIT_REPLACE_REF_BASE). Every one is dropped. A partial clone would fetch missing blobs (network, a
// credential prompt): no lazy fetch, no prompt.
export const gitEnv = (env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv => {
  const e: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (!k.startsWith("GIT_")) e[k] = v;
  return { ...e, GIT_CONFIG_NOSYSTEM: "1", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" };
};

// A user's or repository's config must not change what a command prints: gpg lines before each commit (log.showSignature), a pager.
export const gitArgv = (cwd: string, args: string[]): string[] => ["-c", "log.showSignature=false", "-c", "core.pager=cat", "-C", cwd, ...args];
export const git: Git = (cwd, args, input) => {
  const r = spawnSync("git", gitArgv(cwd, args), { encoding: "utf8", input, env: gitEnv(), timeout: 10_000, maxBuffer: 64 << 20, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"] });
  return { status: r.error ? null : r.status, stdout: r.stdout ?? "" };
};

/** The router's repoId (first of the sorted root commits, 12 hex), only for a repository root: a subdirectory or a plain directory inside a repository has none. */
export function repoIdOf(path: string, run: Git = git): string | undefined {
  try {
    const top = run(path, ["rev-parse", "--show-toplevel"]);
    if (top.status !== 0 || realpathSync(top.stdout.trim()) !== realpathSync(path)) return undefined;
    const roots = run(path, ["rev-list", "--max-parents=0", "HEAD"]);
    if (roots.status !== 0) return undefined;
    return roots.stdout.split("\n").filter(Boolean).sort()[0]?.slice(0, 12);
  } catch {
    return undefined;
  }
}

const FULL_SHA = /^[0-9a-f]{40}$/;
const DIFF = ["diff-tree", "-p", "--no-ext-diff", "--no-textconv"];
// undefined: git failed; "": the diff is empty (no patch).
const patchIdOf = (run: Git, path: string, diff: string[]): string | undefined => {
  const d = run(path, diff);
  if (d.status !== 0) return undefined;
  if (!d.stdout) return "";
  const p = run(path, ["patch-id", "--stable"], d.stdout);
  return p.status === 0 ? p.stdout.split(/\s/)[0] || undefined : undefined;
};

function cloneOf(path: string, run: Git): Clone {
  const cache = new Map<string, string | undefined>();
  const cached = (key: string, f: () => string | undefined) => (cache.has(key) ? cache.get(key) : (cache.set(key, f()), cache.get(key)));
  return {
    range(from, to) {
      const r = run(path, ["log", "--no-show-signature", "--format=%H%x1f%cI%x1f%B%x1e", `${from}..${to}`, "--"]);
      if (r.status !== 0) return undefined;
      const commits = r.stdout.split("\x1e").map((rec) => rec.replace(/^\n/, "")).filter(Boolean).map((rec): Commit => {
        const [sha, committed, body] = rec.split("\x1f");
        return { sha, committed, body: body ?? "" };
      });
      // Anything else in the output (a gpg line, a hook's text) would make a corrupt sha: the range is then not known.
      return commits.every((c) => FULL_SHA.test(c.sha)) ? commits : undefined;
    },
    onBranch(sha, target) {
      const s = run(path, ["merge-base", "--is-ancestor", sha, `refs/heads/${target}`]).status;
      return s === 0 ? true : s === 1 ? false : undefined;
    },
    // The inverse swaps the two sides; `-R` would also swap the a/ b/ prefixes, which the patch id sees.
    patchId: (sha, inverse) => cached(`${sha}\0${inverse}`, () => patchIdOf(run, path, inverse ? [...DIFF, sha, `${sha}^`] : [...DIFF, `${sha}^`, sha])),
    rangeId: (from, to, inverse) => cached(`${from}\0${to}\0${inverse}`, () => patchIdOf(run, path, inverse ? [...DIFF, to, from] : [...DIFF, from, to])),
  };
}

/** The configured paths grouped by repoId; `missing` holds the indices of the paths without one. */
export function gitHistory(paths: readonly string[], run: Git = git): RepoHistory & { missing: number[] } {
  const byId = new Map<string, Clone[]>(), missing: number[] = [];
  paths.forEach((p, i) => {
    const id = repoIdOf(p, run);
    if (id === undefined) missing.push(i);
    else push(byId, id, cloneOf(p, run));
  });
  return { has: (id) => byId.has(id), clones: (id) => byId.get(id) ?? [], missing };
}

/** sched REP-4: the repository's identity for the manifest: repoId, HEAD (the commit HEAD names, whatever branch) and a digest of the local
 * branches (`refs`, moves when a branch moves). {} unless `path` is a repository root (repoIdOf). */
export function repoState(path: string, run: Git = git): { repoId?: string; head?: string; refs?: string } {
  const repoId = repoIdOf(path, run);
  if (repoId === undefined) return {};
  const out: { repoId?: string; head?: string; refs?: string } = { repoId };
  const h = run(path, ["rev-parse", "--verify", "HEAD"]).stdout.trim();
  if (FULL_SHA.test(h)) out.head = h;
  const f = run(path, ["for-each-ref", "--format=%(objectname) %(refname)", "refs/heads"]);
  if (f.status === 0) out.refs = createHash("sha256").update(f.stdout).digest("hex");
  return out;
}
