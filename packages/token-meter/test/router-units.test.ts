// PA1-2 (cost, session units), PA1-3 (tasks): the units the router sections aggregate.
import { test } from "node:test";
import assert from "node:assert/strict";
import { costOf, taskUnits } from "../core/analyse/router-units.ts";
import { treeOf } from "../core/analyse/router-sessions.ts";
import { type Plans } from "../core/plans.ts";
import { iso, MIN, T0, turn } from "./world.ts";

const H = 3_600_000;
const plans: Plans = { loc: { billing: "local", windows: [], rate: { amount: 2, currency: "EUR", per: "hour" } }, free: { billing: "local", windows: [] } };
const rates = { "EUR/USD": 1.5 };
const cloud = (usd: number) => turn("s", T0, { costUsd: usd });
const local = (ms: number | undefined, provider = "loc") => turn("s", T0, { provider, model: "q", costUsd: 0, ...(ms === undefined ? {} : { durationMs: ms }) });

test("cost: usd is the api part, local hours convert with currency.rates; exact", () => {
  const c = costOf([cloud(1), cloud(0.5), local(H), local(H / 2)], plans, rates);
  assert.equal(c.usd, 1.5);
  assert.equal(c.localH, 1.5);
  assert.equal(c.cost, 1.5 + 1.5 * 2 * 1.5);
  assert.deepEqual([c.localConverted, c.untimedLocal, c.exact], [true, 0, true]);
});

test("cost: a local provider without a rate, or a currency without a rate to USD, is not converted: cost = usd, inexact", () => {
  const noRate = costOf([cloud(1), local(H, "free")], plans, rates);
  assert.deepEqual([noRate.cost, noRate.localConverted, noRate.exact], [1, false, false]);
  const noFx = costOf([cloud(1), local(H)], plans, {});
  assert.deepEqual([noFx.cost, noFx.localConverted, noFx.exact], [1, false, false]);
});

test("cost: a local request without durationMs is counted untimed, adds 0 h and makes the cost inexact", () => {
  const c = costOf([local(undefined), local(H)], plans, rates);
  assert.equal(c.untimedLocal, 1);
  assert.equal(c.localH, 1);
  assert.equal(c.localConverted, true);
  assert.equal(c.exact, false);
});

test("cost: errors, aborted and warming lines are no requests", () => {
  const c = costOf([cloud(1), { ...cloud(5), status: "error" }, { ...cloud(7), kind: "warming" }, { ...local(H), status: "error" }], plans, rates);
  assert.equal(c.usd, 1);
  assert.equal(c.localH, 0);
});

test("cost: no lines is exact and 0", () => {
  const c = costOf([], plans, rates);
  assert.deepEqual([c.cost, c.exact], [0, true]);
});

// ---- tasks (PA1-3)
const at = (m: number) => iso(T0 + m * MIN);
const spawn = (id: string, child: string, extra: Record<string, unknown> = {}) => ({ v: 2, event: "spawn", ts: at(1), taskId: id, sessionId: child, parentSessionId: "m", kind: "implement", workerTier: "qwen", ...extra });
const verdict = (id: string, v: string, m = 5) => ({ v: 2, event: "verdict", ts: at(m), taskId: id, verdict: v });
const check = (id: string, exit: number, m = 3) => ({ v: 2, event: "check", ts: at(m), taskId: id, exit });
const spot = (of: string, outcome: string, m = 4, extra: Record<string, unknown> = {}) => ({ v: 2, event: "review", ts: at(m), taskId: `rv-${of}-${outcome}`, role: "spot", of, outcome, ...extra });
const work = (child: string, usd = 1) => turn(child, T0 + 2 * MIN, { costUsd: usd, parentSessionId: undefined });
const units = (meter: any[], outcomes: any[]) => taskUnits(meter, outcomes, treeOf(meter, outcomes), plans, rates);
const byId = (us: ReturnType<typeof units>) => Object.fromEntries(us.map((u) => [u.taskId, u]));

