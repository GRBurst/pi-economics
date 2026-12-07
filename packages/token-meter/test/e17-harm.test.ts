// pa34 PA-4 (E17 harm rule, spec PA4-1…7): units, shadows, the seven days, the looks and the rule, context, reverts.
// Lines are the router's (test/e17-kit.ts); the counts are chosen by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { e17Units, escapeOf, joinShadows, stratumOf, timeUnits } from "../core/analyse/e17-harm.ts";
import { attempt, DAY, e17Lines, merged, shadow, sha, type Ctx } from "./e17-kit.ts";
import { iso } from "./world.ts";
import { WINDOW_MS } from "../core/analyse/reverts.ts";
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

// ── PA4-2: shadows ──
const adv = (o: Partial<Ctx> = {}): Ctx => ctx({ stratum: "inert-like", ...o });
/** The units of `lines` with their shadows joined. */
const joined = (lines: any[]) => { const u = e17Units(lines), j = joinShadows(u.units, lines); return { ...j, leftOut: u.leftOut }; };

test("shadows: a shadow of an approving binding review joins its unit, g = approve; an escape is shadow revise where the gate did not revise (escapeOf)", () => {
  const c = ctx(), g = attempt(c, T0), ok = shadow(c, T0 + MIN, g.taskId as string, { outcome: "approve" });
  const [u] = joined([g, ok]).units;
  assert.deepEqual([u.shadowed, u.gate, u.shadow, u.escape], [true, "approve", "approve", false]);
  assert.equal(joined([g, shadow(c, T0 + MIN, g.taskId as string, { outcome: "revise" })]).units[0].escape, true);
  assert.deepEqual([escapeOf("approve", "revise"), escapeOf("revise", "revise"), escapeOf("invalid", "revise"), escapeOf("none", "revise"), escapeOf("approve", "approve"), escapeOf("approve", "none")], [true, false, true, true, false, false]);
});

test("shadows: an advisory revise already flagged is no escape; an advisory approve, or a failed advisory review (no verdict), flags nothing", () => {
  const c = adv(), flagged = attempt(c, T0, { outcome: "revise" });
  assert.equal(joined([flagged, shadow(c, T0 + MIN, flagged.taskId as string, { outcome: "revise" })]).units[0].escape, false, "flagged by the advisory verdict");
  const ok = attempt(adv({ branch: "lm/y" }), T0);
  assert.equal(joined([ok, shadow(adv({ branch: "lm/y" }), T0 + MIN, ok.taskId as string, { outcome: "revise" })]).units[0].escape, true, "advisory approve");
  const d = adv({ branch: "lm/z" }), a1 = attempt(d, T0, { outcome: "error" }), a2 = attempt(d, T0 + MIN, { outcome: "invalid", attempt: 2, fallback: "error" });
  const u = joined([a1, a2, shadow(d, T0 + 2 * MIN, a2.taskId as string, { outcome: "revise" })]).units[0];
  assert.deepEqual([u.gate, u.escape], ["invalid", true], "the gate verdict is the attempt `of` names (the last), not the first (error)");
});

test("shadows: of = <branch>@<commit> with no review line makes an inert-like unit from the shadow's own arms; it joins the unit of that key when there is one", () => {
  const c = adv({ branch: "lm/q", commit: sha(9) }), s = shadow(c, T0, "lm/q@" + sha(9).slice(0, 12), { outcome: "revise" });
  const { units, unjoined } = joined([s]);
  assert.deepEqual([units.length, units[0].created, units[0].arm, units[0].stratum, units[0].gate, units[0].escape, unjoined], [1, true, "qwen", "inert-like", "none", true, 0]);
  const g = attempt(c, T0 - MIN, { outcome: "invalid" }), again = joined([g, s]);
  assert.deepEqual([again.units.length, again.units[0].created, again.units[0].gate], [1, false, "none"], "step 2: the shadow's own key names the existing unit; `of` is no id of it, so no gate verdict");
});

