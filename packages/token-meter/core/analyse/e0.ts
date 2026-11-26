// E0 (PA1-7 to PA1-9): the router's randomized cloud-only reference in cloud-first sessions. Arms: `cloud-only` (local members off, the reference)
// and `as-used` (cloud-first with local members). Per stratum (profile): rows, ratios as-used ÷ cloud-only, the G2 floor reading.
import { deff, icc, mTilde, nCost, nProp, pooledSd, shareTest, wilson, type CI, type Prop } from "../stats.ts";
import { aggregates, dollarsOf, effectOf, ratioCI, type Agg, type Dollars, type Effect } from "./router-arms.ts";
import { versionCmp, type Snapshots } from "./router-sessions.ts";
import { MIN_CI_N } from "./delegation.ts";
import { type SessionUnit } from "./router-units.ts";

export type E0Arm = "cloud-only" | "as-used";
const ARMS: readonly E0Arm[] = ["cloud-only", "as-used"];
export type E0Row = { arm: E0Arm; sessions: number; tasks: number; perSession: CI; perAccepted: CI; acceptance: CI; acceptanceChecked: CI; /** Share of judged tasks that are router-checked. */ checked: number;
  forced: number; forcedCost: number };
/** As-used ÷ cloud-only; `dropped` = the non-finite bootstrap draws of the ratios that print (the $ ones only when $ is measurable). */
export type E0Ratios = { perSession: Effect; perAccepted: Effect; acceptance: Effect; dropped: number };
export type G2 = "met" | "not met" | "undecided";
/** M4–M6: σ of ln cost over sessions and tasks (n = the units, zero-cost ones included; σ uses cost > 0), ICC within sessions, m̃, design effects, n per arm; the cost numbers NaN when $ is not measurable. */
export type E0Design = { sigma: { session: number; nSession: number; task: number; nTask: number }; icc: { cost: number; acceptance: number }; mTilde: { cost: number; acceptance: number };
  deff: { cost: number; acceptance: number }; n: { costSessions: number; costTasks: number; acceptance: number; pRef: number } };
/** An allocation block (PA1-9): the sessions of one snapshot share (or routerVersion) and the observed cloud-only share among them. */
export type E0Block = { block: string; cloudOnly: number; asUsed: number; share: Prop; /** Only when the allocation is flagged and the block has ≥ MIN_ARM sessions per arm. */ ratios?: E0Ratios };
export type E0Allocation = { blocks: E0Block[]; blockedBy: "share" | "routerVersion"; /** E0 sessions of the stratum whose snapshot carries cloudOnlyShare. */ withShare: number;
  /** The permutation χ² p of the shares across the blocks with ≥ MIN_BLOCK sessions; absent when fewer than two such blocks. */ allocationP?: number; allocationFlag: boolean };
export type E0Stratum = { stratum: string; rows: E0Row[]; dollars: Dollars; ratios: E0Ratios; g2: G2 } & E0Design & E0Allocation;
export type E0Section = { strata: E0Stratum[]; leftOut: { lmDisagree: number; e0Contradict: number } };

const G2_FLOOR = 0.9;
const MIN_BLOCK = 10, MIN_ARM = 5, ALPHA = 0.05;
const sum = (as: Agg[], f: (a: Agg) => number): number => as.reduce((s, a) => s + f(a), 0);
const blank = (ci: CI): CI => ({ ...ci, mean: NaN, lo: NaN, hi: NaN });
const blankEffect = (e: Effect): Effect => ({ ...e, ratio: NaN, lo: NaN, hi: NaN });

/** As-used ÷ cloud-only of the aggregates (one per session); $ ratios blank when the stratum's $ is not measurable. */
function ratiosOf(aggs: Agg[], dollars: Dollars): E0Ratios {
  const [A, B] = [aggs.filter((a) => a.level === "cloud-only"), aggs.filter((a) => a.level === "as-used")];
  const perSession = effectOf(A, B, (a) => a.cost, (a) => a.n), perAccepted = effectOf(A, B, (a) => a.cost, (a) => a.accepted), acceptance = effectOf(A, B, (a) => a.accepted, (a) => a.judged);
  return { perSession: dollars.measurable ? perSession : blankEffect(perSession), perAccepted: dollars.measurable ? perAccepted : blankEffect(perAccepted), acceptance,
    dropped: (dollars.measurable ? perSession.dropped + perAccepted.dropped : 0) + acceptance.dropped };
}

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
  const ratios = ratiosOf(aggs, dollars);
  return { stratum, rows, dollars, ratios, ...designOf(us("cloud-only"), us("as-used"), dollars), ...allocationOf(stratum, units, dollars), g2: g2Of(ratios.acceptance, ARMS.map((arm) => us(arm).filter((u) => u.tasks.some((t) => t.judged)).length)) };
}

