// spec §8.1 `log-contract`: the logs pi writes carry everything
// `pi-analyse` needs. Every writer runs its REAL code path (each package's own test fakes stand
// in for pi and the subagents API) into one agent dir; then `pi-analyse --check` must pass and a
// full analysis must render every section with data. Dropping a required field in any writer
// (planted P31) turns this red and names the field.
//
// usage: node --experimental-strip-types contract.ts <workdir>
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { install as installMeter } from "../../packages/token-meter/core/shell.ts";
import { SCHEMA_VERSION as METER_VERSION } from "../../packages/token-meter/core/line.ts";
import { BRANCH_TYPE } from "../../packages/task-router/core/local/branches.ts";
import { PLAN_TYPE } from "../../packages/task-router/core/local/plans.ts";
import {
  ARRAY_FIELDS_V2, contactEvent, crossingEvent, ENUMS_V2, EVENTS_V2, FALLBACKS, gatebypassEvent, hintEvent, ladderEvent, lqueueEvent, mergeEvent, mqueueEvent, nodeEvent,
  outcomeFile, planEvent, profileEvent, quotaEvent, refuseEvent, reviewEvent, SCHEMA_VERSION as OUTCOME_VERSION, serializeEvent, sessionEvent, spawnEvent, splitEvent,
} from "../../packages/task-router/core/outcome.ts";
import { ROLES } from "../../packages/task-router/core/local/overseer.ts";
import { REASONS } from "../../packages/task-router/core/local/merge.ts";
import { TRIGGERS } from "../../packages/task-router/core/local/plan.ts";
import { TRIPS } from "../../packages/task-router/core/local/tripwires.ts";
import { fakeCtx as meterCtx, fakePi as meterPi } from "../../packages/token-meter/test/fake-pi.ts";
import { harness, card, provideSkills } from "../../packages/task-router/test/harness.ts";
import { fakeGit } from "../../packages/task-router/test/fake-git.ts";
import { OWNER_FAST } from "../../packages/task-router/test/fast.ts";
import { tempRepo } from "../../packages/task-router/test/git-repo.ts";
import { createGit, gitRunner } from "../../packages/task-router/core/local/git.ts";
import { parseSettings } from "../../packages/task-router/core/settings.ts";
import { install as installCache } from "../../packages/cache-lifecycle/core/shell.ts";
import { defaults as cacheDefaults } from "../../packages/cache-lifecycle/core/settings.ts";
import { fakeCtx as cacheCtx, fakePi as cachePi } from "../../packages/cache-lifecycle/test/fake-pi.ts";
import { asst, tool, user } from "../../packages/cache-lifecycle/test/msgs.ts";
import { install as installExperiments } from "../../packages/experiments/core/shell.ts";
import { defaults as expDefaults } from "../../packages/experiments/core/settings.ts";
import { bus as expBus } from "../../packages/experiments/test/fake.ts"; // the shared pi.events of the runtime

const here = fileURLToPath(new URL(".", import.meta.url));
const BIN = resolve(here, "../../packages/token-meter/bin/pi-analyse.ts");
const work = resolve(process.argv[2] ?? "pi-log-contract.out");
const agentDir = join(work, "agent");
mkdirSync(agentDir, { recursive: true });

const MIN = 60_000;
const P = "anthropic-ratelimit-";
// experiments stamps assignments and guards with the real clock; the other writers follow it so
// every line lies after its session's assignment (the arm rule of the contract applies to them).
const clock = { t: Date.now() + MIN };
const tick = (m = 2) => (clock.t += m * MIN);
const settle = () => new Promise((r) => setImmediate(r));

// One runtime's pi.events (M5b.2): experiments serves each session's assignment on the internal channel
// pi-economics:levers:v1, the meter and cache-lifecycle read the arm there (no process-global API any more).
const events = expBus();

// --- experiments: assignment rows, correction + rating guards; a child's arm is its root's
const tr = harness({ agentDir, extra: { run: async () => ({ exit: 0, output: "ok\n", timedOut: false }) } as never });
tr.f.fire("session_start", {}, {}); // task_verdict is registered at the first session_start with the actor's API (plan T3.1)
const exp = { handlers: new Map<string, Array<(e: any, ctx: any) => unknown>>(), commands: new Map<string, any>() };
installExperiments(
  { on: (n: string, h: any) => void exp.handlers.set(n, [...(exp.handlers.get(n) ?? []), h]), registerCommand: (n: string, c: any) => void exp.commands.set(n, c), appendEntry: () => {}, events },
  { agentDir, settings: expDefaults(), rng: () => 0.5, api: () => tr.a.api as never },
);
// The main's model at session_start decides its stratum (M5b.1): anthropic without a plan = the api stratum, eligible.
const expCtx = (sid: string) => ({ model: { provider: "anthropic", id: "claude-opus-5-5" }, sessionManager: { getSessionId: () => sid }, ui: { notify: () => {} } });
const expFire = (n: string, e: unknown, sid: string) => (exp.handlers.get(n) ?? []).forEach((h) => h(e, expCtx(sid)));

// --- token-meter: turns with usage and quota headers; a child's session file names its parent
const meter = meterPi();
installMeter({ ...meter.pi, events }, { agentDir, now: () => new Date(clock.t) });
let q5h = 10;
function turn(sid: string, parent?: string, model = "claude-opus-5-5", usd = 0.4, m = meter): void {
  const ctx = meterCtx(sid, { ...(parent ? { file: `/sessions/subagents/${parent}/${sid}.jsonl` } : {}), model: { provider: "anthropic", id: model } });
  m.fire("before_agent_start", { type: "before_agent_start", prompt: "go", systemPrompt: "s" }, ctx); // a levers line at the session's first start (M3b)
  m.fire("context", { type: "context", messages: [] }, ctx); // the agent loop's hook before the session's own send
  m.fire("context_with_system", { type: "context_with_system", messages: [{ role: "system", content: "s", timestamp: 0 }] }, ctx); // systemHash (M3b)
  m.fire("before_provider_request", {}, ctx);
  m.fire("after_provider_response", { type: "after_provider_response", status: 200,
    headers: { [P + "unified-5h-utilization"]: String(q5h++ / 100), [P + "unified-7d-utilization"]: "0.2" } }, ctx);
  m.fire("message_end", { type: "message_end", message: { role: "assistant", provider: "anthropic", model, stopReason: "stop", thinkingLevel: "high",
    usage: { input: 10, output: 500, cacheRead: 20_000, cacheWrite: 2_000, totalTokens: 22_510, reasoning: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: usd } } } }, ctx);
  tick();
}

// A child runs in a runtime of its own (pi builds in-process children with their own pi.events): experiments there derives its
// root's assignment from the session file's directory (child mode, M5b.2), never draws, and serves it to the child's meter.
function childRuntime(sid: string, parent: string): ReturnType<typeof meterPi> {
  const events = expBus();
  const handlers = new Map<string, Array<(e: any, ctx: any) => unknown>>();
  installExperiments(
    { on: (n: string, h: any) => void handlers.set(n, [...(handlers.get(n) ?? []), h]), registerCommand: () => {}, appendEntry: () => {}, events },
    { agentDir, settings: expDefaults(), rng: () => 0.5, api: () => tr.a.api as never },
  );
  const file = `/sessions/subagents/${parent}/${sid}.jsonl`;
  for (const h of handlers.get("session_start") ?? []) h({}, { ...expCtx(sid), sessionManager: { getSessionId: () => sid, getSessionFile: () => file } });
  const m = meterPi();
  installMeter({ ...m.pi, events }, { agentDir, now: () => new Date(clock.t) });
  return m;
}

// --- cache-lifecycle: a cold context masks old tool output, then context_peek → peek-after-mask
const cache = cachePi();
installCache({ ...cache.pi, events } as never, { agentDir, settings: { ...cacheDefaults(), maskOnCold: "tools", protectedTailTokens: 3000 }, now: () => clock.t, api: () => undefined });
const big = "x".repeat(12000);
const coldMessages = () => [
  user("go"), asst("r1", [{ type: "toolCall", id: "c1", name: "bash", arguments: {} }]), tool("c1", "bash", big),
  asst("r2", [{ type: "toolCall", id: "c2", name: "read", arguments: {} }]), tool("c2", "read", big),
  asst("r3", [{ type: "text", text: "ok" }]),
];

