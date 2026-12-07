// Router quality: review runs (PA2-1), merge episodes (PA2-2). Units are runs and episodes, not attempts or lines (M3).
import { ROLES } from "../contract.ts";
import { wilson, type Prop } from "../stats.ts";
import { type RevertRow, type RevertStatus } from "./reverts.ts";
import { type linksOf } from "./router-links.ts";
import { parseArms, type Snapshots } from "./router-sessions.ts";
import { push } from "./logs.ts";
import { workTreeOf, type WorkTree } from "./work-tree.ts";
import { lfEventsOf, type LfEvents } from "./lf-events.ts";
import { mergeUnitKey, REVIEW_UNIT_FACTORS, reviewUnitKey } from "./review-unit.ts";

/** `binding`: the line's `binding` (router 0.4.0, local-first): `binding`, `advisory` (its revise does not stop the merge), `–` not logged.
 *  `retries`: lines of attempt ≥ 2 (a fallback member, or in local-first a retry on the same member). */
export type Binding = "binding" | "advisory" | "–";
export type ReviewRow = { role: string; binding: Binding; attempts: number; runs: number; outcomes: Record<string, number>; firstApprove: Prop; retries: number };
export type MergeSection = { byOutcome: Array<{ outcome: string; reason: string; requests: number }>; branches: number; merged: number; firstMerged: Prop; requestsPerMerged: number };

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

const BINDINGS: Binding[] = ["binding", "advisory", "–"];
/** A shadow review (router 0.8.0, E17: `sample: "shadow"`) is the measurement of a qwen review by Opus, not a gate review run: E17 reads it, not the role rows. */
const isShadow = (l: any): boolean => l?.sample === "shadow";
const bindingOf = (l: any): Binding => (l.binding === true ? "binding" : l.binding === false ? "advisory" : "–");

/** A review run is an attempt-1 line (attempt absent = 1); a line of attempt ≥ 2 is a retry. Rows per role and binding: roles in
 *  `roles` order, then the others by name; binding, advisory, not logged. */
export function reviewsOf(outcomes: readonly any[], roles: readonly string[] = ROLES): { rows: ReviewRow[]; inconsistent: number } {
  const by = new Map<string, any[]>();
  let inconsistent = 0;
  for (const l of outcomes) {
    if (l?.event !== "review" || isShadow(l)) continue;
    if (l.inconsistent === true) inconsistent++;
    push(by, str(l.role), l);
  }
  const order = [...roles.filter((r) => by.has(r)), ...[...by.keys()].filter((r) => !roles.includes(r)).sort(cmp)];
  const rows = order.flatMap((role) => BINDINGS.map((binding): ReviewRow | undefined => {
    const ls = by.get(role)!.filter((l) => bindingOf(l) === binding);
    if (!ls.length) return undefined;
    const firsts = ls.filter((l) => !(l.attempt >= 2)), counts: Record<string, number> = {};
    for (const l of ls) counts[str(l.outcome)] = (counts[str(l.outcome)] ?? 0) + 1;
    return { role, binding, attempts: ls.length, runs: firsts.length, outcomes: counts, firstApprove: wilson(firsts.filter((l) => l.outcome === "approve").length, firsts.length), retries: ls.length - firsts.length };
  }).filter((r): r is ReviewRow => r !== undefined));
  return { rows, inconsistent };
}

type Episode = { /** The episode's request lines, in ts order. */ lines: any[]; firstMerged: boolean; merged: boolean; /** The repository (`repoId`, else `repo`) of the first line that names one. */ repo: string };

/**
 * A branch name can be reused after a `merged` line, so a merged line closes an episode. Only a `merged` line names its repository (`repoId`,
 * `repo`): a request without one joins the branch's newest open episode that no other repository claims, a request with one the newest open
 * episode of that repository or of none yet (a refused or revised request before the merge is the same branch).
 */
function episodesOf(lines: readonly any[]): Episode[] {
  const open = new Map<string, Episode[]>(), episodes: Episode[] = [];
  for (const l of lines) {
    if (!str(l.taskId)) continue;
    const repo = str(l.repoId) || str(l.repo), list = open.get(l.taskId) ?? open.set(l.taskId, []).get(l.taskId)!;
    let e = [...list].reverse().find((x) => !repo || !x.repo || x.repo === repo);
    if (!e) list.push(e = { lines: [], firstMerged: l.outcome === "merged", merged: false, repo: "" });
    e.lines.push(l);
    if (repo && !e.repo) e.repo = repo;
    if (l.outcome === "merged") { list.splice(list.indexOf(e), 1); episodes.push({ ...e, merged: true }); }
  }
  return [...episodes, ...[...open.values()].flat()];
}
const mergeLines = (outcomes: readonly any[]) => outcomes.filter((l) => l?.event === "merge").sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
/** The episodes of all merge lines that have a line in the period, kept whole: one that began before the period is not cut at its start. */
const periodEpisodes = (outcomes: readonly any[], all: readonly any[]): Episode[] => {
  const inPeriod = new Set(outcomes);
  return episodesOf(mergeLines(all)).filter((e) => e.lines.some((l) => inPeriod.has(l)));
};

