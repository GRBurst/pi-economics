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
  /** The routerVersion of every session's first line, X_arms included ("–" without one); absent = take it from `sessions`. */
  versions?: Record<string, string>;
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
  const sessions: Snapshot[] = [], e0Contradict: string[] = [], versions: Record<string, string> = {};
  for (const [id, l] of first) {
    versions[id] = typeof l.routerVersion === "string" && l.routerVersion ? l.routerVersion : "–";
    if (armsDisagree.includes(id)) continue;
    const p = parseArms(l.arms);
    malformed += p.malformed;
    const localMembers = typeof l.localMembers === "string" ? l.localMembers : undefined;
    sessions.push({ id, ts: l.ts, profile: typeof l.profile === "string" && l.profile ? l.profile : "(none)", version: versions[id],
      localMembers, share: shareOf(l.cloudOnlyShare), arms: p.arms });
    const e0 = p.arms.E0;
    if (!disagree.includes(id) && ((e0 === "cloud-only" && localMembers !== "off") || (e0 === "as-used" && localMembers !== "on"))) e0Contradict.push(id);
  }
  return { sessions, armsDisagree, lmDisagree: disagree, e0Contradict: e0Contradict.sort(), malformed, versions };
}

/** A session whose routing profile switched after its `session` line (a `profile` line, router 0.4.0): the profiles it ran in, in order. */
export type Switched = { session: string; profiles: string[] };

/** The sessions of `ids` with `profile` lines in `outcomes` (the whole log), by id: a line's `from`, then every `to` in ts order. A snapshot keeps its session line's profile and arms. */
export function switchedOf(outcomes: readonly any[], ids: ReadonlySet<string>): Switched[] {
  const by = new Map<string, any[]>();
  for (const e of outcomes) if (e?.event === "profile" && typeof e.taskId === "string" && ids.has(e.taskId) && typeof e.from === "string" && typeof e.to === "string") by.set(e.taskId, [...(by.get(e.taskId) ?? []), e]);
  return [...by].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([session, ls]) => {
    const sorted = [...ls].sort((x, y) => Date.parse(x.ts) - Date.parse(y.ts));
    return { session, profiles: [sorted[0].from, ...sorted.map((l) => l.to)] };
  });
}

export type Tree = {
  /** The main session at the top of x's parent chain; x itself when the chain cycles or is deeper than 64. */
  root(x: string): string;
  /** x and its ancestors, up to the root (cut where the chain cycles or exceeds the depth). */
  chain(x: string): string[];
  /** The child sessions of spawns with `forced === true` (a ticket spawn included). */
  forced: Set<string>;
  /** Some session of chain(x) is a forced child: x is in a forced subtree. */
  inForced(x: string): boolean;
};

const MAX_DEPTH = 64; // a fourth private walker beside tasks.ts, guards.ts and contract.ts (PA plan P10)

/** Parent links from the whole meter (`parentSessionId`) and the spawn lines (child → parent). */
export function treeOf(allMeter: readonly any[], allOutcomes: readonly any[]): Tree {
  const parent = new Map<string, string>();
  const str = (v: unknown): v is string => typeof v === "string" && v !== "";
  for (const e of allOutcomes) if (e?.event === "spawn" && str(e.sessionId) && str(e.parentSessionId)) parent.set(e.sessionId, e.parentSessionId);
  for (const l of allMeter) if (str(l?.sessionId) && str(l.parentSessionId)) parent.set(l.sessionId, l.parentSessionId);
  const forced = new Set<string>(allOutcomes.filter((e) => e?.event === "spawn" && e.forced === true && str(e.sessionId)).map((e) => e.sessionId));
  const chain = (x: string): string[] => {
    const out = [x];
    for (let s = parent.get(x); s !== undefined && out.length <= MAX_DEPTH && !out.includes(s); s = parent.get(s)) out.push(s);
    return out;
  };
  const root = (x: string): string => {
    const c = chain(x), top = c[c.length - 1];
    return parent.has(top) ? x : top; // the chain ended at a session with a parent only through a cycle or the depth cut
  };
  return { root, chain, forced, inForced: (x) => chain(x).some((s) => forced.has(s)) };
}

/** Dotted versions in numeric order (0.9.0 before 0.10.0); "–" (no version) first. */
export function versionCmp(a: string, b: string): number {
  const parts = (v: string) => v.split(".").map((x) => (/^\d+$/.test(x) ? Number(x) : -1));
  const pa = parts(a), pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? -1) !== (pb[i] ?? -1)) return (pa[i] ?? -1) - (pb[i] ?? -1);
  return 0;
}
