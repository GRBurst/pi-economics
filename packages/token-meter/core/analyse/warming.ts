// Cache's "Warming by state" (CW R13, R13b): cache-lifecycle's warming decisions (meter lines of kind "warming-decision",
// LOGS.md) per role, state, phase, retention and ping, with how often the session came back before the next ping (the
// return hazard). Read from the unfiltered meter of the period: isRequestLine drops these lines.
import { isLine } from "./logs.ts";

/** pi's delay for a 300 s lifetime (getCacheWarmingDelayMs): a decision without `delayMs` waits this long for its next ping. */
export const DEFAULT_DELAY_MS = 270_000;

export type WarmingRow = {
  role: string; state: string; phase: string; retention: string;
  /** The decision's ping in its episode (1-based); 6 and later are one bucket. */
  ping: number | "6+";
  decisions: number; warm: number; stop: number; defer: number;
  /** Decisions whose session sent a (not aborted) turn in (t_d, end(d)]. */
  returned: number;
  /** returned / decisions. */
  hazard: number;
};
export type ResumeBand = "≤60" | "60–90" | ">90" | "none" | "?";
export type ResumeRow = { role: string; state: string; band: ResumeBand; stops: number };
export type WarmingSection = { rows: WarmingRow[]; resumes: ResumeRow[] };

const str = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const time = (l: any): number => Date.parse(l.ts);
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const bucket = (ping: number): number | "6+" => (ping <= 5 ? ping : "6+");
const pingOrder = (p: number | "6+"): number => (p === "6+" ? 6 : p);

/**
 * The period's warming decisions by state; undefined iff no warming-decision line (not observable). For decision `d` of
 * session `s` at `t_d`: `end(d)` = the time of the next decision of `s` when that is ping + 1 (the same episode), else
 * `t_d + (delayMs ?? 270 s)`; `d` returned iff `s` sent a turn (not aborted; send = ts − durationMs) in (t_d, end(d)]. `resumes`
 * (R13b): per retention-1h-idle stop, the gap from the last send at or before it to the next send after it: ≤60, 60–90, >90 min,
 * `none` (no next send in the period), `?` (no earlier one).
 */
export function warmingByState(meter: readonly unknown[]): WarmingSection | undefined {
  const decisions = (meter as any[]).filter((l) => isLine(l) && l.kind === "warming-decision" && str(l.sessionId) && Number.isInteger(l.ping));
  if (!decisions.length) return undefined;
  const sends = new Map<string, number[]>();
  for (const l of meter as any[]) {
    if (!isLine(l) || l.kind !== "turn" || l.aborted === true || !str(l.sessionId)) continue;
    const d = typeof l.durationMs === "number" && Number.isFinite(l.durationMs) ? l.durationMs : 0;
    (sends.get(l.sessionId) ?? sends.set(l.sessionId, []).get(l.sessionId)!).push(time(l) - d);
  }
  const bySession = new Map<string, any[]>();
  for (const l of decisions) (bySession.get(l.sessionId) ?? bySession.set(l.sessionId, []).get(l.sessionId)!).push(l);
  const rows = new Map<string, WarmingRow>();
  for (const [sid, ds] of bySession) {
    ds.sort((a, b) => time(a) - time(b) || a.ping - b.ping);
    const xs = sends.get(sid) ?? [];
    ds.forEach((d, i) => {
      const t = time(d), next = ds[i + 1];
      const delay = typeof d.delayMs === "number" && Number.isFinite(d.delayMs) ? d.delayMs : DEFAULT_DELAY_MS;
      const end = next !== undefined && next.ping === d.ping + 1 ? time(next) : t + delay;
      const ping = bucket(d.ping);
      const key = JSON.stringify([d.role, d.state, d.phase, d.retention, ping]);
      const r = rows.get(key) ?? rows.set(key, { role: String(d.role), state: String(d.state), phase: String(d.phase), retention: String(d.retention), ping,
        decisions: 0, warm: 0, stop: 0, defer: 0, returned: 0, hazard: 0 }).get(key)!;
      r.decisions++;
      if (d.action === "warm") r.warm++;
      else if (d.action === "stop") r.stop++;
      else r.defer++;
      if (xs.some((x) => t < x && x <= end)) r.returned++;
    });
  }
  const out = [...rows.values()].map((r) => ({ ...r, hazard: r.returned / r.decisions }))
    .sort((a, b) => cmp(a.role, b.role) || cmp(a.state, b.state) || cmp(a.phase, b.phase) || cmp(a.retention, b.retention) || pingOrder(a.ping) - pingOrder(b.ping));
  const BANDS: readonly ResumeBand[] = ["≤60", "60–90", ">90", "none", "?"];
  const resumes = new Map<string, ResumeRow>();
  for (const d of decisions) {
    if (d.reason !== "retention-1h-idle" || d.action !== "stop") continue;
    const t = time(d), xs = sends.get(d.sessionId) ?? [];
    const before = xs.filter((x) => x <= t), after = xs.filter((x) => x > t);
    const band: ResumeBand = !after.length ? "none" : !before.length ? "?" : bandOf(Math.min(...after) - Math.max(...before));
    const key = JSON.stringify([d.role, d.state, band]);
    (resumes.get(key) ?? resumes.set(key, { role: String(d.role), state: String(d.state), band, stops: 0 }).get(key)!).stops++;
  }
  const resumeRows = [...resumes.values()].sort((a, b) => cmp(a.role, b.role) || cmp(a.state, b.state) || BANDS.indexOf(a.band) - BANDS.indexOf(b.band));
  return { rows: out, resumes: resumeRows };
}

/** The band of a gap between a session's last turn sent before a 1 h idle stop and its next (R13b). */
const bandOf = (gapMs: number): ResumeBand => (gapMs <= 60 * 60_000 ? "≤60" : gapMs <= 90 * 60_000 ? "60–90" : ">90");