async function mainSession(sid: string, child: string, usd: number): Promise<void> {
  expFire("session_start", {}, sid);
  tr.clock.t = clock.t;
  for (let i = 0; i < 6; i++) turn(sid, undefined, undefined, usd);
  // pi's own compaction (no infinite-context here): its summary request shows only as session_compact (M3b)
  meter.fire("session_compact", { type: "session_compact", fromExtension: false, reason: "threshold", compactionEntry: { type: "compaction", summary: "s", firstKeptEntryId: "e", tokensBefore: 22_510,
    usage: { input: 20_000, output: 300, cacheRead: 0, cacheWrite: 0, totalTokens: 20_300, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.1 } } } },
    meterCtx(sid, { model: { provider: "anthropic", id: "claude-opus-5-5" } }));
  tick();
  // task-router: a forced spawn (`/force` for the next one: set, used, expired), the child's session id, its check and the verdict
  tr.clock.t = clock.t;
  const registry = { find: (p: string, id: string) => ({ provider: p, id }), getAvailable: () => [] };
  await tr.f.commands.get("force")!.handler("sonnet high next:1", { modelRegistry: registry, ui: { notify: () => {} } });
  const r = await tr.a.spawn({ name: child, task: card() }, { sessionId: sid });
  assert.ok(!("reject" in r), `${child}: spawn rejected`);
  tr.a.emit({ type: "spawn", name: child, by: "main", parent: "main", childSessionId: child, ts: clock.t });
  const kid = childRuntime(child, sid);
  for (let i = 0; i < 4; i++) turn(child, sid, "qwen3-coder", undefined, kid);
  tr.a.agents.splice(0, tr.a.agents.length, { name: child, parent: "main", sessionId: child, model: "x", thinkingLevel: "xhigh", state: "idle" } as never);
  tr.clock.t = clock.t;
  tr.a.emit({ type: "route", from: child, to: "main", preview: "done", buffered: false, ts: clock.t });
  await settle(); await settle();
  tr.clock.t = clock.t;
  const v = await tr.f.callTool("task_verdict", { name: child, verdict: "accepted", note: "contract" });
  assert.ok(!v.isError, `${child}: task_verdict failed`);
  // a failover (an engine error on a routed child → reroute) and a re-spawn with attemptOf (→ escalate), real path
  const fail = `${child}-fail`, again = `${child}-again`;
  tr.clock.t = clock.t;
  assert.ok(!("reject" in await tr.a.spawn({ name: fail, task: card() }, { sessionId: sid })), `${fail}: spawn rejected`);
  tr.a.emit({ type: "spawn", name: fail, by: "main", parent: "main", childSessionId: fail, ts: clock.t });
  tr.a.emit({ type: "error", name: fail, reason: "500 upstream", ts: clock.t });
  await settle(); await settle();
  tr.clock.t = clock.t;
  assert.ok(!("reject" in await tr.a.spawn({ name: again, task: card({ attemptOf: fail }) }, { sessionId: sid })), `${again}: spawn rejected`);
  tr.a.emit({ type: "spawn", name: again, by: "main", parent: "main", childSessionId: again, ts: clock.t });
  // task-router's hints, switched on in a cloud-first session (router 0.6.0, PE-4: `mode: "local"` no longer switches them on; design §3.1, §3.2): the main session repeats one call five times → a hint in the third result,
  // a steer overseer at the fifth (the API extension): its ticket spawn line, and a review line once the fake child submits.
  const local = harness({ agentDir, settings: { hints: { enabled: "on" } }, apiExt: true });
  local.clock.t = clock.t;
  local.hooks.onSleep = () => {
    const p = local.a.apiSpawns.at(-1)?.policy as { childTools?: { execute(x: unknown): Promise<unknown> }[] } | undefined;
    void p?.childTools?.[0]?.execute({ verdict: "REVISE", summary: "s", findings: [
      { id: "F1", category: "approach", target: "a.ts", defect: "d", evidence: "e", fix: "f", blocking: true }] });
  };
  const lctx = { sessionManager: { getSessionId: () => sid }, cwd: work, getContextUsage: () => ({ tokens: 1000, percent: 10 }) };
  local.f.fire("session_start", {}, lctx);
  for (let i = 0; i < 5; i++) {
    local.f.fire("tool_call", { toolName: "read", toolCallId: `r${i}`, input: { path: "a.ts" } }, lctx);
    local.f.fire("tool_result", { toolName: "read", toolCallId: `r${i}`, input: { path: "a.ts" }, content: [{ type: "text", text: "a" }], isError: false }, lctx);
  }
  for (let i = 0; i < 20; i++) await settle();
  assert.equal(local.f.sent.length, 1, "the steer message");
  // guards
  expFire("message_end", { message: { role: "assistant" } }, sid);
  expFire("input", { text: "No, that's wrong, revert it", source: "interactive" }, sid);
  const ctx = cacheCtx(sid);
  cache.fire("session_start", { reason: "startup" }, ctx);
  cache.call("context_with_system", { messages: coldMessages() }, ctx);
  tick(1);
  cache.fire("tool_call", { toolName: "context_peek", toolCallId: "p1", input: { id: "x" } }, ctx);
  for (let i = 0; i < 4; i++) turn(sid, undefined, undefined, usd);
  exp.commands.get("rate").handler("4", expCtx(sid));
  tick(45); // next session after the 30-min idle cut
}

await mainSession("contract-main-1", "contract-child-1", 0.4);
await mainSession("contract-main-2", "contract-child-2", 0.25);

// --- cache-lifecycle's warming decisions (CW R7, R9): every decision writes one warming-decision line through the shared bus.
// (a) the install above (no actor API): a decision of an assigned main (the line joins its arm, which --check requires) and of
// a session without assignment (no-actor). (b) a second install with an actor list and the 1 h lifetime for mains: while
// streaming a main with a running child warms (running-children); after a request carrying the 1 h lifetime, an idle main
// stops (retention-1h-idle), and a streaming main stops too (retention-1h-streaming, D135); a listed child decides too. The other lines (meter kinds, guard events) stay as they were.
const otherLines = (): string => {
  const read = (dir: string): any[] => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".jsonl"))
    .flatMap((f) => readFileSync(join(dir, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))) : []);
  const count = (xs: unknown[]) => JSON.stringify(Object.entries(xs.reduce<Record<string, number>>((m, x) => ((m[String(x)] = (m[String(x)] ?? 0) + 1), m), {})).sort());
  return `meter ${count(read(join(agentDir, "meter")).filter((l) => l.kind !== "warming-decision").map((l) => l.kind))}, guards ${count(read(join(agentDir, "guards")).map((l) => l.event))}`;
};
const beforeDecisions = otherLines();
{
  // pi asks with its estimate continuationProbability: 0.15 when idle, 1 while streaming (its run.phase; CW D7)
  const decide = (c: { call(n: string, e: unknown, ctx: unknown): unknown }, ctx: { isIdle?: () => boolean }) =>
    c.call("cache_warming_decision", { type: "cache_warming_decision", warmCost: 0.01, missCost: 0.2, continuationProbability: ctx.isIdle?.() ? 0.15 : 1, action: "warm" }, ctx);
  tick(1);
  decide(cache, cacheCtx("contract-main-1"));
  decide(cache, cacheCtx("contract-warm-solo"));
  const cache2 = cachePi();
  const agents = [
    { name: "main", parent: "", sessionId: "contract-warm-main", model: "claude-opus-5-5", thinkingLevel: "high", state: "running" },
    { name: "a", parent: "main", sessionId: "contract-warm-child", model: "claude-opus-5-5", thinkingLevel: "high", state: "running" },
  ];
  const fakeApi = { list: () => agents, subscribe: () => () => {} };
  installCache({ ...cache2.pi, events } as never, { agentDir, settings: { ...cacheDefaults(), mainCacheTtl: "1h" }, now: () => clock.t, env: {}, api: () => fakeApi as never });
  const model = { provider: "anthropic", id: "claude-opus-5-5", promptCache: { short: 300, long: 3600 } };
  const ctx = (sid: string, idle: boolean) => ({ ...cacheCtx(sid), model, isIdle: () => idle });
  tick(1);
  decide(cache2, ctx("contract-warm-main", false));
  const payload = { system: [{ type: "text", text: "s", cache_control: { type: "ephemeral" } }], messages: [] };
  cache2.call("before_provider_request", { type: "before_provider_request", payload }, ctx("contract-warm-main", false));
  tick(5);
  decide(cache2, ctx("contract-warm-main", true));
  decide(cache2, ctx("contract-warm-main", false));
  decide(cache2, ctx("contract-warm-child", false));
}
const afterDecisions = otherLines();

