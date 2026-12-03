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
