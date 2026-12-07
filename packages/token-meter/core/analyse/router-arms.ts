// The generic per-factor arm tables of the router's `arms` (PA1-4 to PA1-6): units aggregated per (stratum, level) with ratio-of-sums
// estimates and cluster-bootstrap CIs (PA spec M1), curve order, frontier and effects. Pure.
import { bootstrapRatio, bootstrapRatioCI, type CI } from "../stats.ts";
import { LISTS } from "../contract.ts";
import { MIN_CI_N } from "./delegation.ts";
import { parseArms } from "./router-sessions.ts";
import { type SessionUnit } from "./router-units.ts";
import { push } from "./logs.ts";
import { REVIEW_UNIT_FACTORS } from "./review-unit.ts";

/** One resampling unit of a factor's table: a session (session-unit factor, n = 1) or a (session, level) over the session's tasks (child-unit, n = tasks). */
export type Agg = { cluster: string; level: string; cost: number; exact: boolean; untimedLocal: number; n: number; judged: number; accepted: number; judgedC: number; acceptedC: number };

export type ArmRow = { level: string; /** In the locked FACTORS list. */ inList: boolean;
  /** Σ n: sessions (session-unit factor) or tasks (child-unit). */ units: number; sessions: number;
  perUnit: CI; perAccepted: CI; acceptance: CI; acceptanceChecked: CI;
  /** Share of the judged tasks that are router-checked. */ checked: number;
  /** $/accepted of this level ÷ the reference level's (lo, hi: bootstrap 95%; NaN below MIN_CI_N units); none on the reference row. */ effect?: Effect;
  /** `yes`, `dominated by <level>` or `–` (a non-finite point). */ frontier: string };
export type Effect = { ratio: number; lo: number; hi: number; dropped: number };

const stratumOf = (u: SessionUnit): string => u.snap.profile;
const count = (tasks: SessionUnit["tasks"]) => ({ judged: tasks.filter((t) => t.judged).length, accepted: tasks.filter((t) => t.accepted).length,
  judgedC: tasks.filter((t) => t.judged && t.routerChecked).length, acceptedC: tasks.filter((t) => t.accepted && t.routerChecked).length });

/** The aggregates listing factor F, per stratum: a unit that does not list F is in none (never inferred from an absent entry). */
export function aggregates(F: string, unit: "session" | "child", units: readonly SessionUnit[]): Record<string, Agg[]> {
  const out: Record<string, Agg[]> = {};
  const add = (u: SessionUnit, a: Agg) => (out[stratumOf(u)] ??= []).push(a);
  for (const u of units) {
    if (unit === "session") {
      if (Object.hasOwn(u.snap.arms, F)) add(u, { cluster: u.snap.id, level: u.snap.arms[F], cost: u.cost, exact: u.exact, untimedLocal: u.untimedLocal, n: 1, ...count(u.tasks) });
      continue;
    }
    const levels = new Map<string, SessionUnit["tasks"]>();
    for (const t of u.tasks) if (Object.hasOwn(t.arms, F)) push(levels, t.arms[F], t);
    for (const [level, ts] of levels) add(u, { cluster: u.snap.id, level, cost: ts.reduce((s, t) => s + t.cost, 0), exact: ts.every((t) => t.exact), untimedLocal: ts.reduce((s, t) => s + t.untimedLocal, 0), n: ts.length, ...count(ts) });
  }
  return out;
}

const sum = (as: Agg[], f: (a: Agg) => number): number => as.reduce((s, a) => s + f(a), 0);
/** Ratio of sums with a cluster bootstrap CI (M1); no CI below MIN_CI_N units. A resample without a denominator (no accepted task) is an unbounded draw: the upper bound can be ∞. */
export function ratioCI(as: Agg[], num: (a: Agg) => number, den: (a: Agg) => number): CI {
  const ci = bootstrapRatioCI(as.map((a) => ({ num: num(a), den: den(a) })), { unbounded: true });
  return { ...ci, mean: Number.isFinite(ci.mean) ? ci.mean : NaN, ...(as.length < MIN_CI_N ? { lo: NaN, hi: NaN } : {}) };
}

