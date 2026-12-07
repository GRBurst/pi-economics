// PA1-8, PA1-9 and M3–M7, M10 (spec §5): the statistics of the router sections, closed-form values and limit properties.
import { test } from "node:test";
import assert from "node:assert/strict";
import { betaCdfInt, betaPdfInt, binomTest, fisherExact, probDiffExceeds, deff, icc, linFit, linMeans, mTilde, nCost, newcombe, nProp, pooledSd, quantile, sd, shareTest, wilson } from "../core/stats.ts";

const near = (a: number, b: number, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

test("stats wilson: zero successes keep a positive upper bound (the normal interval would give 0)", () => {
  const w = wilson(0, 10);
  assert.equal(w.lo, 0);
  near(w.hi, 0.2775);
  assert.equal(w.p, 0);
});

test("stats wilson: symmetric about 0.5 at k = n/2; empty sample is NaN", () => {
  const w = wilson(5, 10);
  near(w.lo + w.hi, 1, 1e-9);
  assert.ok(Number.isNaN(wilson(0, 0).lo));
});

test("stats quantile: nearest rank, the median included (M7)", () => {
  const xs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  assert.equal(quantile(xs, 0.9), 9);
  assert.equal(quantile(xs, 0.5), 5);
  assert.ok(Number.isNaN(quantile([], 0.5)));
});

test("stats sd, pooledSd: the pooled sd of two shifted copies is the sd of one", () => {
  const a = [1, 2, 3, 4], b = a.map((x) => x + 10);
  near(sd(a), 1.29099, 1e-4);
  near(pooledSd([a, b]), sd(a), 1e-9);
  assert.ok(Number.isNaN(sd([1])));
  assert.ok(Number.isNaN(pooledSd([[1], [2]])));
});

test("stats nCost, nProp reproduce design §6 (190, 427, 211)", () => {
  assert.equal(nCost(1), 190);
  assert.equal(nCost(1.5), 427);
  assert.equal(nProp(0.92, 0.83), 211);
});

test("stats icc: 1 when tasks are equal within sessions and differ between, 0 when session means are equal, NaN without clusters", () => {
  assert.equal(icc([[1, 1], [2, 2], [3, 3]]), 1);
  assert.equal(icc([[1, 3], [1, 3], [1, 3]]), 0);
  assert.ok(Number.isNaN(icc([[1, 2, 3]])));
  assert.ok(Number.isNaN(icc([[1], [2], [3]])), "one task per session: N = k");
});

test("stats mTilde, deff: m̃ = Σm²/N; DEFF = 1 at m̃ = 1, also when ρ is NaN", () => {
  assert.equal(mTilde([1, 3]), 2.5);
  assert.equal(mTilde([1, 1, 1]), 1);
  assert.equal(deff(0.5, 3), 2);
  assert.equal(deff(0.5, 1), 1);
  assert.equal(deff(NaN, 1), 1);
});

test("stats shareTest: one block or none is { chi2: 0, p: 1 }; equal blocks do not reject", () => {
  assert.deepEqual(shareTest([[5, 5]]), { chi2: 0, p: 1 });
  assert.deepEqual(shareTest([]), { chi2: 0, p: 1 });
  const eq = shareTest([[5, 5], [5, 5]]);
  assert.equal(eq.chi2, 0);
  assert.ok(eq.p > 0.95);
});

test("stats shareTest: (9, 1) against (1, 9) rejects; the same input gives the same p; p is at least 1 / (B + 1)", () => {
  const a = shareTest([[9, 1], [1, 9]]);
  assert.ok(a.p < 0.05, `p ${a.p}`);
  assert.ok(a.chi2 > 10);
  assert.deepEqual(shareTest([[9, 1], [1, 9]]), a);
  assert.ok(a.p >= 1 / 2001);
  assert.ok(shareTest([[9, 1], [1, 9]], 100).p >= 1 / 101);
});

test("stats shareTest: any number of blocks; a tiny share difference at 10 sessions does not reject", () => {
  assert.ok(shareTest([[1, 9], [2, 8], [1, 9]]).p > 0.5);
});

test("linMeans: per-arm OLS on covariates centred at the pooled mean; the intercepts are the adjusted means (Lin 2013)", () => {
  // arm 0: y = 1 + 2x on x 0…3, arm 1: y = 10 + x on x 2…5; pooled x̄ = 2.5 → 1 + 2·2.5 = 6 and 10 + 2.5 = 12.5 (unadjusted 4, 13.5)
  const x = [0, 1, 2, 3, 2, 3, 4, 5], arm = [0, 0, 0, 0, 1, 1, 1, 1], y = x.map((v, i) => (arm[i] ? 10 + v : 1 + 2 * v));
  const [m0, m1] = linMeans(y, x.map((v) => [v]), arm);
  assert.ok(Math.abs(m0 - 6) < 1e-9 && Math.abs(m1 - 12.5) < 1e-9, `${m0}, ${m1}`);
  assert.deepEqual(linMeans(y, x.map(() => []), arm), [4, 13.5], "no covariate: the arm means");
  const [c0, c1] = linMeans(y, x.map((v, i) => [v, arm[i] ? 1 : 0]), arm); // a column constant within each arm: dropped there, never NaN
  assert.ok(Number.isFinite(c0) && Number.isFinite(c1), `${c0}, ${c1}`);
  const full = linFit(y, x.map((v) => [v]), arm), deficient = linFit(y, x.map((v, i) => [v, arm[i] ? 1 : 0]), arm);
  assert.deepEqual([full.means, full.dropped, deficient.dropped], [[m0, m1], 0, 2], "pi-economics: linFit reports the columns an arm's fit dropped (one per arm here)");
});

test("newcombe: the hybrid score interval of a difference of proportions (Newcombe 1998, method 10)", () => {
  const d = newcombe(56, 70, 48, 80); // the paper's example: 0.2 (0.0524, 0.3339)
  assert.equal(Math.round(d.diff * 1e4) / 1e4, 0.2);
  assert.deepEqual([Math.round(d.lo * 1e4) / 1e4, Math.round(d.hi * 1e4) / 1e4], [0.0524, 0.3339]);
  const z = newcombe(0, 10, 0, 10);
  assert.deepEqual([z.diff, z.lo < 0, z.hi > 0], [0, true, true]);
  assert.ok(Number.isNaN(newcombe(1, 0, 1, 2).diff), "an empty arm: NaN");
});

test("binomTest: the exact two-sided binomial test (the outcomes no likelier than the observed), closed-form values", () => {
  const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-12, `pi-economics: ${what}: ${a} vs ${b}`);
  near(binomTest(0, 10, 0.5), 2 / 1024, "0 of 10 at 1/2: both tails");
  near(binomTest(5, 5, 0.2), 0.2 ** 5, "5 of 5 at 0.2: only the observed");
  near(binomTest(0, 5, 0.2), 1 - 5 * 0.2 * 0.8 ** 4, "0 of 5 at 0.2: all but the likelier 1");
  assert.equal(binomTest(3, 0, 0.3), 1, "no trials: p 1");
  assert.equal(binomTest(1, 4, 0), 0, "an impossible count: p 0");
  assert.equal(binomTest(4, 4, 1), 1, "the certain count: p 1");
});

