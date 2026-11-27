// A review-unit factor's unit (router 0.4.0, E3; the LF14 review H1/M2): one review of one node at one commit in one session, whose
// attempts and retries are several `review` lines. The router draws E3 per unit; until it names the unit on the line, the key is
// built here, in this one function, from the fields a review line has. Pure.

const id = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

/** (sessionId, node, commit): the node is `node` when the line has it, else the branch; a line without a commit is a unit of its
 *  own (its review id). */
export function reviewUnitKey(l: any): string {
  const commit = id(l?.commit);
  if (!commit) return `review\0${String(l?.taskId)}`;
  return `unit\0${id(l.sessionId) ?? ""}\0${id(l.node) ?? id(l.branch) ?? ""}\0${commit}`;
}

/** E3 decides the reviewer only for a change of class standard whose diff is of actual tier standard (LF14): its other reviews
 *  carry the arm but are no E3 unit. */
export const e3Decides = (l: any): boolean => l?.class === "standard" && l?.actualTier === "standard";
