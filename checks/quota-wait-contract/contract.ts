// quota-wait spec R29: every event quota-wait can emit, built by its REAL constructors (the pi-quota-wait input), goes
// through token-meter's real code path (its test fake stands in for pi) and comes out as one meter line: the event with
// `type` written as `phase`, `kind: "quota-wait"`, the session's parent and the provider's billing.
//
// usage: node --experimental-strip-types contract.ts <workdir>
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CHANNEL, endEvent, skipEvent, startEvent, type CancelReason, type QuotaWaitEvent, type SkipReason, type Source } from "../../quota-wait/core/events.ts";
import { install } from "../../packages/token-meter/core/shell.ts";
import { parsePlans } from "../../packages/token-meter/core/plans.ts";
import { defaults } from "../../packages/token-meter/core/settings.ts";
import { fakeCtx, fakePi } from "../../packages/token-meter/test/fake-pi.ts";

const work = resolve(process.argv[2] ?? "pi-quota-wait-contract.out");
const agentDir = join(work, "agent");
mkdirSync(agentDir, { recursive: true });

const T0 = Date.parse("2026-11-03T12:40:01.000Z");
const MIN = 60_000;
const who = { sessionId: "s-child", provider: "anthropic", model: "claude-opus-5-5" };
const wait = { ...who, waitId: "qw-1", window: "5h" as const, resetAt: T0 + 80 * MIN };
const SOURCES: Source[] = ["failure-headers", "episode", "last-known", "usage-probe", "restart-record"];
const REASONS: CancelReason[] = ["abort", "model-switch", "shutdown", "command", "superseded"];
const SKIPS: SkipReason[] = ["beyond-max-wait", "no-reset", "loop"];

const events: QuotaWaitEvent[] = [
  ...SOURCES.map((source, i) => startEvent({ ...wait, ...(i % 2 ? { scope: "opus" } : {}), wakeAt: wait.resetAt + 17_000, source, role: i ? "follower" : "lead", mode: i % 2 ? "restart" : "hold" }, T0 + i)),
  endEvent({ ...wait, waitedMs: 80 * MIN, rearms: 1, role: "lead", mode: "hold", outcome: "resumed" }, T0 + 80 * MIN),
  ...REASONS.map((reason, i) => endEvent({ ...wait, scope: "opus", waitedMs: i * MIN, rearms: 0, role: "follower", mode: "restart", outcome: "cancelled", reason }, T0 + i * MIN)),
  ...SKIPS.map((reason, i) => skipEvent({ ...who, reason, window: "7d", scope: "opus", resetAt: T0 + 3 * 86_400_000 }, T0 + i)),
  ...SKIPS.map((reason, i) => skipEvent({ ...who, reason }, T0 + 10 + i)),
];

const pi = fakePi();
install(pi.pi, { agentDir, now: () => new Date(T0), settings: { ...defaults(), plans: parsePlans({ anthropic: { billing: "subscription" } }) } });
pi.fire("session_start", {}, fakeCtx(who.sessionId, { file: "/sessions/subagents/s-main/s-child.jsonl" }));
for (const e of events) pi.pi.events.emit(CHANNEL, e);

const dir = join(agentDir, "meter");
const lines = existsSync(dir) ? readdirSync(dir).sort().flatMap((f) => readFileSync(join(dir, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))) : [];
assert.equal(lines.length, events.length, `pi-economics: one meter line per quota-wait event (${lines.length} of ${events.length})`);
events.forEach((e, i) => {
  const { type, ...rest } = e;
  assert.deepEqual(lines[i], { ...rest, parentSessionId: "s-main", kind: "quota-wait", phase: type, billing: "subscription" },
    `pi-economics: the meter line of quota-wait event ${i} (${type}) is the event with phase, kind, joins and billing`);
});
console.log(`quota-wait contract ok: ${events.length} events, ${lines.length} lines`);

// The lines satisfy the log contract (token-meter core/contract.ts): pi-analyse --check exits 0.
const bin = resolve(import.meta.dirname, "../../packages/token-meter/bin/pi-analyse.ts");
const check = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", bin, "--agent-dir", agentDir, "--check"], { encoding: "utf8" });
assert.equal(check.status, 0, `pi-economics: pi-analyse --check accepts the quota-wait lines:\n${check.stdout}${check.stderr}`);
console.log("quota-wait lines pass pi-analyse --check");
