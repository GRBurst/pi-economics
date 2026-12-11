// PA1-13 to PA1-19 (E0 v2, factor E0b): units of triggered task chains, their outcomes, the estimators, SRM, availability.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { apportionMain, availability, e0bSection, e0v2, e0v2Units, srm, type E0v2Unit, type E0v2Units } from "../core/analyse/e0v2.ts";
import { type RevertRow } from "../core/analyse/reverts.ts";
import { snapshots, treeOf } from "../core/analyse/router-sessions.ts";
import { newcombe } from "../core/stats.ts";
import { iso, MIN, T0, turn } from "./world.ts";

const at = (m: number): string => iso(T0 + m * MIN);
const session = (sid: string, share = 0.5, m = 0) =>
  ({ v: 2, ts: at(m), event: "session", taskId: sid, profile: "cloud-first", routerVersion: "0.5.0", cloudOnlyShare: share });
/** A triggered spawn of the main `sid` (child session `c-<taskId>`), its level `arm` (none: not triggered, no arms). */
const spawn = (m: number, taskId: string, arm: string | undefined, o: Record<string, unknown> = {}, sid = "m1") => ({
  v: 2, ts: at(m), event: "spawn", taskId, kind: "implement", importance: "normal", ability: "write", sessionId: `c-${taskId}`, parentSessionId: sid,
  planned: "qwen-local", localUp: true, triggered: arm !== undefined, estTokens: 1000, ...(arm === undefined ? {} : { arms: [`E0b=${arm}`] }), ...o });
const unitsOf = (outcomes: any[], meter: any[] = [], reverts: RevertRow[] = [], period: { since?: string; until?: string } = {}) =>
  e0v2Units({ meter, outcomes, period, snaps: snapshots(outcomes), tree: treeOf(meter, outcomes), plans: {}, rates: {}, reverts });

test("unit: one per (main session, chain root); the arm and covariates of the chain's first E0b line; earlier attempts pre-treatment; forced none", () => {
  const r = unitsOf([
    session("m1", 0.5),
    spawn(1, "a", undefined, { estTokens: 50 }), // pre-treatment: the chain's first attempt, not triggered
    spawn(2, "a2", "cloud-only", { attemptOf: "a", estTokens: 900, kind: "debug" }), // the first triggered attempt: the unit starts here
    spawn(3, "a3", "cloud-only", { attemptOf: "a2" }), // an escalation of the chain, same unit
    spawn(4, "b", "as-used", { importance: "high" }),
    spawn(5, "f", "as-used", { forced: true }), // a forced spawn never starts a unit
    spawn(6, "n", undefined), // never triggered: no unit
  ]);
  assert.deepEqual(r.units.map((u) => [u.u, u.session, u.arm, u.share, u.preTreatment]), [["m1:a", "m1", "cloud-only", 0.5, 1], ["m1:b", "m1", "as-used", 0.5, 0]]);
  const [a, b] = r.units;
  assert.deepEqual([a.kind, a.estTokens, a.importance, a.ability, a.planned], ["debug", 900, "normal", "write", "qwen-local"], "covariates of the first triggered line");
  assert.equal(b.importance, "high");
  assert.deepEqual([r.forced, r.preTreatment], [1, 1]);
});

test("unit: a nested spawn joins the main session of its spawner; chains of two main sessions are two units", () => {
  const r = unitsOf([
    session("m1"), session("m2", 0.1),
    spawn(1, "a", "as-used"),
    spawn(2, "x", "cloud-only", {}, "c-a"), // spawned by child a: main m1
    spawn(3, "a", "cloud-only", { sessionId: "c-a-m2" }, "m2"), // the same name in another main session
  ]);
  assert.deepEqual(r.units.map((u) => [u.u, u.arm, u.share]), [["m1:a", "as-used", 0.5], ["m1:x", "cloud-only", 0.5], ["m2:a", "cloud-only", 0.1]]);
});

/** A refused spawn of the main `sid` (a `refuse` line names the main in `sessionId`; it has no child). */
const refuse = (m: number, taskId: string, arm: string, o: Record<string, unknown> = {}, sid = "m1") => ({
  v: 2, ts: at(m), event: "refuse", taskId, kind: "implement", importance: "normal", ability: "write", sessionId: sid, reason: "no-member-up",
  planned: "qwen-local", localUp: true, triggered: true, estTokens: 700, arms: [`E0b=${arm}`], ...o });

test("unit refused: a chain whose first triggered spawn was refused is a unit of its arm; its retry joins it", () => {
  const r = unitsOf([
    session("m1"),
    refuse(1, "a", "cloud-only"),
    spawn(2, "a-2", "cloud-only", { attemptOf: "a" }), // the retry under a new name (D109)
    refuse(3, "b", "as-used", { estTokens: 300 }),
    spawn(4, "c", "cloud-only"),
    refuse(5, "z", "cloud-only", { sessionId: "" }), // the main's id unknown: no unit
  ]);
  assert.deepEqual(r.units.map((u) => [u.u, u.arm, u.refused, u.estTokens]), [["m1:a", "cloud-only", true, 700], ["m1:b", "as-used", true, 300], ["m1:c", "cloud-only", false, 1000]]);
  assert.equal(r.units.filter((u) => u.arm === "cloud-only").length, 2, "the refused unit counts in its arm");
  assert.equal(r.refused, 2);
});

