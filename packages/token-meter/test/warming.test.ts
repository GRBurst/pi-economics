// Cache's "Warming by state" (CW R13): per state and ping, how often the session came back before the next ping.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_DELAY_MS, warmingByState, type WarmingRow } from "../core/analyse/warming.ts";
import { mulberry32 } from "../core/stats.ts";
import { MIN, T0, iso, turn } from "./world.ts";

const SEC = 1000;
/** A decision line of session `sid` at `at` ms after T0 (fields of LOGS.md "Warming decision lines"). */
const decision = (sid: string, at: number, ping: number, extra: Record<string, unknown> = {}) => ({
  v: 1, ts: iso(T0 + at), sessionId: sid, kind: "warming-decision", provider: "anthropic", model: "claude-opus", role: "main", state: "running-parent",
  phase: "streaming", retention: "5m", piTier: "short", delayMs: DEFAULT_DELAY_MS, ping, tokens: 1000, idleMs: at, running: 1, policy: "orchestrator-aware",
  piAction: "warm", action: "warm", reason: "running-children", ...extra,
});
/** A turn of `sid` sent at `at` ms after T0: its line is written when it ends, `durationMs` later. */
const sent = (sid: string, at: number, durationMs = 0, extra: Record<string, unknown> = {}) =>
  turn(sid, T0 + at + durationMs, { v: 3, durationMs, ...extra });
const rowOf = (rows: WarmingRow[], ping: number | "6+") => rows.find((r) => r.ping === ping)!;

test("not observable: no warming-decision line in the period ⇒ undefined (R13)", () => {
  assert.equal(warmingByState([]), undefined);
  assert.equal(warmingByState([sent("s", 0), { v: 1, ts: iso(T0), sessionId: "s", kind: "quota-wait", phase: "skip" }]), undefined);
});

test("hazard per ping: decisions at 0, 4.5 and 9 min and a turn sent at 10 min ⇒ ping 3 returned, pings 1 and 2 not (R13)", () => {
  const meter = [decision("s", 0, 1), decision("s", 270 * SEC, 2), decision("s", 540 * SEC, 3), sent("s", 10 * MIN)];
  const rows = warmingByState(meter)!.rows;
  assert.deepEqual(rows.map((r) => [r.ping, r.decisions, r.returned, r.hazard]), [[1, 1, 0, 0], [2, 1, 0, 0], [3, 1, 1, 1]],
    "pi-economics: a decision's window ends at the next ping of its episode");
  assert.deepEqual(rowOf(rows, 1), { role: "main", state: "running-parent", phase: "streaming", retention: "5m", ping: 1,
    decisions: 1, warm: 1, stop: 0, defer: 0, returned: 0, hazard: 0 });
});

test("send time: a turn's send is its line's ts minus durationMs; the line written after the window but sent inside it counts (R13)", () => {
  const rows = warmingByState([decision("s", 0, 1), sent("s", 4 * MIN, 3 * MIN)])!.rows;
  assert.equal(rowOf(rows, 1).returned, 1, "pi-economics: sent at 4 min (written at 7 min) is inside (0, 4.5 min]");
});

test("episode end: a stop with no next decision ends after pi's delay: a turn at 3 min returned, at 6 min not; delayMs 54 min widens it (R13)", () => {
  const stop = (sid: string, extra: Record<string, unknown> = {}) => decision(sid, 0, 1, { action: "stop", reason: "retention-1h-idle", phase: "idle", retention: "1h", ...extra });
  const rows = (meter: unknown[]) => warmingByState(meter)!.rows;
  assert.equal(rowOf(rows([stop("a"), sent("a", 3 * MIN)]), 1).returned, 1, "pi-economics: 3 min ≤ 270 s");
  assert.equal(rowOf(rows([stop("a"), sent("a", 6 * MIN)]), 1).returned, 0, "pi-economics: 6 min > 270 s");
  assert.equal(rowOf(rows([stop("a", { delayMs: 3_240_000 }), sent("a", 30 * MIN)]), 1).returned, 1, "pi-economics: delayMs 54 min ⇒ 30 min inside");
  const { delayMs: _d, ...noDelay } = stop("a");
  assert.equal(rowOf(rows([noDelay, sent("a", 4 * MIN)]), 1).returned, 1, "pi-economics: without delayMs, 270 s");
  assert.equal(rowOf(rows([noDelay, sent("a", 5 * MIN)]), 1).returned, 0, "pi-economics: without delayMs, 270 s");
  assert.deepEqual(rowOf(rows([stop("a")]), 1), { role: "main", state: "running-parent", phase: "idle", retention: "1h", ping: 1,
    decisions: 1, warm: 0, stop: 1, defer: 0, returned: 0, hazard: 0 });
});