// ── PA-4 (pa34 ST-1): the regularised incomplete beta of integer parameters, the posterior's building block ──

/** I_x(a, b) = P(Bin(a + b − 1, x) ≥ a), summed straight (plain floats, small n): an oracle independent of the log-space code. */
const binomTail = (x: number, a: number, b: number): number => {
  const n = a + b - 1, C = (k: number): number => { let c = 1; for (let i = 1; i <= k; i++) c = (c * (n - k + i)) / i; return c; };
  let s = 0; for (let j = a; j <= n; j++) s += C(j) * x ** j * (1 - x) ** (n - j); return s;
};
const XS = [0.1, 0.37, 0.9], AB: Array<[number, number]> = [[1, 1], [4, 1], [1, 6], [3, 8], [40, 3]];

test("betaCdfInt: the closed forms of ST-1 and the binomial tail, for the grid of x and (a, b)", () => {
  for (const x of XS) {
    near(betaCdfInt(x, 1, 1), x, 1e-12);
    for (const a of [2, 4, 9]) near(betaCdfInt(x, a, 1), x ** a, 1e-12);
    for (const b of [2, 6, 11]) near(betaCdfInt(x, 1, b), 1 - (1 - x) ** b, 1e-12);
    for (const [a, b] of AB) near(betaCdfInt(x, a, b), binomTail(x, a, b), 1e-12);
  }
});

