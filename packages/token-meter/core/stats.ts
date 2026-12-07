// Statistics for pi-analyse (the seeded PRNG and bootstrap once copied from pkgs/pi-bench/src/stats.ts; packages do not import each other).
// Pure and seeded, so a report is reproducible.

/** Small seeded PRNG. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const mean = (xs: number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;

export type CI = { mean: number; lo: number; hi: number; n: number };
/** `unbounded`: a +∞ draw (a resample whose denominator is 0 while its numerator is not) is kept as the largest value, so the upper bound can be ∞; NaN draws are dropped. */
type BootOpts = { iters?: number; alpha?: number; seed?: number; unbounded?: boolean };
const ITERS = 2000;

function percentile(sorted: number[], p: number): number {
  const i = Math.min(sorted.length - 1, Math.max(0, Math.floor(p * sorted.length)));
  return sorted[i];
}

function boot(stat: () => number, o: BootOpts, point: number, n: number): CI {
  const iters = o.iters ?? ITERS;
  const alpha = o.alpha ?? 0.05;
  // A resample can be undefined (a ratio whose units all lack a denominator): it is dropped.
  const keep = o.unbounded ? (x: number) => x === Infinity || Number.isFinite(x) : Number.isFinite;
  const draws = Array.from({ length: iters }, stat).filter(keep).sort((a, b) => (a === b ? 0 : a - b));
  if (!draws.length) return { mean: point, lo: NaN, hi: NaN, n };
  return { mean: point, lo: percentile(draws, alpha / 2), hi: percentile(draws, 1 - alpha / 2), n };
}

/** Percentile bootstrap CI of Σnum / Σden over units (resampling units). */
export function bootstrapRatioCI(units: Array<{ num: number; den: number }>, o: BootOpts = {}): CI {
  const ratio = (us: typeof units) => us.reduce((s, u) => s + u.num, 0) / us.reduce((s, u) => s + u.den, 0);
  if (units.length === 0) return { mean: NaN, lo: NaN, hi: NaN, n: 0 };
  const rng = mulberry32(o.seed ?? 1);
  return boot(() => ratio(units.map(() => units[Math.floor(rng() * units.length)])), o, ratio(units), units.length);
}

/** A unit of an estimate: its objective (undefined = not measurable) over its active hours. */
export type RatioUnit = { objective?: number; hours: number };
const ratioOf = (us: RatioUnit[]): number => us.reduce((s, u) => s + (u.objective ?? 0), 0) / us.reduce((s, u) => s + u.hours, 0);

/**
 * Bootstrap of the effect ratio(B) / ratio(A) − 1 (ratio = Σ objective / Σ hours; redesign M2c, B8): B draws, each resamples the units
 * of A and of B independently with replacement (PRNG mulberry32(seed), B's units resampled before A's in each draw). Non-finite draws (a ratio without hours, a zero low ratio) are
 * dropped and counted in `dropped`. With `bothFinite`, a draw is also dropped when either arm's ratio is not finite (an arm without a denominator: B ÷ ∞ would be a
 * kept 0). ci = the 2.5 and 97.5 percentiles, sd = the draws' standard deviation (population); both NaN without a finite draw.
 */
export function bootstrapRatio(unitsA: RatioUnit[], unitsB: RatioUnit[], B: number, seed: number, o: { bothFinite?: boolean } = {}): { ci: [number, number]; sd: number; dropped: number } {
  if (!unitsA.length || !unitsB.length) return { ci: [NaN, NaN], sd: NaN, dropped: 0 };
  const rng = mulberry32(seed);
  const resample = (us: RatioUnit[]): RatioUnit[] => us.map(() => us[Math.floor(rng() * us.length)]);
  const draw = (): number => {
    const b = ratioOf(resample(unitsB)), a = ratioOf(resample(unitsA));
    return o.bothFinite && !(Number.isFinite(a) && Number.isFinite(b)) ? NaN : b / a - 1;
  };
  const all = Array.from({ length: B }, draw);
  const draws = all.filter(Number.isFinite), dropped = all.length - draws.length;
  if (!draws.length) return { ci: [NaN, NaN], sd: NaN, dropped };
  const m = mean(draws);
  const sorted = [...draws].sort((a, b) => a - b);
  return { ci: [percentile(sorted, 0.025), percentile(sorted, 0.975)], sd: Math.sqrt(mean(draws.map((x) => (x - m) ** 2))), dropped };
}

/** Σ objective / Σ hours of the units. */
export const ratio = ratioOf;