test("unit refused without a main: a refuse line with sessionId \"\" takes the main of the chain's next line (attemptOf); with none it is counted, in no unit", () => {
  const r = unitsOf([
    session("m1"),
    refuse(1, "y", "as-used", { sessionId: "" }), spawn(2, "y2", "as-used", { attemptOf: "y" }), // the retry knows the main
    refuse(3, "w", "cloud-only", { sessionId: "" }), refuse(4, "w2", "cloud-only", { sessionId: "", attemptOf: "w" }), spawn(5, "w3", "cloud-only", { attemptOf: "w2" }), // two refusals, then a spawn
    refuse(6, "z", "cloud-only", { sessionId: "" }), // nothing follows: the main stays unknown
    spawn(7, "q", "cloud-only"),
  ]);
  assert.deepEqual(r.units.map((u) => [u.u, u.arm, u.refused]), [["m1:y", "as-used", true], ["m1:w", "cloud-only", true], ["m1:q", "cloud-only", false]], "pi-economics: the refused chains are units of their arm");
  assert.equal(r.unplaced, 1, "pi-economics: one chain line without a main session, counted");
});

test("unit conflicting: a later line with the other level keeps the unit with the first line's arm, counted", () => {
  const r = unitsOf([
    session("m1"),
    spawn(1, "a", "as-used"),
    spawn(2, "a-2", "cloud-only", { attemptOf: "a" }), // a mixed level (0 expected with the persisted root, D109)
    spawn(3, "b", "cloud-only"),
    spawn(4, "b-2", "cloud-only", { attemptOf: "b" }),
  ]);
  assert.deepEqual(r.units.map((u) => [u.u, u.arm, u.conflicting]), [["m1:a", "as-used", true], ["m1:b", "cloud-only", false]]);
  assert.equal(r.conflicting, 1);
});

const req = (sid: string, m: number, usd: number) => turn(sid, T0 + m * MIN, { costUsd: usd });
const verdict = (m: number, taskId: string, v: string) => ({ v: 2, ts: at(m), event: "verdict", taskId, verdict: v });
const reverted = (branch: string, status: RevertRow["status"]): RevertRow => ({ id: `${branch}@${at(50)}`, branch, repo: "r", repoId: "r", ts: at(50), status });

test("outcomes: cost of every attempt's subtree from the start on (forced re-spawns, review children); verdict, acceptance, escalation, revision, revert", () => {
  const outcomes = [
    session("m1"),
    spawn(1, "a", undefined), spawn(2, "a2", "cloud-only", { attemptOf: "a" }), spawn(3, "a3", "cloud-only", { attemptOf: "a2", forced: true }),
    spawn(4, "ra", undefined, { reviewOf: "a3", kind: "review" }), // a review child of the chain: its cost, never a chain of its own
    { v: 2, ts: at(5), event: "review", taskId: "a2", role: "delta", outcome: "revise" }, verdict(6, "a3", "accepted"),
    spawn(10, "b", "as-used"), verdict(11, "b", "rejected"),
    spawn(20, "d", "as-used"), { v: 2, ts: at(21), event: "check", taskId: "d", exit: 1 }, verdict(22, "d", "accepted"),
    refuse(30, "e", "cloud-only"),
    spawn(40, "g", "as-used"), verdict(41, "g", "accepted"),
  ];
  const meter = [req("c-a", 1, 16), req("c-a2", 2, 2), req("c-a3", 3, 3), req("x-a3", 3, 4), req("c-ra", 4, 1), req("c-b", 10, 5), req("c-g", 40, 7)];
  meter[3].parentSessionId = "c-a3"; // a session nested in the forced attempt counts to the unit
  const r = unitsOf(outcomes, meter, [reverted("b", "reverted"), reverted("g", "clean"), reverted("d", "pending")]);
  const by = Object.fromEntries(r.units.map((u) => [u.u.slice(3), u]));
  assert.deepEqual(Object.keys(by), ["a", "b", "d", "e", "g"]);
  assert.deepEqual([by.a.cost, by.a.exact, by.a.verdict, by.a.judged, by.a.accepted, by.a.escalated, by.a.revised], [2 + 3 + 4 + 1, true, "accepted", true, true, true, true],
    "the pre-treatment attempt's 16 left out; the forced re-spawn and the review child counted (ITT)");
  assert.deepEqual([by.b.cost, by.b.verdict, by.b.judged, by.b.accepted, by.b.escalated, by.b.revised, by.b.reverted7d], [5, "rejected", true, false, false, false, "yes"]);
  assert.deepEqual([by.d.verdict, by.d.accepted, by.d.reverted7d], ["accepted", false, "n/a"], "a failed router check: not accepted; a pending revert window: n/a");
  assert.deepEqual([by.e.cost, by.e.verdict, by.e.judged, by.e.accepted, by.e.refused], [0, "refused", false, false, true]);
  assert.deepEqual([by.g.accepted, by.g.reverted7d, by.a.reverted7d], [true, "no", "n/a"]);
});

test("same name in two main sessions: a task's verdict, check and escalation lines are those between its spawn and the next spawn of the name", () => {
  const outcomes = [
    session("m1"), session("m2", 0.5, 1),
    spawn(1, "a", "as-used"), { v: 2, ts: at(3), event: "check", taskId: "a", exit: 1 }, verdict(5, "a", "accepted"), // m1's a: its check failed
    spawn(10, "a", "as-used", { sessionId: "c-a-m2" }, "m2"), { v: 2, ts: at(12), event: "check", taskId: "a", exit: 0 }, { v: 2, ts: at(13), event: "escalate", taskId: "a" }, { v: 2, ts: at(14), event: "review", taskId: "ra", of: "a", outcome: "revise" }, verdict(15, "a", "rejected"),
  ];
  const r = unitsOf(outcomes, [req("m1", 12, 5), req("m1", 4, 2)]);
  const by = Object.fromEntries(r.units.map((u) => [u.u, u]));
  assert.deepEqual([by["m1:a"].verdict, by["m1:a"].accepted, by["m1:a"].escalated, by["m1:a"].revised], ["accepted", false, false, false], "pi-economics: m1's a: its own verdict, its failed check, nothing of m2's");
  assert.deepEqual([by["m2:a"].verdict, by["m2:a"].accepted, by["m2:a"].escalated, by["m2:a"].revised], ["rejected", false, true, true], "pi-economics: m2's a: its verdict, its escalation and revision");
  assert.equal(by["m1:a"].mainCost, 2, "pi-economics: m1's a is open from 1 to 5: m2's later verdict does not stretch it to the request at 12");
});

