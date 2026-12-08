// Fold ledger of pi-analyse: what each detected fold earned or cost in cache dollars. Pure.
//
// A fold shrinks the prompt by R tokens. Every later request that reads the cache then reads R tokens less (saves R·r each);
// the first request after the fold writes ≈ K more tokens than a typical turn (the cache is rebuilt from the fold point on),
// and those K tokens cost the write price w instead of the read price r they would have cost without the fold.
//   net = n·R·r − K·(w − r)        (savings − rewrite, exactly)
// Pure bookkeeping on the meter lines: nothing here asserts that the fold was the cause of anything else.

import { apiUsd, cacheWrite1hOf, isClaude, weightedTokens } from "./analyse/units.ts";
import { weightsOf } from "./analyse/prices.ts";
import { ttlMsOf } from "./analyse/cache.ts";

const FOLD_SHRINK = 0.8; // same rule as arms.ts: a turn whose prompt fell below this share of the previous turn's is a fold

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const prompt = (l: any): number => num(l.input) + num(l.cacheRead) + num(l.cacheWrite);
const t = (l: any): number => Date.parse(l.ts);
const median = (xs: number[]): number => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** Per-token prices of a model, $: `r` (cache read), `w` (5-minute cache write) and `w1h` (1 h cache write). */
export type Price = { r: number; w: number; w1h: number };

/**
 * Per model: input price p = Σ the lines' cost ÷ Σ their tokens weighted by the model's weights (prices.ts weightsOf: the registry's ratios,
 * else read 0.1, 5-minute write 1.25, 1 h write 2.0, output 5) over its lines with a cost and tokens, then r, w and w1h = the weights × p (M4:
 * Opus 5.5 reads at 0.05 × p; B13: pi charges 1 h writes 2.0, so a 1h-arm main's lines must weigh them so). A line's 1 h writes are cacheWrite1hOf:
 * its own `cacheWrite1h`, else all writes of a main session whose arm has `mainCacheTtl` 1h in `opt.flags`. A model without such a line
 * has no price.
 */
export function prices(lines: any[], opt: LedgerOpts = {}): Map<string, Price> {
  const acc = new Map<string, { usd: number; weighted: number; w: ReturnType<typeof weightsOf> }>(); // w: the weights of the model's first line (a model id of two providers is priced as the first one)
  for (const l of lines) {
    const long = cacheWrite1hOf(l, l.parentSessionId === undefined, opt.flags?.[l.arm]);
    const usd = apiUsd(l, { cacheWrite1h: long });
    const weighted = weightedTokens(l, long, weightsOf(l.model, l.provider).cacheWrite1h);
    if (usd <= 0 || weighted <= 0) continue;
    const a = acc.get(String(l.model)) ?? acc.set(String(l.model), { usd: 0, weighted: 0, w: weightsOf(l.model, l.provider) }).get(String(l.model))!;
    a.usd += usd;
    a.weighted += weighted;
  }
  return new Map([...acc].map(([m, a]) => { const w = a.w; return [m, { r: (w.cacheRead * a.usd) / a.weighted, w: (w.cacheWrite5m * a.usd) / a.weighted, w1h: (w.cacheWrite1h * a.usd) / a.weighted }]; }));
}

export type FoldEntry = {
  sessionId: string; /** The session's root: its parentSessionId, else itself. */ root: string; arm: string; model: string; ts: string;
  /** Prompt tokens removed. */ R: number;
  /** Extra tokens written by the first request after the fold (0 for a fold that follows a cold gap: the rewrite was due anyway). */ K: number;
  /** Warm requests that read the shrunken prompt: until the session ends or the next cold gap. */ n: number;
  /** The fold request came after a cold gap (cache already expired). */ cold: boolean;
  /** n·R·r, $. */ savings: number;
  /** K·(w − r), $. */ rewrite: number;
  /** The rewrite as the two prices it is the difference of: K·w (what the tokens cost to write) and K·r (what they would have cost to read); a calibrated β prices each in quota points. */ parts: { write: number; read: number };
  /** savings − rewrite, $. */ net: number;
};

export type LedgerOpts = {
  /** arm id → factor values; only for `ttlMsOf`: `mainCacheTtl: "1h"` gives a main session's requests the 60 min TTL even when they wrote no 1 h. */
  flags?: Record<string, Record<string, string>>;
};

/** The entry of a fold with these numbers (the one formula; savings − rewrite is the net by construction). */
export function value(R: number, K: number, n: number, p: Pick<Price, "r" | "w">): Pick<FoldEntry, "savings" | "rewrite" | "net" | "parts"> {
  const savings = n * R * p.r;
  const rewrite = K * (p.w - p.r);
  return { savings, rewrite, net: savings - rewrite, parts: { write: K * p.w, read: K * p.r } };
}

/**
 * Every fold of the Claude sessions in `lines`. Detection as in arms.ts: a non-warming request whose prompt (input + cacheRead +
 * cacheWrite) is below 80 % of the previous non-warming request's. K = its cacheWrite minus the session's typical write (median of
 * the cacheWrite of its non-first, non-fold, non-cold turns; 0 if it has none), floored at 0. A fold after a cold gap (≥ the TTL in force after
 * the previous request, warming included: `ttlMsOf`, 60 min after a request that wrote 1 h, else 5; a read-only request counts 5 min) has K = 0. n = requests (warming included: they read the prompt too) after the fold
 * until the first such cold gap or the end of the session. Folds of models without a price are left out.
 */