test("betaCdfInt: symmetry I_x(a, b) = 1 − I_{1−x}(b, a), the edges, monotone in x", () => {
  for (const x of XS) for (const [a, b] of AB) near(betaCdfInt(x, a, b), 1 - betaCdfInt(1 - x, b, a), 1e-12);
  for (const [a, b] of AB) assert.deepEqual([betaCdfInt(0, a, b), betaCdfInt(-1, a, b), betaCdfInt(1, a, b), betaCdfInt(2, a, b)], [0, 0, 1, 1]);
  for (const [a, b] of AB) {
    let last = 0;
    for (let i = 1; i <= 99; i++) { const v = betaCdfInt(i / 100, a, b); assert.ok(v >= last - 1e-15 && v <= 1, `pi-economics: I_x(${a},${b}) not monotone at ${i / 100}`); last = v; }
  }
});

test("betaPdfInt: the density of Beta(a, b) integrates to 1 (Simpson), and its end values are the limits", () => {
  for (const [a, b] of AB) {
    const N = 20000, h = 1 / N;
    let s = betaPdfInt(0, a, b) + betaPdfInt(1, a, b);
    for (let i = 1; i < N; i++) s += (i % 2 ? 4 : 2) * betaPdfInt(i * h, a, b);
    near((s * h) / 3, 1, 1e-6);
  }
  assert.equal(betaPdfInt(0, 1, 1), 1);
  near(betaPdfInt(0, 1, 6), 6, 1e-12);
  assert.equal(betaPdfInt(0, 3, 8), 0);
  near(betaPdfInt(1, 40, 1), 40, 1e-9);
});

// ── pa34 ST-2 (M1, H1): P(X − Y > δ) for X ~ Beta(aX, bX), Y ~ Beta(aY, bY) ──

const lnCache: number[] = [0, 0]; // ln(n!), the oracles' own table (not the code's)
const lnF = (n: number): number => { for (let k = lnCache.length; k <= n; k++) lnCache[k] = lnCache[k - 1] + Math.log(k); return lnCache[n]; };
const lnBeta = (a: number, b: number): number => lnF(a - 1) + lnF(b - 1) - lnF(a + b - 1);
/** The integer closed form of P(X > Y) (spec M1): Σ_{i<aX} B(aY + i, bX + bY) / ((bX + i) B(1 + i, bX) B(aY, bY)). */
const closed = (aX: number, bX: number, aY: number, bY: number): number => {
  let s = 0; for (let i = 0; i < aX; i++) s += Math.exp(lnBeta(aY + i, bX + bY) - Math.log(bX + i) - lnBeta(1 + i, bX) - lnBeta(aY, bY)); return s;
};
/** The x-integral ∫_δ^1 f_X(x) I_{x−δ}(aY, bY) dx over X's own support (Simpson, N = 200 000): an oracle that does not integrate over Y. */
const xIntegral = (aX: number, bX: number, aY: number, bY: number, delta: number): number => {
  const pdf = (x: number): number => (x <= 0 || x >= 1 ? 0 : Math.exp((aX - 1) * Math.log(x) + (bX - 1) * Math.log1p(-x) - lnBeta(aX, bX)));
  const lowTail = (y: number): number => { // 1 − I_y(aY, bY) = P(Bin(aY + bY − 1, y) < aY)
    const n = aY + bY - 1; let s = 0; for (let j = 0; j < aY; j++) s += Math.exp(lnF(n) - lnF(j) - lnF(n - j) + j * Math.log(y) + (n - j) * Math.log1p(-y)); return s;
  };
  const m = aX / (aX + bX), sd = Math.sqrt((aX * bX) / ((aX + bX) ** 2 * (aX + bX + 1)));
  const lo = Math.max(delta, m - 50 * sd), hi = Math.min(1, m + 50 * sd), N = 200_000, h = (hi - lo) / N;
  const g = (x: number): number => pdf(x) * (x - delta <= 0 ? 0 : 1 - lowTail(x - delta));
  let s = g(lo) + g(hi); for (let i = 1; i < N; i++) s += (i % 2 ? 4 : 2) * g(lo + i * h);
  return (s * h) / 3;
};