test("episode end: the next decision ends the window only when it is the next ping; a new episode (ping 1 again) does not (R13)", () => {
  // ping 2 at 0; an aborted turn at 30 s ends the episode (message_end resets the ping); ping 1 at 1 min; a turn sent at 3 min:
  // the first decision's window is (0, 270 s], not (0, 1 min]
  const rows = warmingByState([decision("s", 0, 2), sent("s", 30 * SEC, 0, { aborted: true }), decision("s", 1 * MIN, 1), sent("s", 3 * MIN)])!.rows;
  assert.deepEqual(rows.map((r) => [r.ping, r.decisions, r.returned]), [[1, 1, 1], [2, 1, 1]], "pi-economics: the window of ping 2 runs to 270 s");
});

test("aborted turns and other sessions' turns are no return; ping 7 is bucket 6+; actions counted (R13)", () => {
  const meter = [decision("s", 0, 7, { action: "defer", reason: "none" }), sent("s", 1 * MIN, 0, { aborted: true }), sent("t", 2 * MIN),
    decision("s", 10 * MIN, 1, { action: "stop" }), decision("s", 20 * MIN, 1)];
  const rows = warmingByState(meter)!.rows;
  assert.deepEqual(rows.map((r) => [r.ping, r.decisions, r.warm, r.stop, r.defer, r.returned]), [[1, 2, 1, 1, 0, 0], ["6+", 1, 0, 0, 1, 0]]);
});

test("rows: keyed by role, state, phase and retention, sorted, 6+ last (R13)", () => {
  const meter = [decision("a", 0, 6), decision("b", 0, 2, { role: "child", state: "awaiting" }), decision("c", 0, 1, { phase: "idle" }),
    decision("d", 0, 1, { retention: "1h" }), decision("e", 0, 1)];
  assert.deepEqual(warmingByState(meter)!.rows.map((r) => [r.role, r.state, r.phase, r.retention, r.ping]), [
    ["child", "awaiting", "streaming", "5m", 2], ["main", "running-parent", "idle", "5m", 1],
    ["main", "running-parent", "streaming", "1h", 1], ["main", "running-parent", "streaming", "5m", 1], ["main", "running-parent", "streaming", "5m", "6+"]]);
});

test("P7 (rows): Σ decisions = decision lines; 0 ≤ returned ≤ decisions; the same rows for any order of the lines", () => {
  for (let seed = 1; seed <= 30; seed++) {
    const rng = mulberry32(seed), pick = <T>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;
    const meter: any[] = [];
    for (const sid of ["a", "b", "c"]) {
      let at = 0, ping = 0;
      for (let i = 0; i < 12; i++) {
        at += Math.floor(rng() * 6 * MIN);
        if (rng() < 0.3) { meter.push(sent(sid, at, Math.floor(rng() * MIN), rng() < 0.2 ? { aborted: true } : {})); ping = 0; }
        else meter.push(decision(sid, at, ++ping, { action: pick(["warm", "stop", "defer"]), phase: pick(["idle", "streaming"]), retention: pick(["5m", "1h"]) }));
      }
    }
    const n = meter.filter((l) => l.kind === "warming-decision").length;
    const rows = warmingByState(meter)?.rows ?? [];
    assert.equal(rows.reduce((s, r) => s + r.decisions, 0), n, `pi-economics: seed ${seed}: every decision line counts once`);
    assert.ok(rows.every((r) => r.returned >= 0 && r.returned <= r.decisions && r.warm + r.stop + r.defer === r.decisions), `pi-economics: seed ${seed}: bounds`);
    const shuffled = [...meter].sort(() => rng() - 0.5);
    assert.deepEqual(warmingByState(shuffled), warmingByState(meter), `pi-economics: seed ${seed}: line order does not matter`);
  }
});
