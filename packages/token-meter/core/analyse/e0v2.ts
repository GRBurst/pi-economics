// E0 v2 (PA1-13 to PA1-19; e0v2-delta §4.2): the router's per-task-chain cloud-only reference, factor `E0b`, unit `chain`.
// A unit is (main session, root of the `attemptOf` chain) from its first line that carries `E0b=…` on (ITT). Pure: it reads logs and reports.
import { type Plans } from "../plans.ts";
import { byTs, inDays, isRequest, type Period, push } from "./logs.ts";
import { type RevertRow } from "./reverts.ts";
import { parseArms, type Snapshots, type Tree } from "./router-sessions.ts";
import { type Dollars } from "./router-arms.ts";
import { costOf } from "./router-units.ts";
import { binomTest, linFit, linMeans, mulberry32, newcombe, quantile } from "../stats.ts";

export type E0bArm = "as-used" | "cloud-only";
export const E0B_ARMS: readonly E0bArm[] = ["cloud-only", "as-used"];

export type E0v2Unit = {
  /** `<main session>:<root taskId>`, the router's unit (docs/outcome-log.md, "Task chain"). */ u: string; session: string; arm: E0bArm;
  /** The main session line's `cloudOnlyShare` (NaN without one). */ share: number;
  /** Covariates (PA1-15), from the chain's first E0b line: pre-treatment. */ kind: string; estTokens: number; importance: string; ability: string; planned: string;
  /** The chain's lines before its first E0b line (excluded from the outcomes). */ preTreatment: number;
  /** A `refuse` line in the chain from its start on. */ refused: boolean; /** A later line of the chain carries the other level (kept with the first arm). */ conflicting: boolean;
  /** Outcomes (PA1-14), from the start on. Σ meter cost of every attempt's child subtree (forced and explicit re-spawns included: ITT) and of
   *  its review children (`reviewOf`); `exact` and `untimedLocal` as `costOf`. */ cost: number; exact: boolean; untimedLocal: number;
  /** The last attempt's verdict; `refused` when the chain's last line is a `refuse`; `""` without one. */ verdict: string;
  /** As TaskUnit: judged = a judged verdict; accepted = `accepted`, the last router check passed, no spot review asked for a revision. */ judged: boolean; accepted: boolean;
  /** An `escalate` line or a re-spawn in the chain. */ escalated: boolean; /** A `review` with `outcome: revise` naming an attempt. */ revised: boolean;
  /** The main session's requests in [start, last verdict], each split equally over the session's tasks (chains: units or not) open at it (E6r: a model). */ mainCost: number;
  /** PA-2's revert status of a merge of an attempt: `reverted` yes, `clean` no, else (none, pending, unknown) n/a. */ reverted7d: "yes" | "no" | "n/a";
  /** From the chain's first spawn line (router 0.9.0; "" / false without): the member the child started on (`workerMember`), the member its kind
   *  prefers (`preferred`: post-treatment, as-used arm only, never a covariate) and whether it was a draft. The tier `qwen` lumps fast and deep; this does not. */
  member: string; preferred: string; draft: boolean;
  /** A `review` line (any outcome) names an attempt of the chain: the denominator of `revised` rates. */ reviewed: boolean;
};
export type E0v2Units = { units: E0v2Unit[]; /** Units with a `refuse` line. */ refused: number; /** Units with conflicting draws (0 expected, D109). */ conflicting: number;
  /** Forced lines that carry `E0b=…`: never a unit's start (MEAS-10 makes it structural). */ forced: number;
  /** Chain lines (`E0b=…`) whose main session is unknown, even by a later line of their chain: in no unit. */ unplaced: number;
  /** Σ preTreatment. */ preTreatment: number };

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const levelOf = (l: any): E0bArm | undefined => {
  const v = parseArms(l?.arms).arms.E0b;
  return v === "as-used" || v === "cloud-only" ? v : undefined;
};
const t = (ts: string): number => Date.parse(ts);

/** The main session of a chain line: a `refuse` line's `sessionId` (`""` when the router did not know it: none here, `chains` asks the chain's
 *  next line), a spawn's spawner (`parentSessionId`), each up the parent chain. */
const mainOf = (l: any, tree: Tree): string | undefined => {
  const s = str(l.event === "refuse" ? l.sessionId : l.parentSessionId);
  return s ? tree.root(s) : undefined;
};

