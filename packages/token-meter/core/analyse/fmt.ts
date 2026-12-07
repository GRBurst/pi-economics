// The cell formatters of the markdown report, shared by render.ts and render-router.ts.
export const f2 = (n: number): string => (Number.isFinite(n) ? n.toFixed(2) : "–");
export const pc = (n: number): string => (Number.isFinite(n) ? `${Math.round(100 * n)}%` : "–");
export const ci = (c: { lo: number; hi: number }) => (Number.isFinite(c.lo) ? `${f2(c.lo)} – ${f2(c.hi)}` : "–");
export const table = (head: string[], rows: string[][]): string =>
  [`| ${head.join(" | ")} |`, "|" + " --- |".repeat(head.length), ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
/** `p = 0.012`, `p < 0.001` below. */
export const pvalue = (p: number): string => (p < 0.001 ? "p < 0.001" : `p = ${p.toFixed(3)}`);
/** A percentage with one decimal. */
export const pc1 = (p: number): string => (Number.isFinite(p) ? `${(100 * p).toFixed(1)}%` : "–");
/** A duration: ms, s, min or h; the unit changes where the rounded figure would read 1000 ms, 60.0 s or 60.0 min (pa34 L7). */
export const dur = (ms: number): string => !Number.isFinite(ms) ? "–" : ms < 999.5 ? `${Math.round(ms)} ms` : ms < 59_950 ? `${(ms / 1000).toFixed(1)} s`
  : ms < 3_597_000 ? `${(ms / 60_000).toFixed(1)} min` : `${(ms / 3_600_000).toFixed(1)} h`;
