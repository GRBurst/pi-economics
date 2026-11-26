// The units of the router sections (PA1-2, PA1-3): cost of a set of lines, a routed task with its router-corroborated verdict, a session
// with its tasks. Pure; costs come from the period's lines, snapshots and the tree from all logs (PA spec P8).
import { billingOfLine, type Plans } from "../plans.ts";
import { convert } from "./local.ts";
import { isRequest } from "./logs.ts";
import { apiUsd } from "./units.ts";

const MS_H = 3_600_000;

/** `cost` = `usd` (non-local request lines) + local hours × rate converted to USD; `exact` = every local line is costed in $ (spec §2 "cost(L)"). */
export type Cost = { cost: number; usd: number; localH: number; localConverted: boolean; untimedLocal: number; exact: boolean };

export function costOf(lines: readonly any[], plans: Plans, rates: Readonly<Record<string, number>>): Cost {
  let usd = 0, untimedLocal = 0, localUsd = 0, localH = 0, localConverted = true;
  const hours = new Map<string, number>();
  for (const l of lines) {
    if (!isRequest(l)) continue;
    if (billingOfLine(l, plans) !== "local") { usd += apiUsd(l); continue; }
    const h = typeof l.durationMs === "number" && Number.isFinite(l.durationMs) && l.durationMs >= 0 ? l.durationMs / MS_H : undefined;
    if (h === undefined) untimedLocal++;
    hours.set(String(l.provider), (hours.get(String(l.provider)) ?? 0) + (h ?? 0));
  }
  for (const [provider, h] of hours) {
    localH += h;
    const rate = Object.hasOwn(plans, provider) ? plans[provider]!.rate : undefined;
    const converted = rate === undefined ? undefined : convert(h * rate.amount, rate.currency, "USD", rates);
    if (converted === undefined) localConverted = false; else localUsd += converted;
  }
  return { cost: usd + localUsd, usd, localH, localConverted, untimedLocal, exact: localConverted && untimedLocal === 0 };
}