type Chain = { session: string; lines: any[] };
/** The chain lines (`spawn`, `refuse`) per unit id, each group in ts order; the root follows `attemptOf` within the main session. A review
 *  child's spawn (`reviewOf`) is the reviewed chain's cost, never a chain line: its child sessions by `<main>\0<reviewOf>`. */
function chains(outcomes: readonly any[], tree: Tree): { chains: Map<string, Chain>; reviews: Map<string, string[]>; unplaced: number } {
  const all = outcomes.filter((e) => (e?.event === "spawn" || e?.event === "refuse") && str(e.taskId) && typeof e.ts === "string").sort(byTs);
  const reviews = new Map<string, string[]>();
  for (const l of all) {
    const main = mainOf(l, tree);
    if (l.event === "spawn" && str(l.reviewOf) && str(l.sessionId) && main !== undefined) push(reviews, `${main}\0${l.reviewOf}`, l.sessionId);
  }
  const lines = all.filter((l) => !(l.event === "spawn" && str(l.reviewOf)));
  const prev = new Map<string, string>(); // `<main>\0<taskId>` → attemptOf (its first line's)
  const mains = lines.map((l) => mainOf(l, tree)), next = new Map<string, number[]>(); // attemptOf → the lines that retry it
  lines.forEach((l, i) => { if (str(l.attemptOf)) push(next, l.attemptOf, i); });
  for (let i = lines.length - 1; i >= 0; i--) { // a refuse line the router wrote with no main session: the main of its chain's next line (later lines first)
    if (mains[i] === undefined && lines[i].event === "refuse") mains[i] = (next.get(lines[i].taskId) ?? []).map((j) => (j > i ? mains[j] : undefined)).find((m) => m !== undefined);
  }
  lines.forEach((l, i) => {
    const k = `${mains[i]}\0${l.taskId}`;
    if (mains[i] !== undefined && str(l.attemptOf) && !prev.has(k)) prev.set(k, l.attemptOf);
  });
  const rootOf = (main: string, id: string): string => {
    const seen = new Set<string>([id]);
    for (let p = prev.get(`${main}\0${id}`); p !== undefined && !seen.has(p); p = prev.get(`${main}\0${p}`)) { seen.add(p); id = p; }
    return id;
  };
  const out = new Map<string, Chain>();
  lines.forEach((l, i) => {
    const main = mains[i];
    if (main === undefined) return;
    const u = `${main}:${rootOf(main, l.taskId)}`;
    if (!out.has(u)) out.set(u, { session: main, lines: [] });
    out.get(u)!.lines.push(l);
  });
  return { chains: out, reviews, unplaced: lines.filter((l, i) => mains[i] === undefined && levelOf(l) !== undefined).length };
}

/** Each request's cost split equally over the session's tasks open at its ts (PA1-14), a unit taking its share; the shares of the open tasks that are
 *  no unit are no one's (so is a request with no task open); per unit, the sum. */
export function apportionMain(mainReqs: readonly { ts: string; cost: number }[], open: (ts: string) => { units: string[]; tasks: number }): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of mainReqs) {
    const { units, tasks } = open(r.ts), n = Math.max(tasks, units.length);
    for (const u of units) out.set(u, (out.get(u) ?? 0) + r.cost / n);
  }
  return out;
}

const JUDGED = ["accepted", "partial", "rejected"];
const index = (outcomes: readonly any[], event: string, key: string): Map<string, any[]> => {
  const m = new Map<string, any[]>();
  for (const e of outcomes) if (e?.event === event && str(e[key])) push(m, e[key], e);
  return m;
};

type Raw = { u: string; c: Chain; start: number; from: any[]; ids: Set<string>; end: string };

/**
 * `outcomes` is the whole log, `meter` the period's: a chain is read from its first line on, wherever that is, but a unit is a chain whose
 * first E0b line is in `period`, with the lines up to the period's end (the outcomes after it are not yet seen). Counting a period's lines
 * alone would take a pre-period chain's re-spawn for a start, and the router labels a re-spawn only of a cloud-only chain (path S) or one
 * triggered again: the arms would be cut unequally.
 */
