// quota-wait's events as meter lines (quota-wait spec R27): one line per event of the session's bus.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { install } from "../core/shell.ts";
import { parsePlans } from "../core/plans.ts";
import { defaults } from "../core/settings.ts";
import { toQuotaWaitLine } from "../core/quota-wait.ts";
import { fakeCtx, fakePi } from "./fake-pi.ts";

const CHANNEL = "quota-wait:v1";
const LEVERS_QUERY = "pi-economics:levers-query:v1";
const start = { v: 1, ts: "2026-11-03T12:40:01.000Z", type: "start", sessionId: "s1", provider: "anthropic", model: "claude-opus-5-5",
  waitId: "qw-1", window: "5h", resetAt: "2026-11-03T14:00:00.000Z", wakeAt: "2026-11-03T14:00:17.000Z", source: "failure-headers", role: "follower", mode: "hold" };
const end = { v: 1, ts: "2026-11-03T14:00:19.000Z", type: "end", sessionId: "s1", provider: "anthropic", model: "claude-opus-5-5",
  waitId: "qw-1", window: "5h", resetAt: "2026-11-03T14:00:00.000Z", waitedMs: 4_818_000, rearms: 0, role: "follower", mode: "hold", outcome: "cancelled", reason: "abort" };
const skip = { v: 1, ts: "2026-11-05T10:00:00.000Z", type: "skip", sessionId: "s1", provider: "anthropic", model: "claude-opus-5-5", reason: "no-reset" };

function setup(exp?: (sid: string) => Record<string, unknown> | undefined) {
  const agentDir = mkdtempSync(join(tmpdir(), "token-meter-quota-wait-"));
  const f = fakePi();
  if (exp) f.pi.events.on(LEVERS_QUERY, (q: any) => { const a = exp(q.sessionId); if (a) q.reply({ sessionId: q.sessionId, levers: {}, ...a }); });
  install(f.pi, { agentDir, now: () => new Date("2026-11-03T12:00:00Z"), settings: { ...defaults(), plans: parsePlans({ anthropic: { billing: "subscription" } }) } });
  const lines = (): any[] => ["2026-11", "2026-12"].flatMap((m) => {
    const file = join(agentDir, "meter", `${m}.jsonl`);
    return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  });
  return { f, lines };
}

/** The line R27 asks for: the event, `type` written as `phase`, plus `kind` and the joins. */
const expected = (e: Record<string, unknown>, joins: Record<string, unknown> = {}) => {
  const { type, ...rest } = e;
  return { ...rest, ...joins, kind: "quota-wait", phase: type, billing: "subscription" };
};

test("quota-wait lines: start, end and skip on the session's bus give one line each, fields equal (R27.a)", () => {
  const { f, lines } = setup();
  f.fire("session_start", {}, fakeCtx("s1"));
  for (const e of [start, end, skip]) f.pi.events.emit(CHANNEL, e);
  const got = lines();
  assert.equal(got.length, 3, "pi-economics: one meter line per quota-wait event");
  assert.deepEqual(got, [expected(start), expected(end), expected(skip)], "pi-economics: a quota-wait line is the event with phase, kind and billing");
});

test("child joins from cache: a child session's lines carry its parent from the session file; arm and design from the assignment (R27.c)", () => {
  const { f, lines } = setup((sid) => (sid === "c1" ? { arm: "a1", design: "d1" } : undefined));
  f.fire("session_start", {}, fakeCtx("c1", { file: "/sessions/subagents/p1/c1.jsonl" }));
  f.pi.events.emit(CHANNEL, { ...start, sessionId: "c1" });
  assert.deepEqual(lines(), [expected({ ...start, sessionId: "c1" }, { parentSessionId: "p1", arm: "a1", design: "d1" })],
    "pi-economics: a child's quota-wait line joins its parent, arm and design");
});

test("unknown version dropped: v 2, an unknown type, or no event at all write no line (R27.b)", () => {
  const { f, lines } = setup();
  f.fire("session_start", {}, fakeCtx("s1"));
  for (const e of [{ ...start, v: 2 }, { ...start, type: "pause" }, { ...start, ts: "never" }, { ...skip, sessionId: 7 }, null, "start"]) f.pi.events.emit(CHANNEL, e);
  assert.deepEqual(lines(), [], "pi-economics: a quota-wait payload of another version or shape writes no line");
});

test("toQuotaWaitLine: key order v, ts, sessionId, joins, kind, phase, the event's fields with billing after model", () => {
  const line = toQuotaWaitLine(skip, { parentSessionId: "p" }, () => "api");
  assert.deepEqual(Object.keys(line ?? {}), ["v", "ts", "sessionId", "parentSessionId", "kind", "phase", "provider", "model", "billing", "reason"],
    "pi-economics: a quota-wait line's keys in the documented order");
  assert.ok(!("billing" in (toQuotaWaitLine(skip, {}, () => undefined) ?? { billing: 0 })), "pi-economics: no billing key when unknown");
});