// --- task-router's E0 (outcome log v2, PE-1): a cloud-first session drawn into the cloud-only arm (share 1) writes a session
// line with localMembers and arms at its start, and the same line again on a resume; with routing off a session is outside
// E0: its line has neither. E0 (v1): a session whose snapshot predates 0.5.0 (router version 0.4.0; owner Q5: kept while v1 code
// exists); from 0.5.0 a new session is E0 v2 (the block after this one).
{
  const ectx = (sid: string) => ({ sessionManager: { getSessionId: () => sid }, model: { provider: "anthropic", id: "claude-opus-5-5" } });
  const e0 = harness({ agentDir, routerVersion: "0.4.0", settings: { experiments: { cloudOnlyShare: 1 } } as never });
  for (const reason of ["startup", "resume"]) {
    e0.clock.t = tick(1);
    e0.f.fire("session_start", { reason }, ectx("contract-e0"));
  }
  const off = harness({ agentDir, routerVersion: "0.4.0", settings: { routing: false, experiments: { cloudOnlyShare: 1 } } as never });
  off.clock.t = tick(1);
  off.f.fire("session_start", { reason: "startup" }, ectx("contract-routing-off"));
}

// --- task-router 0.5.0 (PE-3), E0 v2 at s = 1 under router version 0.5.0, in two sessions as the router's lf-e0v2 MEAS-7 and MEAS-11:
// in contract-e0v2 a routed spawn that the as-used plan puts on the local member (up: the harness's health) is triggered and drawn
// cloud-only: its spawn line carries planned, localUp, triggered, estTokens and arms ["E0b=cloud-only"]; in contract-e0v2-r every
// cloud member is capped (dailyCap 0, an install-time setting: a second harness), so the same spawn is refused after its level
// applied and writes a refuse line in its arm, and no spawn line.
{
  const CAPPED = { models: { haiku: { dailyCap: 0 }, sonnet: { dailyCap: 0 }, opus: { dailyCap: 0 } } };
  for (const [sid, more] of [["contract-e0v2", {}], ["contract-e0v2-r", CAPPED]] as const) {
    const h = harness({ agentDir, routerVersion: "0.5.0", settings: { experiments: { cloudOnlyShare: 1 }, ...more } as never });
    provideSkills(h, ["tdd-implementation-planner", "systematic-debugging", "code-reviewer"]); // the skills the default card names (lf-e0v2 SKILLS)
    h.clock.t = tick(1);
    h.f.fire("session_start", { reason: "startup" }, { hasUI: true, ui: { notify: () => {}, setStatus: () => {} },
      model: { provider: "anthropic", id: "claude-opus-5-5" }, sessionManager: { getSessionId: () => sid, getBranch: () => [] } });
    const name = `${sid}-t1`, r = (await h.a.spawn({ name, task: card() }, { sessionId: sid })) as Record<string, unknown>; // the caller: the main session
    if (sid === "contract-e0v2") {
      assert.ok(!("reject" in r), `${name}: ${JSON.stringify(r)}`);
      h.a.emit({ type: "spawn", name, by: "main", parent: "main", childSessionId: `s-${name}`, ts: h.clock.t }); // the actor's event writes the spawn line
    } else assert.ok("reject" in r, `${name}: not refused: ${JSON.stringify(r)}`);
    clock.t = Math.max(clock.t, h.clock.t);
  }
}

// --- task-router 0.9.0 (qf, PE2): a kind that prefers a member (`profiles.<kind>.member`) writes `preferred` on its routed spawn line;
// an explicit-model spawn of the same kind does not. The line is the writer's own and passes `pi-analyse --check` (token-meter's contract).
{
  const h = harness({ agentDir, routerVersion: "0.9.0", settings: OWNER_FAST as never });
  h.clock.t = tick(1);
  h.f.fire("session_start", { reason: "startup" }, { hasUI: true, ui: { notify: () => {}, setStatus: () => {} },
    model: { provider: "anthropic", id: "claude-opus-5-5" }, sessionManager: { getSessionId: () => "contract-preferred", getBranch: () => [] } });
  const name = "contract-preferred-t1", r = (await h.a.spawn({ name, task: card({ kind: "mechanical" }) }, { sessionId: "contract-preferred" })) as Record<string, unknown>;
  assert.ok(!("reject" in r), `${name}: ${JSON.stringify(r)}`);
  h.a.emit({ type: "spawn", name, by: "main", parent: "main", childSessionId: `s-${name}`, ts: h.clock.t });
  // the same kind with an explicit model: the caller chose, so the line carries no preferred (the negative); the first child holds the shared slot until its reservation ends
  h.clock.t += 61_000;
  const xname = "contract-preferred-x1", xr = (await h.a.spawn({ name: xname, task: card({ kind: "mechanical" }), model: "local/deep" }, { sessionId: "contract-preferred" })) as Record<string, unknown>;
  assert.ok(!("reject" in xr), `${xname}: ${JSON.stringify(xr)}`);
  h.a.emit({ type: "spawn", name: xname, by: "main", parent: "main", childSessionId: `s-${xname}`, ts: h.clock.t });
  clock.t = Math.max(clock.t, h.clock.t);
}

// --- task-router 0.6.0 (PE-4, RET-1 a): `mode: "local"` is read as `profile: "local-first"` and reported deprecated at session start
// (a warning in the session's notification); the session line says local-first. The API is 3, so the local-first session is allowed.
{
  const raw = { mode: "local" };
  const legacy = harness({ agentDir, settings: raw as never, policyApi: 3, apiExt: true, extra: { problems: parseSettings(raw).problems } as never });
  legacy.clock.t = clock.t;
  const notes: string[] = [];
  legacy.f.fire("session_start", {}, { sessionManager: { getSessionId: () => "contract-legacy-mode", getBranch: () => [] }, cwd: "/legacy", hasUI: true,
    ui: { notify: (m: string) => notes.push(m), setStatus: () => {} } });
  await legacy.router.settled();
  const session = legacy.lines().find((l) => l.event === "session" && l.taskId === "contract-legacy-mode");
  assert.equal(session?.profile, "local-first", `pi-economics: a mode "local" session line: ${JSON.stringify(session)}`);
  assert.ok(notes.some((n) => n.includes("mode is deprecated; use profile")), `pi-economics: the MODE_DEPRECATED notice: ${JSON.stringify(notes)}`);
  clock.t = Math.max(clock.t, legacy.clock.t);
}

// --- task-router's merge gate (design §3.4, plan D57). Fake git, with a root commit for the merge line's repoId;
// the local-first gate (the block headed "task-router 0.4.0 (PE-2)") uses real git, tempRepo().
// A first `bash` result records main, one merged and one refused request_merge (merge lines), main moved by hand,
// then a `bash` result (a gatebypass line).
{
  const fg = fakeGit({ repos: [{ root: "/r" }] });
  const gate = harness({ agentDir, settings: { worktrees: { enabled: "on" }, mergeGate: { enabled: "on" } }, apiExt: true,
    extra: { git: { ...fg.git, rootCommit: async () => "c".repeat(40) }, run: async () => ({ exit: 0, output: "ok\n", timedOut: false }) } as never });
  gate.clock.t = clock.t;
  gate.hooks.onSleep = () => {
    const p = gate.a.apiSpawns.at(-1)?.policy as { childTools?: { execute(x: unknown): Promise<unknown> }[] } | undefined;
    void p?.childTools?.[0]?.execute({ verdict: "APPROVE", summary: "s", findings: [] });
  };
  const gctx = { sessionManager: { getSessionId: () => "contract-gate", getBranch: () => [] }, cwd: "/r", hasUI: true,
    ui: { notify: () => {}, setStatus: () => {} } };
  gate.f.fire("session_start", {}, gctx);
  const bash = async (id: string): Promise<void> => {
    gate.f.fire("tool_call", { toolName: "bash", toolCallId: id, input: { command: "true" } }, gctx);
    gate.f.fire("tool_result", { toolName: "bash", toolCallId: id, input: { command: "true" }, content: [], isError: false }, gctx);
    await gate.router.settled();
  };
  await bash("g1");
  const started = await gate.f.callTool("start_branch", { slug: "contract", goal: "g", check: "true" }, gctx);
  assert.ok(!started.isError, `start_branch: ${JSON.stringify(started.details)}`);
  fg.commit(started.details.worktree);
  fg.diffs.set("/r", "diff --git a/f b/f\n+f"); // the review reads a diff (an empty one with changes fails closed: review F9)
  const merged = await gate.f.callTool("request_merge", { summary: "s" }, gctx);
  assert.equal(merged.details.status, "merged", JSON.stringify(merged.details));
  const refused = await gate.f.callTool("request_merge", { branch: "main" }, gctx);
  assert.equal(refused.details.status, "refused", JSON.stringify(refused.details));
  fg.repos.get("/r")!.refs.set("main", "b".repeat(40));
  await bash("g2");
  clock.t = Math.max(clock.t, gate.clock.t);
}

