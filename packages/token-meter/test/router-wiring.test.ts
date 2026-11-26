// PA1-10 wiring: `analyse(logs).routerArms` assembles the router sections from the logs: snapshots and the parent-link tree from the whole
// log, costs and tasks from the period (a session begun before `since` is a unit), E1 from the whole meter plus the period.
import { test } from "node:test";
import assert from "node:assert/strict";
import { analyse, type Logs } from "../core/analyse.ts";
import { type Plans } from "../core/plans.ts";
import { iso, MIN, T0, turn } from "./world.ts";
import { plainViolations } from "./plain.ts";

const plans: Plans = { loc: { billing: "local", windows: [], rate: { amount: 1, currency: "USD", per: "hour" } } };
const at = (m: number) => iso(T0 + m * MIN);
const session = (id: string, m: number, arms: string[], extra: Record<string, unknown> = {}) =>
  ({ v: 2, ts: at(m), event: "session", taskId: id, profile: "cloud-first", mainModel: "m", startSet: false, routerVersion: "0.3.0", arms, ...extra });
const spawn = (taskId: string, sessionId: string, parent: string, m: number, extra: Record<string, unknown> = {}) =>
  ({ v: 2, ts: at(m), event: "spawn", taskId, cardHash: "h", kind: "implement", workerTier: "qwen", workerEffort: "high", base: "qwen", importance: "normal", reasons: [], sessionId, parentSessionId: parent, ...extra });
const verdict = (taskId: string, m: number) => ({ v: 1, ts: at(m), event: "verdict", taskId, verdict: "accepted", note: "" });
const local = (id: string, m: number, o: Record<string, unknown> = {}) => turn(id, T0 + m * MIN, { provider: "loc", model: "q", costUsd: 0, input: 4000, durationMs: MIN, ...o });

/** Two E0 sessions per arm (one begun on 2026-10-01, before the period), a local-first E2 session with a forced child, a session whose lines disagree on arms. */
function logs(): Logs {
  const early = iso(Date.parse("2026-10-01T10:00:00Z"));
  const outcomes = [
    { ...session("co1", 0, ["E0=cloud-only"], { localMembers: "off" }), ts: early }, session("co2", 1, ["E0=cloud-only"], { localMembers: "off" }),
    session("au1", 2, ["E0=as-used"], { localMembers: "on" }), session("au2", 3, ["E0=as-used"], { localMembers: "on" }),
    session("lf", 4, ["E2=small"], { profile: "local-first" }),
    session("dis", 5, ["E0=as-used"], { localMembers: "on" }), session("dis", 6, ["E0=cloud-only"], { localMembers: "off" }),
    spawn("t1", "k1", "lf", 10), verdict("t1", 20), spawn("tf", "kf", "lf", 11, { forced: true }),
  ];
  const meter = [
    turn("co1", T0, { costUsd: 4 }), turn("co2", T0 + MIN, { costUsd: 6 }), turn("au1", T0 + 2 * MIN, { costUsd: 2 }), turn("au2", T0 + 3 * MIN, { costUsd: 3 }),
    turn("lf", T0 + 4 * MIN, { costUsd: 1 }), turn("k1", T0 + 10 * MIN, { costUsd: 0.5, parentSessionId: "lf" }), turn("kf", T0 + 11 * MIN, { costUsd: 7, parentSessionId: "lf" }),
    turn("dis", T0 + 5 * MIN, { costUsd: 9 }),
    local("lf", 30), local("au1", 40, { input: 8000 }), { ...local("au2", -60 * 24 * 3), input: 100 }, // a local request three days before the period
  ];
  return { meter, outcomes, assignments: [{ ts: at(4), sessionId: "lf", arm: "+--", design: "v4", mode: "explore", flags: {} }], guards: [], plans, e1SplitAt: "2026-10-05T10:35:00Z" };
}
const period = { since: "2026-10-05" };

test("routerArms: the four sections and what was left out come from the logs of the period", () => {
  const r = analyse(logs(), period).routerArms;
  const [st] = r.e0.strata;
  assert.deepEqual(st.rows.map((x) => [x.arm, x.sessions]), [["cloud-only", 2], ["as-used", 2]], "dis is left out, co1 (begun before `since`) is a unit");
  assert.equal(st.rows[0].perSession.mean, 5, "co1's cost is the period's: its one request is on 10-05 (4) and co2's is 6");
  assert.deepEqual(r.factors.tables.map((t) => [t.factor, t.stratum]), [["E2", "local-first"]]);
  assert.deepEqual(r.leftOut, { armsDisagree: 1, forced: 1, forcedCost: 7, malformedArms: 0 });
  assert.deepEqual(r.overlap.map((o) => [o.arm, o.design, o.designArm]), [["E2=small", "v4", "+--"]]);
});

test("routerArms: E1 reads the whole meter (the predecessor of a period's first request may be before it) and the e1SplitAt of the logs", () => {
  const { e1 } = analyse(logs(), period).routerArms;
  assert.equal(e1.splitAt, "2026-10-05T10:35:00Z");
  assert.deepEqual(e1.cells.map((c) => [c.period, c.followsOther, c.requests]), [["before", true, 1], ["after", true, 1]], "lf (+30 min, before the split) follows au2 whose request is three days before the period; au1 (+40 min) follows lf");
});

test("routerArms: a session begun before `since` is a unit only with a request or session line in the period; snapshots stay from the whole log", () => {
  const all = logs();
  all.meter = all.meter.filter((l) => l.sessionId !== "co1");
  const rows = analyse(all, period).routerArms.e0.strata[0].rows;
  assert.equal(rows[0].sessions, 1, "co1's session line is before the period and it has no request in it");
});

test("routerArms: no log is empty sections, not an error", () => {
  const r = analyse({ meter: [], outcomes: [], assignments: [], guards: [] }).routerArms;
  assert.deepEqual([r.e0.strata, r.factors.tables, r.factors.notAnalysed, r.e1.cells, r.overlap], [[], [], [], [], []]);
  assert.deepEqual(r.leftOut, { armsDisagree: 0, forced: 0, forcedCost: 0, malformedArms: 0 });
});

test("routerArms (P-g): the section is plain data: objects, arrays, strings, numbers, booleans, undefined", () => {
  const r = analyse(logs(), period).routerArms;
  assert.ok(r, "the section exists");
  assert.deepEqual(plainViolations(r), []);
  assert.deepEqual(plainViolations({ a: new Map(), b: [() => 1], c: NaN, d: undefined }), ["$.a: Map", "$.b[0]: function"], "the walker sees what it must");
});
