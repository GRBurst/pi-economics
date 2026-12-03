// The counting rule of the router sections (PE-2's work tree, PE-3's local-first events; moved from work-tree.ts): counts of values,
// keyed in the order of a router list, then the values outside it by name. Pure.

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Counts of `values` (strings or numbers; others skipped), keyed in `order` (a router list), then the others by name. */
export function counted(values: readonly unknown[], order: readonly (string | number)[] = []): Record<string, number> {
  const n = new Map<string, number>();
  for (const v of values) if (typeof v === "string" || typeof v === "number") n.set(String(v), (n.get(String(v)) ?? 0) + 1);
  const known = order.map(String);
  const keys = [...known.filter((k) => n.has(k)), ...[...n.keys()].filter((k) => !known.includes(k)).sort(cmp)];
  return Object.fromEntries(keys.map((k) => [k, n.get(k)!]));
}