test("probDiffExceeds: a uniform pair gives (1 − δ)² / 2", () => {
  for (const d of [0, 0.03, 0.05, 0.5]) near(probDiffExceeds(1, 1, 1, 1, d), (1 - d) ** 2 / 2, 1e-6);
});

test("probDiffExceeds: at δ = 0 it is the integer closed form, and P(X > Y) + P(Y > X) = 1", () => {
  for (const [aX, bX, aY, bY] of [[3, 8, 5, 6], [11, 40, 4, 47], [1, 51, 11, 41]] as const) {
    near(probDiffExceeds(aX, bX, aY, bY, 0), closed(aX, bX, aY, bY), 1e-5);
    near(probDiffExceeds(aX, bX, aY, bY, 0) + probDiffExceeds(aY, bY, aX, bX, 0), 1, 1e-6);
  }
});

test("probDiffExceeds: non-increasing in δ; δ ≥ 1 is 0; a negative δ is refused", () => {
  let last = 1;
  for (const d of [0, 0.01, 0.03, 0.05, 0.1]) { const p = probDiffExceeds(11, 40, 4, 47, d); assert.ok(p <= last + 1e-12, `pi-economics: P rises at δ ${d}`); last = p; }
  assert.equal(probDiffExceeds(11, 40, 4, 47, 1), 0);
  assert.equal(probDiffExceeds(11, 40, 4, 47, 1.5), 0);
  assert.throws(() => probDiffExceeds(1, 1, 1, 1, -0.1), RangeError);
});

test("probDiffExceeds at large n (H1): the closed form at δ = 0, an x-integral oracle at δ = 0.03 (a grid over [0, 1 − δ] fails these)", () => {
  near(probDiffExceeds(1, 2001, 1, 2001, 0), 0.5, 1e-7);
  near(probDiffExceeds(1, 10001, 2, 10000, 0), 0.2499875, 1e-7);
  near(probDiffExceeds(1, 10001, 2, 10000, 0), closed(1, 10001, 2, 10000), 1e-7);
  near(probDiffExceeds(167, 4835, 2, 5000, 0.03), 0.8808078, 1e-7);
  for (const [aX, bX, aY, bY, d] of [[167, 4835, 2, 5000, 0.03], [11, 40, 4, 47, 0.03], [1, 51, 11, 41, 0.03], [21, 81, 3, 99, 0.05]] as const)
    near(probDiffExceeds(aX, bX, aY, bY, d), xIntegral(aX, bX, aY, bY, d), 1e-7);
});

// ── pa34 ST-3 (M2): Fisher's exact test of a 2×2 table ──

test("fisherExact: [[3,1],[1,3]] and [[1,9],[11,3]] against their hypergeometric values", () => {
  const a = fisherExact(3, 1, 1, 3);
  near(a.two, 34 / 70, 1e-12); near(a.greater, 17 / 70, 1e-12);
  const b = fisherExact(1, 9, 11, 3);
  near(b.two, 0.002759, 1e-6); near(b.greater, 1 - 66 / 1961256, 1e-9);
});

test("fisherExact: an empty margin is p 1; two ≤ 1; greater + the lower tail = 1", () => {
  assert.deepEqual(fisherExact(0, 0, 0, 0), { two: 1, greater: 1 });
  assert.deepEqual(fisherExact(0, 5, 0, 7), { two: 1, greater: 1 }, "an empty column");
  assert.deepEqual(fisherExact(4, 0, 6, 0), { two: 1, greater: 1 }, "an empty column (the other)");
  for (const [a, b, c, d] of [[3, 1, 1, 3], [10, 2, 1, 12], [0, 6, 6, 0], [2, 2, 2, 2]]) assert.ok(fisherExact(a, b, c, d).two <= 1);
  // greater(a) + P(x < a) = 1: for [[3,1],[1,3]] the lower tail P(x ≤ 2) is (1 + 16 + 36) / 70
  near(fisherExact(3, 1, 1, 3).greater + 53 / 70, 1, 1e-12);
  near(fisherExact(0, 6, 6, 0).greater, 1, 1e-12); // a = 0: every table is at least as large
});
