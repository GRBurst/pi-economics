// Overlap of the router's factors with pi-economics' assignment designs (PA1-11, R24): the sessions that are in both.
import { designOf } from "./designs.ts";
import { type Snapshots } from "./router-sessions.ts";

export type OverlapRow = { /** `<factor>=<level>`. */ arm: string; design: string; designArm: string; sessions: number };

/** Per (factor=level of a snapshot not in X_arms, assignment design, assignment arm): the distinct sessions that have both; sorted by arm, design, designArm. The caller passes the period's sessions. */
export function overlap(snaps: Snapshots, assignments: readonly any[]): OverlapRow[] {
  const pairs = new Map<string, Set<string>>(); // session → "design\0arm"
  for (const r of assignments) {
    if (typeof r?.sessionId !== "string" || typeof r.arm !== "string" || r.eligible === false) continue;
    pairs.set(r.sessionId, (pairs.get(r.sessionId) ?? new Set()).add(`${designOf(r.arm, r)}\0${r.arm}`));
  }
  const rows = new Map<string, OverlapRow>();
  for (const s of snaps.sessions) {
    for (const [f, level] of Object.entries(s.arms)) {
      for (const p of pairs.get(s.id) ?? []) {
        const [design, designArm] = p.split("\0"), k = `${f}=${level}\0${design}\0${designArm}`;
        (rows.get(k) ?? rows.set(k, { arm: `${f}=${level}`, design, designArm, sessions: 0 }).get(k)!).sessions++;
      }
    }
  }
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [...rows.values()].sort((a, b) => cmp(a.arm, b.arm) || cmp(a.design, b.design) || cmp(a.designArm, b.designArm));
}
