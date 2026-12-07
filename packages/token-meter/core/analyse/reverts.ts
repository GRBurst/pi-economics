// Revert status of the router's `merged` lines (PA2-3), over a port that the bin implements with git (PA2-5).
import { push } from "./logs.ts";
export type Commit = { sha: string; committed: string; body: string };
/** One checkout of a repository; every answer is undefined when git cannot give it. */
export interface Clone {
  /** `git log from..to`. */
  range(from: string, to: string): Commit[] | undefined;
  onBranch(sha: string, target: string): boolean | undefined;
  /** Patch id of the commit's diff, of its inverse when `inverse`; "" for an empty diff (no patch, it matches nothing). */
  patchId(sha: string, inverse: boolean): string | undefined;
  /** Patch id of the diff between two commits (inverse: the diff reversed). */
  rangeId(from: string, to: string, inverse: boolean): string | undefined;
}
/** Two clones of one repository share a repoId. */
export interface RepoHistory { has(repoId: string): boolean; clones(repoId: string): Clone[] }
/** `unknown`: git failed or timed out inside the chosen clone before a revert was found, so the merge is neither clean nor pending. */
export type RevertStatus = "reverted" | "clean" | "pending" | "no base" | "repository not configured" | "commits unknown" | "not on target" | "unknown";
export type RevertRow = { /** `<taskId>@<ts>` of the merged line. */ id: string; branch: string; repo: string; repoId: string; ts: string; status: RevertStatus };

export const WINDOW_MS = 7 * 86_400_000;
const REVERT_MSG = /This reverts commit ([0-9a-f]{7,40})/g;
// Log fields reach git's argv (P4).
const SHA = /^[0-9a-f]{7,40}$/, REF = /^(?!-)[A-Za-z0-9._/-]+$/;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const refOk = (r: string) => REF.test(r) && !r.includes("..");

function statusOf(m: any, history: RepoHistory | undefined, asOf: string | undefined): RevertStatus {
  const base = str(m.base), commit = str(m.commit), target = str(m.target), repoId = str(m.repoId), t = Date.parse(m.ts);
  if (!base || !commit || !target || !repoId || Number.isNaN(t)) return "no base"; // an unparsable ts has no window
  if (!history?.has(repoId)) return "repository not configured";
  if (!SHA.test(base) || !SHA.test(commit) || !refOk(target)) return "commits unknown";
  const known = history.clones(repoId).map((c) => ({ c, range: c.range(base, commit) })).filter((k) => k.range?.length);
  if (!known.length) return "commits unknown";
  const chosen = known.find((k) => k.c.onBranch(commit, target) === true);
  if (!chosen) return "not on target";
  const inRange = new Set(chosen.range!.map((c) => c.sha));
  // A message naming a commit of the range, or a diff that is the inverse of a commit's or of the whole range's (PA2-4).
  // A git failure (undefined) is remembered: without a revert found, the merge is then unknown, never clean.
  let failed = false;
  const id = (v: string | undefined): string | undefined => (v === undefined ? ((failed = true), undefined) : v || undefined);
  let undone: Set<string | undefined> | undefined; // asked of git only when a candidate has no message
  const inverses = () => (undone ??= new Set([id(chosen.c.rangeId(base, commit, true)), ...chosen.range!.map((c) => id(chosen.c.patchId(c.sha, true)))]));
  const reverts = (r: Commit): boolean => {
    for (const x of r.body.matchAll(REVERT_MSG)) if ([...inRange].some((s) => s.startsWith(x[1]))) return true;
    const own = id(chosen.c.patchId(r.sha, false));
    return own !== undefined && inverses().has(own);
  };
  const after = chosen.c.range(commit, `refs/heads/${target}`);
  if (after === undefined) return "unknown";
  // pa34 M6: the history is read as of the analysis instant: a commit dated after asOf is not seen (a past run, `--until`, is reproducible)
  const asOfMs = asOf === undefined ? NaN : Date.parse(asOf), until = Number.isNaN(asOfMs) ? t + WINDOW_MS : Math.min(t + WINDOW_MS, asOfMs);
  const candidates = after.filter((r) => { const at = Date.parse(r.committed); return at > t && at <= until; });
  if (candidates.some(reverts)) return "reverted";
  if (failed) return "unknown";
  return asOf !== undefined && Date.parse(asOf) >= t + WINDOW_MS ? "clean" : "pending";
}

// pa34 H2 (TREE-7 d): a node's merge (`node`, local-first only) targets its parent node's branch, which the router deletes once the parent has merged up
// (worktrees.removeAfterMerge): git cannot be asked about it. The merge is checked on the branch the chain of `merged` lines ends on.
const MAX_HOPS = 16;
type MergeIndex = Map<string, any[]>;
const isMerged = (l: any): boolean => l?.event === "merge" && l.outcome === "merged";
const byMerge = (a: any, b: any): number => Date.parse(a.ts) - Date.parse(b.ts) || (str(a.target) < str(b.target) ? -1 : str(a.target) > str(b.target) ? 1 : 0);
/** The `merged` lines by (repoId, branch), earliest first: the parent's own merge is found by its branch (`taskId`). */
function mergeIndex(merges: readonly any[]): MergeIndex {
  const by: MergeIndex = new Map();
  for (const l of merges) if (isMerged(l) && str(l.repoId) !== "" && str(l.taskId) !== "") push(by, `${str(l.repoId)}\0${str(l.taskId)}`, l);
  for (const ls of by.values()) ls.sort(byMerge);
  return by;
}
function walk(by: MergeIndex, m: any): string {
  const taken = new Set<any>([m]);
  let cur = m;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    if (str(cur.node) === "") break; // m5: only a local-first node merge (its `node`) merges into a parent node's branch
    const t = Date.parse(cur.ts), s = str(cur.sessionId);
    const next = (by.get(`${str(cur.repoId)}\0${str(cur.target)}`) ?? []).find((p) => !taken.has(p) && Date.parse(p.ts) >= t && (s === "" || str(p.sessionId) === "" || str(p.sessionId) === s));
    if (!next) break;
    taken.add(next);
    cur = next;
  }
  return str(cur.target);
}
/** The branch a `merged` line finally lands on (spec §2 *final target*): the target, then the target of the parent's own `merged` line (same repoId, same
 *  session when both name one, not before the current line), and so on; at most 16 hops, a line taken once. The main branch has no `merged` line of its own. */
export const finalTarget = (m: any, merges: readonly any[]): string => walk(mergeIndex(merges), m);

/** One row per `merged` line. `asOf` absent: every open window is pending. `chain`: the lines the final target is looked up in (default `outcomes`: a caller
 *  that passes a period's lines passes the whole log here, the parent's merge may be outside the period); git is asked about the final target. */
export function revertsOf(outcomes: readonly any[], history: RepoHistory | undefined, asOf: string | undefined, chain: readonly any[] = outcomes): RevertRow[] {
  const by = mergeIndex(chain);
  return outcomes.filter(isMerged).map((l) => ({
    id: `${str(l.taskId)}@${l.ts}`, branch: str(l.taskId), repo: str(l.repo), repoId: str(l.repoId), ts: l.ts, status: statusOf({ ...l, target: walk(by, l) }, history, asOf),
  }));
}
