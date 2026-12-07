// sched NOT-1..10: the session_start notice of the E17 findings in the newest scheduled report (pure parts first; the wiring at the end).

/** sched NOT-1: the names of the reports (`<YYYY-MM-DD>-<HHMM>-analysis.json`, the md's pair is not read). */
export const REPORT_JSON = /^\d{4}-\d{2}-\d{2}-\d{4}-analysis\.json$/;

/** The newest report: the greatest name by code units (the latest UTC run minute); undefined when none. */
export function newestReport(names: readonly string[]): string | undefined {
  return names.filter((n) => REPORT_JSON.test(n)).sort().at(-1);
}

/** The E17 findings of one report: the treat arm, the stopped strata and the PAUSE units, both in JSON order. */
export type Findings = { treat: string; stops: string[]; units: string[] };

const rec = (v: unknown): Record<string, unknown> | undefined => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** sched NOT-2: `e17Harm` when it is an object; treat `?` when not a string; a stop is `status === "stop"` with a string `stratum`; a PAUSE unit is a string. */
export function findingsOf(report: unknown): Findings {
  const h = rec(rec(report)?.e17Harm);
  const treat = typeof h?.treat === "string" ? h.treat : "?";
  const stops = list(h?.strata).flatMap((s) => (rec(s)?.status === "stop" && typeof rec(s)?.stratum === "string" ? [rec(s)!.stratum as string] : []));
  const units = list(h?.pause).flatMap((p) => (typeof rec(p)?.unit === "string" ? [rec(p)!.unit as string] : []));
  return { treat, stops, units };
}

/** sched NOT-2: the finding keys, the unit of the seen file (NOT-10). */
export const keysOf = (f: Findings): string[] => [...f.stops.map((s) => `stop:${f.treat}:${s}`), ...f.units.map((u) => `pause:${f.treat}:${u}`)];

/** sched NOT-3: the one warning line for the findings given (the caller passes the new ones only); undefined when there are none. */
export function noticeText(f: Findings, mdPath: string): string | undefined {
  const n = f.units.length;
  const parts = [
    f.stops.length ? `STOP (${f.stops.join(", ")})` : "",
    n ? `PAUSE FOR OWNER REVIEW (${n} reverted ${f.treat}-arm merge${n === 1 ? "" : "s"}: ${f.units.join(", ")})` : "",
  ].filter(Boolean);
  return parts.length ? `pi-economics: E17 harm rule: ${parts.join("; ")} — see ${mdPath}` : undefined;
}

/** sched NOT-10: the seen findings of `.notice-seen.json` (`{"v":1,"findings":[…strings]}`); missing, unparsable or another shape → none. */
export function parseSeen(text: string | undefined): Set<string> {
  let v: unknown;
  try {
    v = JSON.parse(text ?? "");
  } catch {
    return new Set();
  }
  const o = rec(v);
  if (!o || o.v !== 1 || !Array.isArray(o.findings) || !o.findings.every((x) => typeof x === "string")) return new Set();
  return new Set(o.findings as string[]);
}

/** sched NOT-10: the seen file's text: the findings unique and sorted by code units (the default sort), one line. */
export const seenText = (keys: Iterable<string>): string => JSON.stringify({ v: 1, findings: [...new Set(keys)].sort() }) + "\n";