test("mainCost: the main's requests from the first triggered spawn to the last verdict, split equally over the session's tasks open at each, a unit taking its share (P5)", () => {
  const outcomes = [
    session("m1"),
    spawn(-10, "a", undefined), spawn(0, "a2", "cloud-only", { attemptOf: "a" }), verdict(20, "a2", "accepted"),
    spawn(10, "b", "as-used"), verdict(30, "b", "accepted"),
  ];
  const meter = [req("m1", -5, 16), req("m1", 5, 1), req("m1", 15, 2), req("m1", 25, 4), req("m1", 35, 8)];
  const r = unitsOf(outcomes, meter);
  assert.deepEqual(r.units.map((u) => [u.u, u.mainCost]), [["m1:a", 1 + 1], ["m1:b", 1 + 4]], "the pre-treatment request (16) and the one after every verdict (8) are no unit's");
  assert.ok(r.units.reduce((s, u) => s + u.mainCost, 0) <= 16 + 1 + 2 + 4 + 8);
  const split = apportionMain([{ ts: at(1), cost: 1 }, { ts: at(2), cost: 3 }], (ts) => (ts === at(1) ? { units: ["x", "y", "z"], tasks: 3 } : { units: [], tasks: 2 }));
  assert.deepEqual([...split].map(([u, c]) => [u, Math.round(c * 1e9) / 1e9]), [["x", 0.333333333], ["y", 0.333333333], ["z", 0.333333333]]);
  assert.ok(Math.abs([...split.values()].reduce((s, c) => s + c, 0) - 1) < 1e-12, "the weights of a request sum to 1");
  const rest = apportionMain([{ ts: at(1), cost: 1 }], () => ({ units: ["x"], tasks: 4 }));
  assert.deepEqual([...rest], [["x", 0.25]], "pi-economics: a request is split over the session's open tasks; the other tasks' shares are no unit's");
});

test("mainCost: the divisor is the session's tasks open at the request, units or not (untriggered, forced); a task open is a chain from its first line to its last verdict", () => {
  const outcomes = [
    session("m1"),
    spawn(0, "a", "cloud-only"), verdict(20, "a", "accepted"),
    spawn(5, "n", undefined), verdict(15, "n", "accepted"), // an untriggered task: no unit, it uses the main's turns too
    spawn(8, "f", "as-used", { forced: true }), verdict(12, "f", "accepted"), // a forced one
  ];
  const r = unitsOf(outcomes, [req("m1", 2, 6), req("m1", 10, 6), req("m1", 18, 6)]);
  assert.deepEqual(r.units.map((u) => [u.u, u.mainCost]), [["m1:a", 6 + 6 / 3 + 6]], "pi-economics: alone at 2 and 18, one of three tasks (a, n, f) at 10");
});

/** An E0b unit of `session` with the given arm and cost (accepted, as-used's covariates by default). */
const unit = (i: number, arm: E0v2Unit["arm"], cost: number, o: Partial<E0v2Unit> = {}): E0v2Unit => ({
  u: `s${i}:t${i}`, session: `s${i}`, arm, share: 0.5, kind: "implement", estTokens: 1000 + 37 * (i % 7), importance: "normal", ability: "write", planned: "qwen-local",
  preTreatment: 0, refused: false, conflicting: false, cost, exact: true, untimedLocal: 0, verdict: "accepted", judged: true, accepted: true, escalated: false, revised: false,
  mainCost: 0, reverted7d: "n/a", member: "", preferred: "", draft: false, reviewed: false, ...o });
/** `n` units of `arm` of kind `kind` at cost `cost`, numbered from `from`. */
const many = (from: number, n: number, arm: E0v2Unit["arm"], kind: string, cost: number, o: Partial<E0v2Unit> = {}) =>
  Array.from({ length: n }, (_, k) => unit(from + k, arm, cost, { kind, ...o }));
const O = { B: 200, seed: "t" };

test("estimate: Lin-adjusted on kind and ln(1+estTokens) removes a kind confounder the unadjusted ratio keeps; rare kinds pooled into other", () => {
  // as-used costs 3× cloud-only within each kind, but runs mostly the expensive kind
  const us = [...many(0, 16, "as-used", "big", 30), ...many(100, 5, "as-used", "small", 3), ...many(200, 5, "cloud-only", "big", 10), ...many(300, 16, "cloud-only", "small", 1),
    ...many(400, 4, "as-used", "rare", 15), ...many(500, 6, "cloud-only", "rare", 5)];
  const r = e0v2(us, O);
  assert.ok(Math.abs(r.perUnit.adjusted.est - 3) < 1e-9, `adjusted ${r.perUnit.adjusted.est}`);
  assert.ok(r.perUnit.unadjusted.est > 5, `unadjusted ${r.perUnit.unadjusted.est}`);
  assert.deepEqual(r.perUnit.model, ["kind (other, small)", "ln(1+estTokens)"], "big is the reference; rare (4 as-used units) pooled into other");
  assert.ok(Math.abs(r.geometric.est - 3) < 1e-9, `pi-economics: the geometric ratio is Lin-adjusted too (ln cost, the same model): ${r.geometric.est}`);
  assert.ok(r.geometric.est !== unadjustedGeometric(us), "pi-economics: the unadjusted geometric ratio differs");
});

