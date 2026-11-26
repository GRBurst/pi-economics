// The session of a `review` or `merge` line (PA2-9): the logged `sessionId` (R2, optional) or a labelled heuristic.
import { type Tree } from "./router-sessions.ts";

export type LinkKind = "logged" | "heuristic" | "ambiguous" | "none";
export type Link = { kind: LinkKind; session?: string };

const NONE: Link = { kind: "none" };
const nonEmpty = (v: unknown): v is string => typeof v === "string" && v !== "";

export function linksOf(allOutcomes: readonly any[], tree: Tree): { review(l: any): Link; merge(l: any): Link } {
  const tickets = allOutcomes.filter((e) => e?.event === "spawn" && typeof e.ticket === "string");
  const reviews = new Map<string, any>();
  for (const e of allOutcomes) if (e?.event === "review" && nonEmpty(e.taskId)) reviews.set(e.taskId, e);

  const logged = (l: any): Link | undefined => (nonEmpty(l?.sessionId) ? { kind: "logged", session: tree.root(l.sessionId) } : undefined);
  // The ticket spawns of the review's role and member that started inside [ts − durationMs, ts]: one session is the heuristic, several are ambiguous.
  const heuristic = (l: any): Link => {
    const end = Date.parse(l.ts);
    if (typeof l.durationMs !== "number" || !Number.isFinite(end)) return NONE;
    const sessions = new Set<string>();
    for (const e of tickets) {
      const at = Date.parse(e.ts);
      if (e.ticket !== l.role || at < end - l.durationMs || at > end) continue;
      if (typeof e.workerMember === "string" && typeof l.member === "string" && e.workerMember !== l.member) continue;
      if (nonEmpty(e.parentSessionId)) sessions.add(tree.root(e.parentSessionId));
    }
    return sessions.size === 1 ? { kind: "heuristic", session: [...sessions][0] } : sessions.size > 1 ? { kind: "ambiguous" } : NONE;
  };
  const review = (l: any): Link => logged(l) ?? heuristic(l);
  return {
    review,
    merge(l) {
      const own = logged(l), r = nonEmpty(l?.reviewId) ? reviews.get(l.reviewId) : undefined;
      if (own || !r) return own ?? NONE;
      const via = review(r);
      return via.session === undefined ? via : { kind: "heuristic", session: via.session };
    },
  };
}