// --- task-router's plans (design §3.5.5): a session holding an approved plan and its task's branch; a write outside the task's
// files is blocked and opens a non-whitelisted trigger (a plan line).
{
  const fg = fakeGit({ repos: [{ root: "/q" }] });
  const wt = "/q.worktrees/lm--p--M1.T1";
  await fg.git.worktreeAdd("/q", wt, "lm/p/M1.T1", "main");
  const plan = { slug: "p", repo: "/q", file: "docs/plans/p.md", skeletonHash: "a".repeat(64), approvedBy: "rv-1", triggers: [] };
  const branch = { repo: "/q", branch: "lm/p/M1.T1", worktree: wt, base: "b".repeat(40), plan: { slug: "p", id: "M1.T1" }, state: "active",
    rejections: 0, fixerRuns: 0, goal: "g", check: "true", files: ["src/a.ts"] };
  const planned = harness({ agentDir, settings: { worktrees: { enabled: "on" }, mergeGate: { enabled: "on" }, plans: { enabled: "on" } }, extra: { git: fg.git } as never });
  planned.clock.t = clock.t;
  const pctx = { sessionManager: { getSessionId: () => "contract-plan", getBranch: () => [
    { type: "custom", customType: PLAN_TYPE, data: plan }, { type: "custom", customType: BRANCH_TYPE, data: branch }] }, cwd: "/q" };
  planned.f.fire("session_start", {}, pctx);
  await planned.router.settled();
  const blocked = await Promise.all(planned.f.fire("tool_call", { toolName: "write", toolCallId: "w1", input: { path: `${wt}/src/c.ts`, content: "x" } }, pctx));
  assert.ok(blocked.some((b) => (b as { block?: boolean } | undefined)?.block), "the whitelist guard blocks");
}

// --- task-router 0.4.0 (PE-2): a session switched to local-first by the real `/profile` command (a `profile` line); then one line per
// value of the router's lists, written by its own builders (core/outcome.ts: the allowlist, the clipping, the field names) into its
// outcome file. These lines are synthetic: they prove that the reader knows every value, not that the router writes it; the real path
// (the local-first gate, work tree and size hints) is the block after this one. The values are the router's exports (outcome.ts,
// local/*.ts), not core/router-lists.json: a value that the render lacks fails `pi-analyse --check` below (R14), so a later router
// value is a render, not an edit here. The review fields rereview, of, sample and batch are written by the router from 0.5.0; their values are
// covered here. Router 0.5.0 (PE-3) added six events: refuse, lqueue, contact, ladder, quota, mqueue; their real paths are in later blocks
// where a scenario exists (E0b refuse; the local-first sessions mqueue and contact lines).
const LF = "contract-lf";
{
  const lf = harness({ agentDir, settings: { localFirst: { experimental: true } } as never });
  const pctx = { hasUI: true, ui: { notify: () => {}, setStatus: () => {} },
    sessionManager: { getSessionId: () => LF, getBranch: () => lf.f.entries.map((e: any) => ({ type: "custom", customType: e.type, data: e.data })) } };
  lf.clock.t = tick(1);
  lf.f.fire("session_start", { reason: "startup" }, pctx);
  await lf.f.commands.get("profile")!.handler("local-first", pctx);
  await settle();

  let n = 0;
  const now = () => new Date(clock.t);
  const write = (e: Record<string, unknown>): void => {
    const file = outcomeFile(agentDir, now());
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, serializeEvent(e as never));
  };
  /** A line of each event an enumerated field of the router's lists belongs to; `o` sets the field under test. */
  const LINE: Record<string, (o: Record<string, unknown>) => Record<string, unknown>> = {
    session: (o) => sessionEvent({ now: now(), sessionId: `${LF}-${n++}`, profile: "local-first", mainModel: "local/qwen", startSet: true, routerVersion: "0.4.0", ...o } as never),
    profile: (o) => profileEvent({ now: now(), sessionId: LF, from: "cloud-first", to: "local-first", by: "command", ...o } as never),
    node: (o) => nodeEvent({ now: now(), node: "contract.a", parent: "contract", depth: 1, kind: "leaf", fanout: 0, outcome: "started", tier: "standard",
      class: "standard", profile: "local-first", sessionId: LF, ...o } as never),
    split: (o) => splitEvent({ now: now(), node: "contract", reason: "choice", children: 2, depth: 0, planLines: 42, sessionId: LF, ...o } as never),
    crossing: (o) => crossingEvent({ now: now(), node: "contract.a", stage: 80, lines: 120, budget: 150, estimate: 100, tier: "standard", class: "standard",
      depth: 1, kind: "code", turn: 4, call: 17, sinceStartMs: 60_000, sessionId: LF, ...o } as never),
    review: (o) => reviewEvent({ now: now(), reviewId: `rv-pe2-${n++}`, role: "merge", member: "opus", model: "anthropic/claude-opus-5-5", outcome: "approve",
      attempt: 1, durationMs: 1000, class: "standard", classBy: [], tier: "standard", actualTier: "standard", reviewer: "opus", binding: true, sessionId: LF, ...o } as never),
    merge: (o) => mergeEvent({ now: now(), branch: "lm/contract.a", outcome: "refused", reason: "dirty", class: "standard", classBy: [], tier: "standard",
      actualTier: "standard", node: "contract.a", sessionId: LF, ...o } as never),
    plan: (o) => planEvent({ now: now(), slug: "contract", action: "trigger", trigger: "regression", sessionId: LF, ...o } as never),
    hint: (o) => hintEvent({ now: now(), taskId: "main", trip: "churn", stage: "hint", sessionId: LF, ...o } as never),
    gatebypass: (o) => gatebypassEvent({ now: now(), branch: "main", from: "c".repeat(40), to: "d".repeat(40), repo: "/r", sessionId: LF, ...o } as never),
    // log.ts adds a refuse line's arms after the builder; the contract requires them
    refuse: (o) => ({ ...refuseEvent({ now: now(), taskId: `contract-refuse-${n++}`, card: { kind: "implement" }, importance: "normal", ability: "write",
      reason: "no-member-up", cf: { planned: "qwen-local", localUp: true, triggered: true }, estTokens: 4200, sessionId: LF, ...o } as never), arms: ["E0b=cloud-only"] }),
    lqueue: (o) => lqueueEvent({ now: now(), name: "main", waiter: "main", holder: "child", waitedMs: 1200, outcome: "granted", sessionId: LF, ...o } as never),
    contact: (o) => contactEvent({ now: now(), node: "contract.a", kind: "review", shape: "bounded", member: "opus", model: "anthropic/claude-opus-5-5",
      class: "standard", tier: "standard", round: 1, durationMs: 1000, reviewId: "rv-pe3", outcome: "approve", sessionId: LF, ...o } as never),
    ladder: (o) => ladderEvent({ now: now(), node: "contract.a", step: "retry-xhigh", reason: "breaker", trip: "turns", outcome: "started", sessionId: LF, ...o } as never),
    quota: (o) => quotaEvent({ now: now(), name: "main", provider: "anthropic", window: "5h", source: "headers", kind: "fallback", utilization: 0.85,
      outcome: "deny", sessionId: LF, ...o } as never),
    mqueue: (o) => mqueueEvent({ now: now(), node: "contract.a", target: "lm/contract", branch: "lm/contract.a", waitMs: 0, outcome: "merged", rereview: false,
      sessionId: LF, ...o } as never),
  };
  const lists: Record<string, readonly (string | number)[]> = {
    ...ENUMS_V2, "review.fallback": FALLBACKS, "review.role": ROLES, "merge.reason": REASONS, "plan.trigger": TRIGGERS, "hint.trip": TRIPS,
  };
  const arrays = new Set<string>(ARRAY_FIELDS_V2);
  for (const [key, values] of Object.entries(lists)) {
    const [event, field] = key.split(".") as [string, string];
    assert.ok(LINE[event], `log-contract: no line for the event ${event} of the router's list ${key}: add one to LINE (a PE task)`);
    for (const v of values) write(LINE[event]!({ [field]: arrays.has(key) ? [v] : v }));
  }
  for (const e of EVENTS_V2) assert.ok(LINE[e], `log-contract: no line for the router's v2 event ${e}: add one to LINE (a PE task)`);
  // what a 0.4.0 line may also be: a local-first review on its third attempt, over the cap, advisory; the request node; an inert merge
  write(LINE.review!({ attempt: 3, fallback: "transient", overCap: true, actualTier: "over", binding: false, outcome: "revise", reviewer: "qwen",
    classBy: [...ENUMS_V2["review.classBy"]!], rereview: true, of: "lm/contract.a", sample: "shadow", batch: ["rv-a", "rv-b"] }));
  write(LINE.node!({ node: "contract", parent: undefined, depth: 0, kind: "plan", fanout: 2, outcome: "split", class: undefined }));
  write(LINE.merge!({ outcome: "merged", reason: undefined, class: "inert", tier: "inert", commit: "a".repeat(40), base: "b".repeat(40), target: "main" }));
  write(LINE.crossing!({ stage: 100, kind: "plan", lines: 160, budget: 120 }));
  write(LINE.gatebypass!({}));
  // what a 0.5.0 line may also be: a worker contact (no review id), a ladder step for a check (no trip), a reading with its reset,
  // the router's view of a quota-wait wait (no window, waitedMs)
  write(LINE.contact!({ kind: "worker", shape: "open", outcome: "done", reviewId: undefined }));
  write(LINE.ladder!({ reason: "check", trip: undefined }));
  write(LINE.quota!({ kind: "threshold", outcome: undefined, resetAt: new Date(clock.t + 3_600_000).toISOString() }));
  write(LINE.quota!({ source: "quota-wait", kind: "end", window: undefined, utilization: undefined, outcome: undefined, waitedMs: 5000, name: "s-qw" }));
  // the writers' "" defaults (D18; review n2): a contact whose member has no routed model and a spawn forced to a non-member model
  // (policy.ts), a merge-queue lock whose node is gone, a refuse line whose main is unknown; a queued contact (no deciding window)
  // and quota-wait's skip (no window)
  write(LINE.contact!({ member: "", model: "" }));
  write(LINE.mqueue!({ branch: "", outcome: "aborted" }));
  write(LINE.refuse!({ sessionId: "" }));
  write(LINE.quota!({ kind: "fallback", outcome: "queue", window: undefined, utilization: undefined }));
  write(LINE.quota!({ source: "quota-wait", kind: "skip", window: undefined, utilization: undefined, outcome: undefined, name: "s-qw" }));
  clock.t = Math.max(clock.t, lf.clock.t);
}

