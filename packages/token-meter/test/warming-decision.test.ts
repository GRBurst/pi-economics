// cache-lifecycle's warming decisions as meter lines (CW R9): one line of kind "warming-decision" per valid payload.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { install } from "../core/shell.ts";
import { ACTIONS, PHASES, PI_ACTIONS, POLICIES, REASONS, RETENTIONS, ROLES, STATES, TIERS, toDecisionLine, WARMING_DECISION, type WarmingDecision } from "../core/warming-decision.ts";
import { fakeCtx, fakePi } from "./fake-pi.ts";

const T = new Date("2026-11-03T12:00:00.000Z");
const payload: WarmingDecision = {
  sessionId: "main", provider: "anthropic", model: "claude-opus-5-5", role: "main", state: "running-parent", phase: "idle",
  retention: "1h", piTier: "short", delayMs: 270_000, ping: 1, tokens: 41_000, idleMs: 271_000, running: 2,
  policy: "orchestrator-aware", piAction: "warm", action: "stop", reason: "retention-1h-idle", warmCost: 0.01, missCost: 0.2, continuation: 0.15,
};
const strip = (l: Record<string, unknown>) => { const { v: _v, ts: _ts, kind: _k, ...rest } = l; return rest; };

test("toDecisionLine: a valid payload with joins gives a v1 line of kind warming-decision at the meter's clock, keys in a fixed order", () => {
  const line = toDecisionLine(payload, { parentSessionId: "p", arm: "B", design: "d1" }, T)!;
  assert.deepEqual(Object.keys(line), ["v", "ts", "sessionId", "parentSessionId", "arm", "design", "kind", "provider", "model", "role", "state", "phase",
    "retention", "piTier", "delayMs", "ping", "tokens", "idleMs", "running", "policy", "piAction", "action", "reason", "warmCost", "missCost", "continuation"]);
  assert.equal(line.v, 1);
  assert.equal(line.ts, "2026-11-03T12:00:00.000Z");
  assert.equal(line.kind, "warming-decision");
  assert.deepEqual(strip(line as never), { ...payload, parentSessionId: "p", arm: "B", design: "d1" });
});

test("toDecisionLine: joins only when defined; optional fields only when present", () => {
  const { delayMs: _d, warmCost: _w, missCost: _m, continuation: _c, ...bare } = payload;
  const line = toDecisionLine(bare, { parentSessionId: undefined, arm: "A" }, T)!;
  assert.deepEqual(Object.keys(line), ["v", "ts", "sessionId", "arm", "kind", "provider", "model", "role", "state", "phase", "retention", "piTier",
    "ping", "tokens", "idleMs", "running", "policy", "piAction", "action", "reason"]);
});

test("toDecisionLine: an invalid payload gives no line", () => {
  const drop = (k: keyof WarmingDecision) => { const p: Record<string, unknown> = { ...payload }; delete p[k]; return p; };
  const bad: [string, unknown][] = [
    ["unknown state", { ...payload, state: "idle" }],
    ["ping 0", { ...payload, ping: 0 }],
    ["ping not an integer", { ...payload, ping: 1.5 }],
    ["negative tokens", { ...payload, tokens: -1 }],
    ["negative idleMs", { ...payload, idleMs: -5 }],
    ["missing reason", drop("reason")],
    ["missing sessionId", drop("sessionId")],
    ["empty sessionId", { ...payload, sessionId: "" }],
    ["non-number continuation", { ...payload, continuation: "x" }],
    ["NaN warmCost", { ...payload, warmCost: Number.NaN }],
    ["unknown action", { ...payload, action: "maybe" }],
    ["null", null],
    ["array", [payload]],
    ["string", "warming"],
  ];
  for (const [why, p] of bad) assert.equal(toDecisionLine(p, {}, T), undefined, why);
});

