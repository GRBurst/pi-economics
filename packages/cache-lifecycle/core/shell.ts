// Wires the pure cores to pi's hooks. Everything pi-specific lives here.
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { isCold } from "./cold.ts";
import { planMasks, type Include, type MaskSet } from "./mask.ts";
import { applyMasks, entriesOf } from "./messages.ts";
import { registerIdentityShim } from "./identity.ts";
import { LEVERS, LEVERS_QUERY, type Levers, type LeversQuery, type SubagentsApiV1 } from "./api.ts";
import { actorMissing, hasSubagentsApiV1, warnOnce } from "./runtime-guard.ts";
import { applyTtl, ttlOfPayload } from "./ttl.ts";
import { decideWarm, stateOf, type Retention, type WarmDecision, type WarmInput } from "./warm.ts";
import { delayMsOf, phaseOf, promptTokensOf, WARMING_DECISION, type WarmingDecision } from "./decision.ts";
import type { Settings } from "./settings.ts";
import type { QuotaWaitRegistryV1 } from "./quota-wait.ts";

type Ctx = {
  sessionManager: { getSessionId(): string; getBranch(): unknown[] };
  /** pi's ctx.model; promptCache = the lifetimes (seconds) pi's warming tiers use. */
  model?: { provider: string; id?: string; promptCache?: { short?: number; long?: number } };
  /** pi's ctx.isIdle(): no agent run is active. */
  isIdle?(): boolean;
  hasUI?: boolean;
  ui?: { notify?(text: string, level: "warning"): void };
};
export type PiLike = {
  on(name: string, handler: (event: any, ctx: Ctx) => unknown): void;
  appendEntry(customType: string, data: unknown): void;
  /** pi.events: emit runs the handlers synchronously; `on` returns the unsubscribe. */
  events: { emit(channel: string, data: unknown): void; on(channel: string, handler: (data: any) => unknown): () => void };
};

export type Deps = {
  settings: Settings;
  /** pi's agent dir; when set, a `context_peek` call after masking is logged to <agentDir>/guards/events.jsonl (experiments guard). */
  agentDir?: string;
  now?: () => number;
  /** The actor-subagents API; default `globalThis.__subagentsApi_v1`. */
  api?: () => Pick<SubagentsApiV1, "list" | "subscribe"> | undefined;
  /** quota-wait's registry; default `globalThis.__quotaWait_v1`. */
  quotaWait?: () => QuotaWaitRegistryV1 | undefined;
  /** The environment pi reads (PI_CACHE_RETENTION, the decision's piTier); default process.env. */
  env?: Record<string, string | undefined>;
};


const MASKS = "cache-lifecycle/masks";
const MIN = 60_000;
const levels: Record<Settings["maskOnCold"], Include[]> = { off: [], tools: ["tools"], "tools+thinking": ["tools", "thinking"] };

