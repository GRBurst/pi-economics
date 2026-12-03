// The Budget's "Quota waits" (quota-wait spec R31, design §5.3): quota-wait's meter lines (kind "quota-wait", LOGS.md) per
// provider, window, scope and final reset. Read from the unfiltered meter of the period: isRequestLine drops these lines.
import { isLine } from "./logs.ts";
import type { SkipReason } from "../quota-wait.ts";

export type WaitRow = {
  provider: string; window: "5h" | "7d" | "?"; scope?: string;
  /** The final reset: an end's `resetAt`, else its start's (a skip's own, when it names one). */
  resetAt?: string;
  /** The measure of the union of the ended waits' intervals [start, end] (an end without its start: [end − waitedMs, end]). */
  wallMs: number;
  /** Σ `waitedMs` of the ended waits: concurrent waits add up. */
  sessionMs: number;
  resumed: number; cancelled: number;
  /** Starts without an end in the period (a quit without restart, a crash, or a wait still running at the period's end): counted, never timed. */
  interrupted: number;
  skips: Partial<Record<SkipReason, number>>;
};

const WINDOWS: ReadonlySet<unknown> = new Set(["5h", "7d"]);
const str = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const time = (v: unknown): number => (typeof v === "string" ? Date.parse(v) : NaN);

/** The rows of the period's waits, sorted by provider, window, scope and reset; undefined iff no quota-wait line (not observable). */
export function waitsOf(lines: readonly unknown[]): WaitRow[] | undefined {
  const qw = lines.filter((l: any) => isLine(l) && l.kind === "quota-wait" && str(l.provider) && str(l.sessionId)) as any[];
  if (!qw.length) return undefined;
  const rows = new Map<string, WaitRow & { spans: Array<[number, number]> }>();
  const row = (l: any) => {
    const window = WINDOWS.has(l.window) ? (l.window as "5h" | "7d") : "?";
    const scope = str(l.scope) ? l.scope : undefined, resetAt = str(l.resetAt) ? l.resetAt : undefined;
    const key = JSON.stringify([l.provider, window, scope ?? "", resetAt ?? ""]);
    return rows.get(key) ?? rows.set(key, { provider: l.provider, window, ...(scope === undefined ? {} : { scope }), ...(resetAt === undefined ? {} : { resetAt }),
      wallMs: 0, sessionMs: 0, resumed: 0, cancelled: 0, interrupted: 0, skips: {}, spans: [] }).get(key)!;
  };
  const waitKey = (l: any) => `${l.sessionId}\u0000${l.waitId}`;
  const starts = new Map<string, any>();
  for (const l of qw) if (l.phase === "start" && str(l.waitId)) starts.set(waitKey(l), l);
  const ended = new Set<string>();
  for (const l of qw) {
    if (l.phase === "end" && str(l.waitId)) {
      ended.add(waitKey(l));
      const r = row(l), waited = typeof l.waitedMs === "number" && Number.isFinite(l.waitedMs) && l.waitedMs >= 0 ? l.waitedMs : 0;
      const to = time(l.ts), from = starts.has(waitKey(l)) ? time(starts.get(waitKey(l)).ts) : to - waited;
      r.spans.push([Math.min(from, to), to]);
      r.sessionMs += waited;
      if (l.outcome === "resumed") r.resumed++;
      else r.cancelled++;
    } else if (l.phase === "skip" && str(l.reason)) {
      const r = row(l), reason = l.reason as SkipReason;
      r.skips[reason] = (r.skips[reason] ?? 0) + 1;
    }
  }
  for (const [k, l] of starts) if (!ended.has(k)) row(l).interrupted++;
  return [...rows.values()]
    .map(({ spans, ...r }) => ({ ...r, wallMs: unionMs(spans) }))
    .sort((a, b) => cmp(a.provider, b.provider) || cmp(a.window, b.window) || cmp(a.scope ?? "", b.scope ?? "") || cmp(a.resetAt ?? "", b.resetAt ?? ""));
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The measure of a union of intervals. */
function unionMs(spans: Array<[number, number]>): number {
  let total = 0, end = -Infinity;
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
    if (b <= end) continue;
    total += b - Math.max(a, end);
    end = b;
  }
  return total;
}