export function e0v2Units(i: { meter: readonly any[]; outcomes: readonly any[]; period?: Period; snaps: Snapshots; tree: Tree; plans: Plans; rates: Readonly<Record<string, number>>; reverts: readonly RevertRow[] }): E0v2Units {
  const shares = new Map(i.snaps.sessions.map((s) => [s.id, s.share ?? NaN]));
  const inside = inDays(i.period ?? {}), outcomes = i.outcomes.filter(inDays({ until: i.period?.until }));
  const { chains: cs, reviews, unplaced } = chains(outcomes, i.tree), verdicts = index(outcomes, "verdict", "taskId");
  // Verdict, check, review and escalate lines carry no session: a later main session may reuse a task's name, so a line belongs to a spawn
  // (or refuse) line of its name only up to the next one (a task's life).
  const spawnTs = new Map<string, number[]>();
  for (const l of outcomes) if ((l.event === "spawn" || l.event === "refuse") && str(l.taskId)) push(spawnTs, l.taskId, t(l.ts));
  const lifeEnd = (l: any): number => Math.min(...(spawnTs.get(l.taskId) ?? []).filter((x) => x > t(l.ts)), Infinity);
  const owns = (l: any, e: any, key = "taskId"): boolean => l.taskId === e[key] && t(e.ts) >= t(l.ts) && t(e.ts) < lifeEnd(l);
  const life = (es: readonly any[] | undefined, l: any): any[] => (es ?? []).filter((e) => owns(l, e)).sort(byTs);
  /** A chain's last verdict of its tasks' lives from its first line (else its last line): the end of its window. */
  const endOf = (ls: any[]): string => {
    const vs = ls.flatMap((l) => life(verdicts.get(String(l.taskId)), l)).sort(byTs);
    return (vs.length ? vs[vs.length - 1] : ls[ls.length - 1]).ts;
  };
  const raw: Raw[] = [], owner = new Map<string, string>(); // child session → its unit ("": a pre-treatment attempt's, no unit's)
  let forced = 0;
  for (const [u, c] of cs) {
    forced += c.lines.filter((l) => l.forced === true && levelOf(l) !== undefined && inside(l)).length;
    const start = c.lines.findIndex((l) => l.forced !== true && levelOf(l) !== undefined);
    if (start < 0) continue;
    const from = c.lines.slice(start), ids = new Set(from.map((l) => String(l.taskId))), mine = inside(from[0]) ? u : ""; // a start before the period: nobody's
    for (const l of c.lines.slice(0, start)) if (l.event === "spawn" && str(l.sessionId)) owner.set(l.sessionId, "");
    for (const l of from) if (l.event === "spawn" && str(l.sessionId)) owner.set(l.sessionId, mine);
    for (const id of ids) for (const s of reviews.get(`${c.session}\0${id}`) ?? []) owner.set(s, mine);
    if (!mine) continue;
    raw.push({ u, c, start, from, ids, end: endOf(from) });
  }
  // A request line counts to its nearest attempt up the parent chain (a nested unit's lines are its own), the main's to mainCost.
  const lines = new Map<string, any[]>(), mainReqs = new Map<string, { ts: string; cost: number }[]>(), mains = new Set(raw.map((r) => r.c.session));
  for (const l of i.meter) {
    if (!str(l?.sessionId) || typeof l.ts !== "string" || !isRequest(l)) continue;
    if (mains.has(l.sessionId)) { push(mainReqs, l.sessionId, { ts: l.ts, cost: costOf([l], i.plans, i.rates).cost }); continue; }
    const s = i.tree.chain(l.sessionId).find((x) => owner.has(x));
    if (s !== undefined && owner.get(s)) push(lines, owner.get(s)!, l);
  }
  const mainCost = new Map<string, number>();
  for (const m of mains) {
    const open = raw.filter((r) => r.c.session === m), tasks = [...cs.values()].filter((c) => c.session === m).map((c) => [t(c.lines[0].ts), t(endOf(c.lines))]); // every chain of the session is a task
    for (const [u, c] of apportionMain(mainReqs.get(m) ?? [], (ts) => ({ units: open.filter((r) => t(r.from[0].ts) <= t(ts) && t(ts) <= t(r.end)).map((r) => r.u),
      tasks: tasks.filter(([a, b]) => a <= t(ts) && t(ts) <= b).length }))) mainCost.set(u, c);
  }
  const checks = index(outcomes, "check", "taskId"), spots = index(outcomes.filter((e) => e?.role === "spot"), "review", "of");
  const reviewLines = outcomes.filter((e) => e?.event === "review"), revises = reviewLines.filter((e) => e.outcome === "revise"), escalates = outcomes.filter((e) => e?.event === "escalate");
  const units = raw.map(({ u, c, start, from, ids }): E0v2Unit => {
    const s = from[0], last = from[from.length - 1], first = from.find((l) => l.event === "spawn"), attempt = [...from].reverse().find((l) => l.event === "spawn");
    const vs = attempt ? life(verdicts.get(attempt.taskId), attempt) : [];
    const v = last.event === "refuse" ? "refused" : vs.length ? str(vs[vs.length - 1].verdict) : "";
    const ck = attempt ? life(checks.get(attempt.taskId), attempt) : [];
    const failed = (ck.length > 0 && ck[ck.length - 1].exit !== 0) || (attempt !== undefined && life(spots.get(attempt.taskId), attempt).some((x) => x.outcome === "revise"));
    const cost = costOf(lines.get(u) ?? [], i.plans, i.rates), rv = i.reverts.filter((r) => ids.has(r.branch)).map((r) => r.status);
    return { u, session: c.session, arm: levelOf(s)!, share: shares.get(c.session) ?? NaN, kind: str(s.kind), estTokens: typeof s.estTokens === "number" ? s.estTokens : 0,
      importance: str(s.importance), ability: str(s.ability), planned: str(s.planned), preTreatment: start,
      refused: from.some((l) => l.event === "refuse"), conflicting: from.some((l) => levelOf(l) !== undefined && levelOf(l) !== levelOf(s)),
      cost: cost.cost, exact: cost.exact, untimedLocal: cost.untimedLocal, verdict: v, judged: JUDGED.includes(v), accepted: v === "accepted" && !failed,
      escalated: from.length > 1 || escalates.some((e) => from.some((l) => owns(l, e))),
      revised: revises.some((e) => from.some((l) => owns(l, e) || owns(l, e, "of"))), mainCost: mainCost.get(u) ?? 0,
      reverted7d: rv.includes("reverted") ? "yes" : rv.includes("clean") ? "no" : "n/a",
      member: str(first?.workerMember), preferred: str(first?.preferred), draft: first?.draft === true,
      reviewed: reviewLines.some((e) => from.some((l) => owns(l, e) || owns(l, e, "of"))) };
  });
  return { units, refused: units.filter((x) => x.refused).length, conflicting: units.filter((x) => x.conflicting).length, forced, unplaced, preTreatment: units.reduce((n, x) => n + x.preTreatment, 0) };
}