test("task: accepted needs the parent's verdict and no failed router check; a passing check makes it router-checked", () => {
  const out = [spawn("a", "ca"), verdict("a", "accepted"), spawn("b", "cb"), verdict("b", "accepted"), check("b", 1), spawn("c", "cc"), verdict("c", "accepted"), check("c", 0),
    spawn("d", "cd"), verdict("d", "partial"), spawn("e", "ce"), verdict("e", "rejected"), spawn("f", "cf")];
  const u = byId(units([], out));
  assert.deepEqual([u.a.judged, u.a.accepted, u.a.routerChecked], [true, true, false]);
  assert.deepEqual([u.b.judged, u.b.accepted, u.b.routerChecked], [true, false, true]);
  assert.deepEqual([u.c.judged, u.c.accepted, u.c.routerChecked], [true, true, true]);
  assert.deepEqual([u.d.judged, u.d.accepted], [true, false]);
  assert.deepEqual([u.e.judged, u.e.accepted], [true, false]);
  assert.deepEqual([u.f.judged, u.f.accepted], [false, false]);
  for (const t of Object.values(u)) assert.ok(!t.accepted || t.judged, "P-c: corroborated implies the parent accepted");
});

test("task: the last check counts; a check from before the spawn does not", () => {
  const out = [spawn("a", "ca"), verdict("a", "accepted"), check("a", 1, 2), check("a", 0, 3), spawn("b", "cb"), verdict("b", "accepted"), check("b", 1, 0)];
  const u = byId(units([], out));
  assert.equal(u.a.accepted, true);
  assert.deepEqual([u.b.accepted, u.b.routerChecked], [true, false]);
});

test("task: a spot review asking for a revision fails an accepted task, a timeout says nothing (forward fixture: role spot, of)", () => {
  const out = [spawn("a", "ca"), verdict("a", "accepted"), spot("a", "revise"), spawn("b", "cb"), verdict("b", "accepted"), spot("b", "timeout"), spawn("c", "cc"), verdict("c", "accepted"), spot("c", "approve"),
    spawn("d", "cd"), verdict("d", "accepted"), spot("d", "revise", 0)];
  const u = byId(units([], out));
  assert.deepEqual([u.a.accepted, u.a.routerChecked], [false, true]);
  assert.deepEqual([u.b.accepted, u.b.routerChecked], [true, true]);
  assert.deepEqual([u.c.accepted, u.c.routerChecked], [true, true]);
  assert.deepEqual([u.d.accepted, u.d.routerChecked], [true, false]);
});

test("task: review spawns, unresolved cards, forced spawns and ticket spawns (overseer, fixer) are no tasks", () => {
  const out = [spawn("ok", "c1"), spawn("rv", "c2", { reviewOf: "ok" }), spawn("un", "c3", { unresolved: true }), spawn("fo", "c4", { forced: true }),
    spawn("ov", "c5", { ticket: "merge", kind: "overseer" }), spawn("fx", "c6", { ticket: "merge", kind: "implement" }), spawn("fl", "c7", { forced: false })];
  assert.deepEqual(units([], out).map((u) => u.taskId).sort(), ["fl", "ok"]);
});

test("task: session is the root of the parent; cost is the child's subtree (grandchildren included), local hours converted", () => {
  const meter = [work("c1", 2), { ...work("g1", 3), parentSessionId: "c1" }, { ...work("c2", 4), parentSessionId: "m" }, { ...work("m", 100) }, { ...work("c1", 0), provider: "loc", model: "q", durationMs: H }];
  const out = [spawn("a", "c1", { parentSessionId: "p" }), { ...spawn("p", "p", { parentSessionId: "m" }), unresolved: true }];
  const [t] = units(meter, out);
  assert.equal(t.session, "m");
  assert.equal(t.cost, 2 + 3 + 2 * 1.5);
  assert.equal(t.exact, true);
});

test("task: arms are the spawn's own (child-unit factors); a spawn without arms lists none", () => {
  const u = byId(units([], [spawn("a", "ca", { arms: ["E13=16k", "bad"] }), spawn("b", "cb")]));
  assert.deepEqual(u.a.arms, { E13: "16k" });
  assert.deepEqual(u.b.arms, {});
});
