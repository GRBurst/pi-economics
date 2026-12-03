// PA1-2 (cost, session units), PA1-3 (tasks): the units the router sections aggregate.
import { test } from "node:test";
import assert from "node:assert/strict";
import { costOf, sessionUnits, taskUnits } from "../core/analyse/router-units.ts";
import { snapshots, treeOf } from "../core/analyse/router-sessions.ts";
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
  const oneOfTwo = costOf([cloud(1), local(H), local(H, "free")], plans, rates);
  assert.deepEqual([oneOfTwo.cost, oneOfTwo.localConverted], [1, false], "one provider unconverted: cost = usd, not usd + the other's local $");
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

test("task: the outcome lines are read a bounded number of times, not once per task (M7)", () => {
  const out = Array.from({ length: 200 }, (_, i) => [spawn(`t${i}`, `c${i}`), verdict(`t${i}`, "accepted"), check(`t${i}`, 0), spot(`t${i}`, "approve")]).flat();
  let reads = 0;
  const counted = new Proxy(out, { get: (t, k, r) => { if (typeof k === "string" && /^\d+$/.test(k)) reads++; return Reflect.get(t, k, r); } });
  const us = taskUnits([], counted, treeOf([], out), plans, rates);
  assert.equal(us.length, 200);
  assert.ok(us.every((u) => u.accepted && u.routerChecked));
  assert.ok(reads < 20 * out.length, `${reads} reads of ${out.length} lines`);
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

test("task: a routed task nested in another is its own unit: its lines count to it only, never twice (M8)", () => {
  const meter = [work("c1", 1), { ...work("c2", 2), parentSessionId: "c1" }, { ...work("g2", 4), parentSessionId: "c2" }, { ...work("g1", 8), parentSessionId: "c1" }];
  const out = [spawn("outer", "c1"), spawn("inner", "c2", { parentSessionId: "c1" }), verdict("outer", "accepted"), verdict("inner", "accepted")];
  const u = byId(units(meter, out));
  assert.equal(u.outer.cost, 1 + 8, "its own lines and its non-task grandchild's");
  assert.equal(u.inner.cost, 2 + 4);
  assert.equal(u.inner.session, "m", "both belong to the main session");
});

test("task: arms are the spawn's own (child-unit factors); a spawn without arms lists none", () => {
  const u = byId(units([], [spawn("a", "ca", { arms: ["E13=16k", "bad"] }), spawn("b", "cb")]));
  assert.deepEqual(u.a.arms, { E13: "16k" });
  assert.deepEqual(u.b.arms, {});
});

// ---- session units (PA1-2 a, b, d, e)
const sessLine = (id: string, m: number, extra: Record<string, unknown> = {}) => ({ v: 2, event: "session", ts: at(m), taskId: id, profile: "cloud-first", routerVersion: "0.3.0", arms: ["E0=as-used"], localMembers: "on", ...extra });
const inPeriod = (xs: any[], from: number) => xs.filter((x) => Date.parse(x.ts) >= T0 + from * MIN);
const session = (meter: any[], outcomes: any[], from = 0) => {
  const snaps = snapshots(outcomes), tree = treeOf(meter, outcomes);
  return sessionUnits({ meter: inPeriod(meter, from), outcomes: inPeriod(outcomes, from), snaps, tree, plans, rates });
};
const line = (id: string, usd: number, m = 2, extra: Record<string, unknown> = {}) => turn(id, T0 + m * MIN, { costUsd: usd, ...extra });

test("session tree: a grandchild's cost counts to the main session; a forced spawn's subtree is out of cost and reported apart", () => {
  const out = [sessLine("m", 0), spawn("a", "c1"), verdict("a", "accepted"), spawn("fo", "c2", { forced: true }), spawn("fo2", "c3", { forced: true, ticket: "merge" })];
  const meter = [line("m", 1), line("c1", 2, 2, { parentSessionId: "m" }), line("g", 4, 2, { parentSessionId: "c1" }), line("c2", 8, 2, { parentSessionId: "m" }), line("g2", 16, 2, { parentSessionId: "c2" }), line("c3", 32, 2, { parentSessionId: "m" })];
  const [u] = session(meter, out);
  assert.equal(u.snap.id, "m");
  assert.equal(u.cost, 1 + 2 + 4);
  assert.equal(u.forcedCost, 8 + 16 + 32);
  assert.equal(u.forced, 2);
  assert.deepEqual(u.tasks.map((t) => t.taskId), ["a"]);
  assert.equal(u.tasks[0].cost, 6);
});

test("session tree (property): Σ cost + forced cost = cost of the period's lines whose root is a session unit", () => {
  const out = [sessLine("m", 0), sessLine("n", 0, { arms: ["E0=cloud-only"], localMembers: "off" }), sessLine("x", 0, { arms: ["E0=cloud-only"] }), sessLine("x", 1, { arms: ["E0=as-used"] }),
    spawn("a", "c1"), spawn("fo", "c2", { forced: true }), { ...spawn("b", "c4"), parentSessionId: "n" }];
  const meter = [line("m", 1.5), line("c1", 2.25, 2, { parentSessionId: "m" }), line("c2", 8, 2, { parentSessionId: "m" }), line("n", 3), line("c4", 5, 2, { parentSessionId: "n" }), line("x", 99), line("stray", 77)];
  const us = session(meter, out);
  assert.deepEqual(us.map((u) => u.snap.id), ["m", "n"], "x is X_arms, stray has no snapshot");
  const total = us.reduce((s, u) => s + u.cost + u.forcedCost, 0);
  assert.equal(total, 1.5 + 2.25 + 8 + 3 + 5);
});

test("session tree: a session is a unit iff it has a request in the period or a session line in it; the snapshot may precede the period", () => {
  const out = [sessLine("old", -100), sessLine("started", 10), sessLine("quiet", -100), sessLine("resumed", -100), sessLine("resumed", 20)];
  const meter = [line("old", 1, 5), line("started", 2, 12)];
  assert.deepEqual(session(meter, out, 4).map((u) => u.snap.id), ["old", "resumed", "started"]);
  assert.equal(session(meter, out, 4).find((u) => u.snap.id === "old")!.snap.ts, at(-100), "the snapshot is the first line over all outcomes");
});

test("session tree: a request in a forced subtree alone does not make a session active (tree(s) leaves forced subtrees out)", () => {
  const out = [sessLine("m", -100), spawn("fo", "c2", { forced: true, ts: at(-90) })];
  assert.deepEqual(session([line("c2", 8, 5, { parentSessionId: "m" })], out, 4), []);
  assert.deepEqual(session([line("c2", 8, 5, { parentSessionId: "m" }), line("m", 1, 6)], out, 4).map((u) => [u.snap.id, u.cost, u.forcedCost]), [["m", 1, 8]]);
});

test("session tree: untimed local requests and inexact cost propagate to the session unit", () => {
  const meter = [line("m", 1), turn("m", T0 + 2 * MIN, { provider: "loc", model: "q", costUsd: 0 })];
  const [u] = session(meter, [sessLine("m", 0)]);
  assert.deepEqual([u.exact, u.untimedLocal], [false, 1]);
});

test("PE-3 spot of (router 0.5.0): an ungated child's spot-check joins its task by `of`; an inert or shadow spot-check (of = a branch, a review id) joins none", () => {
  const sampled = (of: string, outcome: string, sample: string) => spot(of, outcome, 4, { sample, binding: false, reviewer: "opus", member: "opus", model: "anthropic/claude-opus-5-5", sessionId: "m" });
  const out = [spawn("a", "ca"), verdict("a", "accepted"), sampled("a", "approve", "ungated"), spawn("b", "cb"), verdict("b", "accepted"), sampled("b", "revise", "ungated"),
    spawn("c", "cc"), verdict("c", "accepted"), sampled("lm/c", "revise", "inert"), sampled("rv-9", "revise", "shadow")];
  const u = byId(units([], out));
  assert.deepEqual([u.a.accepted, u.a.routerChecked], [true, true], "an approving spot-check is a router check");
  assert.deepEqual([u.b.accepted, u.b.routerChecked], [false, true], "an advisory revise fails the task (pa-plan N3)");
  assert.deepEqual([u.c.accepted, u.c.routerChecked], [true, false], "spot-checks of a merge or a gate review are no task's");
});
