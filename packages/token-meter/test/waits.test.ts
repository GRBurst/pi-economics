// The Budget's "Quota waits" (quota-wait spec R31): quota-wait's lines per provider, window, scope and final reset.
import { test } from "node:test";
import assert from "node:assert/strict";
import { waitsOf } from "../core/analyse/waits.ts";
import { analyse, renderBudget } from "../core/analyse.ts";
import { MIN, T0, iso, world } from "./world.ts";

const A = iso(T0 + 300 * MIN), B = iso(T0 + 400 * MIN);
const line = (phase: string, sessionId: string, at: number, extra: Record<string, unknown> = {}) =>
  ({ v: 1, ts: iso(T0 + at * MIN), sessionId, kind: "quota-wait", phase, provider: "anthropic", model: "claude-opus", billing: "subscription", ...extra });
const start = (sid: string, at: number, resetAt = A, extra: Record<string, unknown> = {}) =>
  line("start", sid, at, { waitId: `w-${sid}`, window: "5h", resetAt, wakeAt: resetAt, source: "failure-headers", role: "lead", mode: "hold", ...extra });
const end = (sid: string, at: number, waitedMs: number, resetAt = A, extra: Record<string, unknown> = {}) =>
  line("end", sid, at, { waitId: `w-${sid}`, window: "5h", resetAt, waitedMs, rearms: 0, role: "lead", mode: "hold", outcome: "resumed", ...extra });

test("waits union: [0,10] and [5,20] min in one row give 20 min wall, 25 min session time, 2 resumed (R31.a)", () => {
  const rows = waitsOf([start("s1", 0), start("s2", 5), end("s1", 10, 10 * MIN), end("s2", 20, 15 * MIN)]);
  assert.deepEqual(rows, [{ provider: "anthropic", window: "5h", resetAt: A, wallMs: 20 * MIN, sessionMs: 25 * MIN, resumed: 2, cancelled: 0, interrupted: 0, skips: {} }],
    "pi-economics: two overlapping waits of one reset are one row with the union as wall time");
});

test("final reset row: a re-armed wait is in its end's reset row; a start without end is interrupted, counted, not timed (R31.c)", () => {
  const rows = waitsOf([
    start("s1", 0, A), end("s1", 30, 30 * MIN, B, { rearms: 1, outcome: "cancelled", reason: "abort" }),
    start("s2", 10, A),
    line("skip", "s3", 40, { reason: "no-reset" }), line("skip", "s3", 41, { reason: "no-reset" }),
    line("skip", "s4", 42, { reason: "beyond-max-wait", window: "7d", scope: "opus", resetAt: B }),
  ]);
  assert.deepEqual(rows, [
    { provider: "anthropic", window: "5h", resetAt: A, wallMs: 0, sessionMs: 0, resumed: 0, cancelled: 0, interrupted: 1, skips: {} },
    { provider: "anthropic", window: "5h", resetAt: B, wallMs: 30 * MIN, sessionMs: 30 * MIN, resumed: 0, cancelled: 1, interrupted: 0, skips: {} },
    { provider: "anthropic", window: "7d", scope: "opus", resetAt: B, wallMs: 0, sessionMs: 0, resumed: 0, cancelled: 0, interrupted: 0, skips: { "beyond-max-wait": 1 } },
    { provider: "anthropic", window: "?", wallMs: 0, sessionMs: 0, resumed: 0, cancelled: 0, interrupted: 0, skips: { "no-reset": 2 } },
  ], "pi-economics: rows by final reset, interrupted waits untimed, skips by reason, window-less skips under ?");
});

test("an end whose start lies before the period is timed by its waitedMs", () => {
  const [row] = waitsOf([end("s1", 30, 12 * MIN)])!;
  assert.deepEqual([row!.wallMs, row!.sessionMs, row!.resumed], [12 * MIN, 12 * MIN, 1], "pi-economics: an end alone spans [ts − waitedMs, ts]");
});

test("waits not observable: no quota-wait line gives undefined, rendered as not observable, never 0 (R31.b)", () => {
  const w = world();
  assert.equal(waitsOf(w.meter), undefined, "pi-economics: no quota-wait line, no waits");
  const a = analyse(w);
  assert.equal(a.budget.waits, undefined, "pi-economics: the Budget has no waits without quota-wait lines");
  assert.ok(renderBudget(a.budget).split("\n").includes("Quota waits: not observable"), "pi-economics: the Budget says quota waits are not observable");
});

test("the Budget reads the unfiltered meter of the period: its waits, rendered as a table", () => {
  const w = world();
  const a = analyse({ ...w, meter: [...w.meter, start("s1", 0), end("s1", 10, 10 * MIN)] });
  assert.deepEqual(a.budget.waits, waitsOf([start("s1", 0), end("s1", 10, 10 * MIN)]), "pi-economics: analyse puts the period's waits into the Budget");
  const text = renderBudget(a.budget).split("\n");
  assert.ok(text.includes("### Quota waits"), "pi-economics: the Budget has a Quota waits section");
  assert.ok(text.includes(`| anthropic | 5h | ${A} | 10.0 min | 10.0 min | 1 | 0 | 0 | – |`), `pi-economics: the waits row: ${text.join("\n")}`);
});