/** Requests are the period's (`outcomes`); branches are the episodes of `all` (the whole log) with a line in the period. */
export function mergesOf(outcomes: readonly any[], all: readonly any[] = outcomes): MergeSection {
  const lines = mergeLines(outcomes), requests = new Map<string, { outcome: string; reason: string; requests: number }>();
  for (const l of lines) {
    const outcome = str(l.outcome), reason = str(l.reason) || "–", k = `${outcome}\0${reason}`;
    (requests.get(k) ?? requests.set(k, { outcome, reason, requests: 0 }).get(k)!).requests++;
  }
  const episodes = periodEpisodes(outcomes, all), merged = episodes.filter((e) => e.merged);
  return {
    byOutcome: [...requests.values()].sort((a, b) => cmp(a.outcome, b.outcome) || cmp(a.reason, b.reason)),
    branches: episodes.length, merged: merged.length, firstMerged: wilson(merged.filter((e) => e.firstMerged).length, episodes.length),
    requestsPerMerged: merged.length ? merged.reduce((s, e) => s + e.lines.length, 0) / merged.length : NaN,
  };
}

export type ArmQuality = { arm: string; reviewRuns: number; firstApprove: Prop; branches: number; mergedFirst: Prop; reverted: Prop; /** Heuristic-attributed units per cell. */ heuristic: { reviews: number; branches: number; reverts: number } };
/** Lines by how they were attributed to an arm; `reviews` and `merges` count the lines that could not be (`ambiguous` + `none`). */
export type Attribution = { own: number; logged: number; heuristic: number; ambiguous: number; none: number; reviews: number; merges: number };
/** E3's review units (router 0.4.0): counted in its cells; review lines with an E3 arm where E3 does not decide; units whose lines disagree on the level;
 *  branch episodes joined to a unit, in the cell of their first unit's level; `mixed` counts those whose later units drew another level. */
export type E3Units = { units: number; outside: number; disagree: number; branches: number; mixed: number };
export type RevertCounts = { repo: string; repoId: string } & Record<RevertStatus | "merged", number>;
export type RouterQuality = {
  reviews: ReviewRow[]; inconsistent: number; merges: MergeSection;
  reverts: { byRepo: RevertCounts[]; rate: Prop; notOnTarget: number; notMeasurable: Record<"no base" | "repository not configured" | "commits unknown" | "not on target" | "unknown", number> };
  byArm: ArmQuality[]; attribution: Attribution;
  /** The work tree's lines of local-first sessions (router 0.4.0, PE-2), counted. */ workTree: WorkTree;
  /** Router 0.5.0's local-first lines, counted (PE-3). */ lfEvents: LfEvents;
  e3: E3Units;
};

/** `first` is the unit's first line (its first attempt, then its time), `level` that line's E3 level, `at` its earliest line's time. */
type E3Unit = { lines: any[]; levels: Set<string>; heuristic: boolean; first: any; level: string; at: number };
const attemptOf = (l: any): number => (Number.isInteger(l.attempt) && l.attempt >= 1 ? l.attempt : 1);
const lineOrder = (x: any, y: any): number => attemptOf(x) - attemptOf(y) || Date.parse(x.ts) - Date.parse(y.ts);
type Attributed = { source: "own" | "logged" | "heuristic"; arms: Record<string, string> } | { source: "ambiguous" | "none" };

const armsKey = (arms: Record<string, string>): string => JSON.stringify(Object.entries(arms).sort(([a], [b]) => cmp(a, b)));
/** A branch by all of its lines: the arms its attributable lines agree on (heuristic when one of them is); lines that disagree make it ambiguous. */
function ofEpisode(as: Attributed[]): Attributed {
  const withArms = as.filter((a): a is Extract<Attributed, { arms: unknown }> => "arms" in a);
  if (new Set(withArms.map((a) => armsKey(a.arms))).size > 1) return { source: "ambiguous" };
  if (!withArms.length) return { source: as.some((a) => a.source === "ambiguous") ? "ambiguous" : "none" };
  const source = withArms.some((a) => a.source === "heuristic") ? "heuristic" : withArms.some((a) => a.source === "logged") ? "logged" : "own";
  return { source, arms: withArms[0].arms };
}

