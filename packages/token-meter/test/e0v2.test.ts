// PA1-13 to PA1-19 (E0 v2, factor E0b): units of triggered task chains, their outcomes, the estimators, SRM, availability.
import { test } from "node:test";
import assert from "node:assert/strict";
import { e0v2Units } from "../core/analyse/e0v2.ts";
import { snapshots, treeOf } from "../core/analyse/router-sessions.ts";
import { iso, MIN, T0 } from "./world.ts";

const at = (m: number): string => iso(T0 + m * MIN);
const session = (sid: string, share = 0.5, m = 0) =>
  ({ v: 2, ts: at(m), event: "session", taskId: sid, profile: "cloud-first", routerVersion: "0.5.0", cloudOnlyShare: share });
/** A triggered spawn of the main `sid` (child session `c-<taskId>`), its level `arm` (none: not triggered, no arms). */
const spawn = (m: number, taskId: string, arm: string | undefined, o: Record<string, unknown> = {}, sid = "m1") => ({
  v: 2, ts: at(m), event: "spawn", taskId, kind: "implement", importance: "normal", ability: "write", sessionId: `c-${taskId}`, parentSessionId: sid,
  planned: "qwen-local", localUp: true, triggered: arm !== undefined, estTokens: 1000, ...(arm === undefined ? {} : { arms: [`E0b=${arm}`] }), ...o });
const unitsOf = (outcomes: any[], meter: any[] = []) =>
  e0v2Units({ meter, outcomes, snaps: snapshots(outcomes), tree: treeOf(meter, outcomes), plans: {}, rates: {}, reverts: [] });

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
