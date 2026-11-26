// P-g: the analysis is plain data (the JSON output and the golden tests walk it): objects, arrays, strings, numbers (NaN allowed),
// booleans and undefined; no Map, Set, function, class instance, bigint or symbol. No JSON round trip: NaN and undefined survive here.
export function plainViolations(v: unknown, path = "$"): string[] {
  if (v === undefined || v === null || ["string", "number", "boolean"].includes(typeof v)) return [];
  if (Array.isArray(v)) return v.flatMap((x, i) => plainViolations(x, `${path}[${i}]`));
  if (typeof v === "object" && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)) return Object.entries(v).flatMap(([k, x]) => plainViolations(x, `${path}.${k}`));
  return [`${path}: ${typeof v === "object" ? (v as object).constructor?.name ?? "object" : typeof v}`];
}
