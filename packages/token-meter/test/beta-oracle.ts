// pa34: oracles for P(X − Y > δ), X ~ Beta(aX, bX), Y ~ Beta(aY, bY): written apart from core/stats.ts (the tests of the posterior read them).

const lnCache: number[] = [0, 0]; // ln(n!), the oracles' own table (not the code's)
const lnF = (n: number): number => { for (let k = lnCache.length; k <= n; k++) lnCache[k] = lnCache[k - 1] + Math.log(k); return lnCache[n]; };
const lnBeta = (a: number, b: number): number => lnF(a - 1) + lnF(b - 1) - lnF(a + b - 1);
/** The integer closed form of P(X > Y) (spec M1): Σ_{i<aX} B(aY + i, bX + bY) / ((bX + i) B(1 + i, bX) B(aY, bY)). */
export const closed = (aX: number, bX: number, aY: number, bY: number): number => {
  let s = 0; for (let i = 0; i < aX; i++) s += Math.exp(lnBeta(aY + i, bX + bY) - Math.log(bX + i) - lnBeta(1 + i, bX) - lnBeta(aY, bY)); return s;
};
/** The x-integral ∫_δ^1 f_X(x) I_{x−δ}(aY, bY) dx over X's own support (Simpson, N = 200 000): an oracle that does not integrate over Y. */
export const xIntegral = (aX: number, bX: number, aY: number, bY: number, delta: number): number => {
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
