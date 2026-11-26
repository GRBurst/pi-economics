// The router's `session` lines as the snapshot of a main session, and the exclusions of the router sections (PA1-1; spec §2).
// Pure: callers pass ALL outcomes, so a session whose first line precedes the period keeps its snapshot (PA spec P8).
import { sessionsOf } from "../sessions.ts";

export type Snapshot = { id: string; ts: string; profile: string; version: string; localMembers?: string; share?: number; arms: Record<string, string> };
export type Snapshots = {
  /** Every session's first line, but the sessions whose lines disagree on arms (X_arms). */
  sessions: Snapshot[];
  armsDisagree: string[];
  /** X_lm: the lines disagree on localMembers. */
  lmDisagree: string[];
  /** X_e0: the snapshot's E0 arm contradicts its localMembers (and X_lm does not list it). */
  e0Contradict: string[];
  /** Arms entries without `=` or with an empty side, over the kept snapshots. */
  malformed: number;
};

/** `"F=level"` entries split at the first `=`; an entry without `=` or with an empty side is malformed (counted, skipped). */
export function parseArms(v: unknown): { arms: Record<string, string>; malformed: number } {
  const arms: Record<string, string> = {};
  let malformed = 0;
  for (const e of Array.isArray(v) ? v : []) {
    const i = typeof e === "string" ? e.indexOf("=") : -1;
    if (i <= 0 || i === e.length - 1) { malformed++; continue; }
    arms[e.slice(0, i)] = e.slice(i + 1);
  }
  return { arms, malformed };
}

const shareOf = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1 ? v : undefined);
const armsKey = (l: any): string => (Array.isArray(l.arms) ? l.arms.join(",") : "");

export function snapshots(allOutcomes: readonly any[]): Snapshots {
  const lines = allOutcomes.filter((e) => e?.event === "session" && typeof e.taskId === "string" && e.taskId !== "" && typeof e.ts === "string");
  const keys = new Map<string, Set<string>>();
  for (const e of lines) keys.set(e.taskId, (keys.get(e.taskId) ?? new Set()).add(armsKey(e)));
  const { first, disagree } = sessionsOf(lines);
  const armsDisagree = [...keys].filter(([, k]) => k.size > 1).map(([id]) => id).sort();
  let malformed = 0;
  const sessions: Snapshot[] = [], e0Contradict: string[] = [];
  for (const [id, l] of first) {
    if (armsDisagree.includes(id)) continue;
    const p = parseArms(l.arms);
    malformed += p.malformed;
    const localMembers = typeof l.localMembers === "string" ? l.localMembers : undefined;
    sessions.push({ id, ts: l.ts, profile: typeof l.profile === "string" && l.profile ? l.profile : "(none)", version: typeof l.routerVersion === "string" && l.routerVersion ? l.routerVersion : "–",
      localMembers, share: shareOf(l.cloudOnlyShare), arms: p.arms });
    const e0 = p.arms.E0;
    if (!disagree.includes(id) && ((e0 === "cloud-only" && localMembers !== "off") || (e0 === "as-used" && localMembers !== "on"))) e0Contradict.push(id);
  }
  return { sessions, armsDisagree, lmDisagree: disagree, e0Contradict: e0Contradict.sort(), malformed };
}