/** Standard normal draw (Box–Muller) from a uniform source. */
export function normal(rng: () => number): number {
  const u = Math.max(rng(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

/** A proportion with its Wilson score interval (PA spec M3): good coverage at small n and p near 0. */
export type Prop = { k: number; n: number; p: number; lo: number; hi: number };
export function wilson(k: number, n: number, z = 1.959964): Prop {
  if (n <= 0) return { k, n, p: NaN, lo: NaN, hi: NaN };
  const p = k / n, d = 1 + (z * z) / n, c = (p + (z * z) / (2 * n)) / d, h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return { k, n, p, lo: Math.max(0, c - h), hi: Math.min(1, c + h) };
}

/** Nearest-rank quantile (PA spec M7): `sorted[⌈q·n⌉ − 1]`, for every quantile of the router sections, the median included. */
export function quantile(xs: number[], q: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil(q * s.length) - 1)];
}

/** Sample standard deviation (n − 1). */
export function sd(xs: number[]): number {
  if (xs.length < 2) return NaN;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

/** Standard deviation pooled within groups (PA spec M4): an arm effect does not inflate it. */
export function pooledSd(groups: number[][]): number {
  const g = groups.filter((x) => x.length >= 2), df = g.reduce((s, x) => s + x.length - 1, 0);
  return df ? Math.sqrt(g.reduce((s, x) => s + (x.length - 1) * sd(x) ** 2, 0) / df) : NaN;
}

/** One-way ANOVA intraclass correlation over clusters of observations (PA spec M5), clipped to [0, 1]; NaN when k < 2 or N ≤ k. */
export function icc(clusters: number[][]): number {
  const cs = clusters.filter((c) => c.length > 0), k = cs.length, N = cs.reduce((s, c) => s + c.length, 0);
  if (k < 2 || N <= k) return NaN;
  const all = mean(cs.flat()), means = cs.map(mean);
  const msb = cs.reduce((s, c, i) => s + c.length * (means[i] - all) ** 2, 0) / (k - 1);
  const msw = cs.reduce((s, c, i) => s + c.reduce((t, y) => t + (y - means[i]) ** 2, 0), 0) / (N - k);
  const m0 = (N - cs.reduce((s, c) => s + c.length ** 2, 0) / N) / (k - 1);
  const den = msb + (m0 - 1) * msw;
  return den > 0 ? Math.min(1, Math.max(0, (msb - msw) / den)) : msb > 0 ? 1 : 0;
}

/** m̃ = Σmᵢ²/N of the cluster sizes (= m̄(1 + CV²)). */
export const mTilde = (sizes: number[]): number => {
  const N = sizes.reduce((s, m) => s + m, 0);
  return N ? sizes.reduce((s, m) => s + m * m, 0) / N : NaN;
};

/** Design effect (PA spec M5): 1 when every cluster has one observation (ρ is NaN there, the design effect is not). */
export const deff = (rho: number, mT: number): number => (mT === 1 ? 1 : 1 + (mT - 1) * rho);

const ZA = 1.959964, ZB = 0.841621;
/** Sessions or tasks per arm to detect a cost difference d on the log scale (two-sided α 0.05, power 0.8; PA spec M6). */
export const nCost = (sigma: number, d = 0.25): number => Math.ceil((2 * (ZA + ZB) ** 2 * sigma ** 2) / Math.log(1 - d) ** 2);
/** Per arm n to detect acceptance p1 falling to p2 (PA spec M6). */
export function nProp(p1: number, p2: number): number {
  const pb = (p1 + p2) / 2;
  return Math.ceil((ZA * Math.sqrt(2 * pb * (1 - pb)) + ZB * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) ** 2 / (p1 - p2) ** 2);
}

/**
 * Homogeneity of the arm share across blocks (PA spec M10): Pearson χ² of the blocks × arm table `[cloudOnly, asUsed][]` and its
 * permutation p-value: the arm labels are permuted over the sessions (block sizes and arm totals fixed), B draws from mulberry32(seed),
 * p = (1 + #{χ²* ≥ χ²}) / (1 + B). It needs no asymptotics (small blocks, shares near 0.1). One block, or an empty table: { chi2: 0, p: 1 }.
 */
export function shareTest(blocks: Array<[number, number]>, B = 2000, seed = 1): { chi2: number; p: number } {
  const sizes = blocks.map(([a, b]) => a + b), N = sizes.reduce((s, m) => s + m, 0), n0 = blocks.reduce((s, [a]) => s + a, 0);
  if (blocks.length < 2 || N === 0 || n0 === 0 || n0 === N) return { chi2: 0, p: 1 };
  const chi2Of = (cloud: number[]): number =>
    cloud.reduce((s, a, i) => {
      const e0 = (sizes[i] * n0) / N, e1 = (sizes[i] * (N - n0)) / N;
      return s + (sizes[i] ? (a - e0) ** 2 / e0 + (sizes[i] - a - e1) ** 2 / e1 : 0);
    }, 0);
  const chi2 = chi2Of(blocks.map(([a]) => a));
  const blockOf = sizes.flatMap((m, i) => Array<number>(m).fill(i)), labels: number[] = blockOf.map((_, i) => (i < n0 ? 0 : 1));
  const rng = mulberry32(seed);
  let atLeast = 0;
  for (let d = 0; d < B; d++) {
    for (let i = labels.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [labels[i], labels[j]] = [labels[j], labels[i]];
    }
    const cloud = sizes.map(() => 0);
    labels.forEach((l, i) => { if (l === 0) cloud[blockOf[i]]++; });
    if (chi2Of(cloud) >= chi2 - 1e-9) atLeast++;
  }
  return { chi2, p: (1 + atLeast) / (1 + B) };
}

/**
 * Least squares β of y on the columns of X (normal equations, Gauss–Jordan with partial pivoting). A column that adds nothing (a pivot
 * below 1e-10 of the column's scale: constant after centring, or collinear) gets β = 0, so a rank-deficient design never yields NaN;
 * `dropped` counts them.
 */
export function olsFit(X: number[][], y: number[]): { beta: number[]; dropped: number } {
  const p = X[0]?.length ?? 0;
  const A = Array.from({ length: p }, (_, j) => [...Array.from({ length: p }, (_, k) => X.reduce((s, r) => s + r[j] * r[k], 0)), X.reduce((s, r, i) => s + r[j] * y[i], 0)]);
  const beta = Array<number>(p).fill(0), used = Array<boolean>(p).fill(false);
  let dropped = 0;
  for (let c = 0; c < p; c++) {
    let r = -1;
    for (let i = 0; i < p; i++) if (!used[i] && (r < 0 || Math.abs(A[i][c]) > Math.abs(A[r][c]))) r = i;
    if (r < 0 || Math.abs(A[r][c]) <= 1e-10 * Math.max(1, A[c][c])) { dropped++; continue; }
    used[r] = true;
    for (let i = 0; i < p; i++) if (i !== r && A[i][c] !== 0) { const f = A[i][c] / A[r][c]; for (let k = c; k <= p; k++) A[i][k] -= f * A[r][k]; }
    A[r].push(c); // the row solves column c
  }
  for (const row of A) if (row.length > p + 1) beta[row[p + 1]] = row[p] / row[row[p + 1]];
  return { beta, dropped };
}
export const ols = (X: number[][], y: number[]): number[] => olsFit(X, y).beta;

/**
 * Lin's (2013) regression adjustment of two arms' means: per arm, OLS of y on an intercept and the covariates centred at their pooled mean
 * (an arm-by-covariate interaction); the intercepts are the adjusted means [arm 0, arm 1]. Without covariates: the arm means. `dropped`: the
 * columns an arm's fit could not use (both arms), 0 for a full-rank design.
 */
export function linFit(y: number[], x: number[][], arm: number[]): { means: [number, number]; dropped: number } {
  const p = x[0]?.length ?? 0, xbar = Array.from({ length: p }, (_, j) => mean(x.map((r) => r[j])));
  let dropped = 0;
  const fit = (a: number): number => {
    const idx = y.map((_, i) => i).filter((i) => arm[i] === a);
    if (!idx.length) return NaN;
    const f = olsFit(idx.map((i) => [1, ...x[i].map((v, j) => v - xbar[j])]), idx.map((i) => y[i]));
    dropped += f.dropped;
    return f.beta[0];
  };
  return { means: [fit(0), fit(1)], dropped };
}
export const linMeans = (y: number[], x: number[][], arm: number[]): [number, number] => linFit(y, x, arm).means;

/** Newcombe's (1998, method 10) hybrid score interval of p1 − p2 from the two Wilson intervals; NaN when an arm is empty. */
export function newcombe(k1: number, n1: number, k2: number, n2: number, z = 1.959964): { diff: number; lo: number; hi: number } {
  if (n1 <= 0 || n2 <= 0) return { diff: NaN, lo: NaN, hi: NaN };
  const a = wilson(k1, n1, z), b = wilson(k2, n2, z), diff = a.p - b.p;
  return { diff, lo: diff - Math.sqrt((a.p - a.lo) ** 2 + (b.hi - b.p) ** 2), hi: diff + Math.sqrt((a.hi - a.p) ** 2 + (b.p - b.lo) ** 2) };
}

/** The exact two-sided binomial test of k successes in n trials at p: the summed probability of every count no likelier than k (R's
 *  binom.test, relative tolerance 1e-7), in log space so n of thousands neither under- nor overflows. */
export function binomTest(k: number, n: number, p: number): number {
  if (n <= 0) return 1;
  if (p <= 0 || p >= 1) return k === (p <= 0 ? 0 : n) ? 1 : 0;
  const lp = [n * Math.log1p(-p)], odds = Math.log(p / (1 - p));
  for (let i = 0; i < n; i++) lp.push(lp[i] + Math.log((n - i) / (i + 1)) + odds);
  const top = lp.reduce((m, x) => Math.max(m, x), -Infinity), at = lp[k] + Math.log1p(1e-7);
  const sum = (xs: number[]) => xs.reduce((a, x) => a + Math.exp(x - top), 0);
  return Math.min(1, sum(lp.filter((x) => x <= at)) / sum(lp));
}

// ── PA-4 (pa34, spec ST-1…ST-3, M1, M2): the posterior of E17's harm rule and Fisher's exact test, integer parameters ──

const LNF: number[] = [0];
/** ln(n!) by cached partial sums. */
export function lnFact(n: number): number {
  for (let k = LNF.length; k <= n; k++) LNF[k] = LNF[k - 1] + Math.log(k);
  return LNF[n];
}
const lnC = (n: number, k: number): number => lnFact(n) - lnFact(k) - lnFact(n - k);
const lnB = (a: number, b: number): number => lnFact(a - 1) + lnFact(b - 1) - lnFact(a + b - 1); // integers ≥ 1

/** I_x(a, b) for integers a, b ≥ 1 (spec ST-1, M1): P(Bin(a + b − 1, x) ≥ a), the shorter tail summed in log space. */
export function betaCdfInt(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const n = a + b - 1, lx = Math.log(x), l1 = Math.log1p(-x), term = (j: number): number => Math.exp(lnC(n, j) + j * lx + (n - j) * l1);
  let s = 0;
  if (a - 1 <= n - a) {
    for (let j = 0; j < a; j++) s += term(j);
    return Math.min(1, Math.max(0, 1 - s));
  }
  for (let j = a; j <= n; j++) s += term(j);
  return Math.min(1, s);
}

/** The density of Beta(a, b), integers ≥ 1; the end points take their limits. */
export function betaPdfInt(y: number, a: number, b: number): number {
  if (y <= 0) return a === 1 ? Math.exp(-lnB(a, b)) : 0;
  if (y >= 1) return b === 1 ? Math.exp(-lnB(a, b)) : 0;
  return Math.exp((a - 1) * Math.log(y) + (b - 1) * Math.log1p(-y) - lnB(a, b));
}

/** P(X − Y > δ), X ~ Beta(aX, bX), Y ~ Beta(aY, bY), integer parameters (spec ST-2, M1; pa34 H1): composite Simpson over y, on Y's effective
 *  support (±40 sd, clamped to [0, 1 − δ]): Y is the cloud arm, a posterior with sd ≈ 1/n, so a fixed grid over [0, 1] is too coarse at large n.
 *  δ ∈ [0, 1); δ ≥ 1 → 0; δ < 0 throws (PA-4 never asks for it). N even. */
export const SUPPORT_SD = 40;
export function probDiffExceeds(aX: number, bX: number, aY: number, bY: number, delta: number, N = 4000): number {
  if (!(delta >= 0)) throw new RangeError("probDiffExceeds: delta must be ≥ 0");
  const top = 1 - delta;
  if (top <= 0) return 0;
  const m = aY / (aY + bY), sd = Math.sqrt((aY * bY) / ((aY + bY) ** 2 * (aY + bY + 1)));
  const lo = Math.max(0, m - SUPPORT_SD * sd), hi = Math.min(top, m + SUPPORT_SD * sd);
  if (!(lo < hi)) return 0;
  const h = (hi - lo) / N, g = (y: number): number => betaPdfInt(y, aY, bY) * (1 - betaCdfInt(y + delta, aX, bX));
  let s = g(lo) + g(hi);
  for (let i = 1; i < N; i++) s += (i % 2 ? 4 : 2) * g(lo + i * h);
  return Math.min(1, Math.max(0, (s * h) / 3));
}

/** Fisher's exact test of [[a, b], [c, d]] (spec ST-3, M2): two-sided (P(x) ≤ P(a)(1 + 1e-7)) and one-sided greater (x ≥ a). */
export function fisherExact(a: number, b: number, c: number, d: number): { two: number; greater: number } {
  const r1 = a + b, r2 = c + d, c1 = a + c, N = r1 + r2;
  if (N === 0 || r1 === 0 || r2 === 0 || c1 === 0 || c1 === N) return { two: 1, greater: 1 };
  const p = (x: number): number => Math.exp(lnC(r1, x) + lnC(r2, c1 - x) - lnC(N, c1)), lo = Math.max(0, c1 - r2), hi = Math.min(r1, c1), pa = p(a);
  let two = 0, greater = 0;
  for (let x = lo; x <= hi; x++) {
    const q = p(x);
    if (q <= pa * (1 + 1e-7)) two += q;
    if (x >= a) greater += q;
  }
  return { two: Math.min(1, two), greater: Math.min(1, greater) };
}
