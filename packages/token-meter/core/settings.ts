// Settings live in <agentDir>/token-meter/settings.json. Every key has a
// default, so the extension runs with no file at all (plain `pi install`).
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { parsePlans, type Plans } from "./plans.ts";

export type Settings = {
  /** Write meter lines at all. */
  enabled: boolean;
  /** Log directory, relative to the agent dir unless absolute. */
  dir: string;
  /** Keep every anthropic-ratelimit-* header verbatim in `rawRatelimit`. */
  rawRatelimit: boolean;
  /** Billing class, quota windows and local rate per provider (core/plans.ts); none: every provider counts as "api". */
  plans: Plans;
  /** `currency.rates`: "FROM/TO" → how many TO one FROM is (core/analyse/local.ts `convert`); the report sums across currencies only with one. */
  currency: { rates: Record<string, number> };
  /** Absolute paths of the repositories pi-analyse reads (default none), each with its index in the file (warnings name it, never the path); a relative entry is dropped with a warning. */
  repos: Array<{ index: number; path: string }>;
  /** The instant that splits E1's local requests into before and after (core/analyse/e1.ts); "" = no split (one period). An ISO date (UTC midnight) or an ISO time with `Z` or an offset: a time without one would be the analysing machine's local time. */
  e1SplitAt: string;
};

export function defaults(): Settings {
  return { enabled: true, dir: "meter", rawRatelimit: true, plans: {}, currency: { rates: {} }, repos: [], e1SplitAt: "" };
}

const SPLIT_AT = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?$/;

/** Missing or invalid file → defaults(); known keys of the right type override, others are ignored. `warn` hears each entry dropped from a list. */
export function loadSettings(file: string, warn: (message: string) => void = () => {}): Settings {
  let text: string | undefined;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    text = undefined;
  }
  return parseSettings(text, warn);
}

/** sched D11: the parse of loadSettings's text, for a caller that read (and hashed) the text itself; undefined (missing) → defaults(). */
export function parseSettings(text: string | undefined, warn: (message: string) => void = () => {}): Settings {
  const base = defaults();
  let raw: unknown;
  try {
    raw = JSON.parse(text ?? "");
  } catch {
    return base;
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return base;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(raw)) {
    if (k === "plans") out.plans = parsePlans(v);
    else if (k === "currency") out.currency = { rates: parseRates((v as { rates?: unknown } | null)?.rates) };
    else if (k === "repos") out.repos = Array.isArray(v) ? v.flatMap((p, index) => (typeof p === "string" && isAbsolute(p) ? [{ index, path: p }] : (warn(`settings repos[${index}]: not an absolute path, ignored`), []))) : [];
    else if (k === "e1SplitAt") out.e1SplitAt = typeof v === "string" && SPLIT_AT.test(v) && !Number.isNaN(Date.parse(v)) ? v : (warn("settings e1SplitAt: not an ISO date or a time with Z or an offset, ignored"), "");
    else if (k in base && typeof v === typeof (base as Record<string, unknown>)[k]) out[k] = v;
  }
  return out as Settings;
}

/** Tolerant: only keys "XXX/YYY" (three capitals each) with a finite positive number survive. */
export function parseRates(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) if (/^[A-Z]{3}\/[A-Z]{3}$/.test(k) && typeof v === "number" && Number.isFinite(v) && v > 0) out[k] = v;
  return out;
}
