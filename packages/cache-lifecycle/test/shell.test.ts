import { test } from "node:test";
import assert from "node:assert/strict";
import { install } from "../core/shell.ts";
import { defaults } from "../core/settings.ts";
import { fakePi } from "./fake-pi.ts";

// --- masking on the first request after cache expiry ---
import { fakeCtx } from "./fake-pi.ts";
import { asst, tool, user } from "./msgs.ts";

const MIN = 60_000;
const big = (n: number) => "x".repeat(n * 4);
const base = () => [
  user("go"), asst("r1", [{ type: "toolCall", id: "c1", name: "bash", arguments: {} }]), tool("c1", "bash", big(3000)),
  asst("r2", [{ type: "toolCall", id: "c2", name: "read", arguments: {} }]), tool("c2", "read", big(3000)),
  asst("r3", [{ type: "text", text: "ok" }]),
];
const setup = (settings: Partial<ReturnType<typeof defaults>> = {}) => {
  const f = fakePi();
  const clock = { now: 100 * MIN };
  const h = install(f.pi as never, { settings: { ...defaults(), maskOnCold: "tools", protectedTailTokens: 3000, ...settings }, now: () => clock.now });
  return { f, clock, h };
};
const ctx = fakeCtx("s1");
const ctxOf = (res: any) => res?.messages as any[] | undefined;
const respond = (f: ReturnType<typeof fakePi>, c = ctx) => f.fire("after_provider_response", { status: 200, headers: {} }, c);

