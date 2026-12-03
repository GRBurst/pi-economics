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
export const REASONS = ["quota-wait", "retention-1h-idle", "native-policy", "no-actor", "finished", "running-children", "awaiting-reply", "none"] as const;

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
