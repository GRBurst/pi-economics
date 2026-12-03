// The units of the router sections (PA1-2, PA1-3): cost of a set of lines, a routed task with its router-corroborated verdict, a session
// with its tasks. Pure; costs come from the period's lines, snapshots and the tree from all logs (PA spec P8).
import { billingOfLine, type Plans } from "../plans.ts";
import { convert } from "./local.ts";
import { taskRows } from "./delegation.ts";
import { byTs, isRequest, push } from "./logs.ts";
import { parseArms, type Snapshot, type Snapshots, type Tree } from "./router-sessions.ts";
import { apiUsd } from "./units.ts";

const MS_H = 3_600_000;

/** `cost` = `usd` (non-local request lines) + local hours × rate converted to USD; `exact` = every local line is costed in $ (spec §2 "cost(L)"). */
export type Cost = { cost: number; usd: number; localH: number; localConverted: boolean; untimedLocal: number; exact: boolean };

export function costOf(lines: readonly any[], plans: Plans, rates: Readonly<Record<string, number>>): Cost {
  let usd = 0, untimedLocal = 0, localUsd = 0, localH = 0, localConverted = true;
  const hours = new Map<string, number>();
  for (const l of lines) {
    if (!isRequest(l)) continue;
    if (billingOfLine(l, plans) !== "local") { usd += apiUsd(l); continue; }
    const h = typeof l.durationMs === "number" && Number.isFinite(l.durationMs) && l.durationMs >= 0 ? l.durationMs / MS_H : undefined;
    if (h === undefined) untimedLocal++;
    hours.set(String(l.provider), (hours.get(String(l.provider)) ?? 0) + (h ?? 0));
  }
  for (const [provider, h] of hours) {
    localH += h;
    const rate = Object.hasOwn(plans, provider) ? plans[provider]!.rate : undefined;
    const converted = rate === undefined ? undefined : convert(h * rate.amount, rate.currency, "USD", rates);
    if (converted === undefined) localConverted = false; else localUsd += converted;
  }
  return { cost: localConverted ? usd + localUsd : usd, usd, localH, localConverted, untimedLocal, exact: localConverted && untimedLocal === 0 };
}

/** A spawn line's arms but E0b's: E0 v2 draws per task chain (unit `chain`, its own section, e0v2.ts), never a child-unit factor, so no reader of
 *  TaskUnit.arms (factor tables, the forced spawns left out of them) sees it (PE3.T21a). */
const childArms = (l: any): Record<string, string> => Object.fromEntries(Object.entries(parseArms(l.arms).arms).filter(([f]) => f !== "E0b"));
export type TaskUnit = { taskId: string; session: string; /** The spawn line's own arms (child-unit factors). */ arms: Record<string, string>; cost: number; exact: boolean; untimedLocal: number;
  judged: boolean; /** Router-corroborated (spec §2): the parent accepted, the router's check passed, no spot review asked for a revision. */ accepted: boolean; routerChecked: boolean };

const JUDGED = ["accepted", "partial", "rejected"];
const since = (e: any, spawnTs: string): boolean => Date.parse(e.ts) >= Date.parse(spawnTs);

/**
 * One unit per routed task (taskRows cls "routed"), but a forced spawn and a ticket spawn (overseer, fixer: no verdict slot, their cost stays in the
 * session). Verdict, check (the last one since the spawn) and spot review (R2 forward fixture: `role: "spot"`, `of`) as in spec §2. Cost: the
 * child's subtree without the subtrees of routed tasks nested in it (each is its own unit).
 */