/** The unadjusted ratio of geometric means (positive costs). */
const unadjustedGeometric = (us: E0v2Unit[]): number => {
  const g = (arm: string) => { const xs = us.filter((u) => u.arm === arm && u.cost > 0).map((u) => Math.log(u.cost)); return Math.exp(xs.reduce((s, x) => s + x, 0) / xs.length); };
  return g("as-used") / g("cloud-only");
};

test("estimate: bootstrap draws without units in an arm are dropped and counted per interval", () => {
  // two sessions, each with one arm: half of the session-clustered draws miss an arm; the unit-level draws too, less often
  const us = [...Array.from({ length: 3 }, (_, i) => unit(i, "as-used", 2, { session: "a" })), ...Array.from({ length: 3 }, (_, i) => unit(10 + i, "cloud-only", 1, { session: "b" }))];
  const r = e0v2(us, { B: 400, seed: "d" });
  for (const x of [r.perUnit.adjusted, r.perUnit.unadjusted, r.perAccepted, r.geometric]) {
    assert.ok(x.dropped > 100 && x.dropped < 300, `pi-economics: about half of 400 session draws dropped: ${x.dropped}`);
    assert.ok(x.droppedUnit! > 0 && x.droppedUnit! < x.dropped, `pi-economics: the unit-level draws drop fewer: ${x.droppedUnit}`);
  }
  assert.ok(r.binary.accepted.dropped > 100, `pi-economics: the risk differences' cluster draws too: ${r.binary.accepted.dropped}`);
  const ok = e0v2(Array.from({ length: 40 }, (_, i) => unit(i, i % 2 ? "as-used" : "cloud-only", 1 + (i % 3), { session: `s${i % 20}` })), { B: 200, seed: "d" });
  assert.deepEqual([ok.perUnit.adjusted.dropped, ok.binary.accepted.dropped], [0, 0], "pi-economics: both arms in every session: nothing dropped");
});

test("estimate: a covariate absent from an arm cannot be adjusted for: the Lin ratios fall back to the unadjusted ones, with a warning", () => {
  // kind b has 6 as-used units and none cloud-only: pooled into `other`, a column that is all 0 in the cloud-only arm
  const us = [...many(0, 10, "as-used", "a", 2), ...many(100, 6, "as-used", "b", 8), ...many(200, 16, "cloud-only", "a", 1)];
  const r = e0v2(us, O);
  assert.deepEqual(r.perUnit.model, ["kind (other)", "ln(1+estTokens)"]);
  assert.equal(r.perUnit.adjusted.est, r.perUnit.unadjusted.est, "pi-economics: no partial adjustment: the unadjusted ratio");
  assert.equal(r.perUnit.adjusted.est, 4.25);
  assert.equal(r.geometric.est, unadjustedGeometric(us), "pi-economics: the geometric ratio falls back too");
  assert.ok(r.warnings.some((w) => w.startsWith("rank-deficient design (a covariate is absent from an arm): the Lin-adjusted $/unit and geometric ratios are the unadjusted ones")), `pi-economics: ${r.warnings.join(" | ")}`);
  const ok = e0v2([...us, ...many(300, 6, "cloud-only", "b", 3)], O);
  assert.ok(!ok.warnings.some((w) => w.includes("rank-deficient")), "pi-economics: both arms hold kind b: adjusted, no warning");
});

test("estimate: the geometric ratio leaves out units that cost 0 (ln 0) and says how many per arm; the other ratios keep them", () => {
  const us = [...many(0, 20, "as-used", "implement", 1, { estTokens: 1000 }), ...many(100, 10, "cloud-only", "implement", 1, { estTokens: 1000 }),
    ...many(200, 10, "cloud-only", "implement", 0, { estTokens: 1000, refused: true, accepted: false, judged: false, verdict: "refused" })]; // a refused chain without a retry costs $0
  const r = e0v2(us, O);
  assert.deepEqual([r.zeroCost, r.perUnit.unadjusted.est, r.geometric.est], [{ asUsed: 0, cloudOnly: 10 }, 2, 1], "pi-economics: 10 cloud-only units at $0: counted; the mean ratio keeps them (×2), the geometric one does not (×1)");
  assert.deepEqual(e0v2(many(0, 8, "as-used", "implement", 1).concat(many(100, 8, "cloud-only", "implement", 1)), O).zeroCost, { asUsed: 0, cloudOnly: 0 }, "pi-economics: none at $0: none counted");
});

test("estimate: importance and planned join the model only at ≥ 100 units per arm", () => {
  const us = (n: number) => [...many(0, n, "as-used", "a", 3, { importance: "high", planned: "b-local" }), ...many(1000, n, "cloud-only", "a", 1, { importance: "high", planned: "b-local" }),
    ...many(2000, 3, "as-used", "b", 3, { planned: "b-local" }), ...many(2100, 2, "as-used", "b", 3), ...many(3000, 3, "cloud-only", "b", 1, { planned: "b-local" }), ...many(3100, 2, "cloud-only", "b", 1)]; // planned varies within kind b in both arms (a function of kind in an arm is left out of the model)
  assert.deepEqual(e0v2(us(94), O).perUnit.model, ["kind (b)", "ln(1+estTokens)"]);
  assert.deepEqual(e0v2(us(95), O).perUnit.model, ["kind (b)", "ln(1+estTokens)", "importance (normal)", "planned (other)"]);
});

