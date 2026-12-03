// PA1-13 to PA1-19 (E0 v2, factor E0b): units of triggered task chains, their outcomes, the estimators, SRM, availability.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apportionMain, e0v2Units } from "../core/analyse/e0v2.ts";
import { type RevertRow } from "../core/analyse/reverts.ts";
import { snapshots, treeOf } from "../core/analyse/router-sessions.ts";
import { iso, MIN, T0, turn } from "./world.ts";

const at = (m: number): string => iso(T0 + m * MIN);
const session = (sid: string, share = 0.5, m = 0) =>
  ({ v: 2, ts: at(m), event: "session", taskId: sid, profile: "cloud-first", routerVersion: "0.5.0", cloudOnlyShare: share });
/** A triggered spawn of the main `sid` (child session `c-<taskId>`), its level `arm` (none: not triggered, no arms). */
const spawn = (m: number, taskId: string, arm: string | undefined, o: Record<string, unknown> = {}, sid = "m1") => ({
  v: 2, ts: at(m), event: "spawn", taskId, kind: "implement", importance: "normal", ability: "write", sessionId: `c-${taskId}`, parentSessionId: sid,
  planned: "qwen-local", localUp: true, triggered: arm !== undefined, estTokens: 1000, ...(arm === undefined ? {} : { arms: [`E0b=${arm}`] }), ...o });
const unitsOf = (outcomes: any[], meter: any[] = [], reverts: RevertRow[] = []) =>
  e0v2Units({ meter, outcomes, snaps: snapshots(outcomes), tree: treeOf(meter, outcomes), plans: {}, rates: {}, reverts });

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

test("mainCost: the main's requests from the first triggered spawn to the last verdict, split equally over the units open at each (P5)", () => {
  const outcomes = [
    session("m1"),
    spawn(-10, "a", undefined), spawn(0, "a2", "cloud-only", { attemptOf: "a" }), verdict(20, "a2", "accepted"),
    spawn(10, "b", "as-used"), verdict(30, "b", "accepted"),
  ];
  const meter = [req("m1", -5, 16), req("m1", 5, 1), req("m1", 15, 2), req("m1", 25, 4), req("m1", 35, 8)];
  const r = unitsOf(outcomes, meter);
  assert.deepEqual(r.units.map((u) => [u.u, u.mainCost]), [["m1:a", 1 + 1], ["m1:b", 1 + 4]], "the pre-treatment request (16) and the one after every verdict (8) are no unit's");
  assert.ok(r.units.reduce((s, u) => s + u.mainCost, 0) <= 16 + 1 + 2 + 4 + 8);
  const split = apportionMain([{ ts: at(1), cost: 1 }, { ts: at(2), cost: 3 }], (ts) => (ts === at(1) ? ["x", "y", "z"] : []));
  assert.deepEqual([...split].map(([u, c]) => [u, Math.round(c * 1e9) / 1e9]), [["x", 0.333333333], ["y", 0.333333333], ["z", 0.333333333]]);
  assert.ok(Math.abs([...split.values()].reduce((s, c) => s + c, 0) - 1) < 1e-12, "the weights of a request sum to 1");
});
