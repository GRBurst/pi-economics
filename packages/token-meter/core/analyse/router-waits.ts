// The `## Router waits` data (pa34 PA-3, spec §2, §4): the waits of the router's local queue (`lqueue`) and merge queue (`mqueue`), and the
// router's quota-wait lines (`quota`, source quota-wait) against the meter's quota-wait lines. Descriptive: no arms, no rates, no verdict
// (pa34 D10). Pure; callers pass the period's lines (and the tree and snapshots of the whole log).
import { LISTS } from "../contract.ts";
import { quantile } from "../stats.ts";
import { type Snapshots, type Tree } from "./router-sessions.ts";

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** A wait in ms: a finite number ≥ 0 (a line without one is *untimed*). */
const ms = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
const id = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
/** A router list of ENUMS_V2 (core/router-lists.json) as strings. */
const list = (key: string): string[] => (LISTS.ENUMS_V2[key] ?? []).map(String);
const of = (outcomes: readonly any[], event: string): any[] => outcomes.filter((l) => l !== null && typeof l === "object" && l.event === event);

export type Dist = { n: number; totalMs: number; median: number; p90: number; max: number };
/** Count, total, median and p90 (nearest rank) and max of a list of waits; empty: n 0, total 0, NaN cells. */
export const dist = (xs: number[]): Dist => ({ n: xs.length, totalMs: xs.reduce((s, x) => s + x, 0), median: quantile(xs, 0.5), p90: quantile(xs, 0.9), max: xs.length ? Math.max(...xs) : NaN });
/** The values of `seen` in the order of a router list, then the others by name, then `?` (absent or not a string). */
export function ordered(list: readonly string[], seen: Iterable<unknown>): string[] {
  const set = new Set<string>(), rest = new Set<string>();
  let none = false;
  for (const v of seen) {
    if (typeof v !== "string" || v === "") none = true;
    else if (list.includes(v)) set.add(v);
    else rest.add(v);
  }
  return [...list.filter((k) => set.has(k)), ...[...rest].sort(cmp), ...(none ? ["?"] : [])];
}

export type LqueueRow = { waiter: string; outcome: string } & Dist;
export type Lqueue = {
  rows: LqueueRow[];
  /** The holder columns: the router's holders, unknown ones by name, `–` = holder not logged (always last). */
  holderOrder: string[]; holders: Array<{ waiter: string; cells: Record<string, number> }>;
  /** Main sessions that waited (distinct `sessionId` of the timed lines) and their total wait: median and max; `noSession`: timed lines without one. */
  sessions: number; perSession: { median: number; max: number }; noSession: number;
  /** Lines without a usable `waitedMs`: in no row, no holder cell, no session. */
  untimed: number;
};

/** PA3-1. Undefined iff the period has no `lqueue` line. */
export function lqueueOf(outcomes: readonly any[]): Lqueue | undefined {
  const lines = of(outcomes, "lqueue");
  if (!lines.length) return undefined;
  const timed = lines.filter((l) => ms(l.waitedMs) !== undefined);
  const waiters = ordered(list("lqueue.waiter"), timed.map((l) => l.waiter)), outcomesSeen = ordered(list("lqueue.outcome"), timed.map((l) => l.outcome));
  const key = (v: unknown): string => (typeof v === "string" && v !== "" ? v : "?");
  const rows: LqueueRow[] = [];
  for (const w of waiters) for (const o of outcomesSeen) {
    const xs = timed.filter((l) => key(l.waiter) === w && key(l.outcome) === o).map((l) => ms(l.waitedMs)!);
    if (xs.length) rows.push({ waiter: w, outcome: o, ...dist(xs) });
  }
  const known = list("lqueue.holder");
  const unknown = ordered(known, timed.map((l) => l.holder).filter((h) => typeof h === "string" && h !== "")).filter((h) => !known.includes(h));
  const columns = [...known, ...unknown, "–"]; // every listed holder (a fixed table), the unknown ones seen, then `holder not logged`
  const holders = waiters.map((w) => ({ waiter: w, cells: Object.fromEntries(columns.map((h) => [h, timed.filter((l) => key(l.waiter) === w && (typeof l.holder === "string" && l.holder !== "" ? l.holder : "–") === h).length])) }));
  const bySession = new Map<string, number>();
  for (const l of timed) if (id(l.sessionId)) bySession.set(l.sessionId, (bySession.get(l.sessionId) ?? 0) + ms(l.waitedMs)!);
  const totals = [...bySession.values()];
  return { rows, holderOrder: columns, holders, sessions: bySession.size, perSession: { median: quantile(totals, 0.5), max: totals.length ? Math.max(...totals) : NaN },
    noSession: timed.filter((l) => !id(l.sessionId)).length, untimed: lines.length - timed.length };
}

export type MqueueRow = { outcome: string; rereview: number } & Dist;
export type Mqueue = { rows: MqueueRow[]; untimed: number };
/** PA3-2: turns of the merge queue by outcome (the router's order, others after), their `waitMs`, and the re-review turns. Undefined iff no `mqueue` line. */
export function mqueueOf(outcomes: readonly any[]): Mqueue | undefined {
  const lines = of(outcomes, "mqueue");
  if (!lines.length) return undefined;
  const timed = lines.filter((l) => ms(l.waitMs) !== undefined), key = (v: unknown): string => (typeof v === "string" && v !== "" ? v : "?");
  const rows = ordered(list("mqueue.outcome"), timed.map((l) => l.outcome)).map((o) => {
    const ls = timed.filter((l) => key(l.outcome) === o);
    return { outcome: o, rereview: ls.filter((l) => l.rereview === true).length, ...dist(ls.map((l) => ms(l.waitMs)!)) };
  });
  return { rows, untimed: lines.length - timed.length };
}

