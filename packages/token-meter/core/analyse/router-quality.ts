// Router quality: review runs (PA2-1), merge episodes (PA2-2). Units are runs and episodes, not attempts or lines (M3).
import { ROLES } from "../contract.ts";
import { wilson, type Prop } from "../stats.ts";

export type ReviewRow = { role: string; attempts: number; runs: number; outcomes: Record<string, number>; firstApprove: Prop; fallback: number };
export type MergeSection = { byOutcome: Array<{ outcome: string; reason: string; requests: number }>; branches: number; merged: number; firstMerged: Prop; requestsPerMerged: number };

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** A review run is an attempt-1 line (attempt absent = 1); a line of attempt ≥ 2 is a fallback attempt. Roles: `roles` order, then the others by name. */
export function reviewsOf(outcomes: readonly any[], roles: readonly string[] = ROLES): { rows: ReviewRow[]; inconsistent: number } {
  const by = new Map<string, any[]>();
  let inconsistent = 0;
  for (const l of outcomes) {
    if (l?.event !== "review") continue;
    if (l.inconsistent === true) inconsistent++;
    by.set(str(l.role), [...(by.get(str(l.role)) ?? []), l]);
  }
  const order = [...roles.filter((r) => by.has(r)), ...[...by.keys()].filter((r) => !roles.includes(r)).sort(cmp)];
  const rows = order.map((role): ReviewRow => {
    const ls = by.get(role)!, firsts = ls.filter((l) => !(l.attempt >= 2)), counts: Record<string, number> = {};
    for (const l of ls) counts[str(l.outcome)] = (counts[str(l.outcome)] ?? 0) + 1;
    return { role, attempts: ls.length, runs: firsts.length, outcomes: counts, firstApprove: wilson(firsts.filter((l) => l.outcome === "approve").length, firsts.length), fallback: ls.length - firsts.length };
  });
  return { rows, inconsistent };
}

/** Merge requests; a branch name can be reused after a `merged` line, so a merged line closes an episode (keyed by repoId, else repo, and the branch). */
export function mergesOf(outcomes: readonly any[]): MergeSection {
  const lines = outcomes.filter((l) => l?.event === "merge").sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  const requests = new Map<string, { outcome: string; reason: string; requests: number }>();
  const open = new Map<string, { requests: number; first: boolean }>(), episodes: Array<{ requests: number; first: boolean; merged: boolean }> = [];
  for (const l of lines) {
    const outcome = str(l.outcome), reason = str(l.reason) || "–", k = `${outcome}\0${reason}`;
    (requests.get(k) ?? requests.set(k, { outcome, reason, requests: 0 }).get(k)!).requests++;
    if (!str(l.taskId)) continue;
    const key = `${str(l.repoId) || str(l.repo)}\0${l.taskId}`, e = open.get(key) ?? { requests: 0, first: outcome === "merged" };
    e.requests++;
    if (outcome === "merged") { open.delete(key); episodes.push({ ...e, merged: true }); }
    else open.set(key, e);
  }
  for (const e of open.values()) episodes.push({ ...e, merged: false });
  const merged = episodes.filter((e) => e.merged);
  return {
    byOutcome: [...requests.values()].sort((a, b) => cmp(a.outcome, b.outcome) || cmp(a.reason, b.reason)),
    branches: episodes.length, merged: merged.length, firstMerged: wilson(merged.filter((e) => e.first).length, episodes.length),
    requestsPerMerged: merged.length ? merged.reduce((s, e) => s + e.requests, 0) / merged.length : NaN,
  };
}
