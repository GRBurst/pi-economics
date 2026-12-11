// E1 re-prefill (PA1-10): how large the uncached input of local requests is, split by whether the request follows another session's on
// the same provider. One llama slot processes in end order, so the predecessor is the previous request by `ts` (PA spec D11).
import { billingOfLine, type Plans } from "../plans.ts";
import { isRequest, push, type Period } from "./logs.ts";
import { quantile, wilson, type Prop } from "../stats.ts";
import { versionCmp, type Snapshots, type Tree } from "./router-sessions.ts";

export type E1Req = { ts: string; period: "before" | "after" | "all"; version: string; followsOther: boolean; /** The previous local request of the provider ran another model (a swap on a shared server; router 0.9.0: fast and deep share one). */ followsOtherModel: boolean; /** `provider/model` of the request: a model switch and a deploy separate in the cells without a date. */ model: string; input: number;
  promptMs?: number; cacheN?: number; promptN?: number; /** All four llama timings (promptMs, genMs, cacheN, promptN) are on the line. */ timed: boolean };

const numeric = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const inRange = (ts: string, p: Period): boolean => (p.since === undefined || ts.slice(0, 10) >= p.since) && (p.until === undefined || ts.slice(0, 10) <= p.until);

/**
 * The local requests of the period with a numeric `input`, classified. Every local request of the provider in `allMeter` (with or without `input`,
 * in or out of the period) is a predecessor candidate: the latest with a `ts` strictly less than the request's. The send time `ts − durationMs`
 * is not used: it includes the queue wait.
 */
export function e1Requests(allMeter: readonly any[], period: Period, plans: Plans, tree: Tree, snaps: Snapshots, splitAt?: string): E1Req[] {
  const local = allMeter.filter((l) => isRequest(l) && typeof l.ts === "string" && !Number.isNaN(Date.parse(l.ts)) && billingOfLine(l, plans) === "local");
  const byProvider = new Map<string, Array<{ t: number; session: unknown; model: unknown }>>();
  for (const l of local) push(byProvider, String(l.provider), { t: Date.parse(l.ts), session: l.sessionId as unknown, model: l.model as unknown });
  for (const xs of byProvider.values()) xs.sort((a, b) => a.t - b.t);
  const split = splitAt === undefined ? NaN : Date.parse(splitAt), version = new Map(Object.entries(snaps.versions ?? Object.fromEntries(snaps.sessions.map((s) => [s.id, s.version])))); // X_arms sessions too
  const predecessor = (provider: string, t: number) => {
    const xs = byProvider.get(provider)!;
    let lo = 0, hi = xs.length; // first index with xs[i].t >= t
    while (lo < hi) { const mid = (lo + hi) >> 1; if (xs[mid].t < t) lo = mid + 1; else hi = mid; }
    return lo > 0 ? xs[lo - 1] : undefined;
  };
  return local.filter((l) => numeric(l.input) !== undefined && inRange(l.ts, period)).map((l) => {
    const pred = predecessor(String(l.provider), Date.parse(l.ts)), t = Date.parse(l.ts);
    return { ts: l.ts, period: Number.isNaN(split) ? "all" : t < split ? "before" : "after", version: (typeof l.sessionId === "string" && version.get(tree.root(l.sessionId))) || "–",
      followsOther: pred !== undefined && pred.session !== l.sessionId, followsOtherModel: pred !== undefined && pred.model !== l.model, model: `${l.provider}/${l.model}`, input: l.input, promptMs: numeric(l.promptMs), cacheN: numeric(l.cacheN), promptN: numeric(l.promptN),
      timed: ["promptMs", "genMs", "cacheN", "promptN"].every((k) => numeric(l[k]) !== undefined) };
  });
}

export type E1Cell = { period: string; version: string; followsOther: boolean; followsOtherModel: boolean; model: string; requests: number; median: number; p90: number; /** Requests with `input` above 20000. */ large: Prop;
  /** Median `promptMs` (NaN without any) and prefix reuse Σ cacheN ÷ Σ (cacheN + promptN) over the lines carrying them (NaN without any). */ promptMedian: number; prefixReuse: number };
export type E1Section = { splitAt?: string; cells: E1Cell[]; coverage: Array<{ period: string; timed: number; requests: number }> };

const LARGE = 20_000, PERIODS = ["before", "after", "all"];
const defined = (xs: Array<number | undefined>): number[] => xs.filter((x): x is number => x !== undefined);

/** Cells per period × version × model × follows-other × follows-other-model (nearest-rank quantiles, M7), and the per-period coverage of the timings. */
export function e1(reqs: readonly E1Req[], splitAt?: string): E1Section {
  const cells = new Map<string, E1Req[]>();
  for (const r of reqs) push(cells, JSON.stringify([r.period, r.version, r.model, r.followsOther, r.followsOtherModel]), r);
  const rows = [...cells.values()].map((rs): E1Cell => {
    const both = rs.filter((r) => r.cacheN !== undefined && r.promptN !== undefined), reused = both.reduce((s, r) => s + r.cacheN!, 0), all = both.reduce((s, r) => s + r.cacheN! + r.promptN!, 0);
    return { period: rs[0].period, version: rs[0].version, followsOther: rs[0].followsOther, followsOtherModel: rs[0].followsOtherModel, model: rs[0].model, requests: rs.length, median: quantile(rs.map((r) => r.input), 0.5), p90: quantile(rs.map((r) => r.input), 0.9),
      large: wilson(rs.filter((r) => r.input > LARGE).length, rs.length), promptMedian: quantile(defined(rs.map((r) => r.promptMs)), 0.5), prefixReuse: all > 0 ? reused / all : NaN };
  }).sort((a, b) => PERIODS.indexOf(a.period) - PERIODS.indexOf(b.period) || versionCmp(a.version, b.version) || (a.model < b.model ? -1 : a.model > b.model ? 1 : 0) || Number(b.followsOther) - Number(a.followsOther) || Number(a.followsOtherModel) - Number(b.followsOtherModel));
  const coverage = PERIODS.filter((p) => reqs.some((r) => r.period === p)).map((period) => ({ period, timed: reqs.filter((r) => r.period === period && r.timed).length, requests: reqs.filter((r) => r.period === period).length }));
  return { splitAt: splitAt !== undefined && !Number.isNaN(Date.parse(splitAt)) ? splitAt : undefined, cells: rows, coverage };
}