test("estimate: per accepted unit is a ratio of sums (Σ cost ÷ #accepted per arm), not the mean over accepted units; geometric beside it", () => {
  const flat = { estTokens: 1000 }; // a constant covariate: the adjustment of the geometric ratio changes nothing
  const us = [unit(0, "as-used", 2, flat), unit(1, "as-used", 2, flat), unit(2, "as-used", 8, { ...flat, accepted: false, verdict: "rejected" }), unit(3, "as-used", 8, { ...flat, accepted: false, verdict: "rejected" }),
    ...many(10, 4, "cloud-only", "implement", 1, flat)];
  const r = e0v2(us, O);
  assert.deepEqual([r.perAccepted.est, r.perUnit.unadjusted.est, r.geometric.est].map((x) => Math.round(x * 1e9) / 1e9), [10, 5, 4]);
});

const width = (ci: [number, number]) => ci[1] - ci[0];

test("estimate: CIs by a session-clustered bootstrap: a session's ten units widen the CI that ten sessions' would not", () => {
  const base = [...Array.from({ length: 20 }, (_, i) => unit(i, "as-used", 2 + (i % 5))), ...Array.from({ length: 20 }, (_, i) => unit(100 + i, "cloud-only", 1 + (i % 3)))];
  const one = [...base, ...Array.from({ length: 10 }, (_, k) => unit(200 + k, "as-used", 60, { session: "big" }))];
  const ten = [...base, ...Array.from({ length: 10 }, (_, k) => unit(200 + k, "as-used", 60))];
  const [a, b] = [e0v2(one, { B: 2000, seed: "w" }), e0v2(ten, { B: 2000, seed: "w" })];
  assert.deepEqual([a.clusters, b.clusters, a.mBar], [41, 50, 50 / 41]);
  assert.ok(width(a.perUnit.unadjusted.ci) > width(b.perUnit.unadjusted.ci), `${a.perUnit.unadjusted.ci} vs ${b.perUnit.unadjusted.ci}`);
  assert.equal(a.perUnit.unadjusted.ciUnit, undefined, "from 20 sessions on: no unit-level CI");
  const c = e0v2([...many(0, 16, "as-used", "big", 30), ...many(100, 5, "as-used", "small", 3), ...many(200, 5, "cloud-only", "big", 10), ...many(300, 16, "cloud-only", "small", 1)], O);
  assert.ok(c.perUnit.adjusted.ci[0] <= 3 && 3 <= c.perUnit.adjusted.ci[1], `${c.perUnit.adjusted.ci}`);
});

test("estimate: below 20 sessions the unit-level CI and a warning beside the clustered one", () => {
  const us = Array.from({ length: 48 }, (_, i) => unit(i, i % 2 ? "as-used" : "cloud-only", 1 + (i % 4) + (i % 2), { session: `s${i % 12}` }));
  const r = e0v2(us, O);
  assert.equal(r.clusters, 12);
  for (const x of [r.perUnit.adjusted, r.perUnit.unadjusted, r.perAccepted, r.geometric]) assert.ok(x.ciUnit !== undefined && x.ciUnit.every(Number.isFinite), "a unit-level CI");
  assert.ok(r.warnings.some((w) => w.startsWith("12 main sessions (< 20)")), r.warnings.join(" | "));
});

test("estimate: binary risk differences as-used − cloud-only with Newcombe and cluster-bootstrap CIs; descriptive below 200 units per arm", () => {
  const us = [...Array.from({ length: 30 }, (_, i) => unit(i, "as-used", 1, { accepted: i < 24, escalated: i < 3, revised: i < 6, refused: i === 0 })),
    ...Array.from({ length: 30 }, (_, i) => unit(100 + i, "cloud-only", 1, { accepted: i < 27, escalated: i < 6 }))];
  const r = e0v2(us, O);
  assert.equal(Math.round(r.binary.accepted.diff * 1e9) / 1e9, -0.1);
  assert.deepEqual(r.binary.accepted.newcombe, (({ lo, hi }) => [lo, hi])(newcombe(24, 30, 27, 30)));
  assert.ok(r.binary.accepted.cluster[0] < -0.1 && -0.1 < r.binary.accepted.cluster[1]);
  assert.deepEqual([r.binary.escalated.diff, r.binary.revised.diff, r.binary.refused.diff].map((x) => Math.round(x * 1e9) / 1e9), [-0.1, 0.2, 1 / 30].map((x) => Math.round(x * 1e9) / 1e9));
  assert.ok(r.warnings.some((w) => w.startsWith("fewer than 200 units per arm")), r.warnings.join(" | "));
});

/** The router's draw and pick (task-router core/strategy/draw.ts, D61), re-implemented here and pinned by its known answers below. */
const draw = (seed: string, id: string, u: string): number =>
  Number(BigInt("0x" + createHash("sha256").update(`${seed}\0${id}\0${u}`).digest("hex").slice(0, 16)) >> 11n) / 2 ** 53;
const assign = (share: number, u: string): E0v2Unit["arm"] => (draw("task-router", "E0b", u) < 1 - share ? "as-used" : "cloud-only");

