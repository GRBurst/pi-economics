// cache-lifecycle's warming decisions (its core/decision.ts, CW R7), as token-meter meters them (CW R9).
// A consumer's copy: `iface-warming-decision-meter` proves the provider's wire (channel and payload) assignable to it.

export const ROLES = ["main", "child"] as const;
export const STATES = ["awaiting", "running-parent", "finished", "none", "unknown"] as const;
export const PHASES = ["idle", "streaming"] as const;
export const RETENTIONS = ["5m", "1h"] as const;
export const TIERS = ["short", "long"] as const;
export const POLICIES = ["native", "orchestrator-aware"] as const;
export const PI_ACTIONS = ["warm", "stop"] as const;
export const ACTIONS = ["warm", "stop", "defer"] as const;
export const REASONS = ["quota-wait", "retention-1h-idle", "retention-1h-streaming", "native-policy", "no-actor", "finished", "running-children", "awaiting-reply", "none"] as const;

/** One warming question pi asked and both answers (field meanings: LOGS.md, "Warming decision lines"). */
export type WarmingDecision = {
  sessionId: string;
  provider: string;
  model: string;
  role: (typeof ROLES)[number];
  state: (typeof STATES)[number];
  phase: (typeof PHASES)[number];
  retention: (typeof RETENTIONS)[number];
  piTier: (typeof TIERS)[number];
  delayMs?: number;
  ping: number;
  tokens: number;
  idleMs: number;
  running: number;
  policy: (typeof POLICIES)[number];
  piAction: (typeof PI_ACTIONS)[number];
  action: (typeof ACTIONS)[number];
  reason: (typeof REASONS)[number];
  warmCost?: number;
  missCost?: number;
  continuation?: number;
};
export type WarmingDecisionWire = { readonly channel: "pi-economics:warming-decision:v1"; readonly payload: WarmingDecision };
export const WARMING_DECISION: WarmingDecisionWire["channel"] = "pi-economics:warming-decision:v1";

/** Joins the meter adds to a decision line, each when known (as for quota-wait lines). */
export type DecisionJoins = { parentSessionId?: string; arm?: string; design?: string };
/** A meter line of kind "warming-decision", its own `v: 1` (LOGS.md, "Warming decision lines"). */
export type DecisionLine = { v: 1; ts: string; sessionId: string; kind: "warming-decision" } & DecisionJoins & Omit<WarmingDecision, "sessionId">;

const str = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const num0 = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const int0 = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
const of = <T>(xs: readonly T[]) => (v: unknown): v is T => xs.includes(v as T);
const REQUIRED: Record<string, (v: unknown) => boolean> = {
  sessionId: str, provider: str, model: str, role: of(ROLES), state: of(STATES), phase: of(PHASES), retention: of(RETENTIONS), piTier: of(TIERS),
  ping: (v) => int0(v) && v >= 1, tokens: int0, idleMs: num0, running: int0,
  policy: of(POLICIES), piAction: of(PI_ACTIONS), action: of(ACTIONS), reason: of(REASONS),
};
const OPTIONAL: Record<string, (v: unknown) => boolean> = { delayMs: int0, warmCost: num0, missCost: num0, continuation: num0 };
/** The payload's fields in line order (after the joins and `kind`). */
const ORDER = ["provider", "model", "role", "state", "phase", "retention", "piTier", "delayMs", "ping", "tokens", "idleMs", "running",
  "policy", "piAction", "action", "reason", "warmCost", "missCost", "continuation"] as const;

/**
 * The meter line of a warming decision at the meter's clock `now`, or undefined when `e` is no valid WarmingDecision
 * (every list member checked, numbers finite and ≥ 0, `ping` an integer ≥ 1). Keys in order: v, ts, sessionId, the
 * joins (each when defined), kind, the payload's fields (optional ones when present); keys outside the payload type are not copied.
 */
export function toDecisionLine(e: unknown, joins: DecisionJoins, now: Date): DecisionLine | undefined {
  if (e === null || typeof e !== "object" || Array.isArray(e)) return undefined;
  const p = e as Record<string, unknown>;
  for (const [k, ok] of Object.entries(REQUIRED)) if (!ok(p[k])) return undefined;
  for (const [k, ok] of Object.entries(OPTIONAL)) if (p[k] !== undefined && !ok(p[k])) return undefined;
  const fields = Object.fromEntries(ORDER.filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));
  return {
    v: 1, ts: now.toISOString(), sessionId: p.sessionId as string,
    ...(joins.parentSessionId === undefined ? {} : { parentSessionId: joins.parentSessionId }),
    ...(joins.arm === undefined ? {} : { arm: joins.arm }),
    ...(joins.design === undefined ? {} : { design: joins.design }),
    kind: "warming-decision", ...fields,
  } as DecisionLine;
}
