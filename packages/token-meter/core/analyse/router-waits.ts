// The `## Router waits` data (pa34 PA-3, spec §2, §4): the waits of the router's local queue (`lqueue`) and merge queue (`mqueue`), and the
// router's quota-wait lines (`quota`, source quota-wait) against the meter's quota-wait lines. Descriptive: no arms, no rates, no verdict
// (pa34 D10). Pure; callers pass the period's lines (and the tree and snapshots of the whole log).
import { LISTS } from "../contract.ts";
import { quantile } from "../stats.ts";

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** A wait in ms: a finite number ≥ 0 (a line without one is *untimed*). */
const ms = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
const id = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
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
  const E = LISTS.ENUMS_V2, timed = lines.filter((l) => ms(l.waitedMs) !== undefined);
  const waiters = ordered(E["lqueue.waiter"] ?? [], timed.map((l) => l.waiter)), outcomesSeen = ordered(E["lqueue.outcome"] ?? [], timed.map((l) => l.outcome));
  const key = (v: unknown): string => (typeof v === "string" && v !== "" ? v : "?");
  const rows: LqueueRow[] = [];
  for (const w of waiters) for (const o of outcomesSeen) {
    const xs = timed.filter((l) => key(l.waiter) === w && key(l.outcome) === o).map((l) => ms(l.waitedMs)!);
    if (xs.length) rows.push({ waiter: w, outcome: o, ...dist(xs) });
  }
  const known = E["lqueue.holder"] ?? [];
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
  const rows = ordered(LISTS.ENUMS_V2["mqueue.outcome"] ?? [], timed.map((l) => l.outcome)).map((o) => {
    const ls = timed.filter((l) => key(l.outcome) === o);
    return { outcome: o, rereview: ls.filter((l) => l.rereview === true).length, ...dist(ls.map((l) => ms(l.waitMs)!)) };
  });
  return { rows, untimed: lines.length - timed.length };
}