/** One row per level of `order` that has units, then levels not in `order` by name; `inList` marks the locked levels. */
export function armRows(aggs: Agg[], order: string[], inList: (level: string) => boolean): ArmRow[] {
  const present = new Set(aggs.map((a) => a.level));
  const levels = [...order.filter((l) => present.has(l)), ...[...present].filter((l) => !order.includes(l)).sort()];
  return levels.map((level) => {
    const as = aggs.filter((a) => a.level === level);
    return { level, inList: inList(level), units: sum(as, (a) => a.n), sessions: new Set(as.map((a) => a.cluster)).size,
      perUnit: ratioCI(as, (a) => a.cost, (a) => a.n), perAccepted: ratioCI(as, (a) => a.cost, (a) => a.accepted),
      acceptance: ratioCI(as, (a) => a.accepted, (a) => a.judged), acceptanceChecked: ratioCI(as, (a) => a.acceptedC, (a) => a.judgedC),
      checked: sum(as, (a) => a.judgedC) / sum(as, (a) => a.judged), frontier: "–" };
  });
}

const NUMERIC = /^(\d+(?:\.\d+)?)(k?)$/;
const levelValue = (l: string): number | undefined => {
  if (l === "unbounded") return Infinity;
  const m = NUMERIC.exec(l);
  return m ? Number(m[1]) * (m[2] ? 1000 : 1) : undefined;
};
/** Curve order (PA1-5): numeric when every level parses (`k` = ×1000, `unbounded` = +∞), else the order given. */
export function curveOrder(levels: string[]): string[] {
  const v = levels.map(levelValue);
  return v.every((x) => x !== undefined) ? [...levels].sort((a, b) => levelValue(a)! - levelValue(b)! || 0) : levels;
}

/** A level is on the frontier iff no other level has $/accepted ≤ and acceptance ≥, one strictly (on point estimates, M9); non-finite points are "–". */
export function markFrontier(rows: ArmRow[]): ArmRow[] {
  const point = (r: ArmRow) => Number.isFinite(r.perAccepted.mean) && Number.isFinite(r.acceptance.mean);
  return rows.map((r) => {
    if (!point(r)) return { ...r, frontier: "–" };
    const by = rows.filter((o) => o !== r && point(o) && o.perAccepted.mean <= r.perAccepted.mean && o.acceptance.mean >= r.acceptance.mean
      && (o.perAccepted.mean < r.perAccepted.mean || o.acceptance.mean > r.acceptance.mean));
    return { ...r, frontier: by.length ? `dominated by ${by.sort((a, b) => a.perAccepted.mean - b.perAccepted.mean)[0].level}` : "yes" };
  });
}

/** `$ measurable` (spec §2): every aggregate is exact; else the table's $ cells are "–" and the untimed local requests are counted. */
export type Dollars = { measurable: boolean; untimedLocal: number };
export const dollarsOf = (aggs: Agg[]): Dollars => ({ measurable: aggs.every((a) => a.exact), untimedLocal: sum(aggs, (a) => a.untimedLocal) });

/**
 * Ratio of two ratios of sums, B ÷ A (M2): the point estimate and the bootstrap interval of bootstrapRatio (ratio − 1 there); no interval below MIN_CI_N units in an arm.
 * A draw where either arm's ratio is not finite (an arm without an accepted task) is dropped and counted in `dropped`.
 */
