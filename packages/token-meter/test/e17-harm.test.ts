// pa34 PA-4 (E17 harm rule, spec PA4-1…7): units, shadows, the seven days, the looks and the rule, context, reverts.
// Lines are the router's (test/e17-kit.ts); the counts are chosen by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { e17Units, stratumOf } from "../core/analyse/e17-harm.ts";
import { attempt, e17Lines, shadow, sha, type Ctx } from "./e17-kit.ts";
import { MIN, T0 } from "./world.ts";

const ctx = (o: Partial<Ctx> = {}): Ctx => ({ sessionId: "s1", branch: "lm/x.a", commit: sha(1), stratum: "small", arm: "qwen", ...o });

test("units: attempts 1–5 as the router writes a qwen fall-back are one unit, arm qwen although the reviewer that ran is sonnet", () => {
  const c = ctx(), at = (k: number) => T0 + k * MIN;
  const lines = [
    attempt(c, at(0), { member: "qwen-local", reviewer: "qwen", outcome: "error" }),
    attempt(c, at(1), { member: "qwen-local", reviewer: "qwen", outcome: "error", attempt: 2, fallback: "error" }),
    attempt(c, at(2), { member: "sonnet", reviewer: "sonnet", outcome: "error", attempt: 3, fallback: "local-unavailable" }),
    attempt(c, at(3), { member: "sonnet", reviewer: "sonnet", outcome: "error", attempt: 4, fallback: "local-unavailable" }),
    attempt(c, at(4), { member: "sonnet", reviewer: "sonnet", outcome: "approve", attempt: 5, fallback: "local-unavailable" }),
  ];
  const { units, leftOut } = e17Units(lines);
  assert.equal(units.length, 1);
  assert.deepEqual([units[0].arm, units[0].stratum, units[0].ids.length, units[0].localUnavailable, units[0].conflict], ["qwen", "small", 5, true, false]);
  assert.deepEqual(units[0].ids, lines.map((l) => l.taskId));
  assert.equal(leftOut.armConflict, 0);
});

test("units: a cloud-arm unit whose last retry carries fallback transient is one unit, not local-unavailable", () => {
  const c = ctx({ arm: "cloud" });
  const { units } = e17Units([attempt(c, T0, { outcome: "error" }), attempt(c, T0 + MIN, { attempt: 2, fallback: "transient" })]);
  assert.deepEqual(units.map((u) => [u.arm, u.ids.length, u.localUnavailable]), [["cloud", 2, false]]);
});

test("units: the stratum is the gate line's binding, not its tier (a binding-false line of tier small is inert-like)", () => {
  assert.deepEqual([stratumOf({ binding: true, tier: "standard" }), stratumOf({ binding: false, tier: "small" }), stratumOf({ tier: "small" }), stratumOf({ binding: "yes" })], ["small", "inert-like", undefined, undefined]);
  const { units } = e17Units([attempt(ctx({ stratum: "inert-like" }), T0, { tier: "small" })]);
  assert.equal(units[0].stratum, "inert-like");
});

test("units: a batched line carrying E17 is in no unit and counted; a line without an E17 arm and a shadow line are no gate line", () => {
  const c = ctx();
  const lines = [attempt(c, T0, { batch: ["l1", "l2"] }), attempt(ctx({ branch: "lm/y" }), T0, { arms: ["E3=opus"] }), shadow(ctx({ branch: "lm/z" }), T0, "rv-0000"), { v: 2, ts: new Date(T0).toISOString(), event: "merge", taskId: "lm/x.a", outcome: "merged" }];
  const { units, leftOut } = e17Units(lines);
  assert.deepEqual([units.length, leftOut.batched], [0, 1]);
  assert.equal(e17Units([attempt(c, T0, { batch: [] })]).units.length, 1, "an empty batch array is no batch");
});

test("units: lines of one unit that disagree on E17 form one unit in the first line's arm, counted", () => {
  const c = ctx();
  const { units, leftOut } = e17Units([attempt(c, T0 + MIN, { arms: ["E17=cloud"] }), attempt(c, T0, { arms: ["E17=qwen"] })]);
  assert.deepEqual([units.length, units[0].arm, units[0].conflict, leftOut.armConflict], [1, "qwen", true, 1], "the first line by ts, whatever the order in the log");
});

test("units: a line without binding has no stratum (counted, kept for the pause flag only); an E17 level outside the router's list is left out", () => {
  const { units, leftOut } = e17Units([attempt(ctx({ branch: "lm/a" }), T0, { binding: undefined }), attempt(ctx({ branch: "lm/b", arm: "cloud" }), T0, { arms: ["E17=off"] }), attempt(ctx({ branch: "lm/c" }), T0)]);
  assert.deepEqual(units.map((u) => [u.branch, u.stratum]), [["lm/a", undefined], ["lm/c", "small"]]);
  assert.deepEqual([leftOut.unknownStratum, leftOut.otherArm], [1, 1]);
});

test("units: a unit is (session, branch, commit): another session or commit is another unit; a line without a commit is a unit of its own", () => {
  const lines = [attempt(ctx(), T0), attempt(ctx({ sessionId: "s2" }), T0), attempt(ctx({ commit: sha(2) }), T0), attempt(ctx(), T0, { commit: undefined }), attempt(ctx(), T0, { commit: undefined })];
  assert.equal(e17Units(lines).units.length, 5);
});

test("units: P4 — every gate line is in exactly one unit or counted (batched; a unit of an E17 level outside the router's list)", () => {
  const lines = [...e17Lines({ stratum: "small", arm: "qwen", n: 5, escapes: 1 }), ...e17Lines({ stratum: "inert-like", arm: "cloud", n: 4, escapes: 0, base: 50 }),
    attempt(ctx({ branch: "lm/q" }), T0, { batch: ["l"] }), attempt(ctx({ branch: "lm/r" }), T0, { arms: ["E17=x"] })];
  const { units, leftOut } = e17Units(lines), gate = lines.filter((l) => l.event === "review" && l.role !== "spot");
  const ids = units.flatMap((u) => u.ids);
  assert.equal(new Set(ids).size, ids.length, "no line in two units");
  assert.deepEqual([units.length, gate.length, ids.length + leftOut.batched + leftOut.otherArm], [9, 11, 11]);
});
