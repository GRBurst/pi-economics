// Revert status of the router's `merged` lines (PA2-3), over a port that the bin implements with git (PA2-5).
export type Commit = { sha: string; committed: string; body: string };
/** One checkout of a repository; every answer is undefined when git cannot give it. */
export interface Clone {
  /** `git log from..to`. */
  range(from: string, to: string): Commit[] | undefined;
  onBranch(sha: string, target: string): boolean | undefined;
  /** Patch id of the commit's diff, of its inverse when `inverse`. */
  patchId(sha: string, inverse: boolean): string | undefined;
  /** Patch id of the diff between two commits (inverse: the diff reversed). */
  rangeId(from: string, to: string, inverse: boolean): string | undefined;
}
/** Two clones of one repository share a repoId. */
export interface RepoHistory { has(repoId: string): boolean; clones(repoId: string): Clone[] }
export type RevertStatus = "reverted" | "clean" | "pending" | "no base" | "repository not configured" | "commits unknown" | "not on target";
export type RevertRow = { /** `<taskId>@<ts>` of the merged line. */ id: string; branch: string; repo: string; repoId: string; ts: string; status: RevertStatus };

export const WINDOW_MS = 7 * 86_400_000;
const REVERT_MSG = /This reverts commit ([0-9a-f]{7,40})/g;
// Log fields reach git's argv (P4).
const SHA = /^[0-9a-f]{7,40}$/, REF = /^(?!-)[A-Za-z0-9._/-]+$/;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const refOk = (r: string) => REF.test(r) && !r.includes("..");

function statusOf(m: any, history: RepoHistory | undefined, asOf: string | undefined): RevertStatus {
  const base = str(m.base), commit = str(m.commit), target = str(m.target), repoId = str(m.repoId), t = Date.parse(m.ts);
  if (!base || !commit || !target || !repoId) return "no base";
  if (!history?.has(repoId)) return "repository not configured";
  if (!SHA.test(base) || !SHA.test(commit) || !refOk(target)) return "commits unknown";
  const known = history.clones(repoId).map((c) => ({ c, range: c.range(base, commit) })).filter((k) => k.range?.length);
  if (!known.length) return "commits unknown";
  const chosen = known.find((k) => k.c.onBranch(commit, target) === true);
  if (!chosen) return "not on target";
  const inRange = new Set(chosen.range!.map((c) => c.sha));
  const reverts = (r: Commit): boolean => {
    for (const x of r.body.matchAll(REVERT_MSG)) if ([...inRange].some((s) => s.startsWith(x[1]))) return true;
    return false;
  };
  const candidates = (chosen.c.range(commit, `refs/heads/${target}`) ?? []).filter((r) => { const at = Date.parse(r.committed); return at > t && at <= t + WINDOW_MS; });
  if (candidates.some(reverts)) return "reverted";
  return asOf !== undefined && Date.parse(asOf) >= t + WINDOW_MS ? "clean" : "pending";
}

/** One row per `merged` line. `asOf` absent: every open window is pending. */
export function revertsOf(outcomes: readonly any[], history: RepoHistory | undefined, asOf: string | undefined): RevertRow[] {
  return outcomes.filter((l) => l?.event === "merge" && l.outcome === "merged").map((l) => ({
    id: `${str(l.taskId)}@${l.ts}`, branch: str(l.taskId), repo: str(l.repo), repoId: str(l.repoId), ts: l.ts, status: statusOf(l, history, asOf),
  }));
}
