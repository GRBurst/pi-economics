// E1 re-prefill (PA1-10): how large the uncached input of local requests is, split by whether the request follows another session's on
// the same provider. One llama slot processes in end order, so the predecessor is the previous request by `ts` (PA spec D11).
import { billingOfLine, type Plans } from "../plans.ts";
import { isRequest, type Period } from "./logs.ts";
import { type Snapshots, type Tree } from "./router-sessions.ts";

export type E1Req = { ts: string; period: "before" | "after" | "all"; version: string; followsOther: boolean; input: number;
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
  const byProvider = new Map<string, Array<{ t: number; session: unknown }>>();
  for (const l of local) (byProvider.get(String(l.provider)) ?? byProvider.set(String(l.provider), []).get(String(l.provider))!).push({ t: Date.parse(l.ts), session: l.sessionId });
  for (const xs of byProvider.values()) xs.sort((a, b) => a.t - b.t);
  const split = splitAt === undefined ? NaN : Date.parse(splitAt), version = new Map(snaps.sessions.map((s) => [s.id, s.version]));
  const predecessor = (provider: string, t: number) => {
    const xs = byProvider.get(provider)!;
    let lo = 0, hi = xs.length; // first index with xs[i].t >= t
    while (lo < hi) { const mid = (lo + hi) >> 1; if (xs[mid].t < t) lo = mid + 1; else hi = mid; }
    return lo > 0 ? xs[lo - 1] : undefined;
  };
  return local.filter((l) => numeric(l.input) !== undefined && inRange(l.ts, period)).map((l) => {
    const pred = predecessor(String(l.provider), Date.parse(l.ts)), t = Date.parse(l.ts);
    return { ts: l.ts, period: Number.isNaN(split) ? "all" : t < split ? "before" : "after", version: (typeof l.sessionId === "string" && version.get(tree.root(l.sessionId))) || "–",
      followsOther: pred !== undefined && pred.session !== l.sessionId, input: l.input, promptMs: numeric(l.promptMs), cacheN: numeric(l.cacheN), promptN: numeric(l.promptN),
      timed: ["promptMs", "genMs", "cacheN", "promptN"].every((k) => numeric(l[k]) !== undefined) };
  });
}