test("srm: units drawn with the router's own assign at s are never flagged (P6); per share block, its units' main session line's", () => {
  assert.equal(draw("task-router", "E0", "s-main"), 0.0924791663625033, "pi-economics: the draw re-implemented: the router's known answer");
  assert.equal(draw("", "", ""), 0.5884184134528798, "pi-economics: the draw re-implemented: the router's known answer (empty)");
  const drawn = (share: number, from: number) => Array.from({ length: 200 }, (_, i) => {
    const u = `m${(from + i) % 40}:t${from + i}`;
    return { ...unit(from + i, assign(share, u), 1), u, share };
  });
  const blocks = srm([...drawn(0.1, 0), ...drawn(0.3, 200), { ...unit(999, "cloud-only", 1), share: NaN }]);
  assert.deepEqual(blocks.map((b) => [b.block, b.n]), [[0.1, 200], [0.3, 200]], "pi-economics: one block per share, in share order; a unit without a share in none");
  for (const b of blocks) {
    assert.ok(b.cloudOnly > 0 && b.cloudOnly < b.n, `pi-economics: block ${b.block} drew both arms`);
    assert.ok(!b.flagged && b.p >= 0.001, `pi-economics: block ${b.block}: ${b.cloudOnly} of ${b.n} cloud-only flagged (p ${b.p})`);
  }
  const skew = srm(Array.from({ length: 200 }, (_, i) => ({ ...unit(i, i < 60 ? "cloud-only" : "as-used", 1), share: 0.5 })));
  assert.deepEqual(skew.map((b) => [b.n, b.cloudOnly, b.flagged]), [[200, 60, true]], "pi-economics: an arm-dependent trigger (60 of 200 at 0.5) is flagged");
  assert.ok(skew[0].p < 0.001, "pi-economics: the flag is p < 0.001");
});

test("srm: a unit of a local-first start joins the block of its main session line's share", () => {
  const lf = { ...session("m2", 0.3), profile: "local-first" };
  const us = unitsOf([session("m1", 0.1), lf, spawn(1, "a", "cloud-only"), spawn(2, "b", "as-used", {}, "m2")]).units;
  assert.deepEqual(us.map((u) => [u.session, u.share]), [["m1", 0.1], ["m2", 0.3]], "pi-economics: the unit's share is its main session line's");
  assert.deepEqual(srm(us).map((b) => [b.block, b.n, b.cloudOnly]), [[0.1, 1, 1], [0.3, 1, 0]], "pi-economics: a block per share");
});

test("availability: per week (from Monday, UTC), routed spawn and refuse lines; trigger rate and uptime over the planned-local ones", () => {
  const day = 24 * 60;
  const lines = [
    spawn(1, "a", "as-used"), spawn(2, "b", undefined, { localUp: false, triggered: false }), refuse(3, "c", "cloud-only"),
    spawn(4, "d", undefined, { planned: "cloud-big", localUp: undefined, triggered: false }),
    spawn(6 * day, "e", undefined, { triggered: false }), // Sunday: still the first week
    spawn(7 * day, "f", "cloud-only"),
    { ...spawn(8 * day, "g", undefined), triggered: undefined, localUp: undefined, planned: undefined }, // unrouted: no counterfactual
  ];
  assert.deepEqual(availability(lines), [
    { week: "2026-10-05", routed: 5, plannedLocal: 4, up: 3, triggered: 2 },
    { week: "2026-10-12", routed: 1, plannedLocal: 1, up: 1, triggered: 1 },
  ], "pi-economics: per week: routed, planned local, up, triggered");
});

test("unit: a request of a local provider without a duration counts untimed and makes the unit inexact; a timed one with a rate stays exact", () => {
  const plans = { loc: { billing: "local" as const, windows: [], rate: { amount: 1, currency: "USD", per: "hour" as const } } };
  const outcomes = [session("m1"), spawn(1, "a", "as-used"), spawn(2, "b", "as-used")];
  const local = (sid: string, o: Record<string, unknown>) => turn(sid, T0 + 3 * MIN, { provider: "loc", model: "q", costUsd: 0, ...o });
  const meter = [local("c-a", {}), local("c-a", { durationMs: MIN }), local("c-b", { durationMs: MIN })];
  const r = e0v2Units({ meter, outcomes, snaps: snapshots(outcomes), tree: treeOf(meter, outcomes), plans, rates: {}, reverts: [] });
  assert.deepEqual(r.units.map((u) => [u.u, u.exact, u.untimedLocal]), [["m1:a", false, 1], ["m1:b", true, 0]], "pi-economics: untimed local requests per unit");
});

test("e0bSection: a block with an inexact unit has no $ ratio (as-used holds the local requests, so dropping their cost would favour it); the binary rows stay", () => {
  const mk = (inexact: boolean) => [...many(0, 8, "as-used", "implement", 1).map((u, i) => (inexact && i === 3 ? { ...u, exact: false, untimedLocal: 2 } : u)), ...many(100, 8, "cloud-only", "implement", 2)];
  const by = (inexact: boolean) => e0bSection({ units: mk(inexact), refused: 0, conflicting: 0, forced: 0, preTreatment: 0, unplaced: 0 }, [], O).blocks[0];
  const ok = by(false), bad = by(true);
  assert.deepEqual([ok.dollars, ok.estimates!.perUnit.adjusted.est, ok.estimates!.geometric.est], [{ measurable: true, untimedLocal: 0 }, 0.5, 0.5], "pi-economics: all exact: measurable");
  assert.deepEqual(bad.dollars, { measurable: false, untimedLocal: 2 }, "pi-economics: one inexact unit: not measurable, its untimed requests counted");
  const e = bad.estimates!;
  for (const [k, x] of Object.entries({ adjusted: e.perUnit.adjusted, unadjusted: e.perUnit.unadjusted, perAccepted: e.perAccepted, geometric: e.geometric })) {
    assert.ok([x.est, ...x.ci, ...(x.ciUnit ?? [])].every(Number.isNaN), `pi-economics: the ${k} ratio is blank when $ is not measurable`);
  }
  assert.ok(Number.isFinite(e.binary.accepted.diff) && e.binary.accepted.newcombe.every(Number.isFinite), "pi-economics: the binary rows stay");
  assert.deepEqual(bad.rows.map((r) => [r.arm, Number.isNaN(r.cost), Number.isNaN(r.mainCost)]), [["cloud-only", true, true], ["as-used", true, true]], "pi-economics: both $ columns blank");
});

