// The git port of the revert analysis (PA2-5): read-only git commands, run with a scrubbed environment.
import { realpathSync } from "node:fs";
import { spawnSync } from "node:child_process";

export type Git = (cwd: string, args: string[], input?: string) => { status: number | null; stdout: string };

// `git -C <dir>` finds an enclosing repository and obeys these variables (P7).
const SCRUB = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES"];
export const gitEnv = (env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv => {
  const e = { ...env, GIT_CONFIG_NOSYSTEM: "1" };
  for (const k of SCRUB) delete e[k];
  return e;
};

export const git: Git = (cwd, args, input) => {
  const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", input, env: gitEnv(), timeout: 10_000, maxBuffer: 64 << 20, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"] });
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
