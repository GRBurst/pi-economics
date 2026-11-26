// The generic per-factor arm tables of the router's `arms` (PA1-4 to PA1-6): units aggregated per (stratum, level) with ratio-of-sums
// estimates and cluster-bootstrap CIs (PA spec M1), curve order, frontier and effects. Pure.
import { bootstrapRatioCI, type CI } from "../stats.ts";
import { MIN_CI_N } from "./delegation.ts";
import { type SessionUnit } from "./router-units.ts";

/** One resampling unit of a factor's table: a session (session-unit factor, n = 1) or a (session, level) over the session's tasks (child-unit, n = tasks). */
export type Agg = { cluster: string; level: string; cost: number; exact: boolean; n: number; judged: number; accepted: number; judgedC: number; acceptedC: number };

export type ArmRow = { level: string; /** In the locked FACTORS list. */ inList: boolean;
  /** Σ n: sessions (session-unit factor) or tasks (child-unit). */ units: number; sessions: number;
  perUnit: CI; perAccepted: CI; acceptance: CI; acceptanceChecked: CI;
  /** Share of the judged tasks that are router-checked. */ checked: number };

const stratumOf = (u: SessionUnit): string => u.snap.profile;
const count = (tasks: SessionUnit["tasks"]) => ({ judged: tasks.filter((t) => t.judged).length, accepted: tasks.filter((t) => t.accepted).length,
  judgedC: tasks.filter((t) => t.judged && t.routerChecked).length, acceptedC: tasks.filter((t) => t.accepted && t.routerChecked).length });

/** The aggregates listing factor F, per stratum: a unit that does not list F is in none (never inferred from an absent entry). */
export function aggregates(F: string, unit: "session" | "child", units: readonly SessionUnit[]): Record<string, Agg[]> {
  const out: Record<string, Agg[]> = {};
  const add = (u: SessionUnit, a: Agg) => (out[stratumOf(u)] ??= []).push(a);
  for (const u of units) {
    if (unit === "session") {
      if (Object.hasOwn(u.snap.arms, F)) add(u, { cluster: u.snap.id, level: u.snap.arms[F], cost: u.cost, exact: u.exact, n: 1, ...count(u.tasks) });
      continue;
    }
    const levels = new Map<string, SessionUnit["tasks"]>();
    for (const t of u.tasks) if (Object.hasOwn(t.arms, F)) levels.set(t.arms[F], [...(levels.get(t.arms[F]) ?? []), t]);
    for (const [level, ts] of levels) add(u, { cluster: u.snap.id, level, cost: ts.reduce((s, t) => s + t.cost, 0), exact: ts.every((t) => t.exact), n: ts.length, ...count(ts) });
  }
  return out;
}

const sum = (as: Agg[], f: (a: Agg) => number): number => as.reduce((s, a) => s + f(a), 0);
/** Ratio of sums with a cluster bootstrap CI (M1); no CI below MIN_CI_N units. */
export function ratioCI(as: Agg[], num: (a: Agg) => number, den: (a: Agg) => number): CI {
  const ci = bootstrapRatioCI(as.map((a) => ({ num: num(a), den: den(a) })));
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
      checked: sum(as, (a) => a.judgedC) / sum(as, (a) => a.judged) };
  });
}
