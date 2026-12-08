// CW R7, R8: every warming question pi asks publishes one WarmingDecision on pi.events, whatever the outcome.
import { test } from "node:test";
import assert from "node:assert/strict";
import { install } from "../core/shell.ts";
import { defaults, type Settings } from "../core/settings.ts";
import { WARMING_DECISION, type WarmingDecision } from "../core/decision.ts";
import { fakeCtx, fakePi } from "./fake-pi.ts";

const MIN = 60_000;
type Model = { provider: string; id: string; promptCache?: { short?: number; long?: number } };
const ANTHROPIC: Model = { provider: "anthropic", id: "claude-opus-5-5", promptCache: { short: 300, long: 3600 } };
type Info = { name: string; sessionId: string; state: "running" | "idle" | "paused" };
const mkApi = (infos: Info[]) => {
  const listeners: Array<(e: any) => void> = [];
  return { list: () => infos as never, subscribe: (l: (e: any) => void) => (listeners.push(l), () => {}), emit: (e: unknown) => listeners.forEach((l) => l(e)) };
};
const MAIN: Info = { name: "main", sessionId: "main", state: "running" };
const breakpoint = { system: [{ type: "text", text: "s", cache_control: { type: "ephemeral" } }], messages: [] };

type Opts = { settings?: Partial<Settings>; api?: ReturnType<typeof mkApi>; waits?: string[]; env?: Record<string, string | undefined> };
function setup(o: Opts = {}) {
  const f = fakePi();
  const clock = { now: 100 * MIN };
  const registry = o.waits && { version: 1 as const, waits: () => o.waits!.map((provider) => ({ sessionId: "other", provider })) };
  install(f.pi as never, { settings: { ...defaults(), ...o.settings }, now: () => clock.now, api: () => o.api, quotaWait: () => registry, env: o.env ?? {} });
  const events: WarmingDecision[] = [];
  f.pi.events.on(WARMING_DECISION, (d) => void events.push(d));
  type Q = { idle?: boolean; model?: Model; entries?: unknown[]; event?: Record<string, unknown> };
  const decide = (sid: string, q: Q = {}) =>
    f.call("cache_warming_decision", { type: "cache_warming_decision", action: "stop", warmCost: 0.01, missCost: 0.2, continuationProbability: q.idle ? 0.15 : 1, ...q.event },
      fakeCtx(sid, { idle: q.idle, model: q.model ?? ANTHROPIC, entries: q.entries }));
  const request = (sid: string, payload: unknown = breakpoint) => f.call("before_provider_request", { payload }, fakeCtx(sid, { model: ANTHROPIC }));
  const messageEnd = (sid: string) => f.fire("message_end", { message: { role: "assistant" } }, fakeCtx(sid, { model: ANTHROPIC }));
  return { f, clock, events, decide, request, messageEnd };
}

/** The payload a decision of `sid` publishes, from what the scenario feeds in (ANTHROPIC, phase, pi's estimates) and its outcome. */
const expected = (sid: string, idle: boolean, outcome: Partial<WarmingDecision>): WarmingDecision => ({
  sessionId: sid, provider: ANTHROPIC.provider, model: ANTHROPIC.id, role: "main", state: "none", phase: idle ? "idle" : "streaming", retention: "5m",
  piTier: "short", delayMs: 270_000, ping: 1, tokens: 0, idleMs: 0, running: 0, policy: "orchestrator-aware", piAction: "stop", action: "defer", reason: "none",
  warmCost: 0.01, missCost: 0.2, continuation: idle ? 0.15 : 1, ...outcome,
});

