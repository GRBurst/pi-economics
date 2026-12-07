// The `## Router arms` data (PA1-10): sessions of task-router ≥ 0.3.0 as units, E0, the factor tables, E1, the overlap with the designs.
// Snapshots and the parent-link tree come from the whole log (a session's arms are on its first line, wherever that is), costs and tasks from
// the period, E1 from the whole meter plus the period (a request's predecessor may be before it). Pure.
import { inPeriod, isRequestLine, type Logs, type Period } from "./logs.ts";
import { e0, type E0Section } from "./e0.ts";
import { e1, e1Requests, type E1Section } from "./e1.ts";
import { overlap, type OverlapRow } from "./overlap.ts";
import { factorsSection, type FactorsSection } from "./router-arms.ts";
import { parseArms, snapshots, switchedOf, treeOf, type Snapshots, type Switched, type Tree } from "./router-sessions.ts";
import { sessionUnits } from "./router-units.ts";
import { revertsOf } from "./reverts.ts";
import { linksOf } from "./router-links.ts";
import { routerQuality, type RouterQuality } from "./router-quality.ts";
import { availability, e0bSection, e0v2Units, type E0bSection } from "./e0v2.ts";
import { routerWaits, type RouterWaits } from "./router-waits.ts";
import { e17Harm, type E17Harm } from "./e17-harm.ts";

export type RouterArms = {
  /** Sessions the tables leave out or hold apart: lines that disagree on arms, forced spawns (and their subtrees' cost), `arms` entries skipped as malformed (on the session snapshots, on the period's spawn lines). */
  leftOut: { armsDisagree: number; forced: number; forcedCost: number; malformedArms: number; malformedSpawnArms: number };
  e0: E0Section; factors: FactorsSection; e1: E1Section; overlap: OverlapRow[];
  /** E0 v2 per task chain (PA1-13 to PA1-19): the units whose first E0b line is in the period (the chain read whole), reverts from `all.repos` as of `all.asOf`. */
  e0v2: E0bSection;
  /** Sessions of the tables whose routing profile switched (`profile` lines): data quality only, they stay in the stratum and arms of their session line. */
  switched: Switched[];
};

/** What both router sections read from the whole log: the snapshots and the parent-link tree (a walk of the whole meter; built once by analyse). */
export type RouterBase = { snaps: Snapshots; tree: Tree };
export const routerBase = (all: Logs): RouterBase => ({ snaps: snapshots(all.outcomes), tree: treeOf(all.meter, all.outcomes) });

export function routerArms(all: Logs, period: Period = {}, base: RouterBase = routerBase(all)): RouterArms {
  const logs = inPeriod(all, period), plans = all.plans ?? {}, rates = all.currencyRates ?? {}, cut = cutOf(all, period);
  const { snaps, tree } = base;
  const meter = logs.meter.filter(isRequestLine);
  const units = sessionUnits({ meter, outcomes: logs.outcomes, snaps, tree, plans, rates });
  // A forced spawn is left out of a table only when its session is in one: it lists a factor (its snapshot or a task's spawn line).
  const listing = units.filter((u) => Object.keys(u.snap.arms).length > 0 || u.tasks.some((t) => Object.keys(t.arms).length > 0));
  const active = new Set<string>([...logs.outcomes.filter((e) => e?.event === "session" && typeof e.taskId === "string").map((e) => e.taskId), ...meter.filter((l) => typeof l?.sessionId === "string").map((l) => tree.root(l.sessionId))]);
  return {
    leftOut: { armsDisagree: snaps.armsDisagree.filter((id) => active.has(id)).length, forced: listing.reduce((s, u) => s + u.forced, 0), forcedCost: listing.reduce((s, u) => s + u.forcedCost, 0), malformedArms: snaps.malformed,
      malformedSpawnArms: logs.outcomes.reduce((s, e) => s + (e?.event === "spawn" ? parseArms(e.arms).malformed : 0), 0) },
    switched: switchedOf(all.outcomes, new Set(units.map((u) => u.snap.id))),
    e0: e0(units, snaps),
    e0v2: e0bSection(e0v2Units({ meter, outcomes: all.outcomes, period, snaps, tree, plans, rates, reverts: revertsOf(logs.outcomes, all.repos, cut.asOf, cut.outcomes) }),
      availability(logs.outcomes), { B: 2000, seed: "E0b" }),
    factors: factorsSection(units, logs.outcomes),
    e1: e1(e1Requests(all.meter.filter(isRequestLine), period, plans, tree, snaps, all.e1SplitAt), all.e1SplitAt),
    overlap: overlap({ ...snaps, sessions: units.map((u) => u.snap) }, all.assignments), // the period's sessions, like every other table
  };
}

/**
 * The `## Router quality` data (PA2-8): the period's review and merge lines, a branch with a line in the period whole; snapshots, parent links
 * and ticket spawns from the whole log, reverts from `all.repos` as of `all.asOf`.
 */
export function routerQualitySection(all: Logs, period: Period = {}, base: RouterBase = routerBase(all)): RouterQuality {
  const logs = inPeriod(all, period), { snaps } = base, links = linksOf(all.outcomes, base.tree), cut = cutOf(all, period);
  return routerQuality(logs.outcomes, revertsOf(logs.outcomes, all.repos, cut.asOf, cut.outcomes), snaps, links, all.outcomes); // pa34 H2: the parent's merge may be outside the period
}

/**
 * The `## Router waits` data (pa34 PA3-4): the period's lqueue, mqueue and quota lines against the period's UNFILTERED meter (`isRequestLine` would drop
 * the quota-wait lines, L2); snapshots and the tree from the whole log.
 */
export function routerWaitsSection(all: Logs, period: Period = {}, base: RouterBase = routerBase(all)): RouterWaits {
  const logs = inPeriod(all, period);
  return routerWaits({ meter: logs.meter, outcomes: logs.outcomes, tree: base.tree, snaps: base.snaps, all: all.outcomes });
}

/** pa34 D8 (spec §2 asOf*): the analysis instant, capped at the end of `until`'s day: a run `--until` reads the log and the git history as they were then. */
export const asOfStar = (asOf: string | undefined, p: Period): string | undefined => {
  if (p.until === undefined || asOf === undefined) return asOf;
  const cap = `${p.until}T23:59:59.999Z`;
  return Date.parse(cap) < Date.parse(asOf) ? cap : asOf;
};

/** pa34 M6, review m1: what a `--until` run may see, for the reverts of Router quality, E0b and E17: the lines up to the end of `until`'s day, git as of asOf* (`asOfStar`). */
export const cutOf = (all: Logs, p: Period): { asOf: string | undefined; outcomes: readonly any[] } => {
  const asOf = asOfStar(all.asOf, p), cut = asOf ?? (p.until === undefined ? undefined : `${p.until}T23:59:59.999Z`);
  return { asOf, outcomes: cut === undefined ? all.outcomes : all.outcomes.filter((l) => !(Date.parse(l?.ts) > Date.parse(cut))) };
};

/**
 * The `## E17 harm rule` data (pa34 PA-4): a sequential rule over the whole log, so `since` is ignored; the outcome lines up to asOf* (up to the end of `until`'s day
 * when the analysis time is unknown), the repositories' history up to asOf* (M6). Undefined without an E17 gate line.
 */
export function e17HarmSection(all: Logs, period: Period = {}): E17Harm | undefined {
  const { asOf, outcomes } = cutOf(all, period);
  return e17Harm({ outcomes, asOf, repos: all.repos });
}