test("shadows: M5 — review ids are per session; a shadow whose of names no line joins by its own branch/commit; of and key naming different units are counted", () => {
  const c1 = ctx({ sessionId: "s1", branch: "lm/a", commit: sha(1) }), c2 = ctx({ sessionId: "s2", branch: "lm/b", commit: sha(2) });
  const g1 = attempt(c1, T0, { taskId: "rv-1a2b" }), g2 = attempt(c2, T0, { taskId: "rv-1a2b" });
  const r = joined([g1, g2, shadow(c1, T0 + MIN, "rv-1a2b", { outcome: "revise" }), shadow(c2, T0 + MIN, "rv-1a2b", { outcome: "approve" })]);
  assert.deepEqual(r.units.map((u) => [u.sessionId, u.shadow, u.escape]), [["s1", "revise", true], ["s2", "approve", false]], "each shadow joins its own session's unit");
  const lost = joined([g1, shadow(c1, T0 + MIN, "rv-gone", { outcome: "approve" })]);
  assert.deepEqual([lost.units[0].shadowed, lost.unjoined, lost.units[0].gate], [true, 0, "none"], "by key: the shadow carries the gate's branch and commit");
  const other = joined([g1, g2, shadow(c2, T0 + MIN, "rv-1a2b", { outcome: "approve", sessionId: "s1", branch: "lm/b", commit: sha(2) })]);
  assert.equal(other.joinDisagree, 0, "of is in s1 (unit a); the key (s1, lm/b, commit 2) is no unit: no disagreement");
  const x = attempt(ctx({ sessionId: "s1", branch: "lm/x", commit: sha(3) }), T0, { taskId: "rv-ffff" });
  const dis = joined([g1, x, shadow(ctx({ sessionId: "s1", branch: "lm/x", commit: sha(3) }), T0 + MIN, "rv-1a2b", { outcome: "approve" })]);
  assert.deepEqual([dis.joinDisagree, dis.units.filter((u) => u.shadowed).map((u) => u.branch)], [1, ["lm/a"]], "step 1 wins: of names unit a, the key unit x");
});

test("shadows: an of that names no line, no key and is not <branch>@<commit> is unjoined and makes no unit", () => {
  const c = ctx(), r = joined([attempt(c, T0), shadow(ctx({ branch: "lm/other", commit: sha(7) }), T0, "rv-nope", { outcome: "revise" })]);
  assert.deepEqual([r.units.length, r.unjoined, r.units[0].shadowed], [1, 1, false]);
});

test("shadows: the first shadow attempt that gave a verdict is the unit's; a shadow with no verdict at all is shadowed without verdict", () => {
  const c = ctx(), g = attempt(c, T0), id = g.taskId as string;
  const r = joined([g, shadow(c, T0 + MIN, id, { outcome: "error" }), shadow(c, T0 + 2 * MIN, id, { outcome: "revise", attempt: 2 })]);
  assert.deepEqual([r.units[0].shadow, r.units[0].escape], ["revise", true]);
  const none = joined([g, shadow(c, T0 + MIN, id, { outcome: "error" }), shadow(c, T0 + 2 * MIN, id, { outcome: "timeout", attempt: 2 })]).units[0];
  assert.deepEqual([none.shadowed, none.shadow, none.escape], [true, "none", false]);
});

test("shadows: two attempt-1 shadow lines for one of are a duplicate (the first by ts is used); attempts 1 and 2 are not", () => {
  const c = ctx(), g = attempt(c, T0), id = g.taskId as string;
  const dup = joined([g, shadow(c, T0 + 2 * MIN, id, { outcome: "revise" }), shadow(c, T0 + MIN, id, { outcome: "approve" })]);
  assert.deepEqual([dup.duplicates, dup.units[0].shadow], [1, "approve"]);
  assert.equal(joined([g, shadow(c, T0 + MIN, id, { outcome: "error" }), shadow(c, T0 + 2 * MIN, id, { outcome: "approve", attempt: 2 })]).duplicates, 0);
});

test("shadows: a shadow without an E17 arm (another unit's spot-check) is ignored: no join, not unjoined; P4 — every shadow is in a unit, unjoined or ignored", () => {
  const c = ctx(), g = attempt(c, T0), id = g.taskId as string;
  const lines = [g, shadow(c, T0 + MIN, id, { arms: ["E3=opus"] }), shadow(c, T0 + MIN, "rv-nope", { branch: "lm/n", commit: sha(5) }), shadow(c, T0 + 2 * MIN, id)];
  const r = joined(lines);
  assert.deepEqual([r.units[0].shadows.length, r.unjoined], [1, 1]);
});

