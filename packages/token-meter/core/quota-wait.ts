// quota-wait's events (its core/events.ts, contract v1, design §6.1), as token-meter meters them (spec R27, R28).
// A consumer's copy: `iface-quota-wait-meter` proves the emitter's type assignable to it.

export type WindowId = "5h" | "7d";
export type Source = "failure-headers" | "episode" | "last-known" | "usage-probe" | "restart-record";
export type Mode = "hold" | "restart";
export type Role = "lead" | "follower";
export type CancelReason = "abort" | "model-switch" | "shutdown" | "command" | "superseded";
export type SkipReason = "beyond-max-wait" | "no-reset" | "loop";

type Base = { v: 1; ts: string /* ISO */; sessionId: string; provider: string; model: string };
type Reset = { window: WindowId; scope?: string; resetAt: string /* ISO */ };

export type QuotaWaitEvent =
  | (Base & Reset & { type: "start"; waitId: string; wakeAt: string; source: Source; role: Role; mode: Mode })
  | (Base & Reset & { type: "end"; waitId: string; waitedMs: number; rearms: number; role: Role; mode: Mode;
      outcome: "resumed" | "cancelled"; reason?: CancelReason })
  | (Base & Partial<Reset> & { type: "skip"; reason: SkipReason });

export const QUOTA_WAIT_CHANNEL = "quota-wait:v1";

/** Joins the meter adds to a quota-wait line, each when known (design §6.3). */
export type QuotaWaitJoins = { parentSessionId?: string; arm?: string; design?: string };
/** A meter line of kind "quota-wait", its own `v: 1`: the event, `type` written as `phase`, plus the joins and `billing`. */
export type QuotaWaitLine = { v: 1; ts: string; sessionId: string; kind: "quota-wait"; phase: QuotaWaitEvent["type"]; billing?: string } & QuotaWaitJoins &
  Record<string, unknown>;

const PHASES: ReadonlySet<unknown> = new Set(["start", "end", "skip"]);
/** The meter's own keys: an event field of the same name never overrides them. */
const OWN: ReadonlySet<string> = new Set(["kind", "phase", "billing", "parentSessionId", "arm", "design"]);
const str = (v: unknown): v is string => typeof v === "string" && v.length > 0;

/**
 * The meter line of a quota-wait event, or undefined for a payload of another version or shape (spec R27.b). Keys in
 * order: v, ts, sessionId, the joins, kind, phase, then the event's own fields with `billing` after `model`.
 */
export function toQuotaWaitLine(e: unknown, joins: QuotaWaitJoins, billing: (provider: string) => string | undefined): QuotaWaitLine | undefined {
  if (e === null || typeof e !== "object" || Array.isArray(e)) return undefined;
  const { v, ts, type, sessionId, provider, model, ...rest } = e as Record<string, unknown>;
  if (v !== 1 || !PHASES.has(type) || !str(ts) || Number.isNaN(Date.parse(ts)) || !str(sessionId) || !str(provider) || !str(model)) return undefined;
  const b = billing(provider);
  return {
    v: 1, ts, sessionId,
    ...(joins.parentSessionId === undefined ? {} : { parentSessionId: joins.parentSessionId }),
    ...(joins.arm === undefined ? {} : { arm: joins.arm }),
    ...(joins.design === undefined ? {} : { design: joins.design }),
    kind: "quota-wait", phase: type as QuotaWaitEvent["type"],
    provider, model, ...(b === undefined ? {} : { billing: b }),
    ...Object.fromEntries(Object.entries(rest).filter(([k]) => !OWN.has(k))),
  };
}