test("cold first request: older tool results are stubbed and the masks are appended as a session entry", () => {
  const { f, clock } = setup();
  const out = ctxOf(f.call("context_with_system", { messages: base() }, ctx))!;
  assert.match(out[2].content[0].text, /^\[elided after cache expiry: 3000 tok; tool bash call c1;/);
  assert.equal(out[4].content[0].text.length, 12000, "inside the protected tail: untouched");
  assert.deepEqual(f.appended, [{ type: "cache-lifecycle/masks", data: { ids: ["tool:c1"], at: clock.now } }]);
});

test("warm follow-up request repeats the masked prefix byte for byte and appends nothing", () => {
  const { f, clock } = setup();
  const first = ctxOf(f.call("context_with_system", { messages: base() }, ctx))!;
  respond(f);
  clock.now += 1 * MIN;
  const longer = [...base(), user("more"), asst("r4", [{ type: "text", text: big(4000) }])]; // a cold plan would now mask c2
  const second = ctxOf(f.call("context_with_system", { messages: longer }, ctx))!;
  assert.equal(JSON.stringify(second.slice(0, first.length)), JSON.stringify(first));
  assert.equal(f.appended.length, 1);
});

test("a later cold request extends the masks with only the new ids", () => {
  const { f, clock } = setup();
  f.call("context_with_system", { messages: base() }, ctx);
  respond(f);
  clock.now += 6 * MIN;
  const longer = [...base(), user("more"), asst("r4", [{ type: "text", text: big(4000) }])];
  const out = ctxOf(f.call("context_with_system", { messages: longer }, ctx))!;
  assert.deepEqual(f.appended.map((e) => (e.data as any).ids), [["tool:c1"], ["tool:c2"]]);
  assert.match(out[4].content[0].text, /^\[elided/);
});

test("session_start rebuilds the masks from the branch: a resumed warm session sends the same prefix", () => {
  const entries = [{ type: "custom", customType: "cache-lifecycle/masks", data: { ids: ["tool:c1"], at: 1 } }, { type: "custom", customType: "other", data: {} }];
  const { f } = setup();
  const resumed = fakeCtx("s2", { entries });
  f.fire("session_start", { reason: "resume" }, resumed);
  respond(f, resumed);
  const out = ctxOf(f.call("context_with_system", { messages: base() }, resumed))!;
  assert.match(out[2].content[0].text, /^\[elided/);
  assert.equal(out[4].content[0].text.length, 12000);
  assert.deepEqual(f.appended, []);
});

test("masks belong to their session", () => {
  const { f } = setup();
  f.call("context_with_system", { messages: base() }, ctx);
  const other = fakeCtx("s3");
  respond(f, other);
  assert.equal(f.call("context_with_system", { messages: base() }, other), undefined, "s3: warm and nothing masked there");
});

test("maskOnCold off: the handler leaves messages alone", () => {
  const { f } = setup({ maskOnCold: "off" });
  assert.equal(f.call("context_with_system", { messages: base() }, ctx), undefined);
  assert.deepEqual(f.appended, []);
});

test("tools+thinking also drops old thinking blocks", () => {
  const { f } = setup({ maskOnCold: "tools+thinking" });
  const m = [user("go"), asst("r1", [{ type: "thinking", thinking: big(500) }, { type: "text", text: "a" }]), user("x"), asst("r2", [{ type: "text", text: big(4000) }])];
  const out = ctxOf(f.call("context_with_system", { messages: m }, ctx))!;
  assert.deepEqual(out[1].content, [{ type: "text", text: "a" }]);
  assert.deepEqual((f.appended[0].data as any).ids, ["think:r1:0"]);
});

// (0.3.3) pi runs context_with_system after every `context` handler, whatever the load order: the masks apply to what
// they left (infinite-context's folded request), and no `context` handler meets a masked message.
test("masking is a context_with_system handler: the context event is left alone", () => {
  const { f } = setup();
  assert.ok(!f.handlerNames().includes("context"), "no context handler");
  assert.equal(f.call("context", { messages: base() }, ctx), undefined);
  assert.deepEqual(f.appended, []);
  assert.ok(ctxOf(f.call("context_with_system", { messages: base() }, ctx)));
});

test("system messages pass as the same objects: the leading one stays at index 0", () => {
  const { f } = setup({ maskOnCold: "tools+thinking" });
  const head = { role: "system", content: "prompt", sections: { a: "b" }, timestamp: 1 };
  const later = { role: "system", content: "", toolsAdded: [{ name: "t" }], timestamp: 1 };
  const m = [head, ...base().slice(0, 3), later, ...base().slice(3)];
  const out = ctxOf(f.call("context_with_system", { messages: m }, ctx))!;
  assert.match(out[3].content[0].text, /^\[elided/, "masked");
  assert.equal(out[0], head);
  assert.equal(out[4], later);
  assert.equal(out.length, m.length);
});

// --- 1 h TTL (main: mainCacheTtl, children: childCacheTtl) ---
const req = () => ({ payload: { system: [{ type: "text", text: "s", cache_control: { type: "ephemeral" } }], messages: [] } });
const ttlOf = (res: any) => res?.system[0].cache_control.ttl;
const withApi = (sessionIds: string[]) => ({ list: () => sessionIds.map((sessionId) => ({ sessionId })) });
const setupTtl = (settings: Partial<ReturnType<typeof defaults>>, api?: ReturnType<typeof withApi>) => {
  const f = fakePi();
  const clock = { now: 100 * MIN };
  install(f.pi as never, { settings: { ...defaults(), ...settings }, now: () => clock.now, api: () => api as never });
  return { f, clock };
};

test("mainCacheTtl 1h: the main session's requests get ttl 1h", () => {
  const { f } = setupTtl({ mainCacheTtl: "1h" }, withApi(["child-1"]));
  assert.equal(ttlOf(f.call("before_provider_request", req(), fakeCtx("main"))), "1h");
});

test("a child session (id listed by the subagents API) keeps the default TTL", () => {
  const { f } = setupTtl({ mainCacheTtl: "1h" }, withApi(["child-1"]));
  assert.equal(f.call("before_provider_request", req(), fakeCtx("child-1")), undefined);
});

test("each role follows its own setting: mainCacheTtl for the main, childCacheTtl for a child", () => {
  for (const m of ["5m", "1h"] as const) {
    for (const c of ["5m", "1h"] as const) {
      const { f } = setupTtl({ mainCacheTtl: m, childCacheTtl: c }, withApi(["child-1"]));
      const want = (t: string) => (t === "1h" ? "1h" : undefined);
      assert.equal(ttlOf(f.call("before_provider_request", req(), fakeCtx("main"))), want(m), `main with main=${m} child=${c}`);
      assert.equal(ttlOf(f.call("before_provider_request", req(), fakeCtx("child-1"))), want(c), `child with main=${m} child=${c}`);
    }
  }
});

test("mainCacheTtl 5m (default): payload untouched", () => {
  const { f } = setupTtl({}, withApi([]));
  assert.equal(f.call("before_provider_request", req(), fakeCtx("main")), undefined);
});

test("without the subagents API the session is the main one", () => {
  const { f } = setupTtl({ mainCacheTtl: "1h" });
  assert.equal(ttlOf(f.call("before_provider_request", req(), fakeCtx("main"))), "1h");
});

test("cache expiry follows the TTL in force: with 1h, six minutes after a request is still warm", () => {
  const { f, clock } = setupTtl({ mainCacheTtl: "1h", maskOnCold: "tools", protectedTailTokens: 3000 });
  const c = fakeCtx("main");
  f.fire("after_provider_response", { status: 200, headers: {} }, c);
  clock.now += 6 * MIN;
  assert.equal(f.call("context_with_system", { messages: base() }, c), undefined);
  clock.now += 55 * MIN;
  assert.ok(f.call("context_with_system", { messages: base() }, c));
});

test("a 1h child is not cold after six minutes (no masks), cold after an hour; a 5m child is cold after six", () => {
  for (const [c, minutes, masked] of [["1h", 6, false], ["1h", 61, true], ["5m", 6, true]] as const) {
    const { f, clock } = setupTtl({ childCacheTtl: c, maskOnCold: "tools", protectedTailTokens: 3000 }, withApi(["child-1"]));
    const cx = fakeCtx("child-1");
    f.fire("after_provider_response", { status: 200, headers: {} }, cx);
    clock.now += minutes * MIN;
    assert.equal(f.call("context_with_system", { messages: base() }, cx) !== undefined, masked, `childCacheTtl=${c}, idle ${minutes} min`);
  }
});

// --- warming decision ---
type Info = { name: string; sessionId: string; state: "running" | "idle" | "paused" };
const mkApi = (infos: Info[]) => {
  const listeners: Array<(e: any) => void> = [];
  return { infos, list: () => infos as never, subscribe: (l: (e: any) => void) => (listeners.push(l), () => {}), emit: (e: unknown) => listeners.forEach((l) => l(e)) };
};
const setupWarm = (api?: ReturnType<typeof mkApi>) => {
  const f = fakePi();
  const clock = { now: 100 * MIN };
  install(f.pi as never, { settings: defaults(), now: () => clock.now, api: () => api });
  const decide = (c: string) => f.call("cache_warming_decision", { type: "cache_warming_decision", action: "stop" }, fakeCtx(c));
  return { f, clock, decide };
};

test("identityShim is on by default: the warming rules below rely on it (T7.0)", () => {
  assert.equal(defaults().identityShim, true);
  const f = fakePi();
  install(f.pi as never, { settings: defaults() });
  const orig = () => ({ entries: [], messages: [] });
  const sm = { getSessionId: () => "s", getBranch: () => [], buildSessionProjection: orig };
  f.fire("session_start", {}, { sessionManager: sm });
  assert.notEqual(sm.buildSessionProjection, orig, "the projection is wrapped");
});

test("main session with a running child: warm", () => {
  const { decide } = setupWarm(mkApi([{ name: "a", sessionId: "c1", state: "running" }]));
  assert.deepEqual(decide("main"), { action: "warm" });
});

test("main session with only idle children, or without the API: native rule", () => {
  assert.equal(setupWarm(mkApi([{ name: "a", sessionId: "c1", state: "idle" }])).decide("main"), undefined);
  assert.equal(setupWarm().decide("main"), undefined);
});

test("child that sent a message and waits: warm; a reply to it ends the wait", () => {
  const api = mkApi([{ name: "a", sessionId: "c1", state: "idle" }]);
  const { decide } = setupWarm(api);
  assert.equal(decide("c1"), undefined);
  api.emit({ type: "route", from: "a", to: "main", preview: "?", buffered: false, ts: 1 });
  assert.deepEqual(decide("c1"), { action: "warm" });
  api.emit({ type: "route", from: "main", to: "a", preview: "yes", buffered: false, ts: 2 });
  assert.equal(decide("c1"), undefined);
});

test("a paused or killed child is finished: stop", () => {
  const api = mkApi([{ name: "a", sessionId: "c1", state: "idle" }]);
  const { decide } = setupWarm(api);
  api.emit({ type: "route", from: "a", to: "main", preview: "?", buffered: false, ts: 1 });
  api.infos[0].state = "paused";
  assert.deepEqual(decide("c1"), { action: "stop" });
  api.infos[0].state = "idle";
  api.emit({ type: "kill", name: "a", ts: 3 });
  assert.equal(decide("c1"), undefined, "kill also ends the wait");
});

// Live check of 2026-10-03: actor-subagents' list() carries a `main`
// record carrying the MAIN session id (index.ts: the singleton record is
// refreshed to the foreground sessionId). It must not count as a child.
const MAIN = { name: "main", sessionId: "main", state: "running" as const };

test("mainCacheTtl 1h: main keeps its 1 h TTL when list() contains the main record", () => {
  const f = fakePi();
  install(f.pi as never, {
    settings: { ...defaults(), mainCacheTtl: "1h" },
    now: () => 100 * MIN,
    api: () => ({ list: () => [MAIN, { name: "a", sessionId: "c1", state: "idle" }] }) as never,
  });
  assert.equal(ttlOf(f.call("before_provider_request", req(), fakeCtx("main"))), "1h");
});

test("warming: the main record does not make the main session a child (main rule fires)", () => {
  const { decide } = setupWarm(mkApi([MAIN, { name: "a", sessionId: "c1", state: "running" }]));
  assert.deepEqual(decide("main"), { action: "warm" });
});

test("warming: without running children the main record alone defers to the native rule", () => {
  const { decide } = setupWarm(mkApi([MAIN, { name: "a", sessionId: "c1", state: "idle" }]));
  assert.equal(decide("main"), undefined);
});

test("no extension-side cap: 90 minutes after the last message a main with a running child stays warm (pi's own limits bind)", () => {
  const { f, clock, decide } = setupWarm(mkApi([{ name: "a", sessionId: "c1", state: "running" }]));
  f.fire("message_end", { message: { role: "assistant" } }, fakeCtx("main"));
  clock.now += 90 * MIN;
  assert.deepEqual(decide("main"), { action: "warm" }, "pi-economics: warming has no cap of its own (R5)");
});

// --- CW.T6: the idle decision follows the retention the session's requests carry (R1, R3b, R6) ---
type Model = { provider: string; id: string; promptCache?: { short?: number; long?: number } };
const ANTHROPIC: Model = { provider: "anthropic", id: "claude-opus-5-5", promptCache: { short: 300, long: 3600 } };
const LEVERS_QUERY = "pi-economics:levers-query:v1";
const setupRet = (settings: Partial<ReturnType<typeof defaults>>, api: ReturnType<typeof mkApi>, parents: Record<string, string> = {}) => {
  const f = fakePi();
  f.pi.events.on(LEVERS_QUERY, (q: any) => (parents[q.sessionId] ? q.reply({ sessionId: q.sessionId, parentSessionId: parents[q.sessionId] }) : undefined));
  install(f.pi as never, { settings: { ...defaults(), ...settings }, now: () => 100 * MIN, api: () => api });
  const decide = (sid: string, idle?: boolean, model: Model = ANTHROPIC) =>
    f.call("cache_warming_decision", { type: "cache_warming_decision", action: "stop", continuationProbability: idle ? 0.15 : 1 }, fakeCtx(sid, { idle, model }));
  const request = (sid: string, payload: unknown, model: Model = ANTHROPIC) => f.call("before_provider_request", { payload }, fakeCtx(sid, { model }));
  return { f, api, decide, request };
};
const breakpoint = (ttl?: "5m" | "1h") => ({ system: [{ type: "text", text: "s", cache_control: { type: "ephemeral", ...(ttl ? { ttl } : {}) } }], messages: [] });
const running = () => mkApi([MAIN, { name: "a", sessionId: "c1", state: "running" }]);

test("idle decision follows the observed retention (R1, R3b)", () => {
  // (i) a 1 h main after a request with a breakpoint, idle: pi's 1 h schedule, no idle pings
  let s = setupRet({ mainCacheTtl: "1h" }, running());
  s.request("main", breakpoint());
  assert.deepEqual(s.decide("main", true), { action: "stop" }, "pi-economics: (i) an idle 1 h main stops");
  // (ii) the same while streaming with a running child: stops too (D135)
  assert.deepEqual(s.decide("main", false), { action: "stop" }, "pi-economics: (ii) a streaming 1 h main with a running child stops");
  // (iii) a child whose incoming payload already carries 1h (PI_CACHE_RETENTION=long), idle
  s = setupRet({ mainCacheTtl: "1h" }, running());
  s.api.emit({ type: "route", from: "a", to: "main", preview: "?", buffered: false, ts: 1 });
  assert.equal(s.request("c1", breakpoint("1h")), undefined, "the child's payload is not rewritten");
  assert.deepEqual(s.decide("c1", true), { action: "stop" }, "pi-economics: (iii) a payload that already carries 1h counts");
  // (iv) a 5m main, idle, running child: today's rule
  s = setupRet({}, running());
  s.request("main", breakpoint());
  assert.deepEqual(s.decide("main", true), { action: "warm" }, "pi-economics: (iv) a 5m main keeps its warming when idle");
});

test("idle decision follows the observed retention: (v) before any request a 1 h main decides as today", () => {
  const s = setupRet({ mainCacheTtl: "1h" }, running());
  assert.deepEqual(s.decide("main", true), { action: "warm" }, "pi-economics: (v) no request seen: today's decision, never the setting");
});

test("idle decision follows the observed retention: (vi) a request without cache_control (a provider without it) is not 1h", () => {
  const s = setupRet({ mainCacheTtl: "1h" }, running());
  s.request("main", { messages: [{ role: "user", content: "x" }] });
  assert.deepEqual(s.decide("main", true), { action: "warm" }, "pi-economics: (vi) no breakpoint: today's decision");
});

test("a summary request without cache_control leaves the observed retention", () => {
  const s = setupRet({ mainCacheTtl: "1h" }, running());
  s.request("main", breakpoint());
  s.request("main", { messages: [] });
  assert.deepEqual(s.decide("main", true), { action: "stop" }, "pi-economics: a payload without breakpoints records nothing");
});

test("an assigned child not yet listed is a child (R6)", () => {
  const s = setupRet({}, running(), { c9: "main" });
  assert.equal(s.decide("c9", false), undefined, "pi-economics: c9 is a child that awaits nothing, not a main with a running child");
});

// --- CW.T7: a retention counts only on the provider it was observed on (R1, review I1) ---
const on = (provider: string): Model => ({ ...ANTHROPIC, provider });

test("retention is per provider", () => {
  const s = setupRet({ mainCacheTtl: "1h" }, running());
  s.request("main", breakpoint(), on("anthropic"));
  assert.deepEqual(s.decide("main", true, on("b")), { action: "warm" }, "pi-economics: after a switch to b the 1 h seen on anthropic does not count");
  assert.deepEqual(s.decide("main", true, on("anthropic")), { action: "stop" }, "pi-economics: back on anthropic it counts again");
});

test("a request without a model records no retention", () => {
  const s = setupRet({ mainCacheTtl: "1h" }, running());
  s.f.call("before_provider_request", { payload: breakpoint() }, fakeCtx("main"));
  assert.deepEqual(s.decide("main", true), { action: "warm" }, "pi-economics: no provider, no record");
});

test("retention per provider (property P9): after 1h on A, a decision on B equals a session's without requests", () => {
  const P = ["anthropic", "b", "c"];
  for (const A of P)
    for (const B of P.filter((x) => x !== A))
      for (const idle of [true, false]) {
        const s = setupRet({ mainCacheTtl: "1h" }, running());
        s.request("main", breakpoint(), on(A));
        const fresh = setupRet({ mainCacheTtl: "1h" }, running());
        assert.deepEqual(s.decide("main", idle, on(B)), fresh.decide("main", idle, on(B)), `pi-economics: P9 A=${A} B=${B} idle=${idle}`);
      }
});