// ── PA3-3: the router's quota-wait lines against the meter's (spec §2: QW lines, match) ──
export const MATCH_MS = 60_000;
const PHASES = ["start", "end", "skip"] as const;
export type QuotaPhaseRow = { phase: (typeof PHASES)[number]; meter: number; router: number; matched: number; meterOnlyLocalFirst: number; meterOnlyOther: number; routerOnly: number };
export type QuotaMatch = { rows: QuotaPhaseRow[]; /** Matched ends with a `waitedMs` on both sides that differ. */ waitedDiff: { n: number; sumAbsMs: number } };
const at = (l: any): number => Date.parse(l.ts);
const isPhase = (v: unknown): boolean => PHASES.includes(v as never);
const win = (v: unknown): string => (typeof v === "string" ? v : "");

/**
 * The period's meter lines of kind quota-wait against the router's `quota` lines of source quota-wait: one to one, greedy in the meter's time order;
 * among the router lines that fit (provider, phase, window, resetAt when both carry one, the main session named by the router, within 60 s) the one
 * written by the meter line's own waiter (`main` for the root, else the child's name from its spawn line, else its session id: followers of one
 * episode must not cross, pa34 L3), then the nearest in time, then the earlier. `all`: the lines the spawn names are read from (default `outcomes`).
 * The meter lines are the UNFILTERED meter (isRequestLine drops them, pa34 L2). Undefined iff neither side has a line.
 */
export function reconcileQuota(meter: readonly any[], outcomes: readonly any[], tree: Tree, snaps: Snapshots, all: readonly any[] = outcomes): QuotaMatch | undefined {
  const m = meter.filter((l) => l?.kind === "quota-wait" && isPhase(l.phase) && id(l.provider) && id(l.sessionId) && !Number.isNaN(at(l))).sort((a, b) => at(a) - at(b));
  const r = of(outcomes, "quota").filter((l) => l.source === "quota-wait" && isPhase(l.kind) && !Number.isNaN(at(l)));
  if (!m.length && !r.length) return undefined;
  const names = new Map<string, string>();
  for (const l of of(all, "spawn")) if (id(l.sessionId) && id(l.taskId)) names.set(l.sessionId, l.taskId);
  const waiter = (sid: string): string => (tree.root(sid) === sid ? "main" : names.get(sid) ?? sid);
  const localFirst = new Set(snaps.sessions.filter((s) => s.profile === "local-first").map((s) => s.id));
  const fits = (a: any, b: any): boolean => a.provider === b.provider && a.phase === b.kind && win(a.window) === win(b.window)
    && !(id(a.resetAt) && id(b.resetAt) && a.resetAt !== b.resetAt) && (!id(b.sessionId) || tree.root(a.sessionId) === b.sessionId) && Math.abs(at(a) - at(b)) <= MATCH_MS;
  const free = new Set(r);
  const rows = PHASES.map((phase): QuotaPhaseRow => ({ phase, meter: 0, router: r.filter((l) => l.kind === phase).length, matched: 0, meterOnlyLocalFirst: 0, meterOnlyOther: 0, routerOnly: 0 }));
  const row = (p: string): QuotaPhaseRow => rows.find((x) => x.phase === p)!;
  const waitedDiff = { n: 0, sumAbsMs: 0 };
  for (const a of m) {
    const x = row(a.phase), name = waiter(a.sessionId);
    x.meter++;
    const best = [...free].filter((b) => fits(a, b)).sort((b, c) => Number(c.taskId === name) - Number(b.taskId === name) || Math.abs(at(a) - at(b)) - Math.abs(at(a) - at(c)) || at(b) - at(c))[0];
    if (best === undefined) { x[localFirst.has(tree.root(a.sessionId)) ? "meterOnlyLocalFirst" : "meterOnlyOther"]++; continue; }
    free.delete(best);
    x.matched++;
    if (a.phase === "end" && ms(a.waitedMs) !== undefined && ms(best.waitedMs) !== undefined && a.waitedMs !== best.waitedMs) { waitedDiff.n++; waitedDiff.sumAbsMs += Math.abs(a.waitedMs - best.waitedMs); }
  }
  for (const b of free) row(b.kind).routerOnly++;
  return { rows, waitedDiff };
}

export type RouterWaits = { lqueue?: Lqueue; mqueue?: Mqueue; quota?: QuotaMatch };
/** The `## Router waits` data of the period (callers pass the period's lines and the tree and snapshots of the whole log). */
export const routerWaits = (i: { meter: readonly any[]; outcomes: readonly any[]; tree: Tree; snaps: Snapshots; all?: readonly any[] }): RouterWaits => {
  const lqueue = lqueueOf(i.outcomes), mqueue = mqueueOf(i.outcomes), quota = reconcileQuota(i.meter, i.outcomes, i.tree, i.snaps, i.all);
  return { ...(lqueue && { lqueue }), ...(mqueue && { mqueue }), ...(quota && { quota }) };
};