type Scenario = { name: string; opts: () => Opts; sid: string; idle: boolean; before?: (s: ReturnType<typeof setup>, o: Opts) => void; returns: unknown; outcome: Partial<WarmingDecision> };
const running = () => mkApi([MAIN, { name: "a", sessionId: "c1", state: "running" }]);
const scenarios: Scenario[] = [
  { name: "native policy", opts: () => ({ settings: { warmPolicy: "native" }, api: running() }), sid: "main", idle: false, returns: undefined,
    outcome: { policy: "native", state: "running-parent", running: 1, reason: "native-policy" } },
  { name: "no actor", opts: () => ({}), sid: "main", idle: true, returns: undefined, outcome: { state: "unknown", reason: "no-actor" } },
  { name: "running child", opts: () => ({ api: running() }), sid: "main", idle: false, returns: { action: "warm" },
    outcome: { state: "running-parent", running: 1, action: "warm", reason: "running-children" } },
  { name: "awaiting child", opts: () => ({ api: mkApi([MAIN, { name: "a", sessionId: "c1", state: "idle" }]) }), sid: "c1", idle: true, returns: { action: "warm" },
    before: (s, o) => { s.decide("c1"); o.api!.emit({ type: "route", from: "a", to: "main", preview: "?", buffered: false, ts: 1 }); s.messageEnd("c1"); s.events.length = 0; }, // the first decision subscribes
    outcome: { role: "child", state: "awaiting", action: "warm", reason: "awaiting-reply" } },
  { name: "1h child idle", opts: () => ({ settings: { childCacheTtl: "1h" }, api: mkApi([MAIN, { name: "a", sessionId: "c1", state: "idle" }]) }), sid: "c1", idle: true, returns: { action: "stop" },
    before: (s, o) => {
      s.decide("c1"); o.api!.emit({ type: "route", from: "a", to: "main", preview: "?", buffered: false, ts: 1 }); s.messageEnd("c1");
      const sent = s.request("c1") as { system: Array<{ cache_control: { ttl?: string } }> } | undefined;
      assert.equal(sent?.system[0].cache_control.ttl, "1h", "pi-economics: the child's request carries the 1 h lifetime");
      s.events.length = 0;
    },
    outcome: { role: "child", state: "awaiting", retention: "1h", action: "stop", reason: "retention-1h-idle" } },
  { name: "1h idle", opts: () => ({ settings: { mainCacheTtl: "1h" }, api: running() }), sid: "main", idle: true, returns: { action: "stop" },
    before: (s) => s.request("main"), outcome: { state: "running-parent", running: 1, retention: "1h", action: "stop", reason: "retention-1h-idle" } },
  { name: "1h child streaming (D135)", opts: () => ({ settings: { childCacheTtl: "1h" }, api: mkApi([MAIN, { name: "a", sessionId: "c1", state: "idle" }]) }), sid: "c1", idle: false, returns: { action: "stop" },
    before: (s, o) => {
      s.decide("c1"); o.api!.emit({ type: "route", from: "a", to: "main", preview: "?", buffered: false, ts: 1 }); s.messageEnd("c1");
      s.request("c1");
      s.events.length = 0;
    },
    outcome: { role: "child", state: "awaiting", retention: "1h", action: "stop", reason: "retention-1h-streaming" } },
  { name: "quota wait", opts: () => ({ api: running(), waits: ["anthropic"] }), sid: "main", idle: false, returns: undefined,
    outcome: { state: "running-parent", running: 1, reason: "quota-wait" } },
];

for (const sc of scenarios)
  test(`every decision publishes one event: ${sc.name}`, () => {
    const o = sc.opts();
    const s = setup(o);
    sc.before?.(s, o);
    assert.deepEqual(s.decide(sc.sid, { idle: sc.idle }), sc.returns, `pi-economics: ${sc.name}: the decision`);
    assert.deepEqual(s.events, [expected(sc.sid, sc.idle, sc.outcome)], `pi-economics: ${sc.name}: one event with the payload`);
  });

