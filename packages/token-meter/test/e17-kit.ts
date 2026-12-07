// pa34 PA-4 fixtures: E17 review units as the router writes them (core/local/merge.ts, spot.ts, overseer.ts at v0.8.0; test/lf-spotcheck.test.ts):
// a gate review's attempts (one `review` line each: own id, `branch`, `commit`, `sessionId`, `binding` of its stratum, the unit's arms), the merge
// line (`taskId` = the branch, `reviewId` = the approving attempt), and the shadow (`role: spot`, `sample: shadow`, `of`, the gate's branch/commit/session
// and class/tier/actualTier, `binding: false`). Pure data builders; nothing here reads the code under test.
import { type Clone, type RepoHistory } from "../core/analyse/reverts.ts";
import { iso, MIN, T0 } from "./world.ts";

export const DAY = 86_400_000;
export type Arm = "cloud" | "qwen";
export type Stratum = "small" | "inert-like";
const REVIEWER: Record<Stratum, Record<Arm, string>> = { small: { cloud: "sonnet", qwen: "qwen" }, "inert-like": { cloud: "haiku", qwen: "qwen" } };

let n = 0;
/** A review id as the router mints them: `rv-` and 4 hex digits (distinct within a run of the kit). */
export const rvId = (): string => `rv-${(0x1000 + n++).toString(16)}`;
/** A 40-digit commit id for `k` (its first 7 digits tell units apart). */
export const sha = (k: number): string => k.toString(16).padStart(8, "0").repeat(5);

export type Line = Record<string, unknown>;
/** The common fields of a unit's lines. */
export type Ctx = { sessionId: string; branch: string; commit: string; stratum: Stratum; arm: Arm; arms?: string[] };
const armsOf = (c: Ctx): string[] => c.arms ?? [`E17=${c.arm}`, "E8=on"].sort();
const gateFields = (c: Ctx) => ({ class: "standard", classBy: [], tier: "small", actualTier: "small", binding: c.stratum === "small", sessionId: c.sessionId, branch: c.branch, commit: c.commit, arms: armsOf(c) });

/** One attempt of a gate review. */
export const attempt = (c: Ctx, at: number, o: Line = {}): Line => ({ v: 2, ts: iso(at), event: "review", taskId: rvId(), role: "merge", member: "opus", model: "m", outcome: "approve",
  attempt: 1, durationMs: 1000, reviewer: REVIEWER[c.stratum][c.arm], ...gateFields(c), ...o });
/** The shadow of the gate review `of` (the approving attempt's id; of a failed advisory review its last attempt's). */
export const shadow = (c: Ctx, at: number, of: string, o: Line = {}): Line => ({ v: 2, ts: iso(at), event: "review", taskId: rvId(), role: "spot", sample: "shadow", of, member: "opus",
  model: "m", outcome: "approve", attempt: 1, durationMs: 1000, reviewer: "opus", ...gateFields(c), binding: false, ...o });
/** The `merged` line of a branch merged into `target` (`reviewId`: the approving attempt; absent for a failed advisory review). */
export const merged = (c: Ctx, at: number, reviewId: string | undefined, o: Line = {}): Line => ({ v: 2, ts: iso(at), event: "merge", taskId: c.branch, outcome: "merged", ...(reviewId && { reviewId }),
  commit: c.commit, base: sha(1), target: "main", repo: "r", repoId: "rid", class: "standard", tier: "small", actualTier: "small", sessionId: c.sessionId, ...o });

export type UnitSpec = { i: number; arm: Arm; stratum: Stratum; /** ms since T0 of the gate review. */ at: number; session?: string;
  /** The shadow's verdict; "none" = no shadow line at all. */ shadow?: "approve" | "revise" | "error" | "none"; /** The gate review's verdict (default approve). */ gate?: "approve" | "revise"; merge?: boolean };
/** A unit through its life: gate review (1 min after `at` the merge, 2 min the shadow), router-shaped. */
export function unitLines(u: UnitSpec): Line[] {
  const c: Ctx = { sessionId: u.session ?? `s-${u.i % 7}`, branch: `lm/b${u.i}`, commit: sha(100 + u.i), stratum: u.stratum, arm: u.arm };
  const g = attempt(c, T0 + u.at, { outcome: u.gate ?? "approve" });
  const out: Line[] = [g];
  if (u.merge !== false) out.push(merged(c, T0 + u.at + MIN, g.taskId as string));
  if ((u.shadow ?? "approve") !== "none") out.push(shadow(c, T0 + u.at + 2 * MIN, g.taskId as string, { outcome: u.shadow ?? "approve" }));
  return out;
}

export type Kit = { stratum: Stratum; arm: Arm; /** Units. */ n: number; /** The first `escapes` units are escapes (shadow revise), or those `j` for which the function says so. */ escapes: number | ((j: number) => boolean); /** First unit's offset from T0 and the step between units, in ms. */ from?: number; step?: number; base?: number };
/** `n` shadowed, merged units of one arm and stratum, the first `escapes` of them escapes; unit numbers from `base`. */
export const e17Lines = (k: Kit): Line[] => Array.from({ length: k.n }, (_, j) => unitLines({ i: (k.base ?? 0) + j, arm: k.arm, stratum: k.stratum, at: (k.from ?? 0) + j * (k.step ?? 10 * MIN), shadow: (typeof k.escapes === "number" ? j < k.escapes : k.escapes(j)) ? "revise" : "approve" })).flat();

/** A clone of repository `rid` (as reverts.test.ts fakes one): the range of every merge is its commit, the commits after it are the reverts `rv` (commit → instant, ms), only `main` is a branch. */
export const repos = (rv: Record<string, number> = {}): RepoHistory => {
  const clone: Clone = {
    range: (from, to) => (from === sha(1) ? [{ sha: to, committed: iso(T0), body: "" }] : to === "refs/heads/main" ? (rv[from] === undefined ? [] : [{ sha: "d" + from.slice(1), committed: iso(rv[from]), body: `Revert\n\nThis reverts commit ${from}.\n` }]) : undefined),
    onBranch: (_s, target) => (target === "main" ? true : undefined),
    patchId: (s, inv) => `own:${s}${inv}`,
    rangeId: (a, b, inv) => `own:${a}..${b}${inv}`,
  };
  return { has: (id) => id === "rid", clones: (id) => (id === "rid" ? [clone] : []) };
};
