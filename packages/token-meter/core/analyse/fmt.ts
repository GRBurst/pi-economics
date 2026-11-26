// The cell formatters of the markdown report, shared by render.ts and render-router.ts.
export const f2 = (n: number): string => (Number.isFinite(n) ? n.toFixed(2) : "–");
export const pc = (n: number): string => (Number.isFinite(n) ? `${Math.round(100 * n)}%` : "–");
export const ci = (c: { lo: number; hi: number }) => (Number.isFinite(c.lo) ? `${f2(c.lo)} – ${f2(c.hi)}` : "–");
export const table = (head: string[], rows: string[][]): string =>
  [`| ${head.join(" | ")} |`, "|" + " --- |".repeat(head.length), ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