// --- task-router 0.4.0 (PE-2), the real local-first path: sessions on temporary repositories (the router's test rigs; real git, which
// reads the policy file at main's tip: the fake one cannot) with E2 (tier small) and E3 enabled, the actor's API answering the reviews.
// A: E3 opus, one change reviewed twice (REVISE, then the same commit again: two review lines, one unit); B: E3 sonnet, merged at once;
// C: a plan node split into one package that grows over its 80 % and 100 % size stages. The lines are the router's own writers'.
const code = (n: number): string => Array.from({ length: n }, (_, k) => `export const v${k} = ${k};\n`).join("");
const APPROVE = { verdict: "APPROVE", summary: "s", findings: [] };
const REVISE = { verdict: "REVISE", summary: "s", findings: [{ id: "F1", category: "correctness", target: "src/a.ts:1", defect: "d", evidence: "e", fix: "f", blocking: true }] };
async function lfSession(sid: string, e3: number[]) {
  // spot-checks draw by random review id (router d4b24e2, default share 0.1): off, so the review lines per session are fixed; spot lines
  // are covered synthetically (LINE)
  const repo = tempRepo(), raw = { profile: "local-first", localFirst: { experimental: true, spotCheckShare: 0 },
    experiments: { cloudOnlyShare: 0, factors: { E2: { enabled: true, weights: [0, 1, 0] }, E3: { enabled: true, weights: e3 } } } };
  const h = harness({ agentDir, settings: raw as never, apiExt: true, extra: { git: createGit(gitRunner("git", repo.env)), settings: parseSettings(raw).settings } as never });
  const verdicts: unknown[] = [];
  let answered = 0;
  h.hooks.onSleep = () => {
    if (h.a.apiSpawns.length <= answered) return;
    const sp = h.a.apiSpawns[answered++]!;
    const submit = (sp.policy as { childTools?: { execute(v: unknown): unknown }[] } | undefined)?.childTools?.[0];
    if (sp.result.ok && submit) void submit.execute(verdicts.shift() ?? APPROVE);
  };
  const ctx = { hasUI: true, ui: { notify: () => {}, setStatus: () => {} }, cwd: repo.dir,
    sessionManager: { getSessionId: () => sid, getBranch: () => h.f.entries.map((e: any) => ({ type: "custom", customType: e.type, data: e.data })) } };
  h.clock.t = tick(1);
  h.f.fire("session_start", { reason: "startup" }, ctx);
  const call = async (tool: string, params: Record<string, unknown>): Promise<any> => {
    const r = await h.f.callTool(tool, params, ctx);
    assert.ok(!r.isError, `${sid}: ${tool}: ${JSON.stringify(r)}`);
    return r;
  };
  /** A node of `slug` with a commit of 100 lines (the standard tier at actual size; estimated 50, the small tier's budget is 60). */
  const node = async (slug: string) => {
    const started = await call("start_branch", { slug, goal: "g", check: "true", estimate: { kind: "code", lines: 50 } });
    repo.commit("src/a.ts", code(100), slug, started.details.worktree);
    return started.details.branch as string;
  };
  return { repo, h, ctx, call, node, verdicts, done: () => { clock.t = Math.max(clock.t, h.clock.t); } };
}
{
  const a = await lfSession("contract-lf-a", [1, 0]);
  const branch = await a.node("feat-a");
  a.verdicts.push(REVISE);
  assert.equal((await a.call("request_merge", { branch })).details.status, "revise");
  assert.equal((await a.call("request_merge", { branch })).details.status, "merged");
  a.done();
  const b = await lfSession("contract-lf-b", [0, 1]);
  assert.equal((await b.call("request_merge", { branch: await b.node("feat-b") })).details.status, "merged");
  b.done();
  const c = await lfSession("contract-lf-c", [0, 1]);
  await c.call("start_branch", { slug: "auth", goal: "plan", check: "true", estimate: { kind: "plan", lines: 0 } });
  await c.call("split", { summary: "one package", children: [{ slug: "form", goal: "the form", files: ["lib/form/**"], estimate: { lines: 40, kind: "code" }, check: "true" }] });
  const wt = (await c.call("start_branch", { parent: "auth", child: "form" })).details.worktree as string;
  let n = 0;
  for (const lines of [50, 70]) { // a write in the node's worktree, then the next result: the size stage is read between them (SIZE-5)
    const id = `w${++n}`, input = { path: join(wt, "lib", "form", "a.ts"), content: "x" };
    c.h.f.fire("tool_call", { toolName: "write", toolCallId: id, input }, c.ctx);
    mkdirSync(join(wt, "lib", "form"), { recursive: true });
    writeFileSync(join(wt, "lib", "form", "a.ts"), code(lines));
    c.h.f.fire("tool_result", { toolName: "write", toolCallId: id, input, content: [{ type: "text", text: "ok" }], isError: false }, c.ctx);
    await c.h.router.settled();
    c.h.f.fire("tool_call", { toolName: "ls", toolCallId: `l${n}`, input: { path: wt } }, c.ctx);
    c.h.f.fire("tool_result", { toolName: "ls", toolCallId: `l${n}`, input: { path: wt }, content: [{ type: "text", text: "ok" }], isError: false }, c.ctx);
  }
  c.done();
}