/** The E3 units of the review lines among `lines` (class standard at actualTier standard) by their key, and the E3 lines outside them. */
function e3UnitsOf(lines: readonly any[], attribute: (l: any) => Attributed): { units: Map<string, E3Unit>; outside: number } {
  const units = new Map<string, E3Unit>();
  let outside = 0;
  for (const l of lines) {
    if (l?.event !== "review") continue;
    const a = attribute(l), level = "arms" in a ? a.arms.E3 : undefined;
    if (level === undefined) continue;
    if (!REVIEW_UNIT_FACTORS.E3!(l)) { outside++; continue; }
    const key = reviewUnitKey(l);
    let u = units.get(key);
    if (!u) units.set(key, u = { lines: [], levels: new Set(), heuristic: false, first: l, level, at: Date.parse(l.ts) });
    u.lines.push(l); u.levels.add(level); if (a.source === "heuristic") u.heuristic = true;
    if (lineOrder(l, u.first) < 0) { u.first = l; u.level = level; }
    u.at = Math.min(u.at, Date.parse(l.ts));
  }
  return { units, outside };
}

/**
 * Spec §2 "arms of a quality line": its own non-empty arms, else the arms of its linked session's snapshot. `outcomes` are the period's lines,
 * `all` the whole log: a branch with a line in the period is taken whole and attributed by all of its lines; its revert goes with it.
 */