/** An estimate as-used ÷ cloud-only with its session-clustered bootstrap CI; `ciUnit` the unit-level one (below MIN_CLUSTERS sessions). `dropped` and
 *  `droppedUnit` count the draws left out of them (non-finite: an arm without units, a denominator 0). */
export type Ratio = { est: number; ci: [number, number]; dropped: number; ciUnit?: [number, number]; droppedUnit?: number };
export type E0v2Estimates = {
  perUnit: { adjusted: Ratio; unadjusted: Ratio; /** The covariates used (D110's rule), printed. */ model: string[] };
  perAccepted: Ratio; /** Lin-adjusted ln cost (the same model), over the units that cost > 0: `zeroCost` counts the others per arm. */ geometric: Ratio;
  zeroCost: { asUsed: number; cloudOnly: number }; /** G: main sessions with a unit; m̄: units per session. */ clusters: number; mBar: number; warnings: string[];
  /** Risk differences as-used − cloud-only over all units of each arm (refused units included: ITT). */
  binary: Record<Binary, { diff: number; newcombe: [number, number]; cluster: [number, number]; /** Draws left out of `cluster`. */ dropped: number }>;
};

const MIN_LEVEL = 5, FULL_MODEL = 100;
const avg = (xs: number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;
const armIdx = (u: E0v2Unit): number => (u.arm === "as-used" ? 1 : 0);

/** The levels of a categorical covariate as the design uses them: levels below MIN_LEVEL units in either arm pooled into `other`. */
function pooled(units: readonly E0v2Unit[], of: (u: E0v2Unit) => string): string[] {
  const own = units.map(of), n = new Map<string, [number, number]>(); // units per (level, arm), counted once: the bootstrap runs this B times
  units.forEach((u, i) => { const c = n.get(own[i]) ?? [0, 0]; c[armIdx(u)]++; n.set(own[i], c); });
  return own.map((l) => (n.get(l)!.some((k) => k < MIN_LEVEL) ? "other" : l));
}

/** Dummies of a categorical covariate: pooled levels, the first level (sorted) the reference. */
function dummies(units: readonly E0v2Unit[], name: string, of: (u: E0v2Unit) => string): { label?: string; cols: number[][] } {
  const p = pooled(units, of), levels = [...new Set(p)].sort().slice(1);
  if (!levels.length) return { cols: units.map(() => []) };
  return { label: `${name} (${levels.join(", ")})`, cols: p.map((l) => levels.map((x) => (l === x ? 1 : 0))) };
}

/**
 * Within one of the arms, every pooled kind has one pooled level of `planned`: Lin fits each arm on its own rows, there the planned dummies are
 * sums of the kind dummies and the design is rank-deficient (the whole adjustment would fall back to the plain means, D110). Tested on the
 * pooled labels the design builds, in each arm.
 */
const plannedDeterminedByKind = (units: readonly E0v2Unit[]): boolean => {
  const kind = pooled(units, (u) => u.kind), planned = pooled(units, (u) => u.planned);
  return [0, 1].some((a) => {
    const by = new Map<string, string>();
    return units.every((u, i) => armIdx(u) !== a || (by.get(kind[i]) ?? by.set(kind[i], planned[i]).get(kind[i])) === planned[i]);
  });
};

/**
 * The covariate model (PA1-15, D110): kind and ln(1+estTokens); importance and planned from FULL_MODEL units per arm. `planned` is left out
 * while it is a function of `kind` in an arm (router 0.9.0: a kind that prefers a member plans on it, so from the deploy `planned` may be
 * qwen-fast for exactly those kinds; it is pre-treatment, computed alike in both arms, but collinear with kind there). Periods that straddle the
 * deploy are best read per period (`--since`): within one, the rule decides the same way in every bootstrap draw.
 */
function design(units: readonly E0v2Unit[]): { model: string[]; x: number[][] } {
  const full = [0, 1].every((a) => units.filter((u) => armIdx(u) === a).length >= FULL_MODEL);
  const parts = [dummies(units, "kind", (u) => u.kind), { label: "ln(1+estTokens)", cols: units.map((u) => [Math.log1p(Math.max(0, u.estTokens))]) },
    ...(full ? [dummies(units, "importance", (u) => u.importance), ...(plannedDeterminedByKind(units) ? [] : [dummies(units, "planned", (u) => u.planned)])] : [])];
  return { model: parts.flatMap((p) => (p.label ? [p.label] : [])), x: units.map((_, i) => parts.flatMap((p) => p.cols[i])) };
}

/** Lin's adjusted means; the arms' plain means when a column of the design is absent from an arm (D110: rank-deficient, not adjusted partially). */
function adjust(y: number[], x: number[][], arm: number[]): { means: [number, number]; fellBack: boolean } {
  const f = linFit(y, x, arm);
  return f.dropped ? { means: linMeans(y, x.map(() => []), arm), fellBack: true } : { means: f.means, fellBack: false };
}

/**
 * The point estimates of one sample of units (NaN when an arm is empty or a denominator 0); `fellBack` names the Lin ratios that fell back to
 * the unadjusted mean. The geometric ratio is the same model on ln cost (D110), over the units that cost > 0: ln 0 is undefined, and any
 * floor would decide the ratio (the zero-cost units are counted beside it).
 */
function fits(units: readonly E0v2Unit[]) {
  const A = units.filter((u) => u.arm === "as-used"), C = units.filter((u) => u.arm === "cloud-only"), cost = (us: readonly E0v2Unit[]) => us.map((u) => u.cost);
  const both = A.length > 0 && C.length > 0, arm = units.map(armIdx), x = both ? design(units).x : [];
  const lin = both ? adjust(cost(units), x, arm) : { means: [NaN, NaN] as [number, number], fellBack: false };
  const pos = units.map((_, i) => i).filter((i) => units[i].cost > 0);
  const geo = pos.some((i) => arm[i] === 0) && pos.some((i) => arm[i] === 1)
    ? adjust(pos.map((i) => Math.log(units[i].cost)), pos.map((i) => x[i]), pos.map((i) => arm[i])) : { means: [NaN, NaN] as [number, number], fellBack: false };
  const perAcc = (us: E0v2Unit[]) => cost(us).reduce((s, x) => s + x, 0) / us.filter((u) => u.accepted).length;
  return { adjusted: lin.means[1] / lin.means[0], unadjusted: avg(cost(A)) / avg(cost(C)), perAccepted: perAcc(A) / perAcc(C), geometric: Math.exp(geo.means[1] - geo.means[0]),
    fellBack: { adjusted: lin.fellBack, geometric: geo.fellBack } };
}
const points = (units: readonly E0v2Unit[]) => { const { fellBack, ...p } = fits(units); return p; };

const BINARY = ["accepted", "escalated", "revised", "refused"] as const;
export type Binary = (typeof BINARY)[number];
const MIN_CLUSTERS = 20, DESCRIPTIVE = 200;

/** FNV-1a of the seed text: the bootstrap's PRNG seed. */
const seedOf = (s: string): number => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
const ciOf = (draws: number[]): { ci: [number, number]; dropped: number } => {
  const ok = draws.filter(Number.isFinite);
  return { ci: ok.length ? [quantile(ok, 0.025), quantile(ok, 0.975)] : [NaN, NaN], dropped: draws.length - ok.length };
};
const diffs = (us: readonly E0v2Unit[]): Record<Binary, number> => {
  const A = us.filter((u) => u.arm === "as-used"), C = us.filter((u) => u.arm === "cloud-only");
  const p = (xs: E0v2Unit[], b: Binary) => xs.filter((u) => u[b]).length / xs.length;
  return Object.fromEntries(BINARY.map((b) => [b, p(A, b) - p(C, b)])) as Record<Binary, number>;
};
type Stat = ReturnType<typeof points> & Record<Binary, number>;
const stat = (us: readonly E0v2Unit[]): Stat => ({ ...points(us), ...diffs(us) });

/** B resamples, each drawing `groups.length` groups with replacement (mulberry32 of the seed); each statistic's percentile CI. */
function boot(groups: readonly (readonly E0v2Unit[])[], B: number, seed: string): Record<keyof Stat, { ci: [number, number]; dropped: number }> {
  const rng = mulberry32(seedOf(seed)), draws: Stat[] = [];
  for (let b = 0; b < B; b++) draws.push(stat(groups.flatMap(() => groups[Math.floor(rng() * groups.length)])));
  const keys = Object.keys(draws[0] ?? stat([])) as (keyof Stat)[];
  return Object.fromEntries(keys.map((k) => [k, ciOf(draws.map((d) => d[k]))])) as Record<keyof Stat, { ci: [number, number]; dropped: number }>;
}

/**
 * PA1-16 (D110): as-used ÷ cloud-only of the mean cost per unit, Lin-adjusted and unadjusted, per accepted unit (ratio of sums), geometric;
 * CIs by a bootstrap that resamples main sessions (B, seed); below MIN_CLUSTERS sessions the unit-level CI beside it and a warning.
 * Acceptance, escalation, revision and refusal as risk differences with Newcombe and cluster CIs, descriptive below DESCRIPTIVE units per arm.
 */
export function e0v2(units: readonly E0v2Unit[], o: { B: number; seed: string }): E0v2Estimates {
  const p = stat(units), bySession = new Map<string, E0v2Unit[]>();
  for (const u of units) push(bySession, u.session, u);
  const G = bySession.size, few = G < MIN_CLUSTERS;
  const cl = boot([...bySession.values()], o.B, o.seed), un = few ? boot(units.map((u) => [u]), o.B, o.seed) : undefined;
  const ratio = (k: "adjusted" | "unadjusted" | "perAccepted" | "geometric"): Ratio => ({ est: p[k], ci: cl[k].ci, dropped: cl[k].dropped, ...(un ? { ciUnit: un[k].ci, droppedUnit: un[k].dropped } : {}) });
  const n = (arm: E0bArm, b?: Binary) => units.filter((u) => u.arm === arm && (b === undefined || u[b])).length;
  const fell = fits(units).fellBack, fellNames = [...(fell.adjusted ? ["$/unit"] : []), ...(fell.geometric ? ["geometric"] : [])];
  const warnings = [
    ...(fellNames.length ? [`rank-deficient design (a covariate is absent from an arm): the Lin-adjusted ${fellNames.join(" and ")} ratios are the unadjusted ones`] : []),
    ...(few ? [`${G} main sessions (< ${MIN_CLUSTERS}): the session-clustered CIs are unreliable; the unit-level CIs beside them ignore the clustering`] : []),
    ...(Math.min(n("as-used"), n("cloud-only")) < DESCRIPTIVE ? [`fewer than ${DESCRIPTIVE} units per arm: the binary differences are descriptive`] : []),
  ];
  const binary = Object.fromEntries(BINARY.map((b) => {
    const nc = newcombe(n("as-used", b), n("as-used"), n("cloud-only", b), n("cloud-only"));
    return [b, { diff: p[b], newcombe: [nc.lo, nc.hi], cluster: cl[b].ci, dropped: cl[b].dropped }];
  })) as E0v2Estimates["binary"];
  return { perUnit: { adjusted: ratio("adjusted"), unadjusted: ratio("unadjusted"), model: design(units).model }, perAccepted: ratio("perAccepted"), geometric: ratio("geometric"),
    zeroCost: { asUsed: units.filter((u) => u.arm === "as-used" && !(u.cost > 0)).length, cloudOnly: units.filter((u) => u.arm === "cloud-only" && !(u.cost > 0)).length }, clusters: G, mBar: units.length / G, warnings, binary };
}

/** PA1-17: one block per `cloudOnlyShare` s (the unit's main session line's; a unit without one is in none); its cloud-only units vs s by the
 *  exact binomial test; p < SRM_ALPHA flags it ("trigger may differ between arms"): its ratios are not printed. */
export type SrmBlock = { block: number; n: number; cloudOnly: number; p: number; flagged: boolean };
export const SRM_ALPHA = 0.001;
export function srm(units: readonly E0v2Unit[]): SrmBlock[] {
  const by = new Map<number, E0v2Unit[]>();
  for (const u of units) if (Number.isFinite(u.share)) push(by, u.share, u);
  return [...by].sort(([a], [b]) => a - b).map(([s, us]) => {
    const k = us.filter((u) => u.arm === "cloud-only").length, p = binomTest(k, us.length, s);
    return { block: s, n: us.length, cloudOnly: k, p, flagged: p < SRM_ALPHA };
  });
}

/** PA1-18, per week (from its Monday, UTC): routed lines (`spawn` and `refuse` lines with the counterfactual, `triggered` a boolean),
 *  those whose `planned` is local (`localUp` is written only then), their `localUp` and `triggered` ones (a trigger needs a local plan). */
export type Availability = { week: string; routed: number; plannedLocal: number; up: number; triggered: number };
const weekOf = (ms: number): string => {
  const d = new Date(ms);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};
export function availability(outcomes: readonly any[]): Availability[] {
  const by = new Map<string, Availability>();
  for (const e of outcomes) {
    if ((e?.event !== "spawn" && e?.event !== "refuse") || typeof e.triggered !== "boolean" || typeof e.ts !== "string" || !Number.isFinite(t(e.ts))) continue;
    const w = weekOf(t(e.ts)), a = by.get(w) ?? { week: w, routed: 0, plannedLocal: 0, up: 0, triggered: 0 };
    by.set(w, a);
    a.routed++;
    if (typeof e.localUp === "boolean") { a.plannedLocal++; if (e.localUp) a.up++; }
    if (e.triggered) a.triggered++;
  }
  return [...by.values()].sort((a, b) => (a.week < b.week ? -1 : 1));
}

/** PA1-19: E0b's gate, units per arm (refused ones included); the owner may waive it (D100): PA-1 only reports. */
export const E0B_GATE = 30;
/** One arm's units of a block: counts, mean $ and mean main-session $ per unit, PA-2's revert status within 7 days. */
export type E0bArmRow = { arm: E0bArm; units: number; cost: number; accepted: number; escalated: number; revised: number; refused: number;
  mainCost: number; reverted: { yes: number; no: number; na: number } };
/** A share block (PA1-17); `estimates` only for a block not flagged. `dollars` as E0's (spec §2 "$ measurable"): unless every unit's $ is exact, both $ columns
 *  and the four $ ratios are NaN (as-used holds the local requests: dropping their cost would make it cheaper by construction); the binary rows stay. */
export type E0bBlock = SrmBlock & { dollars: Dollars; rows: E0bArmRow[]; estimates?: E0v2Estimates };
/** The as-used arm by the member the chain started on (PE4). Not the cloud-only arm: its members are the cloud table's, so a split would compare arms by construction. */
export type E0bMemberRow = { member: string; units: number; accepted: number; escalated: number; revised: number };
export type E0bMembers = { rows: E0bMemberRow[]; /** As-used units that started on another member than `planned` (a busy server after `queueMaxSec`, a down member, a cap: contention among them). */ contention: number };
/** As-used units whose kind prefers a member (`preferred`), by draft × started on the preferred member (Q3: review-revise and escalation rates). `reviewed`
 *  is the denominator of `revised`: an unreviewed unit cannot be revised. Started on the preferred member is post-treatment (a busy server sends it elsewhere): descriptive. */
export type E0bDraftCell = { draft: boolean; onPreferred: boolean; units: number; reviewed: number; revised: number; escalated: number };
export type E0bDrafts = E0bDraftCell[];
export type E0bSection = { members: E0bMembers; drafts: E0bDrafts; gate: { met: boolean; cloudOnly: number; asUsed: number }; units: number; clusters: number; refused: number; conflicting: number;
  forced: number; unplaced: number; preTreatment: number; /** Units whose main session line has no share: in no block. */ noShare: number; blocks: E0bBlock[]; availability: Availability[] };

const armRow = (us: readonly E0v2Unit[], arm: E0bArm): E0bArmRow => {
  const a = us.filter((u) => u.arm === arm), n = (f: (u: E0v2Unit) => boolean) => a.filter(f).length;
  return { arm, units: a.length, cost: avg(a.map((u) => u.cost)), accepted: n((u) => u.accepted), escalated: n((u) => u.escalated),
    revised: n((u) => u.revised), refused: n((u) => u.refused), mainCost: avg(a.map((u) => u.mainCost)),
    reverted: { yes: n((u) => u.reverted7d === "yes"), no: n((u) => u.reverted7d === "no"), na: n((u) => u.reverted7d === "n/a") } };
};

function membersOf(us: readonly E0v2Unit[]): E0bMembers {
  const a = us.filter((u) => u.arm === "as-used" && u.member !== ""), by = new Map<string, E0v2Unit[]>();
  for (const u of a) by.set(u.member, [...(by.get(u.member) ?? []), u]);
  const rows = [...by].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)).map(([member, g]): E0bMemberRow => ({ member, units: g.length, accepted: g.filter((u) => u.accepted).length,
    escalated: g.filter((u) => u.escalated).length, revised: g.filter((u) => u.revised).length }));
  return { rows, contention: a.filter((u) => u.planned !== "" && u.planned !== u.member).length };
}
function draftsOf(us: readonly E0v2Unit[]): E0bDrafts {
  const p = us.filter((u) => u.arm === "as-used" && u.preferred !== "");
  return [[true, true], [true, false], [false, true], [false, false]].map(([draft, onPreferred]): E0bDraftCell => {
    const g = p.filter((u) => u.draft === draft && (u.preferred === u.member) === onPreferred);
    return { draft, onPreferred, units: g.length, reviewed: g.filter((u) => u.reviewed).length, revised: g.filter((u) => u.revised).length, escalated: g.filter((u) => u.escalated).length };
  });
}