// --- router 0.7.0 (PE-5) and 0.8.0 (PE-6): the lines that carry the factor arms E6–E18 (no new event, field or value). The router's harness
// runs no such level here; each line is its builder's (outcome.ts) with the arms of its unit, as the router's log writes them.
{
  const R = "contract-r6", CHILD = "contract-r6-child";
  const now = () => new Date(clock.t);
  const put = (e: Record<string, unknown>): void => {
    const file = outcomeFile(agentDir, now());
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, serializeEvent(e as never));
  };
  const sorted = (...xs: string[]): string[] => [...xs].sort();
  const LF_ARMS = ["E14b=64k", "E14c=64k", "E14f=200k", "E14m=96k", "E15=5x150"]; // every line of a local-first session (E14c/m/f/b, E15)
  const UNIT = ["E10=1", "E16=opus", "E6=flat", "E7=on", "E8=off", "E9=on"]; // a request's and its node's units (E6–E10, E16)
  const sha = "a".repeat(40), BR = "lm/contract-r6.a", PLAN_BR = "lm/contract-r6-plan";
  const opus = "anthropic/claude-opus-5-5";
  const rv = (o: Record<string, unknown>) => reviewEvent({ now: now(), reviewId: `rv-r6-${clock.t}`, role: "merge", member: "opus", model: opus, outcome: "approve",
    attempt: 1, durationMs: 1000, class: "standard", classBy: [], tier: "standard", actualTier: "standard", reviewer: "opus", binding: true, sessionId: R, ...o } as never);
  tick(1);
  put({ ...sessionEvent({ now: now(), sessionId: R, profile: "local-first", mainModel: "local/qwen", startSet: true, routerVersion: "0.8.0" } as never), arms: sorted(...LF_ARMS) });
  // PE-5: the node, its contact and its review carry the request's and the node's units (E6–E10 and E16), with the LF arms
  put({ ...nodeEvent({ now: now(), node: "contract-r6.a", parent: "contract-r6", depth: 1, kind: "leaf", fanout: 0, outcome: "started", tier: "standard", class: "standard", profile: "local-first", sessionId: R } as never), arms: sorted(...UNIT, ...LF_ARMS) });
  put({ ...contactEvent({ now: now(), node: "contract-r6.a", kind: "review", shape: "bounded", member: "opus", model: opus, class: "standard", tier: "standard", round: 1, durationMs: 1000, reviewId: "rv-r6-1", outcome: "approve", sessionId: R } as never), arms: sorted(...UNIT, ...LF_ARMS) });
  put({ ...rv({ reviewId: "rv-r6-1", branch: BR, commit: sha }), arms: sorted(...UNIT, ...LF_ARMS) });
  put({ ...splitEvent({ now: now(), node: "contract-r6", reason: "choice", children: 2, depth: 0, planLines: 42, sessionId: R } as never), arms: sorted(...UNIT, ...LF_ARMS) });
  // PE-6 E11 (the ladder entry's steer step): its ladder lines, its steer contact and the steer ticket's review (role steer), with the unit arms
  const E11 = (s: string) => sorted(`E11=${s}`, ...UNIT, ...LF_ARMS);
  put({ ...ladderEvent({ now: now(), node: "contract-r6.a", step: "steer", reason: "breaker", trip: "turns", outcome: "started", sessionId: R } as never), arms: E11("steer") });
  put({ ...contactEvent({ now: now(), node: "contract-r6.a", kind: "corrective", shape: "bounded", member: "opus", model: opus, class: "standard", tier: "standard", round: 2, durationMs: 1000, outcome: "done", sessionId: R } as never), arms: E11("steer") });
  put({ ...rv({ role: "steer", reviewId: "rv-r6-2", binding: false, outcome: "revise", reviewer: "opus" }), arms: E11("steer") });
  put({ ...ladderEvent({ now: now(), node: "contract-r6.a", step: "corrective", reason: "check", outcome: "started", sessionId: R } as never), arms: E11("corrective") });
  put({ ...rv({ role: "corrective", reviewId: "rv-r6-3", outcome: "approve" }), arms: E11("corrective") });
  // PE-6 E16 (the plan author's review, `plan-author`, the root's branch, no contact); an unavailable author's review tells it (outcome error)
  put({ ...rv({ role: "plan-author", reviewId: "rv-r6-4", branch: PLAN_BR, reviewer: "opus", outcome: "error", attempt: 2 }), arms: sorted("E16=opus", ...LF_ARMS) });
  put({ ...rv({ role: "plan-author", reviewId: "rv-r6-5", branch: PLAN_BR, reviewer: "opus", outcome: "approve" }), arms: sorted("E16=local", ...LF_ARMS) });
  // PE-6 E17 (qwen strata, small and inert-like), router-shaped (pa34 M7; the router's core/local/merge.ts and spot.ts, test/lf-spotcheck.test.ts): two review units of their own
  // session, stamped 8 days before the run so that the harm rule counts them (a merge is counted at 7 days). Binding: a qwen review whose own failures stay on qwen (attempt 2,
  // fallback error), the fall-back to the stratum's cloud reviewer (sonnet: local-unavailable on every later line, up to attempt 5), the merge that names the approving attempt,
  // the Opus shadow of that attempt. Advisory: a qwen review that gave no verdict twice (invalid, then an error), the merge without a reviewId, the shadow of its last attempt.
  {
    const S = "contract-r6-e17", t8 = Date.now() - 8 * 24 * 60 * MIN, at = (k: number) => new Date(t8 + k * MIN);
    const putAt = (d: Date, e: Record<string, unknown>): void => {
      const file = outcomeFile(agentDir, d);
      mkdirSync(dirname(file), { recursive: true });
      appendFileSync(file, serializeEvent(e as never));
    };
    const arms = sorted("E17=qwen", ...UNIT, ...LF_ARMS), tiers = { class: "standard", classBy: [], tier: "small", actualTier: "small", sessionId: S };
    const review = (k: number, unit: { branch: string; commit: string }, o: Record<string, unknown>) =>
      putAt(at(k), { ...reviewEvent({ now: at(k), role: "merge", member: "qwen-local", model: "qwen3-coder", attempt: 1, durationMs: 1000, reviewer: "qwen", ...unit, ...tiers, ...o } as never), arms });
    const merge = (k: number, unit: { branch: string; commit: string }, o: Record<string, unknown>) =>
      putAt(at(k), mergeEvent({ now: at(k), branch: unit.branch, outcome: "merged", commit: unit.commit, base: "b".repeat(40), target: "main", repo: "/r", repoId: "a1b2c3d4e5f6", ...tiers, ...o } as never) as never);
    putAt(at(0), { ...sessionEvent({ now: at(0), sessionId: S, profile: "local-first", mainModel: "local/qwen", startSet: true, routerVersion: "0.8.0" } as never), arms: sorted(...LF_ARMS) });
    const E = { branch: "lm/contract-r6.e", commit: "c".repeat(40) }, F = { branch: "lm/contract-r6.f", commit: "d".repeat(40) };
    review(1, E, { reviewId: "rv-r6-e1", outcome: "error", binding: true });
    review(2, E, { reviewId: "rv-r6-e2", outcome: "error", attempt: 2, fallback: "error", binding: true }); // n2: an error (a router-real cause), not invalid: only an outage falls back
    for (const attempt of [3, 4, 5]) review(attempt, E, { reviewId: `rv-r6-e${attempt}`, member: "sonnet", model: "sonnet", reviewer: "sonnet", outcome: attempt === 5 ? "approve" : "error", attempt, fallback: "local-unavailable", binding: true });
    merge(6, E, { reviewId: "rv-r6-e5" });
    review(7, E, { reviewId: "rv-r6-e6", role: "spot", sample: "shadow", of: "rv-r6-e5", member: "opus", model: opus, reviewer: "opus", binding: false, outcome: "revise" });
    review(10, F, { reviewId: "rv-r6-g1", outcome: "invalid", binding: false });
    review(11, F, { reviewId: "rv-r6-g2", outcome: "error", attempt: 2, fallback: "error", binding: false });
    merge(12, F, {});
    review(13, F, { reviewId: "rv-r6-g3", role: "spot", sample: "shadow", of: "rv-r6-g2", member: "opus", model: opus, reviewer: "opus", binding: false, outcome: "approve" });
  }
  // PE-5/PE-6 E18 (the child's leanness): its spawn line; the spawn is the router's builder's, with the arm of its child
  put({ ...spawnEvent({ now: now(), taskId: CHILD, card: card() as never, plan: { worker: { tier: "small", effort: "low" }, base: "x", importance: "normal", reasons: [] } as never, sessionId: CHILD, parentSessionId: R }), arms: sorted("E18=lean") });
  clock.t = Math.max(clock.t, now().getTime());
}

// --- every log exists, every line carries the current schema version
const jsonl = (file: string): any[] => readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const dirLines = (dir: string): any[] => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".jsonl")).flatMap((f) => jsonl(join(dir, f))) : []);
const logs: Record<string, any[]> = {
  meter: dirLines(join(agentDir, "meter")),
  outcomes: dirLines(join(agentDir, "task-router", "outcomes")),
  assignments: dirLines(join(agentDir, "experiments")),
  guards: dirLines(join(agentDir, "guards")),
};
const failures: string[] = [];
// The meter writes line v3 (M3a, design §5.2; v3: `aborted`), experiments assignments v2 (M5b.1, §5.4), the router its
// outcome log's version (2 from task-router 0.3.0); the guards are at v1.
const CURRENT: Record<string, number> = { meter: METER_VERSION, outcomes: OUTCOME_VERSION, assignments: 2, guards: 1 };
for (const [name, lines] of Object.entries(logs)) {
  if (lines.length === 0) failures.push(`${name}: the writer produced no lines`);
  // a levers line is its own shape, at v 2, a warming-decision line at v 1 (LOGS.md "Meter line versions"); every other meter line is at the writer's version
  const want = (l: any): number => (name === "meter" && l.kind === "levers" ? 2 : name === "meter" && l.kind === "warming-decision" ? 1 : CURRENT[name]);
  const old = lines.filter((l) => l.v !== want(l));
  if (old.length) failures.push(`${name}: ${old.length} line(s) without the schema version of their kind (v=${CURRENT[name]}), e.g. ${JSON.stringify(old[0]).slice(0, 200)}`);
}
for (const e of ["spawn", "check", "verdict", "reroute", "escalate", "force", "hint", "review", "merge", "gatebypass", "plan", ...EVENTS_V2]) if (!logs.outcomes.some((l) => l.event === e)) failures.push(`outcomes: no ${e} event`);
if (!logs.outcomes.some((l) => l.event === "spawn" && l.ticket === "steer")) failures.push("outcomes: no ticket spawn line");
// Outcome log v2 (PE-1): the fields the readers take, written by the router's real paths. The contract's lists are the router's
// exports through core/router-lists.json, which render-package compares with this input.
const sessions = logs.outcomes.filter((l) => l.event === "session");
if (!sessions.some((l) => l.localMembers === "off" && Array.isArray(l.arms) && l.arms.includes("E0=cloud-only"))) failures.push("outcomes: no session line of E0's cloud-only arm (localMembers, arms)");
if (!sessions.some((l) => !("localMembers" in l))) failures.push("outcomes: no session line outside E0");
if (sessions.filter((l) => l.taskId === "contract-e0").length !== 2) failures.push("outcomes: the E0 session's resume repeats no session line");
if (!logs.outcomes.some((l) => l.event === "merge" && l.outcome === "merged" && ["base", "target", "repo", "repoId"].every((k) => k in l)))
  failures.push("outcomes: no merged line with base, target, repo and repoId");