export function foldLedger(all: any[], opt: LedgerOpts = {}): FoldEntry[] {
  // a compaction line (M3b: pi's own summary request) is no part of the session's cached branch: no turn, no reader of its prompt
  const lines = all.filter((l) => l && typeof l.ts === "string" && !Number.isNaN(t(l)) && typeof l.sessionId === "string" && isClaude(l) && l.kind !== "compaction").sort((a, b) => t(a) - t(b));
  const price = prices(lines, opt);
  const sessions = new Map<string, any[]>();
  for (const l of lines) if (prompt(l) > 0) { const xs = sessions.get(l.sessionId); if (xs) xs.push(l); else sessions.set(l.sessionId, [l]); }
  const out: FoldEntry[] = [];
  for (const [sessionId, reqs] of sessions) {
    const arm = typeof reqs[0].arm === "string" ? reqs[0].arm : "";
    const ttlAfter = ttlMsOf(opt.flags ?? {});
    const cold = (i: number): boolean => i > 0 && t(reqs[i]) - t(reqs[i - 1]) >= ttlAfter(reqs[i - 1]);
    const turns = reqs.map((l, i) => i).filter((i) => reqs[i].kind === "turn"); // agent turns only: no warm, no extension's request
    const folds = turns.filter((i, j) => j > 0 && prompt(reqs[i]) < FOLD_SHRINK * prompt(reqs[turns[j - 1]]));
    const prevTurn = new Map(turns.slice(1).map((i, j) => [i, turns[j]])); // turn → the turn before it
    const isFold = new Set(folds);
    const after = new Array<number>(reqs.length).fill(0); // requests after i until the first cold gap or the end
    for (let i = reqs.length - 2; i >= 0; i--) after[i] = cold(i + 1) ? 0 : 1 + after[i + 1];
    const typical = median(turns.slice(1).filter((i) => !isFold.has(i) && !cold(i)).map((i) => num(reqs[i].cacheWrite)));
    for (const i of folds) {
      const l = reqs[i];
      const p = price.get(String(l.model));
      if (!p) continue;
      const written = num(l.cacheWrite), long = cacheWrite1hOf(l, reqs[0].parentSessionId === undefined, opt.flags?.[arm]);
      const w = written > 0 ? p.w + (long / written) * (p.w1h - p.w) : p.w; // the fold request's writes: its 1 h share at w1h, the rest at w (B13)
      const prev = reqs[prevTurn.get(i)!];
      const R = prompt(prev) - prompt(l);
      const wasCold = cold(i);
      const K = wasCold ? 0 : Math.max(0, num(l.cacheWrite) - typical);
      const n = after[i];
      out.push({ sessionId, root: reqs[0].parentSessionId ?? sessionId, arm, model: String(l.model), ts: l.ts, R, K, n, cold: wasCold, ...value(R, K, n, { r: p.r, w }) });
    }
  }
  return out.sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
}

// ---- summary -----------------------------------------------------------------------------------

/** K/R bucket upper bounds (exclusive); the last bucket is open. Break-even is K/R = n·r/(w − r) ≈ n/11.5. */
export const DEPTH_BUCKETS = [0.25, 0.5, 1, 2] as const;
export const bucketOf = (depth: number): string => {
  const hi = DEPTH_BUCKETS.find((b) => depth < b);
  if (hi === undefined) return `≥ ${DEPTH_BUCKETS.at(-1)}`;
  const lo = DEPTH_BUCKETS[DEPTH_BUCKETS.indexOf(hi) - 1];
  return lo === undefined ? `< ${hi}` : `${lo} – ${hi}`;
};
export const BUCKET_NAMES: string[] = [...DEPTH_BUCKETS.map((hi) => bucketOf(hi - 1e-9)), bucketOf(Infinity)];

export type LedgerRow = { name: string; n: number; netUsd: number; savingsUsd: number; rewriteUsd: number; rewriteParts: { write: number; read: number }; negative: number; negativeShare: number };
export type LedgerSection = { n: number; cold: number } & Omit<LedgerRow, "name" | "n"> & {
  byDepth: LedgerRow[]; byGroup: LedgerRow[]; byModel: LedgerRow[] };

const sum = (xs: number[]): number => xs.reduce((s, x) => s + x, 0);
function row(name: string, es: FoldEntry[]): LedgerRow {
  const negative = es.filter((e) => e.net < 0).length;
  return { name, n: es.length, netUsd: sum(es.map((e) => e.net)), savingsUsd: sum(es.map((e) => e.savings)), rewriteUsd: sum(es.map((e) => e.rewrite)), rewriteParts: { write: sum(es.map((e) => e.parts.write)), read: sum(es.map((e) => e.parts.read)) }, negative, negativeShare: es.length ? negative / es.length : NaN };
}
const groups = (es: FoldEntry[], key: (e: FoldEntry) => string): LedgerRow[] => {
  const m = new Map<string, FoldEntry[]>();
  for (const e of es) { const k = key(e), xs = m.get(k); if (xs) xs.push(e); else m.set(k, [e]); }
  return [...m].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => row(k, v));
};

/** `group` names an entry's arm group (design + foldHint level); K/R of a fold with R = 0 cannot occur (a fold removes tokens). */
export function summarise(entries: FoldEntry[], group: (e: FoldEntry) => string): LedgerSection {
  const { name: _n, n: _c, ...total } = row("", entries);
  const depth = groups(entries, (e) => bucketOf(e.K / e.R));
  return {
    n: entries.length, cold: entries.filter((e) => e.cold).length, ...total,
    byDepth: BUCKET_NAMES.map((name) => depth.find((d) => d.name === name) ?? row(name, [])),
    byGroup: groups(entries, group), byModel: groups(entries, (e) => e.model),
  };
}