const mean = (xs: number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;
/** Each arm's mean taken off its observations (clusters of one arm). */
const centred = (arms: number[][][]): number[][] => arms.flatMap((cs) => { const m = mean(cs.flat()); return cs.map((c) => c.map((y) => y - m)); });

function designOf(cloudOnly: SessionUnit[], asUsed: SessionUnit[], dollars: Dollars): E0Design {
  const arms = [cloudOnly, asUsed], lnCosts = (u: SessionUnit) => u.tasks.map((t) => t.cost).filter((c) => c > 0).map(Math.log);
  const judged = (u: SessionUnit) => u.tasks.filter((t) => t.judged).map((t) => (t.accepted ? 1 : 0));
  const sizes = (f: (u: SessionUnit) => number[]) => mTilde(arms.flat().map((u) => f(u).length).filter((m) => m > 0));
  const sigma = { session: pooledSd(arms.map((us) => us.map((u) => u.cost).filter((c) => c > 0).map(Math.log))), nSession: arms.flat().length,
    task: pooledSd(arms.map((us) => us.flatMap(lnCosts))), nTask: arms.flat().reduce((s, u) => s + u.tasks.length, 0) };
  const rho = { cost: icc(centred(arms.map((us) => us.map(lnCosts)))), acceptance: icc(centred(arms.map((us) => us.map(judged)))) };
  const m = { cost: sizes(lnCosts), acceptance: sizes(judged) };
  const d = { cost: deff(rho.cost, m.cost), acceptance: deff(rho.acceptance, m.acceptance) };
  const pRef = mean(cloudOnly.flatMap(judged)), n = { costSessions: nCost(sigma.session), costTasks: Math.ceil(nCost(sigma.task) * d.cost), acceptance: Math.ceil(nProp(pRef, 0.9 * pRef) * d.acceptance), pRef };
  if (dollars.measurable) return { sigma, icc: rho, mTilde: m, deff: d, n };
  // Costs without the local hours would print as precise numbers (and n plans E0's length): every cost number is "–".
  return { sigma: { ...sigma, session: NaN, task: NaN }, icc: { ...rho, cost: NaN }, mTilde: m, deff: { ...d, cost: NaN }, n: { ...n, costSessions: NaN, costTasks: NaN } };
}

/** Blocks by the snapshot share when every E0 session of the stratum has one (Q2), else by routerVersion; never mixed. Flag (M10): ≥ 2 blocks of ≥ MIN_BLOCK sessions whose shares differ at p < 0.05. */
function allocationOf(stratum: string, units: SessionUnit[], dollars: Dollars): E0Allocation {
  const withShare = units.filter((u) => u.snap.share !== undefined).length, blockedBy = withShare === units.length ? "share" : "routerVersion";
  const key = (u: SessionUnit) => (blockedBy === "share" ? String(u.snap.share) : u.snap.version);
  const keys = [...new Set(units.map(key))].sort(blockedBy === "share" ? (a, b) => Number(a) - Number(b) : versionCmp);
  const blocks = keys.map((block) => {
    const us = units.filter((u) => key(u) === block), cloudOnly = us.filter((u) => u.snap.arms.E0 === "cloud-only").length;
    return { block, cloudOnly, asUsed: us.length - cloudOnly, share: wilson(cloudOnly, us.length) };
  });
  const big = blocks.filter((b) => b.cloudOnly + b.asUsed >= MIN_BLOCK);
  const allocationP = big.length >= 2 ? shareTest(big.map((b): [number, number] => [b.cloudOnly, b.asUsed])).p : undefined;
  const allocationFlag = allocationP !== undefined && allocationP < ALPHA;
  const blocked = (b: E0Block): E0Block => (allocationFlag && Math.min(b.cloudOnly, b.asUsed) >= MIN_ARM ? { ...b, ratios: ratiosOf(aggregates("E0", "session", units.filter((u) => key(u) === b.block))[stratum] ?? [], dollars) } : b);
  return { blocks: blocks.map(blocked), blockedBy, withShare, ...(allocationP === undefined ? {} : { allocationP }), allocationFlag };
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