test("period: a unit is a chain whose first E0b line is in the period, the chain read whole from the log's start (a pre-period start is not re-founded at a re-spawn); lines after `until` are not yet seen", () => {
  const day = 24 * 60;
  const outcomes = [
    session("m1", 0.5, -5 * day),
    spawn(-5 * day, "a", "cloud-only"), spawn(1, "a2", "cloud-only", { attemptOf: "a", triggered: false }), // drawn before the period: a sticky retry in it is no start
    spawn(-5 * day + 1, "b", "as-used"), spawn(2, "b2", "as-used", { attemptOf: "b" }), // the same, as-used
    spawn(3, "c", "cloud-only"), spawn(4 * day, "c2", "cloud-only", { attemptOf: "c" }), // c's re-spawn is after the period
    spawn(5, "d", "as-used"), spawn(6, "d2", "as-used", { attemptOf: "d" }),
  ];
  const all = unitsOf(outcomes);
  assert.deepEqual(all.units.map((u) => [u.u, u.arm, u.escalated]), [["m1:a", "cloud-only", true], ["m1:b", "as-used", true], ["m1:c", "cloud-only", true], ["m1:d", "as-used", true]], "pi-economics: no period: every chain");
  const r = unitsOf(outcomes, [], [], { since: "2026-10-05", until: "2026-10-05" });
  assert.deepEqual(r.units.map((u) => [u.u, u.arm, u.escalated, u.preTreatment]), [["m1:c", "cloud-only", false, 0], ["m1:d", "as-used", true, 0]],
    "pi-economics: the pre-period chains are no unit of the period, whichever arm; a re-spawn after `until` is no escalation");
});

test("estimate: the covariate design is linear in the units (a bootstrap of a few hundred units must not be quadratic)", () => {
  const reads = (n: number): number => {
    let r = 0;
    const us = Array.from({ length: n }, (_, i) => {
      const u = unit(i, i % 2 ? "as-used" : "cloud-only", 1 + (i % 5), { kind: `k${i % 4}` });
      return Object.defineProperty({ ...u }, "kind", { get: () => (r++, `k${i % 4}`) }) as E0v2Unit;
    });
    e0v2(us, { B: 3, seed: "t" });
    return r;
  };
  const [small, large] = [reads(220), reads(880)]; // ≥ 100 units per arm: the full model (importance, planned) is built
  assert.ok(large < 6 * small, `pi-economics: reading kind ${small} times for 220 units, ${large} for 880: quadratic (4× the units, ${(large / small).toFixed(1)}× the reads)`);
});

// ---- qf (router 0.9.0, PE4): the tier "qwen" lumps fast and deep; the unit keeps the member the chain's first spawn started on
test("unit: member, preferred and draft are those of the chain's first spawn line (workerMember, preferred, draft); none without them", () => {
  const r = unitsOf([
    session("m1"),
    spawn(1, "a", "as-used", { workerMember: "qwen-fast", preferred: "qwen-fast", draft: true }),
    spawn(2, "a2", "as-used", { attemptOf: "a", workerMember: "haiku", draft: undefined }), // the escalation: the first attempt names the unit
    spawn(3, "b", "as-used", { workerMember: "haiku", preferred: "qwen-fast" }), // the preference lost
    spawn(4, "c", "cloud-only"),
  ]);
  const by = Object.fromEntries(r.units.map((u) => [u.u.slice(3), u]));
  assert.deepEqual([by.a.member, by.a.preferred, by.a.draft], ["qwen-fast", "qwen-fast", true]);
  assert.deepEqual([by.b.member, by.b.preferred, by.b.draft], ["haiku", "qwen-fast", false]);
  assert.deepEqual([by.c.member, by.c.preferred, by.c.draft], ["", "", false]);
});

const withMembers = (): E0v2Units => {
  const us = [
    ...many(0, 6, "as-used", "implement", 1, { planned: "qwen-fast", member: "qwen-fast", preferred: "qwen-fast", draft: true, reviewed: true, revised: true }), // drafts on the preferred member, all reviewed and revised
    ...many(10, 4, "as-used", "implement", 2, { planned: "qwen-fast", member: "qwen-fast", preferred: "qwen-fast", draft: false, escalated: true, reviewed: true }),
    ...many(20, 5, "as-used", "implement", 3, { planned: "qwen-local", member: "qwen-local" }), // deep, no preference
    ...many(30, 3, "as-used", "implement", 4, { planned: "qwen-local", member: "haiku", preferred: "qwen-local", draft: true }), // deep-planned, fell to haiku (contention), unreviewed
    ...many(40, 7, "cloud-only", "implement", 5, { planned: "qwen-fast", member: "haiku" }),
  ];
  return { units: us, refused: 0, conflicting: 0, forced: 0, preTreatment: 0, unplaced: 0 };
};

test("e0bSection: the as-used arm by started member (cloud-only is not split: its member is the cloud table's), contention and the 2×2 draft × started on the preferred member", () => {
  const s = e0bSection(withMembers(), [], O);
  assert.deepEqual(s.members.rows.map((r) => [r.member, r.units, r.revised, r.escalated]), [["haiku", 3, 0, 0], ["qwen-fast", 10, 6, 4], ["qwen-local", 5, 0, 0]], "sorted by member");
  assert.equal(s.members.contention, 3, "planned qwen-local, started on haiku");
  assert.deepEqual(s.drafts.map((c) => [c.draft, c.onPreferred, c.units, c.reviewed, c.revised, c.escalated]),
    [[true, true, 6, 6, 6, 0], [true, false, 3, 0, 0, 0], [false, true, 4, 4, 0, 4], [false, false, 0, 0, 0, 0]], "units whose kind prefers a member; the lost preference's draft is in [draft, not on it]");
});

