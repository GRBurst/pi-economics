// A review-unit factor's unit (router 0.4.0, E3; the LF14 review H1/M2, router 22ffb72): one review of one branch at one commit in one
// session, whose attempts and retries are several `review` lines. The router draws E3 per unit and names no unit field: the key is
// the line's (sessionId, branch, commit), built here, in this one function. Pure.

const id = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

/** (sessionId, branch, commit); a line without a commit is a unit of its own (its review id). */
export function reviewUnitKey(l: any): string {
  const commit = id(l?.commit);
  if (!commit) return `review\0${String(l?.taskId)}`;
  return `unit\0${id(l.sessionId) ?? ""}\0${id(l.branch) ?? ""}\0${commit}`;
}

/** The unit a `merge` line names by its commit: the merge's session, its branch (`taskId`) and commit, as a review line's key; none without a commit. */
export const mergeUnitKey = (m: any): string | undefined => (id(m?.commit) ? reviewUnitKey({ sessionId: m.sessionId, branch: m.taskId, commit: m.commit }) : undefined);

/** The review roles whose reviewer E3's draw picks (router 0.5.0, core/local/merge.ts: a node's merge review, its integration review; PE-3 D19):
 *  a fit or plan review may carry the session's arms but its reviewer is not the draw's. */
export const E3_ROLES: readonly string[] = ["merge", "integration"];

/** E3 decides the reviewer only for a gate review (`E3_ROLES`) of a change of class standard whose diff is of actual tier standard
 *  (LF14): its other reviews carry the arm but are no E3 unit. */
export const e3Decides = (l: any): boolean => E3_ROLES.includes(l?.role) && l?.class === "standard" && l?.actualTier === "standard";

/** The review-unit factors that Router quality counts by unit, each with the filter on the review lines it decides (the other lines carry the arm
 *  but are no unit): the one place that says which. E17 (router 0.8.0) is not among them: its unit is the review (session, branch, commit) with its shadow and merge, analysed in `## E17 harm rule` (core/analyse/e17-harm.ts), not by Router quality's per-line By arm table. */
export const REVIEW_UNIT_FACTORS: Readonly<Record<string, (l: any) => boolean>> = { E3: e3Decides };