// ── PA4-3: the seven days ──
/** Units, shadows joined, timed as of `asOf`. */
const timed = (lines: any[], asOf?: string) => { const u = e17Units(lines), j = joinShadows(u.units, lines); return timeUnits(j.units, lines, asOf); };

test("seven days: t0 is the merged line, joined by reviewId; an advisory failure's merge has no reviewId and joins by session, branch and commit", () => {
  const c = ctx(), g = attempt(c, T0), m = merged(c, T0 + 5 * MIN, g.taskId as string), s = shadow(c, T0 + 9 * MIN, g.taskId as string);
  const [u] = timed([g, s, m]);
  assert.deepEqual([u.t0, u.t0FromShadow, u.merged?.taskId], [m.ts, false, "lm/x.a"]);
  const d = adv({ branch: "lm/f" }), a1 = attempt(d, T0, { outcome: "invalid" }), md = merged(d, T0 + 5 * MIN, undefined);
  const [v] = timed([a1, shadow(d, T0 + 9 * MIN, a1.taskId as string), md]);
  assert.deepEqual([v.t0, v.t0FromShadow], [md.ts, false], "by the unit's key");
  const [w] = timed([g, s, merged(c, T0 + MIN, g.taskId as string, { sessionId: "s2" }), merged(ctx({ branch: "lm/x.a" }), T0 + 7 * MIN, "rv-nope", { commit: sha(77) })]);
  assert.equal(w.merged, undefined, "another session's reviewId, another commit: no merge of this unit");
});

test("seven days: the first merged line is t0; a unit with no merged line is timed from its shadow and counted", () => {
  const c = ctx(), g = attempt(c, T0), s = shadow(c, T0 + 9 * MIN, g.taskId as string);
  const [u] = timed([g, s, merged(c, T0 + 6 * MIN, g.taskId as string), merged(c, T0 + 3 * MIN, g.taskId as string), merged(c, T0 + MIN, g.taskId as string, { outcome: "refused" })]);
  assert.equal(u.t0, iso(T0 + 3 * MIN));
  const [x] = timed([g, s]);
  assert.deepEqual([x.t0, x.t0FromShadow, x.merged], [s.ts, true, undefined]);
});

test("seven days: countable at asOf* − t0 = 7 days, not at 7 days − 1 ms; no asOf: nothing; a unit without a shadow verdict never", () => {
  const c = ctx(), g = attempt(c, T0), m = merged(c, T0 + MIN, g.taskId as string), s = shadow(c, T0 + 2 * MIN, g.taskId as string), t0 = T0 + MIN;
  assert.equal(timed([g, m, s], iso(t0 + WINDOW_MS - 1))[0].countable, false);
  assert.equal(timed([g, m, s], iso(t0 + WINDOW_MS))[0].countable, true);
  assert.equal(timed([g, m, s], undefined)[0].countable, false);
  assert.equal(timed([g, m, s], "tomorrow")[0].countable, false);
  assert.equal(timed([g, m, shadow(c, T0 + 2 * MIN, g.taskId as string, { outcome: "error" })], iso(t0 + 8 * DAY))[0].countable, false, "shadowed, no verdict");
  assert.equal(timed([g, m], iso(t0 + 8 * DAY))[0].countable, false, "not shadowed");
});

test("seven days: a merge that failed review-unavailable marks its unit; a unit whose branch merged elsewhere is not marked", () => {
  const c = ctx(), g = attempt(c, T0, { outcome: "error" }), fail = merged(c, T0 + MIN, undefined, { outcome: "failed", reason: "review-unavailable" });
  const [u] = timed([g, fail]);
  assert.deepEqual([u.reviewUnavailable, u.merged], [true, undefined]);
  assert.equal(timed([g, { ...fail, commit: sha(99) }])[0].reviewUnavailable, false);
  assert.equal(timed([g, { ...fail, reason: "git" }])[0].reviewUnavailable, false);
});