if (logs.outcomes.some((l) => l.event === "spawn" && "arm" in l)) failures.push("outcomes: a v2 spawn line carries arm");
// PE-2 (router 0.4.0): `/profile local-first` writes a profile line; the real gate's and plan's lines carry the main session's id (PA Q1)
if (!logs.outcomes.some((l) => l.event === "profile" && l.taskId === LF && l.from === "cloud-first" && l.to === "local-first" && l.by === "command"))
  failures.push("outcomes: no profile line of /profile local-first");
for (const [e, sid] of [["review", "contract-gate"], ["merge", "contract-gate"], ["gatebypass", "contract-gate"], ["plan", "contract-plan"]] as const)
  if (!logs.outcomes.some((l) => l.event === e && l.sessionId === sid)) failures.push(`outcomes: no ${e} line of the real path with the main session's sessionId ${sid}`);
// PE-2, the real local-first path (sessions contract-lf-a, -b, -c on a temporary repository): the lines are the router's writers' own.
// A review line carries its session's arms and its own E3 draw (class standard at actualTier standard: E3 picks the reviewer); a node
// line, the merge and every other line of the work tree carry the main session's id.
const lfOf = (sid: string, e: string): any[] => logs.outcomes.filter((l) => l.event === e && l.sessionId === sid);
for (const [sid, level, requests] of [["contract-lf-a", "opus", 2], ["contract-lf-b", "sonnet", 1]] as const) {
  const reviews = lfOf(sid, "review"), merges = lfOf(sid, "merge"), want = JSON.stringify(["E2=small", `E3=${level}`]);
  if (reviews.length !== requests || !reviews.every((l) => JSON.stringify(l.arms) === want && l.class === "standard" && l.actualTier === "standard" && l.reviewer === level && l.commit === reviews[0].commit && typeof l.branch === "string"))
    failures.push(`outcomes: ${sid} has ${reviews.length} review line(s) of one unit with arms ${want} (class and actualTier standard, one commit), not ${requests}: ${JSON.stringify(reviews.map((l) => [l.arms, l.class, l.actualTier, l.commit]))}`);
  if (merges.length !== requests || merges.at(-1)?.outcome !== "merged" || !merges.every((l) => l.node && l.class === "standard" && reviews.some((r) => r.taskId === l.reviewId)))
    failures.push(`outcomes: ${sid}'s merge lines (${merges.length}) do not end merged, name their node and class, and join a review by reviewId`);
  if (!["started", "merged"].every((o) => lfOf(sid, "node").some((l) => l.outcome === o))) failures.push(`outcomes: ${sid} has no node line started and merged`);
}
// PE-3 (router 0.5.0): the merge queue's line per queued request_merge (its outcome the merge line's for merged and revise, the only outcomes lf-a/-b produce; D119's map otherwise), and the review contacts
// joined to their review lines (P7). lf-a/-b never abort: a request aborted before it queues (rv-lf11 N6) has a merge line and no mqueue line.
for (const sid of ["contract-lf-a", "contract-lf-b"]) {
  const m = lfOf(sid, "merge").map((l) => l.outcome), q = lfOf(sid, "mqueue").map((l) => l.outcome);
  if (JSON.stringify(q) !== JSON.stringify(m)) failures.push(`outcomes: ${sid}'s mqueue outcomes ${JSON.stringify(q)} are not its merges' ${JSON.stringify(m)}`);
  const reviews = new Set(lfOf(sid, "review").map((l) => l.taskId)), contacts = lfOf(sid, "contact").filter((l) => l.kind === "review");
  if (!contacts.length || contacts.some((c) => c.reviewId !== undefined && !reviews.has(c.reviewId))) failures.push(`outcomes: ${sid}: a contact line joins no review line (reviewId), or none`);
}
if (!lfOf("contract-lf-c", "split").length || !lfOf("contract-lf-c", "node").some((l) => l.outcome === "split")) failures.push("outcomes: contract-lf-c has no split line and node line of its split");
if (JSON.stringify(lfOf("contract-lf-c", "crossing").map((l) => l.stage)) !== "[80,100]") failures.push("outcomes: contract-lf-c has no crossing lines of stages 80 and 100");
// PE-3 (router 0.5.0), E0 v2's real path: an E0 v2 session line, a triggered spawn and a refuse line of one E0b arm
const E0B = "contract-e0v2", E0BR = "contract-e0v2-r";
const isCO = (l: any) => JSON.stringify(l.arms) === JSON.stringify(["E0b=cloud-only"]);
for (const sid of [E0B, E0BR]) if (!logs.outcomes.some((l) => l.event === "session" && l.taskId === sid && l.cloudOnlyShare === 1 && !("localMembers" in l) && !("arms" in l)))
  failures.push(`outcomes: no E0 v2 session line (cloudOnlyShare, no localMembers, no arms) of ${sid}`);
if (!logs.outcomes.some((l) => l.event === "spawn" && l.parentSessionId === E0B && l.triggered === true && typeof l.planned === "string" && l.localUp === true && Number.isInteger(l.estTokens) && isCO(l)))
  failures.push("outcomes: no triggered spawn line");
if (!logs.outcomes.some((l) => l.event === "refuse" && l.sessionId === E0BR && l.triggered === true && isCO(l)) || logs.outcomes.some((l) => l.event === "spawn" && l.taskId === `${E0BR}-t1`))
  failures.push("outcomes: no refuse line of an E0b unit (or a spawn line for the refused spawn)");
if (!logs.outcomes.some((l) => l.event === "spawn" && l.parentSessionId === "contract-preferred" && typeof l.preferred === "string" && l.preferred === l.workerMember))
  failures.push("outcomes: no spawn line with preferred (the kind's preferred member, router 0.9.0)");
if (logs.outcomes.some((l) => l.event === "spawn" && l.taskId === "contract-preferred-x1" && "preferred" in l)) failures.push("outcomes: an explicit-model spawn line carries preferred");
if (!logs.outcomes.some((l) => l.event === "spawn" && l.taskId === "contract-preferred-x1")) failures.push("outcomes: no spawn line of the explicit-model spawn (contract-preferred-x1)");
// M3b: levers lines (before_agent_start), a compaction line (session_compact), systemHash on turn lines (context_with_system);
// CW: warming-decision lines (cache_warming_decision)
for (const k of ["turn", "levers", "compaction", "warming-decision"]) if (!logs.meter.some((l) => l.kind === k)) failures.push(`meter: no kind ${k} line`);
// CW R9: the warming decisions above, one line each, with the reasons of both installs; the lines before them unchanged
for (const r of ["running-children", "retention-1h-idle", "retention-1h-streaming", "no-actor"]) if (!logs.meter.some((l) => l.kind === "warming-decision" && l.reason === r)) failures.push(`meter: no warming-decision line with reason ${r}`);
if (logs.meter.filter((l) => l.kind === "warming-decision").length !== 6) failures.push(`meter: ${logs.meter.filter((l) => l.kind === "warming-decision").length} warming-decision lines, not 6 (one per decision)`);
if (afterDecisions !== beforeDecisions) failures.push(`warming decisions changed other lines: ${beforeDecisions} → ${afterDecisions}`);
if (!logs.meter.some((l) => typeof l.systemHash === "string")) failures.push("meter: no turn line with a systemHash");
for (const e of ["correction", "rating", "peek-after-mask"]) if (!logs.guards.some((l) => l.event === e)) failures.push(`guards: no ${e} event`);
// M5b.2: a child runtime's experiments never draws (a child has no row) and serves its root's arm to the child's meter.
const childIds = new Set(logs.outcomes.filter((l) => l.event === "spawn").map((l) => l.sessionId));
if (logs.assignments.some((r) => childIds.has(r.sessionId))) failures.push("assignments: a child session has a row of its own (a child runtime drew)");
const rootArm = new Map(logs.assignments.map((r) => [r.sessionId, r.arm]));
const stray = logs.meter.find((l) => typeof l.parentSessionId === "string" && l.arm !== rootArm.get(l.parentSessionId));
if (stray) failures.push(`meter: child ${stray.sessionId} runs arm ${stray.arm}, its root ${stray.parentSessionId} ${rootArm.get(stray.parentSessionId)}`);