export function routerQuality(outcomes: readonly any[], reverts: RevertRow[], snaps: Snapshots, links: ReturnType<typeof linksOf>, all: readonly any[] = outcomes): RouterQuality {
  const { rows, inconsistent } = reviewsOf(outcomes), sessions = new Map(snaps.sessions.map((s) => [s.id, s]));
  const attribute = (l: any, link: (l: any) => ReturnType<typeof links.review>): Attributed => {
    const own = parseArms(l.arms).arms;
    if (Object.keys(own).length) return { source: "own", arms: own };
    const k = link(l), snap = k.session === undefined ? undefined : sessions.get(k.session);
    if (snap && Object.keys(snap.arms).length && (k.kind === "logged" || k.kind === "heuristic")) return { source: k.kind, arms: snap.arms };
    return { source: k.kind === "ambiguous" ? "ambiguous" : "none" };
  };
  const attribution: Attribution = { own: 0, logged: 0, heuristic: 0, ambiguous: 0, none: 0, reviews: 0, merges: 0 };
  const count = (a: Attributed, kind: "reviews" | "merges") => { attribution[a.source]++; if (a.source === "ambiguous" || a.source === "none") attribution[kind]++; };

  const cells = new Map<string, { runs: number; approved: number; branches: number; mergedFirst: number; clean: number; reverted: number; h: ArmQuality["heuristic"] }>();
  const cell = (arm: string) => cells.get(arm) ?? cells.set(arm, { runs: 0, approved: 0, branches: 0, mergedFirst: 0, clean: 0, reverted: 0, h: { reviews: 0, branches: 0, reverts: 0 } }).get(arm)!;
  const each = (a: Attributed, f: (c: ReturnType<typeof cell>, heuristic: boolean) => void) => { if ("arms" in a) for (const [f0, lvl] of Object.entries(a.arms)) f(cell(`${f0}=${lvl}`), a.source === "heuristic"); };

  // E3 (router 0.4.0) is drawn per review unit and decides the reviewer only where `REVIEW_UNIT_FACTORS.E3` says so: its cells count those units (a unit's
  // first attempt decides first-attempt approve), and the branch episodes their merges join (below); every other factor counts review runs.
  const attributeReview = (l: any) => attribute(l, links.review);
  for (const l of outcomes) {
    if (l?.event !== "review" || isShadow(l)) continue;
    const a = attributeReview(l);
    count(a, "reviews");
    if (!("arms" in a)) continue;
    const arms = Object.fromEntries(Object.entries(a.arms).filter(([f]) => !Object.hasOwn(REVIEW_UNIT_FACTORS, f))); // a unit factor is counted by unit, below
    if (!(l.attempt >= 2)) each({ ...a, arms }, (c, h) => { c.runs++; if (l.outcome === "approve") c.approved++; if (h) c.h.reviews++; });
  }
  const mine = e3UnitsOf(outcomes, attributeReview), whole = outcomes === all ? mine : e3UnitsOf(all, attributeReview);
  const e3n: E3Units = { units: 0, outside: mine.outside, disagree: 0, branches: 0, mixed: 0 };
  for (const u of mine.units.values()) {
    if (u.levels.size > 1) e3n.disagree++; // counted at its first line's level, as a branch's unit (intention-to-treat)
    const c = cell(`E3=${u.level}`);
    e3n.units++; c.runs++; if (u.first.outcome === "approve") c.approved++; if (u.heuristic) c.h.reviews++;
  }
  // A merge line joins its unit by `reviewId` (a review line of the unit), else by its commit (the unit's session, branch and commit); the unit's
  // lines come from the whole log, like the branches. A branch is in the cell of its first unit's level (intention-to-treat).
  const unitOfReview = new Map<string, E3Unit>();
  for (const u of whole.units.values()) for (const l of u.lines) if (str(l.taskId)) unitOfReview.set(str(l.taskId), u);
  const unitOf = (m: any): E3Unit | undefined => unitOfReview.get(str(m.reviewId)) ?? whole.units.get(mergeUnitKey(m) ?? "");
  const e3OfMerged = new Map<string, { level: string; heuristic: boolean }>();
  for (const l of mergeLines(outcomes)) count(attribute(l, links.merge), "merges");
  const ofMerged = new Map<string, Attributed>(); // a merged line's id → its branch's attribution
  for (const e of periodEpisodes(outcomes, all)) {
    const a = ofEpisode(e.lines.map((l) => attribute(l, links.merge)));
    each(a, (c, h) => { c.branches++; if (e.firstMerged) c.mergedFirst++; if (h) c.h.branches++; });
    const last = e.lines[e.lines.length - 1], id = `${str(last.taskId)}@${last.ts}`;
    if (e.merged) ofMerged.set(id, a);
    const us = [...new Set(e.lines.map(unitOf).filter((u): u is E3Unit => u !== undefined))].sort((x, y) => x.at - y.at);
    if (!us.length) continue;
    const level = us[0]!.level, heuristic = us.some((u) => u.heuristic), c3 = cell(`E3=${level}`);
    if (us.some((u) => u.level !== level)) e3n.mixed++;
    e3n.branches++; c3.branches++; if (e.firstMerged) c3.mergedFirst++; if (heuristic) c3.h.branches++;
    if (e.merged) e3OfMerged.set(id, { level, heuristic });
  }
  for (const r of reverts) {
    const a = ofMerged.get(r.id);
    if (!a || (r.status !== "clean" && r.status !== "reverted")) continue;
    each(a, (c, h) => { c[r.status === "clean" ? "clean" : "reverted"]++; if (h) c.h.reverts++; });
  }
  for (const r of reverts) {
    const e = e3OfMerged.get(r.id);
    if (!e || (r.status !== "clean" && r.status !== "reverted")) continue;
    const c = cell(`E3=${e.level}`);
    c[r.status === "clean" ? "clean" : "reverted"]++; if (e.heuristic) c.h.reverts++;
  }

  const byRepo = new Map<string, RevertCounts>(), notMeasurable = { "no base": 0, "repository not configured": 0, "commits unknown": 0, "not on target": 0, unknown: 0 };
  for (const r of reverts) {
    const key = `${r.repo}\0${r.repoId}`;
    const row = byRepo.get(key) ?? byRepo.set(key, { repo: r.repo, repoId: r.repoId, merged: 0, reverted: 0, clean: 0, pending: 0, "no base": 0, "repository not configured": 0, "commits unknown": 0, "not on target": 0, unknown: 0 }).get(key)!;
    row.merged++; row[r.status]++;
    if (r.status in notMeasurable) notMeasurable[r.status as keyof typeof notMeasurable]++;
  }
  const clean = reverts.filter((r) => r.status === "clean").length, reverted = reverts.filter((r) => r.status === "reverted").length;
  return {
    reviews: rows, inconsistent, merges: mergesOf(outcomes, all), attribution, workTree: workTreeOf(outcomes), lfEvents: lfEventsOf(outcomes), e3: e3n,
    reverts: { byRepo: [...byRepo.values()].sort((a, b) => cmp(a.repo, b.repo) || cmp(a.repoId, b.repoId)), rate: wilson(reverted, reverted + clean), notOnTarget: notMeasurable["not on target"], notMeasurable },
    byArm: [...cells].sort(([a], [b]) => cmp(a, b)).map(([arm, c]) => ({ arm, reviewRuns: c.runs, firstApprove: wilson(c.approved, c.runs), branches: c.branches, mergedFirst: wilson(c.mergedFirst, c.branches), reverted: wilson(c.reverted, c.reverted + c.clean), heuristic: c.h })),
  };
}