export function taskUnits(meter: readonly any[], outcomes: readonly any[], tree: Tree, plans: Plans, rates: Readonly<Record<string, number>>): TaskUnit[] {
  const rows = taskRows([...meter], [...outcomes]).filter((r) => r.cls === "routed" && r.spawn.forced !== true && r.spawn.ticket === undefined);
  const children = new Set(rows.map((r) => r.spawn.sessionId).filter((s) => typeof s === "string"));
  // child session → the meter lines of its subtree, but those of a routed task nested in it: a line counts to its nearest task (M8), never twice
  const lines = new Map<string, any[]>();
  for (const l of meter) {
    const s = typeof l?.sessionId === "string" ? tree.chain(l.sessionId).find((x) => children.has(x)) : undefined;
    if (s !== undefined) push(lines, s, l);
  }
  const checksOf = new Map<unknown, any[]>(), spotsOf = new Map<unknown, any[]>(); // indexed once: by taskId, by `of`
  for (const x of outcomes) {
    if (x?.event === "check") push(checksOf, x.taskId, x);
    else if (x?.event === "review" && x.role === "spot") push(spotsOf, x.of, x);
  }
  return rows.map((r) => {
    const e = r.spawn, checks = (checksOf.get(r.taskId) ?? []).filter((x) => since(x, e.ts)).sort(byTs);
    const spots = (spotsOf.get(r.taskId) ?? []).filter((x) => since(x, e.ts));
    const judged = r.verdict !== undefined && JUDGED.includes(r.verdict);
    // Any spot `revise` fails the task, an advisory one (`binding: false`) too: `binding` says whether a verdict stops a merge, and a spot review of an
    // accepted task is a quality signal, not a gate. Whether an advisory spot `revise` should count is the analysis plan's call (open); `of` is written from router 0.5.0 (spot-checks of ungated children).
    const failed = (checks.length > 0 && checks[checks.length - 1].exit !== 0) || spots.some((x) => x.outcome === "revise");
    const c = costOf(typeof e.sessionId === "string" ? lines.get(e.sessionId) ?? [] : [], plans, rates);
    return { taskId: r.taskId, session: tree.root(String(e.parentSessionId)), arms: childArms(e), cost: c.cost, exact: c.exact, untimedLocal: c.untimedLocal,
      judged, accepted: r.verdict === "accepted" && !failed, routerChecked: checks.length > 0 || spots.length > 0 };
  });
}

export type SessionUnit = { snap: Snapshot; cost: number; exact: boolean; untimedLocal: number; tasks: TaskUnit[];
  /** Forced spawns of the session in the period, and the cost of their subtrees (out of `cost`). */ forced: number; forcedCost: number };

/**
 * One unit per active session (spec §2 active(s)): a snapshot (not in X_arms) with a request line of its tree in the period, or a `session` line
 * in it. `meter` and `outcomes` are the period's, `snaps` and `tree` come from all logs (PA spec P8).
 */
export function sessionUnits(i: { meter: readonly any[]; outcomes: readonly any[]; snaps: Snapshots; tree: Tree; plans: Plans; rates: Readonly<Record<string, number>> }): SessionUnit[] {
  const { tree } = i, known = new Set(i.snaps.sessions.map((s) => s.id));
  const own = new Map<string, any[]>(), inForced = new Map<string, any[]>(), started = new Set<string>();
  for (const l of i.meter) {
    if (typeof l?.sessionId !== "string") continue;
    const s = tree.root(l.sessionId);
    if (known.has(s)) push(tree.inForced(l.sessionId) ? inForced : own, s, l);
  }
  for (const e of i.outcomes) if (e?.event === "session" && typeof e.taskId === "string") started.add(e.taskId);
  const tasks = new Map<string, TaskUnit[]>();
  for (const t of taskUnits(i.meter, i.outcomes, tree, i.plans, i.rates)) push(tasks, t.session, t);
  const forced = new Map<string, number>();
  for (const e of i.outcomes) if (e?.event === "spawn" && e.forced === true && typeof e.parentSessionId === "string") forced.set(tree.root(e.parentSessionId), (forced.get(tree.root(e.parentSessionId)) ?? 0) + 1);
  return i.snaps.sessions.filter((s) => (own.get(s.id) ?? []).some(isRequest) || started.has(s.id)).sort((a, b) => (a.id < b.id ? -1 : 1)).map((snap) => {
    const c = costOf(own.get(snap.id) ?? [], i.plans, i.rates);
    return { snap, cost: c.cost, exact: c.exact, untimedLocal: c.untimedLocal, tasks: tasks.get(snap.id) ?? [], forced: forced.get(snap.id) ?? 0, forcedCost: costOf(inForced.get(snap.id) ?? [], i.plans, i.rates).cost };
  });
}
