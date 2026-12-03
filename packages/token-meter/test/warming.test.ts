// Cache's "Warming by state" (CW R13): per state and ping, how often the session came back before the next ping.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_DELAY_MS, warmingByState, type WarmingRow } from "../core/analyse/warming.ts";
import { analyse, renderAnalysis, renderWarming } from "../core/analyse.ts";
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

// CW review M4: the window is (t_d, end(d)]: open at the decision, closed at its end.
test("window ends: a send exactly at the decision is no return; exactly at pi's delay or at the next ping's decision it is (R13)", () => {
  const returned = (meter: unknown[], ping = 1) => rowOf(warmingByState(meter)!.rows, ping).returned;
  assert.equal(returned([decision("s", 0, 1), sent("s", 0)]), 0, "pi-economics: sent at t_d is not after the decision");
  assert.equal(returned([decision("s", 0, 1), sent("s", 270 * SEC)]), 1, "pi-economics: sent at t_d + delayMs (270 s) is inside");
  assert.equal(returned([decision("s", 0, 1), sent("s", 270 * SEC + 1)]), 0, "pi-economics: 1 ms after t_d + delayMs is outside");
  const episode = [decision("s", 0, 1), decision("s", 4.5 * MIN, 2), sent("s", 4.5 * MIN)];
  assert.equal(returned(episode, 1), 1, "pi-economics: sent at the next ping's decision closes ping 1's window");
  assert.equal(returned(episode, 2), 0, "pi-economics: ... and is not after ping 2's decision");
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

// CW R13b: for each retention-1h-idle stop, the gap from the session's last turn sent before it to its next, in bands.
const idleStop = (sid: string, at: number, extra: Record<string, unknown> = {}) =>
  decision(sid, at, 1, { phase: "idle", retention: "1h", action: "stop", reason: "retention-1h-idle", ...extra });
const bandOf = (meter: unknown[]) => warmingByState(meter)!.resumes.map((r) => [r.band, r.stops]);

test("resume bands after 1h idle stops: last turn at 0, stop at 4.5 min, next turn at 60 / 75 / 90 / 95 min, none, no earlier turn (R13b)", () => {
  const at = (next?: number, last: number | null = 0) => [
    ...(last === null ? [] : [sent("s", last)]), idleStop("s", 270 * SEC), ...(next === undefined ? [] : [sent("s", next * MIN)])];
  assert.deepEqual(bandOf(at(60)), [["≤60", 1]], "pi-economics: 60 min ⇒ ≤60");
  assert.deepEqual(bandOf(at(75)), [["60–90", 1]], "pi-economics: 75 min ⇒ 60–90");
  assert.deepEqual(bandOf(at(90)), [["60–90", 1]], "pi-economics: 90 min ⇒ 60–90");
  assert.deepEqual(bandOf(at(95)), [[">90", 1]], "pi-economics: 95 min ⇒ >90");
  assert.deepEqual(bandOf(at(undefined)), [["none", 1]], "pi-economics: no later turn ⇒ none");
  assert.deepEqual(bandOf(at(75, null)), [["?", 1]], "pi-economics: no earlier turn in the period ⇒ ?");
});

test("resume bands: only retention-1h-idle stops count; aborted turns and other sessions' turns are no send; rows by role, state, band order (R13b)", () => {
  assert.deepEqual(warmingByState([sent("s", 0), decision("s", 270 * SEC, 1), sent("s", 70 * MIN)])!.resumes, [], "pi-economics: a running-children warm is no stop");
  assert.deepEqual(bandOf([sent("s", 0), idleStop("s", 270 * SEC), sent("s", 30 * MIN, 0, { aborted: true }), sent("t", 40 * MIN), sent("s", 70 * MIN)]),
    [["60–90", 1]], "pi-economics: the aborted turn at 30 min and t's turn are no resume of s");
  const sendAt = sent("s", 0, 2 * MIN); // written at 2 min, sent at 0
  assert.deepEqual(bandOf([sendAt, idleStop("s", 270 * SEC), sent("s", 61 * MIN)]), [["60–90", 1]], "pi-economics: gaps run between sends");
  const meter = [sent("a", 0), idleStop("a", 1 * MIN), sent("a", 10 * MIN), idleStop("a", 15 * MIN), sent("b", 0), idleStop("b", 1 * MIN, { role: "child", state: "awaiting" }),
    idleStop("c", 1 * MIN), sent("c", 100 * MIN)];
  assert.deepEqual(warmingByState(meter)!.resumes, [
    { role: "child", state: "awaiting", band: "none", stops: 1 },
    { role: "main", state: "running-parent", band: "≤60", stops: 1 },
    { role: "main", state: "running-parent", band: "none", stops: 1 },
    { role: "main", state: "running-parent", band: "?", stops: 1 }]);
});

test("P7 (resumes): Σ stops = retention-1h-idle stop lines; the same rows for any order of the lines", () => {
  for (let seed = 1; seed <= 30; seed++) {
    const rng = mulberry32(seed);
    const meter: any[] = [];
    for (const sid of ["a", "b", "c"]) {
      let at = 0;
      for (let i = 0; i < 10; i++) {
        at += Math.floor(rng() * 40 * MIN);
        meter.push(rng() < 0.4 ? sent(sid, at, Math.floor(rng() * MIN), rng() < 0.2 ? { aborted: true } : {})
          : rng() < 0.6 ? idleStop(sid, at, { role: rng() < 0.5 ? "main" : "child" }) : decision(sid, at, 1, { action: "stop", reason: "finished" }));
      }
    }
    const n = meter.filter((l) => l.reason === "retention-1h-idle" && l.action === "stop").length;
    const resumes = warmingByState(meter)?.resumes ?? [];
    assert.equal(resumes.reduce((s, r) => s + r.stops, 0), n, `pi-economics: seed ${seed}: every 1h idle stop counts once`);
    assert.deepEqual(warmingByState([...meter].sort(() => rng() - 0.5)), warmingByState(meter), `pi-economics: seed ${seed}: line order does not matter`);
  }
});

test("render: `### Warming by state` with its table; no 1 h idle stop ⇒ one line; no decision line ⇒ not observable (R13, R13b)", () => {
  assert.equal(renderWarming(undefined), "\nWarming by state: not observable (no warming-decision lines in the period).");
  const text = renderWarming(warmingByState([decision("s", 0, 1), sent("s", 1 * MIN)]));
  assert.ok(text.startsWith("\n### Warming by state\n"), "pi-economics: the subsection's heading at the level of Quota waits and Fold ledger");
  assert.ok(text.endsWith("\n1 h idle stops: none in the period."), `pi-economics: no retention-1h-idle stop: ${text.slice(-80)}`);
  assert.ok(text.split("\n").includes("| main | running-parent | streaming | 5m | 1 | 1 | 1 | 0 | 0 | 1 | 100% |"), `pi-economics: the row: ${text}`);
});

// CW review M3: a `?` stop has an unknown gap; counted, it would dilute the 60–90 share the 12% break-even reads.
test("render: the resume share leaves `?` stops out of its denominator; their row shows –, also when every stop is `?` (R13b)", () => {
  const idle1h = { phase: "idle", retention: "1h", action: "stop", reason: "retention-1h-idle" };
  const rowsOf = (lines: unknown[]) => renderWarming(warmingByState(lines)).split("\n").filter((l) => l.startsWith("| main | running-parent | ") && l.split(" | ").length === 5);
  // a: last turn at 0, stop at 4.5 min, next at 75 min (60–90); b: no later turn (none); c and d: no earlier turn (?)
  const mixed = [sent("a", 0), decision("a", 4.5 * MIN, 1, idle1h), sent("a", 75 * MIN), sent("b", 0), decision("b", 4.5 * MIN, 1, idle1h),
    decision("c", 4.5 * MIN, 1, idle1h), sent("c", 10 * MIN), decision("d", 4.5 * MIN, 1, idle1h), sent("d", 20 * MIN)];
  assert.deepEqual(rowsOf(mixed), ["| main | running-parent | 60–90 | 1 | 50% |", "| main | running-parent | none | 1 | 50% |", "| main | running-parent | ? | 2 | – |"]);
  assert.deepEqual(rowsOf([decision("c", 4.5 * MIN, 1, idle1h), sent("c", 10 * MIN)]), ["| main | running-parent | ? | 1 | – |"]);
});

test("analyse: the analysis carries warming (undefined without decision lines); the report renders it inside ## Cache after the fold ledger", () => {
  const meter = [sent("s", 0), decision("s", 270 * SEC, 1), idleStop("s", 10 * MIN)];
  const logs = { meter, outcomes: [], assignments: [], guards: [] };
  assert.deepEqual(analyse(logs).warming, warmingByState(meter));
  assert.equal(analyse({ ...logs, meter: [sent("s", 0)] }).warming, undefined);
  const text = renderAnalysis(analyse(logs), new Date(T0));
  const [cache, folds, warming, levers] = ["\n## Cache\n", "\n### Fold ledger", "\n### Warming by state\n", "\n## Levers\n"].map((h) => text.indexOf(h));
  assert.ok(cache >= 0 && cache < folds && folds < warming && warming < levers, `pi-economics: order Cache, Fold ledger, Warming by state, Levers: ${[cache, folds, warming, levers]}`);
});