// --- pi-analyse --check over the produced lines, then the full analysis
const run = (args: string[]): { code: number; out: string } => {
  try {
    return { code: 0, out: execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", BIN, "--agent-dir", agentDir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return { code: e.status ?? 1, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
};
const chk = run(["--check"]);
if (chk.code !== 0) failures.push(`pi-analyse --check exit ${chk.code}:\n${chk.out}`);
const reports = join(work, "reports");
const full = run(["--out", reports]);
if (full.code !== 0) failures.push(`pi-analyse exit ${full.code}:\n${full.out}`);
// <YYYY-MM-DD>-<HHMM>-analysis.{md,json} (UTC time of the run): runs of one day must not overwrite each other
const REPORT = /^\d{4}-\d{2}-\d{2}-\d{4}-analysis\.(md|json)$/;
const md = existsSync(reports) ? readdirSync(reports).find((f) => REPORT.test(f) && f.endsWith(".md")) : undefined;
if (!md) failures.push("pi-analyse wrote no <YYYY-MM-DD>-<HHMM>-analysis.md");
else {
  const text = readFileSync(join(reports, md), "utf8");
  const json = readdirSync(reports).some((f) => REPORT.test(f) && f.endsWith(".json"));
  if (!json) failures.push("pi-analyse wrote no <YYYY-MM-DD>-<HHMM>-analysis.json");
  else {
    // E3 (router 0.4.0, a per-review draw): review lines carrying their own E3 arm are attributed to its levels in Router quality
    const out = JSON.parse(readFileSync(join(reports, readdirSync(reports).find((f) => REPORT.test(f) && f.endsWith(".json"))!), "utf8"));
    const arms = new Set((out.routerQuality?.byArm ?? []).map((r: { arm: string }) => r.arm));
    for (const a of ["E3=opus", "E3=sonnet"]) if (!arms.has(a)) failures.push(`report: Router quality has no ${a} row (a review line's own arms)`);
    // CW R13, R13b: the warming decisions above give rows by state and a resume row for the 1 h idle stop
    if (!(out.warming?.rows?.length > 0) || !(out.warming?.resumes?.length > 0)) failures.push(`report: Warming by state has no rows or no resume rows: ${JSON.stringify(out.warming)?.slice(0, 200)}`);
    // E3's unit is (sessionId, branch, commit): the opus review's two attempts are one unit, the sonnet review another
    // PE-3 (review m4): Local-first events counts every line of the log it read, the real router's and the LINE templates' alike
    const lfKey = { contact: "contacts", ladder: "ladder", lqueue: "lqueue", mqueue: "mqueue", quota: "quota" } as const;
    for (const [ev, k] of Object.entries(lfKey)) {
      const lines = logs.outcomes.filter((l) => l.event === ev).length, n = out.routerQuality?.lfEvents?.[k]?.n;
      if (n !== lines || lines === 0) failures.push(`report: Local-first events counts ${n} ${ev} line(s), the log has ${lines}`);
    }
    if (out.routerQuality?.e3?.units !== 2) failures.push(`report: Router quality counts ${out.routerQuality?.e3?.units} E3 units, not 2 (two requests of one unit)`);
    // E3's merges: each unit's merge (reviewId) is its branch's episode: opus merged on its second request, sonnet on its first
    const cells = Object.fromEntries((out.routerQuality?.byArm ?? []).map((r: any) => [r.arm, [r.reviewRuns, r.branches, r.mergedFirst?.k]]));
    if (JSON.stringify([cells["E3=opus"], cells["E3=sonnet"], out.routerQuality?.e3?.branches]) !== JSON.stringify([[1, 1, 0], [1, 1, 1], 2]))
      failures.push(`report: Router quality's E3 cells [review runs, branches, merged first] are ${JSON.stringify([cells["E3=opus"], cells["E3=sonnet"]])} and ${out.routerQuality?.e3?.branches} branches joined, not [[1,1,0],[1,1,1]] and 2`);
    // PE-3 (T21b): E0 v2's units, among them contract-e0v2's triggered spawn and contract-e0v2-r's refused one (both drawn cloud-only)
    const e0b = out.routerArms?.e0v2;
    if (!(e0b?.units >= 2 && e0b?.gate?.cloudOnly >= 2 && e0b?.refused >= 1))
      failures.push(`report: E0b counts ${e0b?.units} unit(s), ${e0b?.gate?.cloudOnly} cloud-only, ${e0b?.refused} refused, not ≥ 2, ≥ 2 and ≥ 1 (${E0B}, ${E0BR})`);
    // PE-5/PE-6 (router 0.7.0, 0.8.0): every factor the replayed lines carry is analysed in a table or listed as not analysed yet
    const fs = out.routerArms?.factors ?? {};
    for (const f of ["E6", "E7", "E8", "E9", "E10", "E11", "E14c", "E14m", "E14f", "E14b", "E15", "E16", "E17", "E18"]) {
      if (!(fs.tables ?? []).some((t: { factor: string }) => t.factor === f) && !(fs.notAnalysed ?? []).some((n: { factor: string }) => n.factor === f))
        failures.push(`report: Router arms neither tables nor lists ${f} (its lines of router 0.7.0, 0.8.0)`);
    }
    // pa34 PA-4 (M7): the replayed E17 block is router-shaped, so the harm rule joins its two qwen units: a binding one (a qwen review that fell back to sonnet,
    // approved at attempt 5, merged, its Opus shadow asks for a revision: an escape, merged 8 days ago: counted) and an advisory one (an invalid attempt, then an error, a merge
    // without reviewId, a shadow of attempt 2 that approves)
    const harm = out.e17Harm, qwenOf = (stratum: string) => harm?.strata?.find((s: { stratum: string }) => s.stratum === stratum)?.arms?.find((a: { arm: string }) => a.arm === "qwen");
    const bind = qwenOf("small"), adv = qwenOf("inert-like");
    if (!bind || [bind.units, bind.merged, bind.shadowed, bind.counted, bind.escapes, bind.localUnavailable].join() !== "1,1,1,1,1,1")
      failures.push(`report: the E17 harm rule's binding qwen row is ${JSON.stringify(bind)}, not 1 unit, merged, shadowed, counted, 1 escape, 1 local-unavailable`);
    if (!adv || [adv.units, adv.shadowed, adv.counted, adv.escapes].join() !== "1,1,1,0") failures.push(`report: the E17 harm rule's advisory qwen row is ${JSON.stringify(adv)}, not 1 unit, shadowed, counted, no escape`);
    if (harm?.leftOut?.unjoined !== 0 || harm?.leftOut?.unknownStratum !== 0) failures.push(`report: the E17 harm rule left out ${JSON.stringify(harm?.leftOut)}: every shadow joins a review`);
    if (!text.includes("\n## E17 harm rule\n")) failures.push("report: no section \"## E17 harm rule\" (PA-4)");
  }
  if (!text.includes("\n### E0b (triggered task chains)\n")) failures.push("report: no subsection \"### E0b (triggered task chains)\" (PE-3)");
  if (!text.includes("\n### Warming by state\n")) failures.push("report: no subsection \"### Warming by state\" (CW R13)");
  for (const h of ["## Budget", "## Fleet", "## Cache", "## Levers", "## Experiments", "## Router", "## Guards", "## Data quality"]) {
    const at = text.indexOf(`\n${h}\n`);
    if (at < 0) { failures.push(`report: section "${h}" missing`); continue; }
    const body = text.slice(at + h.length + 2).split(/\n## /)[0];
    if (!body.trim() || body.includes("_no data in the period_")) failures.push(`report: section "${h}" has no data:\n${body.slice(0, 300)}`);
  }
}

if (failures.length) {
  console.error(`pi-log-contract: FAILED\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log(`pi-log-contract: ok (${Object.entries(logs).map(([k, v]) => `${k} ${v.length}`).join(", ")}); ${chk.out.trim()}`);