test("toDecisionLine (property): every valid payload is the line minus v, ts and kind; unknown payload keys are not copied", () => {
  let seed = 7;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
  const pick = <T>(xs: readonly T[]): T => xs[rnd(xs.length)];
  for (let i = 0; i < 200; i++) {
    const p: WarmingDecision = {
      sessionId: `s${rnd(5)}`, provider: pick(["anthropic", "b"]), model: pick(["m1", "m2"]), role: pick(ROLES), state: pick(STATES), phase: pick(PHASES),
      retention: pick(RETENTIONS), piTier: pick(TIERS), ping: 1 + rnd(9), tokens: rnd(200_000), idleMs: rnd(4_000_000), running: rnd(4),
      policy: pick(POLICIES), piAction: pick(PI_ACTIONS), action: pick(ACTIONS), reason: pick(REASONS),
      ...(rnd(2) ? { delayMs: pick([270_000, 3_240_000]) } : {}),
      ...(rnd(2) ? { warmCost: rnd(100) / 100 } : {}), ...(rnd(2) ? { missCost: rnd(100) / 10 } : {}), ...(rnd(2) ? { continuation: pick([0.15, 1]) } : {}),
    };
    const line = toDecisionLine({ ...p, extra: "x" }, {}, T);
    assert.ok(line, JSON.stringify(p));
    assert.deepEqual(strip(line as never), p);
  }
});

const LEVERS_QUERY = "pi-economics:levers-query:v1";
function setup(exp?: (sid: string) => Record<string, unknown> | undefined) {
  const agentDir = mkdtempSync(join(tmpdir(), "token-meter-warming-decision-"));
  const f = fakePi();
  if (exp) f.pi.events.on(LEVERS_QUERY, (q: any) => { const a = exp(q.sessionId); if (a) q.reply({ sessionId: q.sessionId, levers: {}, ...a }); });
  install(f.pi, { agentDir, now: () => T });
  const lines = (): any[] => { const file = join(agentDir, "meter", "2026-11.jsonl"); return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []; };
  return { f, lines };
}

test("decision lines with joins: a child's decision on the bus writes one line with its parent from the session file, arm and design from the assignment (R9)", () => {
  const { f, lines } = setup((sid) => (sid === "c1" ? { arm: "a1", design: "d1" } : undefined));
  f.fire("session_start", {}, fakeCtx("c1", { file: "/sessions/subagents/main/c1.jsonl" }));
  const child: WarmingDecision = { ...payload, sessionId: "c1", role: "child", state: "awaiting", reason: "awaiting-reply", action: "warm" };
  f.pi.events.emit(WARMING_DECISION, child);
  assert.deepEqual(lines(), [toDecisionLine(child, { parentSessionId: "main", arm: "a1", design: "d1" }, T)], "pi-economics: one decision line with the child's joins");
  assert.equal(lines()[0].parentSessionId, "main");
  assert.equal(lines()[0].arm, "a1");
});

test("decision lines: an invalid payload writes no line and does not throw (R9)", () => {
  const { f, lines } = setup();
  f.fire("session_start", {}, fakeCtx("main"));
  for (const e of [{ ...payload, ping: 0 }, { ...payload, state: "idle" }, null, "warm", { sessionId: "main" }]) assert.doesNotThrow(() => f.pi.events.emit(WARMING_DECISION, e));
  assert.deepEqual(lines(), [], "pi-economics: no line for an invalid warming-decision payload");
  f.pi.events.emit(WARMING_DECISION, payload);
  assert.equal(lines().length, 1, "pi-economics: a valid payload after invalid ones still writes its line");
});

test("toDecisionLine: a 1 h streaming stop (D135) is a line of reason retention-1h-streaming; the reason list holds both 1 h reasons", () => {
  const line = toDecisionLine({ ...payload, phase: "streaming", reason: "retention-1h-streaming" }, {}, T);
  assert.equal(line?.reason, "retention-1h-streaming", "pi-economics: the new reason is valid");
  assert.ok(REASONS.includes("retention-1h-idle") && REASONS.includes("retention-1h-streaming"), "pi-economics: both 1 h reasons are listed");
});