export function effectOf(A: Agg[], B: Agg[], num: (a: Agg) => number, den: (a: Agg) => number): Effect {
  const units = (as: Agg[]) => as.map((a) => ({ objective: num(a), hours: den(a) }));
  const point = sum(B, num) / sum(B, den) / (sum(A, num) / sum(A, den)), ratio = Number.isFinite(point) ? point : NaN;
  if (A.length < MIN_CI_N || B.length < MIN_CI_N) return { ratio, lo: NaN, hi: NaN, dropped: 0 }; // no interval: no draws to drop
  const b = bootstrapRatio(units(A), units(B), 2000, 1, { bothFinite: true });
  return { ratio, lo: b.ci[0] + 1, hi: b.ci[1] + 1, dropped: b.dropped };
}

/** $/accepted of each level against the reference (M2). */
export function withEffects(rows: ArmRow[], aggs: Agg[], reference: string): ArmRow[] {
  const of = (level: string) => aggs.filter((a) => a.level === level);
  if (!rows.some((r) => r.level === reference)) return rows;
  return rows.map((r) => (r.level === reference ? r : { ...r, effect: effectOf(of(reference), of(r.level), (a) => a.cost, (a) => a.accepted) }));
}

export type FactorTable = { factor: string; unit: "session" | "child"; stratum: string; reference: string; referenceMissing: boolean; dollars: Dollars; rows: ArmRow[] };

/** The table of one factor in one stratum: rows in curve order (levels outside the locked list after it), frontier, effects against `locked[0]`. */
export function factorTable(factor: string, unit: "session" | "child", stratum: string, aggs: Agg[], locked: string[]): FactorTable {
  const reference = locked[0], dollars = dollarsOf(aggs);
  const extras = [...new Set(aggs.map((a) => a.level))].filter((l) => !locked.includes(l)).sort();
  let rows = armRows(aggs, curveOrder([...locked, ...extras]), (l) => locked.includes(l));
  if (!dollars.measurable) rows = rows.map((r) => ({ ...r, perUnit: { ...r.perUnit, mean: NaN, lo: NaN, hi: NaN }, perAccepted: { ...r.perAccepted, mean: NaN, lo: NaN, hi: NaN } }));
  rows = markFrontier(rows);
  const referenceMissing = !rows.some((r) => r.level === reference);
  return { factor, unit, stratum, reference, referenceMissing, dollars, rows: dollars.measurable ? withEffects(rows, aggs, reference) : rows };
}

export type FactorsSection = { tables: FactorTable[]; /** Factors of a unit not analysed here (review, request, node, package, ladder) that some line lists; `analysedIn` names the section that analyses a review-unit factor, E0b (unit chain, PE-3) or E17 (per unit, pa34 PA-4). */ notAnalysed: Array<{ factor: string; unit: string; lines: number; analysedIn?: string }> };

/** The tables of every session- and child-unit factor but E0 (E0 has its own section), and the other factors some line lists (PA1-6). */
export function factorsSection(units: readonly SessionUnit[], outcomes: readonly any[], factors: Record<string, { unit: string; levels: string[] }> = LISTS.FACTORS): FactorsSection {
  const tables: FactorTable[] = [], notAnalysed: FactorsSection["notAnalysed"] = [];
  for (const [factor, f] of Object.entries(factors)) {
    if (factor === "E0") continue;
    if (f.unit === "session" || f.unit === "child") {
      const by = aggregates(factor, f.unit, units);
      for (const stratum of Object.keys(by).sort()) tables.push(factorTable(factor, f.unit, stratum, by[stratum], f.levels));
    } else {
      const lines = outcomes.filter((e) => Object.hasOwn(parseArms(e?.arms).arms, factor)).length;
      if (lines) notAnalysed.push({ factor, unit: f.unit, lines, ...(Object.hasOwn(REVIEW_UNIT_FACTORS, factor) ? { analysedIn: "Router quality › By arm" }
        : factor === "E0b" ? { analysedIn: "Router arms › E0b (triggered task chains)" } : factor === "E17" ? { analysedIn: "E17 harm rule" } : {}) });
    }
  }
  return { tables, notAnalysed };
}