export function install(pi: PiLike, deps: Deps) {
  registerIdentityShim(pi, deps.settings.identityShim);
  const now = deps.now ?? Date.now;
  const env = deps.env ?? process.env;
  const { settings } = deps;
  const api = deps.api ?? (() => (globalThis as { __subagentsApi_v1?: SubagentsApiV1 }).__subagentsApi_v1);
  const quotaWait = deps.quotaWait ?? (() => (globalThis as { __quotaWait_v1?: QuotaWaitRegistryV1 }).__quotaWait_v1);
  // R32: a provider quota-wait waits on gets no warming of ours, in any session: a ping would only meet the exhausted quota.
  const waitedOn = (provider: string | undefined) => {
    const r = quotaWait();
    return provider !== undefined && r?.version === 1 && r.waits().some((w) => w.provider === provider);
  };
  // The one seam for the factors the experiments package switches: the level its engine assigned the session, read from
  // the internal channel (redesign §7.7) as the lever target, else the own setting. Asking as the target is what makes
  // the engine set and record these levers (§7.4: a lever of a target that is not loaded stays inert).
  const TARGET = "cache-lifecycle";
  const assigned = (sid: string): Levers | undefined => {
    let answer: Levers | undefined;
    const q: LeversQuery = { sessionId: sid, target: TARGET, reply: (a) => void (answer ??= a) };
    pi.events.emit(LEVERS_QUERY, q);
    return answer;
  };
  // An engine that starts after this extension publishes the assignment first: ask then, so its levers start at once.
  pi.events.on(LEVERS, (l: Levers) => {
    if (Object.values(l?.factors ?? {}).some((f) => f.lever.startsWith(`${TARGET}.`))) assigned(l.sessionId);
  });
  const flag = (name: "warmPolicy" | "mainCacheTtl" | "maskOnCold", sid: string): string => {
    const own = settings[name];
    const f = Object.values(assigned(sid)?.factors ?? {}).find((x) => x.lever === `${TARGET}.${name}`);
    const v = f === undefined ? own : String(f.assigned);
    // The factor's "on" level: the own masking level, or tools+thinking when that is off.
    return name === "maskOnCold" && v === "on" ? (own === "off" ? "tools+thinking" : own) : v;
  };
  // actor-subagents' list() carries a `main` record with the main session id
  // (the name is unique -- the singleton is added before any child can spawn),
  // and it is not a child. Excluded here and in the warming decision below.
  // An in-process child's own runtime knows it from its Assigned before the actor attaches it (redesign M5b.2).
  const isChild = (sid: string) => (api()?.list().some((a) => a.name !== "main" && a.sessionId === sid) ?? false) || assigned(sid)?.parentSessionId !== undefined;
  const ttlFor = (sid: string) => ((isChild(sid) ? settings.childCacheTtl : flag("mainCacheTtl", sid)) === "1h" ? "1h" : "5m");
  const lastRequest = new Map<string, number>();
  const masks = new Map<string, MaskSet>();

  /** Union of the id deltas persisted on the session branch. */
  const rebuild = (ctx: Ctx): MaskSet => {
    const ids = ctx.sessionManager.getBranch().flatMap((e: any) => (e.type === "custom" && e.customType === MASKS ? e.data?.ids ?? [] : []));
    masks.set(ctx.sessionManager.getSessionId(), new Set(ids));
    return masks.get(ctx.sessionManager.getSessionId())!;
  };

  pi.on("session_start", (_e, ctx) => {
    rebuild(ctx);
    assigned(ctx.sessionManager.getSessionId());
    // spec D5: without the patched actor only the warming of sessions that wait on children is off (below).
    if (!hasSubagentsApiV1(api())) warnOnce(ctx, "actor:cache-lifecycle", actorMissing("cache-lifecycle", "sessions waiting on their children are not kept warm"));
  });

  // Warming pings are provider responses too: they refresh the cache, so they count.
  pi.on("after_provider_response", (e, ctx) => {
    if (e.status >= 200 && e.status < 300) lastRequest.set(ctx.sessionManager.getSessionId(), now());
  });

  // Warming. Idle time counts from the last real message; a warm ping has no message_end. The ping number counts the
  // session's decisions since then (R8).
  const lastMessage = new Map<string, number>();
  const pings = new Map<string, number>();
  pi.on("message_end", (_e, ctx) => {
    const sid = ctx.sessionManager.getSessionId();
    lastMessage.set(sid, now());
    pings.delete(sid);
  });
  // A child awaits a reply from its last outgoing message until something is routed to it.
  const awaiting = new Set<string>();
  let subscribedTo: unknown;
  const track = (a: NonNullable<ReturnType<typeof api>>) => {
    if (subscribedTo === a) return;
    subscribedTo = a;
    a.subscribe((ev) => {
      if (ev.type === "route" && "from" in ev) {
        awaiting.add(ev.from);
        if (!ev.buffered) awaiting.delete(ev.to);
      }
      if (ev.type === "kill" && "name" in ev) awaiting.delete(ev.name);
    });
  };
  // R1: the cache lifetime the session's last request carried as this extension sent it (its own 1h, or a payload that
  // already had it), on the provider it went to. Before any request and on another provider it is 5m (today's rule), never
  // the setting: a provider may take no breakpoints.
  const retention = new Map<string, { ttl: Retention; provider: string }>();
  const retentionOf = (sid: string, provider: string | undefined): Retention => {
    const o = retention.get(sid);
    return o !== undefined && provider !== undefined && o.provider === provider ? o.ttl : "5m";
  };
  pi.on("cache_warming_decision", (e, ctx) => {
    const a = api();
    const sid = ctx.sessionManager.getSessionId();
    if (a) track(a);
    const children = (a?.list() ?? []).filter((x) => x.name !== "main"); // main is not a child (above)
    const self = children.find((x) => x.sessionId === sid);
    const w: WarmInput = {
      policy: flag("warmPolicy", sid) as Settings["warmPolicy"],
      actor: a !== undefined,
      quotaWait: waitedOn(ctx.model?.provider),
      role: isChild(sid) ? "child" : "main", // R6: also an assigned child the actor does not list yet
      runningChildren: children.filter((x) => x.state === "running").length,
      awaitingReply: self !== undefined && awaiting.has(self.name),
      finished: self?.state === "paused",
      retention: retentionOf(sid, ctx.model?.provider),
      phase: phaseOf(e, ctx),
    };
    const d = decideWarm(w);
    publish(e, ctx, sid, w, d);
    return d.action && { action: d.action };
  });
  /** R7: one WarmingDecision per question, synchronously, before the answer; a failing subscriber never changes the answer. */
  const publish = (e: Record<string, unknown>, ctx: Ctx, sid: string, w: WarmInput, d: WarmDecision): void => {
    try {
      const ping = (pings.get(sid) ?? 0) + 1;
      pings.set(sid, ping);
      // pi's tier: getPromptCacheTtlMs reads PI_CACHE_RETENTION through getProviderEnvValue (the name as given, CW.T0)
      const piTier = env.PI_CACHE_RETENTION === "long" ? "long" : "short";
      const delayMs = delayMsOf(ctx.model?.promptCache?.[piTier]);
      const last = lastMessage.get(sid);
      const num = (k: string, as: string) => (typeof e[k] === "number" && Number.isFinite(e[k]) ? { [as]: e[k] as number } : {});
      const payload: WarmingDecision = {
        sessionId: sid, provider: ctx.model?.provider ?? "unknown", model: ctx.model?.id ?? "unknown",
        role: w.role, state: stateOf(w), phase: w.phase, retention: w.retention, piTier, ...(delayMs === undefined ? {} : { delayMs }),
        ping, tokens: promptTokensOf(ctx.sessionManager.getBranch()), idleMs: last === undefined ? 0 : Math.max(0, now() - last),
        running: w.runningChildren, policy: w.policy, piAction: e.action === "warm" ? "warm" : "stop", action: d.action ?? "defer", reason: d.reason,
        ...num("warmCost", "warmCost"), ...num("missCost", "missCost"), ...num("continuationProbability", "continuation"),
      };
      pi.events.emit(WARMING_DECISION, payload);
    } catch { /* logging never changes the decision */ }
  };

  // (0.3.3) context_with_system, which pi runs after every `context` handler, whatever the load order: the masks apply
  // to what those left (infinite-context's folded request), and none of them meets a masked message (infinite-context's
  // overlay refuses a request whose projected messages an earlier handler changed). applyMasks returns a system message
  // as the same object, so the leading one stays at index 0.
  pi.on("context_with_system", (e, ctx) => {
    const sid = ctx.sessionManager.getSessionId();
    const include = levels[flag("maskOnCold", sid) as Settings["maskOnCold"]] ?? [];
    if (!include.length) return undefined;
    const existing = masks.get(sid) ?? rebuild(ctx);
    let current = existing;
    if (isCold(lastRequest.get(sid), now(), ttlFor(sid) === "1h" ? 60 * MIN : 5 * MIN)) {
      current = planMasks(entriesOf(e.messages), existing, settings.protectedTailTokens, include);
      const added = [...current].filter((id) => !existing.has(id));
      if (added.length) {
        masks.set(sid, current);
        pi.appendEntry(MASKS, { ids: added, at: now() });
      }
    }
    return current.size ? { messages: applyMasks(e.messages, current) } : undefined;
  });

  // Guard: a model that peeks after masking may be missing what was elided. Only the fact is logged, never arguments.
  pi.on("tool_call", (e, ctx) => {
    const sid = ctx.sessionManager.getSessionId();
    if (!deps.agentDir || e.toolName !== "context_peek" || !masks.get(sid)?.size) return undefined;
    try {
      const { arm, design } = assigned(sid) ?? {};
      mkdirSync(join(deps.agentDir, "guards"), { recursive: true });
      // The design id rides along, as on experiments' guard lines (a v2 arm id alone may look like a v1-engine one).
      appendFileSync(join(deps.agentDir, "guards", "events.jsonl"), JSON.stringify({ v: 1, ts: new Date(now()).toISOString(), sessionId: sid, ...(arm ? { arm } : {}), ...(arm && design ? { design } : {}), event: "peek-after-mask" }) + "\n");
    } catch { /* a guard log must never block the tool */ }
    return undefined;
  });

  pi.on("before_provider_request", (e, ctx) => {
    const sid = ctx.sessionManager.getSessionId();
    const out = ttlFor(sid) === "1h" ? applyTtl(e.payload, "1h") : undefined;
    const seen = ttlOfPayload(out ?? e.payload);
    const provider = ctx.model?.provider;
    if (seen && typeof provider === "string") retention.set(sid, { ttl: seen, provider }); // no breakpoint (a summary request): unchanged
    return out;
  });

  return { lastRequestAt: (sessionId: string) => lastRequest.get(sessionId) };
}
