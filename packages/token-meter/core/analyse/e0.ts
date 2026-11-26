// E0 (PA1-7 to PA1-9): the router's randomized cloud-only reference in cloud-first sessions. Arms: `cloud-only` (local members off, the reference)
// and `as-used` (cloud-first with local members). Per stratum (profile): rows, ratios as-used ÷ cloud-only, the G2 floor reading.
import { type CI } from "../stats.ts";
import { aggregates, dollarsOf, effectOf, ratioCI, type Agg, type Dollars, type Effect } from "./router-arms.ts";
import { type Snapshots } from "./router-sessions.ts";
import { MIN_CI_N } from "./delegation.ts";
import { type SessionUnit } from "./router-units.ts";

export type E0Arm = "cloud-only" | "as-used";
const ARMS: readonly E0Arm[] = ["cloud-only", "as-used"];
export type E0Row = { arm: E0Arm; sessions: number; tasks: number; perSession: CI; perAccepted: CI; acceptance: CI; acceptanceChecked: CI; /** Share of judged tasks that are router-checked. */ checked: number;
  forced: number; forcedCost: number };
/** As-used ÷ cloud-only; `dropped` = the non-finite bootstrap draws of the three. */
export type E0Ratios = { perSession: Effect; perAccepted: Effect; acceptance: Effect; dropped: number };
export type G2 = "met" | "not met" | "undecided";
export type E0Stratum = { stratum: string; rows: E0Row[]; dollars: Dollars; ratios: E0Ratios; g2: G2 };
export type E0Section = { strata: E0Stratum[]; leftOut: { lmDisagree: number; e0Contradict: number } };

const G2_FLOOR = 0.9;
const sum = (as: Agg[], f: (a: Agg) => number): number => as.reduce((s, a) => s + f(a), 0);
const blank = (ci: CI): CI => ({ ...ci, mean: NaN, lo: NaN, hi: NaN });
const blankEffect = (e: Effect): Effect => ({ ...e, ratio: NaN, lo: NaN, hi: NaN });

function stratumOf(stratum: string, units: SessionUnit[]): E0Stratum {
  const aggs = aggregates("E0", "session", units)[stratum] ?? [], dollars = dollarsOf(aggs);
  const of = (arm: E0Arm) => aggs.filter((a) => a.level === arm), us = (arm: E0Arm) => units.filter((u) => u.snap.arms.E0 === arm);
  const rows = ARMS.map((arm): E0Row => {
    const as = of(arm), sessions = us(arm);
    const perSession = ratioCI(as, (a) => a.cost, (a) => a.n), perAccepted = ratioCI(as, (a) => a.cost, (a) => a.accepted);
    return { arm, sessions: as.length, tasks: sessions.reduce((s, u) => s + u.tasks.length, 0), perSession: dollars.measurable ? perSession : blank(perSession),
      perAccepted: dollars.measurable ? perAccepted : blank(perAccepted), acceptance: ratioCI(as, (a) => a.accepted, (a) => a.judged),
      acceptanceChecked: ratioCI(as, (a) => a.acceptedC, (a) => a.judgedC), checked: sum(as, (a) => a.judgedC) / sum(as, (a) => a.judged),
      forced: sessions.reduce((s, u) => s + u.forced, 0), forcedCost: sessions.reduce((s, u) => s + u.forcedCost, 0) };
  });
  const [A, B] = [of("cloud-only"), of("as-used")];
  const ratio = (num: (a: Agg) => number, den: (a: Agg) => number) => effectOf(A, B, num, den);
  const perSession = ratio((a) => a.cost, (a) => a.n), perAccepted = ratio((a) => a.cost, (a) => a.accepted), acceptance = ratio((a) => a.accepted, (a) => a.judged);
  const ratios: E0Ratios = { perSession: dollars.measurable ? perSession : blankEffect(perSession), perAccepted: dollars.measurable ? perAccepted : blankEffect(perAccepted), acceptance,
    dropped: perSession.dropped + perAccepted.dropped + acceptance.dropped };
  return { stratum, rows, dollars, ratios, g2: g2Of(acceptance, ARMS.map((arm) => us(arm).filter((u) => u.tasks.some((t) => t.judged)).length)) };
}

/** G2's floor, one-sided on the acceptance ratio's 95% interval (M2): lower bound ≥ 0.9 met, upper bound < 0.9 not met, else undecided (also below MIN_CI_N sessions with judged tasks in an arm). */
function g2Of(acceptance: Effect, judgedSessions: number[]): G2 {
  if (judgedSessions.some((n) => n < MIN_CI_N)) return "undecided";
  return acceptance.lo >= G2_FLOOR ? "met" : acceptance.hi < G2_FLOOR ? "not met" : "undecided";
}

export function e0(units: readonly SessionUnit[], snaps: Snapshots): E0Section {
  const lm = new Set(snaps.lmDisagree), bad = new Set(snaps.e0Contradict);
  const inE0 = units.filter((u) => ARMS.includes(u.snap.arms.E0 as E0Arm));
  const kept = inE0.filter((u) => !lm.has(u.snap.id) && !bad.has(u.snap.id));
  const strata = [...new Set(kept.map((u) => u.snap.profile))].sort();
  return { strata: strata.map((s) => stratumOf(s, kept.filter((u) => u.snap.profile === s))),
    leftOut: { lmDisagree: inE0.filter((u) => lm.has(u.snap.id)).length, e0Contradict: inE0.filter((u) => bad.has(u.snap.id)).length } };
}