test("ping counts since the last message (property P5): any interleaving of three sessions, requests and message_ends", () => {
  let seed = 7;
  const rnd = (k: number) => ((seed = (seed * 48_271) % 2_147_483_647), seed % k); // Park-Miller: exact in doubles
  for (let run = 0; run < 20; run++) {
    const s = setup({ api: running() });
    const want = new Map<string, number>();
    const pings: Array<[string, number]> = [];
    for (let i = 0; i < 60; i++) {
      const sid = ["main", "c1", "c2"][rnd(3)];
      const op = rnd(4);
      if (op === 0) (s.messageEnd(sid), want.delete(sid));
      else if (op === 1) s.request(sid); // a ping passes before_provider_request too: no reset
      else {
        want.set(sid, (want.get(sid) ?? 0) + 1);
        pings.push([sid, want.get(sid)!]);
        s.decide(sid);
      }
    }
    assert.ok(pings.length > 10 && pings.some(([, p]) => p > 2), "the interleaving has decisions and repeated pings");
    assert.deepEqual(s.events.map((e) => [e.sessionId, e.ping]), pings, `pi-economics: run ${run}: one event per decision, ping = 1 + decisions since the last message_end`);
  }
});

test("piTier and delayMs: pi's tier from PI_CACHE_RETENTION, the delay from the model's lifetime for it", () => {
  const long = setup({ env: { PI_CACHE_RETENTION: "long" } });
  long.decide("main");
  assert.deepEqual([long.events[0].piTier, long.events[0].delayMs], ["long", 3_240_000], "pi-economics: PI_CACHE_RETENTION=long => 54 min");
  // pi's getProviderEnvValue reads the name as given (CW.T0): a lowercase key is not pi's
  const lower = setup({ env: { pi_cache_retention: "long" } });
  lower.decide("main");
  assert.deepEqual([lower.events[0].piTier, lower.events[0].delayMs], ["short", 270_000], "pi-economics: pi_cache_retention is not read");
  const s = setup();
  s.decide("main", { model: { provider: "p", id: "m" } });
  s.decide("main", { model: { provider: "p", id: "m", promptCache: { short: 10 } } });
  assert.deepEqual(s.events.map((e) => "delayMs" in e), [false, false], "pi-economics: no lifetime, or one of 10 s => no delayMs");
});

test("provider and model unknown without ctx.model; pi's numbers only when numbers; piAction is pi's", () => {
  const s = setup();
  s.f.call("cache_warming_decision", { type: "cache_warming_decision", action: "warm", warmCost: "x" }, fakeCtx("main"));
  const [e] = s.events;
  assert.deepEqual([e.provider, e.model, e.piAction, e.phase], ["unknown", "unknown", "warm", "streaming"], "pi-economics: unknown model, pi's answer");
  assert.deepEqual(["warmCost", "missCost", "continuation", "delayMs"].filter((k) => k in e), [], "pi-economics: no estimate that is not a number");
});

test("tokens and idleMs: pi's prompt size and the time since the last message_end", () => {
  const s = setup({ api: running() });
  s.messageEnd("main");
  s.clock.now += 3 * MIN;
  s.decide("main", { entries: [{ type: "message", message: { role: "assistant", usage: { input: 10, cacheRead: 20_000, cacheWrite: 300, output: 5 } } }] });
  assert.deepEqual([s.events[0].tokens, s.events[0].idleMs], [20_310, 3 * MIN], "pi-economics: tokens and idle time");
});

test("idleMs is 0 when the clock steps back before the last message_end", () => {
  const s = setup({ api: running() });
  s.messageEnd("main");
  s.clock.now -= MIN;
  s.decide("main");
  assert.equal(s.events[0].idleMs, 0, "pi-economics: idleMs = max(0, now - last message_end)");
});

test("a throwing subscriber leaves the decision (R7)", () => {
  const s = setup({ api: running() });
  s.f.pi.events.on(WARMING_DECISION, () => { throw new Error("subscriber failed"); });
  assert.deepEqual(s.decide("main"), { action: "warm" }, "pi-economics: a failing decision subscriber never changes the answer");
  assert.equal(s.events.length, 1, "the other subscriber got the event");
});