const BLANK: Ratio = { est: NaN, ci: [NaN, NaN], dropped: 0 };
const blankDollars = (e: E0v2Estimates): E0v2Estimates => ({ ...e, perUnit: { ...e.perUnit, adjusted: BLANK, unadjusted: BLANK }, perAccepted: BLANK, geometric: BLANK });

/** `### E0b (triggered task chains)`'s data: the gate over every unit, the SRM blocks with their rows and (not flagged) estimates, availability. */
export function e0bSection(us: E0v2Units, avail: readonly Availability[], o: { B: number; seed: string }): E0bSection {
  const n = (arm: E0bArm) => us.units.filter((u) => u.arm === arm).length;
  const blocks = srm(us.units).map((b): E0bBlock => {
    const bu = us.units.filter((u) => u.share === b.block);
    const dollars: Dollars = { measurable: bu.every((u) => u.exact), untimedLocal: bu.reduce((s, u) => s + u.untimedLocal, 0) };
    const rows = E0B_ARMS.map((a) => armRow(bu, a)).map((r) => (dollars.measurable ? r : { ...r, cost: NaN, mainCost: NaN }));
    const est = b.flagged ? undefined : e0v2(bu, { B: o.B, seed: `${o.seed}:${b.block}` });
    return { ...b, dollars, rows, ...(est ? { estimates: dollars.measurable ? est : blankDollars(est) } : {}) };
  });
  return { members: membersOf(us.units), drafts: draftsOf(us.units), gate: { met: n("cloud-only") >= E0B_GATE && n("as-used") >= E0B_GATE, cloudOnly: n("cloud-only"), asUsed: n("as-used") }, units: us.units.length,
    clusters: new Set(us.units.map((u) => u.session)).size, refused: us.refused, conflicting: us.conflicting, forced: us.forced, unplaced: us.unplaced, preTreatment: us.preTreatment,
    noShare: us.units.filter((u) => !Number.isFinite(u.share)).length, blocks, availability: [...avail] };
}