test("e0bSection: no member on any as-used unit (logs before 0.9.0): no member rows and no draft rows", () => {
  const s = e0bSection({ units: many(0, 6, "as-used", "implement", 1), refused: 0, conflicting: 0, forced: 0, preTreatment: 0, unplaced: 0 }, [], O);
  assert.deepEqual([s.members.rows, s.members.contention, s.drafts.reduce((n, c) => n + c.units, 0), s.drafts.length], [[], 0, 0, 4]);
});

// qf (router 0.9.0, PE5): from the deploy `planned` may name the preferred member (qwen-fast) for the kinds that prefer one. `planned` is
// pre-treatment (computed alike in both arms), so it stays a covariate; but when it is a function of `kind` its dummies lie in the span of
// kind's and the Lin fit would be rank-deficient: the whole adjustment would fall back to the plain means.
test("estimate: planned determined by kind (a preference by kind) is left out of the model; the adjustment does not fall back", () => {
  const kinds = ["mechanical", "implement", "debug"];
  const fixture = (plannedOf: (kind: string, i: number) => string) => Array.from({ length: 360 }, (_, i) => {
    const kind = kinds[i % 3], arm = i % 2 ? "as-used" : "cloud-only";
    return unit(i, arm, (arm === "as-used" ? 2 : 1) + (i % 5) * 0.1 - (kind === "mechanical" ? 0.4 : 0), { kind, planned: plannedOf(kind, i) });
  });
  const byKind = e0v2(fixture((k) => (k === "mechanical" ? "qwen-fast" : "qwen-local")), O);
  assert.ok(!byKind.perUnit.model.some((m) => m.startsWith("planned")), `pi-economics: planned is a function of kind but in the model: ${byKind.perUnit.model}`);
  assert.deepEqual(byKind.warnings.filter((w) => w.startsWith("rank-deficient")), [], "pi-economics: the adjustment fell back");
  const varied = e0v2(fixture((k, i) => (k === "mechanical" && i % 5 ? "qwen-fast" : "qwen-local")), O);
  assert.ok(varied.perUnit.model.some((m) => m.startsWith("planned")), `pi-economics: planned varies within kind but is not in the model: ${varied.perUnit.model}`);
});

// qf review M1: Lin fits each arm on its own rows, so planned must be tested per arm: a few pre-deploy units (planned qwen-local on a preferring kind) in one arm only.
test("estimate: planned determined by kind in one arm only (exceptions in the other) is left out as well: no fallback to the plain means", () => {
  const rows = [...many(0, 120, "as-used", "implement", 2, { planned: "qwen-local" }), ...many(200, 60, "as-used", "mechanical", 1.5, { planned: "qwen-fast" }), ...many(300, 3, "as-used", "mechanical", 1.5, { planned: "qwen-local" }),
    ...many(1000, 120, "cloud-only", "implement", 1, { planned: "qwen-local" }), ...many(1200, 60, "cloud-only", "mechanical", 0.8, { planned: "qwen-fast" })]
    .map((u, i) => ({ ...u, cost: u.cost + 0.01 * (i % 7) }));
  const r = e0v2(rows, O);
  assert.ok(!r.perUnit.model.some((m) => m.startsWith("planned")), `pi-economics: planned is a function of kind in the cloud-only arm but in the model: ${r.perUnit.model}`);
  assert.deepEqual(r.warnings.filter((w) => w.startsWith("rank-deficient")), [], "pi-economics: the adjustment fell back");
});

test("estimate: planned is tested on the pooled kind labels the design uses: a rare kind pooled into other with two planned levels keeps planned in the model", () => {
  const rows = [...many(0, 120, "as-used", "implement", 2, { planned: "qwen-local" }), ...many(200, 60, "as-used", "mechanical", 1.5, { planned: "qwen-fast" }), ...many(300, 3, "as-used", "rare-a", 1, { planned: "qwen-fast" }), ...many(310, 3, "as-used", "rare-b", 1, { planned: "qwen-local" }),
    ...many(1000, 120, "cloud-only", "implement", 1, { planned: "qwen-local" }), ...many(1200, 60, "cloud-only", "mechanical", 0.8, { planned: "qwen-fast" }), ...many(1300, 3, "cloud-only", "rare-a", 1, { planned: "qwen-fast" }), ...many(1310, 3, "cloud-only", "rare-b", 1, { planned: "qwen-local" })]
    .map((u, i) => ({ ...u, cost: u.cost + 0.01 * (i % 7) }));
  assert.ok(e0v2(rows, O).perUnit.model.some((m) => m.startsWith("planned")), "pi-economics: planned varies within the pooled kind other but was left out");
});

test("unit: reviewed = a review line names an attempt of the chain (approve or revise); revised only on revise", () => {
  const r = unitsOf([
    session("m1"),
    spawn(1, "a", "as-used"), { v: 2, ts: at(2), event: "review", taskId: "a", role: "delta", outcome: "approve" },
    spawn(3, "b", "as-used"), { v: 2, ts: at(4), event: "review", taskId: "b", role: "delta", outcome: "revise" },
    spawn(5, "c", "as-used"),
  ]);
  const by = Object.fromEntries(r.units.map((u) => [u.u.slice(3), u]));
  assert.deepEqual([by.a.reviewed, by.a.revised, by.b.reviewed, by.b.revised, by.c.reviewed, by.c.revised], [true, false, true, true, false, false]);
});
