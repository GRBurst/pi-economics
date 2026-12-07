// pa34 PA-4 (E17 harm rule, spec PA4-1…7): units, shadows, the seven days, the looks and the rule, context, reverts.
// Lines are the router's (test/e17-kit.ts); the counts are chosen by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { armRows, E17_RULE, e17Harm, e17Units, escapeOf, joinShadows, looksOf, shareBalance, statusOf, stops, stratumOf, timeUnits } from "../core/analyse/e17-harm.ts";
import { attempt, DAY, e17Lines, merged, repos, shadow, sha, unitLines, type Ctx, type Kit } from "./e17-kit.ts";
import { type RepoHistory } from "../core/analyse/reverts.ts";
import { iso } from "./world.ts";
import { WINDOW_MS } from "../core/analyse/reverts.ts";
import { fisherExact, probDiffExceeds } from "../core/stats.ts";
import { xIntegral } from "./beta-oracle.ts";
import { MIN, T0 } from "./world.ts";
import { pText, renderE17Harm } from "../core/analyse/render-router.ts";

const near = (a: number, b: number, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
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

test("seven days: a review id minted in two sessions joins each unit to its own session's merge (ids are 4 hex digits: they collide)", () => {
  const a = ctx({ sessionId: "s-a", branch: "lm/a", commit: sha(11) }), b = ctx({ sessionId: "s-b", branch: "lm/b", commit: sha(12) });
  const lines = [attempt(a, T0, { taskId: "rv-0001" }), attempt(b, T0, { taskId: "rv-0001" }), shadow(a, T0 + MIN, "rv-0001"), shadow(b, T0 + MIN, "rv-0001"),
    merged(a, T0 + 5 * MIN, "rv-0001"), merged(b, T0 + 9 * MIN, "rv-0001")];
  const byBranch = Object.fromEntries(timed(lines).map((u) => [u.branch, u.merged?.ts]));
  assert.deepEqual(byBranch, { "lm/a": iso(T0 + 5 * MIN), "lm/b": iso(T0 + 9 * MIN) });
});

// ── PA4-4: the looks and the rule ──
const FAR = iso(T0 + 365 * DAY);
/** A stratum's countable units of `lines` (everything merged and shadowed long ago). */
const countable = (lines: any[], stratum: "small" | "inert-like" = "small") => timed(lines, FAR).filter((u) => u.countable && u.stratum === stratum);
const small = (arm: "cloud" | "qwen", n: number, escapes: Kit["escapes"], o: Partial<Kit> = {}) => e17Lines({ stratum: "small", arm, n, escapes, base: arm === "cloud" ? 0 : 1000, ...o });
const LOOK = (us: ReturnType<typeof countable>, delta = 0.03) => looksOf(us, "cloud", "qwen", delta);

test("looks: 49 countable units in one arm is collecting, whatever the other arm holds; no look at 60; looks at 50, 75, 100 only", () => {
  assert.deepEqual(LOOK(countable([...small("cloud", 49, 0), ...small("qwen", 60, 0)])).looks, []);
  const sixty = LOOK(countable([...small("cloud", 60, 0), ...small("qwen", 60, 0)])).looks;
  assert.deepEqual(sixty.map((l) => l.look), [50], "no look at 60");
  const hundred = LOOK(countable([...small("cloud", 100, 0), ...small("qwen", 100, 0)])).looks;
  assert.deepEqual(hundred.map((l) => l.look), [50, 75, 100]);
});

test("looks: the look is a calendar cut — the faster arm's units up to the moment the slower arm reaches 50 are all in it", () => {
  const us = countable([...small("cloud", 50, 0, { step: 10 * MIN }), ...small("qwen", 58, 0, { step: 5 * MIN })]);
  const { looks } = LOOK(us);
  assert.equal(looks.length, 1);
  assert.deepEqual([looks[0].n.cloud, looks[0].n.qwen], [50, 58], "the faster arm has 58 units by the cloud's 50th");
  const later = LOOK(countable([...small("cloud", 50, 0, { step: 10 * MIN }), ...small("qwen", 58, 0, { step: 5 * MIN }), ...small("qwen", 5, 0, { step: 5 * MIN, from: 10_000 * MIN, base: 2000 })])).looks[0];
  assert.deepEqual([later.n, later.at], [looks[0].n, looks[0].at], "P7: units after T_L leave look L unchanged");
});

test("looks: each look's P is P(p_qwen − p_cloud > δ) of Beta(1,1) posteriors — 11 of 50 qwen against 1 of 50 cloud equals an independent x-integral", () => {
  const { looks } = LOOK(countable([...small("cloud", 50, 1), ...small("qwen", 50, 11)]));
  assert.deepEqual([looks[0].n.cloud, looks[0].escapes.cloud, looks[0].n.qwen, looks[0].escapes.qwen], [50, 1, 50, 11]);
  near(looks[0].p, xIntegral(12, 40, 2, 50, 0.03), 1e-7);
  near(looks[0].p, probDiffExceeds(12, 40, 2, 50, 0.03), 1e-12);
  assert.equal(looks[0].stop, true);
});

test("looks: stops is P > 0.9 strictly; δ is 3 pp for small and 5 pp for inert-like; a pair of counts crosses at 3 pp and not at 5 pp, and the unit stratum's δ decides", () => {
  assert.deepEqual([stops(0.9), stops(0.9000001), stops(0.89)], [false, true, false]);
  assert.deepEqual([E17_RULE.delta.small, E17_RULE.delta["inert-like"], E17_RULE.threshold, E17_RULE.firstLook, E17_RULE.step], [0.03, 0.05, 0.9, 50, 25]);
  const P = (k: number, d: number) => probDiffExceeds(1 + k, 1 + 50 - k, 1, 51, d);
  const k = [3, 4, 5, 6, 7, 8].find((x) => P(x, 0.03) > 0.9 && P(x, 0.05) <= 0.9);
  assert.ok(k !== undefined, "such a pair exists (5 of 50 against 0 of 50)");
  const us = countable([...small("cloud", 50, 0), ...small("qwen", 50, k!)]);
  assert.deepEqual([LOOK(us, 0.03).looks[0].stop, LOOK(us, 0.05).looks[0].stop], [true, false]);
  assert.ok(LOOK(us, 0.03).looks[0].p >= LOOK(us, 0.05).looks[0].p, "P9: monotone in δ");
});

test("looks: Q4 — any look that stops makes the status stop (look 75 stops, look 100 does not: stop, first at 75)", () => {
  const look = (l: number, stop: boolean) => ({ look: l, at: "", n: {}, escapes: {}, p: stop ? 0.95 : 0.5, stop, baseline: { k: 0, n: 0, p: NaN, lo: NaN, hi: NaN } });
  assert.deepEqual([statusOf([]), statusOf([look(50, false)]), statusOf([look(50, false), look(75, true), look(100, false)]), statusOf([look(50, true), look(75, false)])], ["collecting", "continue", "stop", "stop"]);
  // from data: qwen 10 of the first 50, cloud 0 of them (look 50 stops); the next 25 give cloud 6 and qwen none (look 75 does not)
  const r = LOOK(countable([...small("cloud", 75, (j) => j >= 50 && j < 56), ...small("qwen", 75, (j) => j < 10)]));
  assert.deepEqual(r.looks.map((l) => [l.look, l.stop]), [[50, true], [75, false]]);
  assert.equal(statusOf(r.looks), "stop", "P14: the later look does not undo it");
  assert.deepEqual(r.looks.map((l) => l.escapes.qwen), [10, 10]);
});

test("looks: next is the first look not yet reached (50 before any) with the current countable counts of each arm", () => {
  assert.deepEqual(LOOK(countable([...small("cloud", 30, 0), ...small("qwen", 41, 0)])).next, { look: 50, n: { cloud: 30, qwen: 41 } });
  assert.deepEqual(LOOK(countable([...small("cloud", 60, 0), ...small("qwen", 64, 0)])).next, { look: 75, n: { cloud: 60, qwen: 64 } });
  assert.deepEqual(LOOK(countable([...small("cloud", 100, 0), ...small("qwen", 100, 0)])).next, { look: 125, n: { cloud: 100, qwen: 100 } });
  assert.deepEqual(LOOK([]).next, { look: 50, n: { cloud: 0, qwen: 0 } });
});

test("looks: the baseline is the cloud arm's shadow-vs-gate disagreement over its units with a gate verdict — qwen units and failed gates stay out", () => {
  const adv = (arm: "cloud" | "qwen", i: number, gate: "approve" | "revise", shadow: "approve" | "revise") => unitLines({ i: (arm === "cloud" ? 0 : 500) + i, arm, stratum: "inert-like", at: i * 10 * MIN, gate, shadow });
  const cloud = [...Array.from({ length: 50 }, (_, i) => adv("cloud", i, i < 10 ? "revise" : "approve", i < 5 || (i >= 10 && i < 13) ? "revise" : "approve")).flat()];
  // disagreements: gate revise ∧ shadow approve (i 5–9: 5), gate approve ∧ shadow revise (i 10–12: 3); gate revise ∧ shadow revise (i 0–4) agree
  const failed = unitLines({ i: 300, arm: "cloud", stratum: "inert-like", at: 0, shadow: "revise" }); failed[0].outcome = "error";
  const qwen = Array.from({ length: 50 }, (_, i) => adv("qwen", i, "approve", "revise")).flat();
  const us = countable([...cloud, ...failed, ...qwen], "inert-like"), l = LOOK(us, 0.05).looks[0];
  assert.deepEqual([l.n.cloud, l.baseline.k, l.baseline.n], [51, 8, 50], "the failed gate is a cloud unit (n) but has no verdict: out of the baseline");
});

test("looks: units at the same instant are in the look together (a tie is not split by the order of their keys)", () => {
  const tied = (arm: "cloud" | "qwen", early: number, base: number) => [...small(arm, early, 0, { step: 10 * MIN, base }), ...small(arm, 3, 0, { from: 1000 * MIN, step: 0, base: base + 100 })];
  const { looks } = LOOK(countable([...tied("cloud", 48, 0), ...tied("qwen", 49, 1000)]));
  assert.deepEqual(looks.map((l) => [l.look, l.n.cloud, l.n.qwen]), [[50, 51, 52]]);
});

// ── PA4-5: the context of a stop ──
const ROWS = (lines: any[], asOf = FAR) => armsOf(timed(lines, asOf));
const armsOf = (us: ReturnType<typeof timed>) => armRows(us.filter((u) => u.stratum === "small"), ["cloud", "qwen"]);

test("context: an arm row counts units, merged, shadowed, shadows without verdict, counted, escapes, local-unavailable and review-unavailable units", () => {
  const cloud = [
    ...unitLines({ i: 0, arm: "cloud", stratum: "small", at: 0, shadow: "revise" }), // counted, an escape
    ...unitLines({ i: 1, arm: "cloud", stratum: "small", at: 0, shadow: "approve" }), // counted
    ...unitLines({ i: 2, arm: "cloud", stratum: "small", at: 0, shadow: "none" }), // merged, never shadowed
    ...unitLines({ i: 3, arm: "cloud", stratum: "small", at: 0, shadow: "error" }), // shadowed, no verdict
    ...unitLines({ i: 4, arm: "cloud", stratum: "small", at: 364 * DAY, shadow: "revise" }), // an escape, merged a day before asOf: not counted yet
  ];
  const c = ctx({ arm: "qwen", branch: "lm/q1", commit: sha(901), sessionId: "sq" }), g = attempt(c, T0, { attempt: 2, fallback: "local-unavailable" });
  const c2 = ctx({ arm: "qwen", branch: "lm/q2", commit: sha(902), sessionId: "sq" }), g2 = attempt(c2, T0, { outcome: "error" });
  const qwen = [g, merged(c, T0 + MIN, g.taskId as string), shadow(c, T0 + 2 * MIN, g.taskId as string, { outcome: "revise" }),
    g2, merged(c2, T0 + MIN, undefined, { outcome: "failed", reason: "review-unavailable" })];
  const [rc, rq] = ROWS([...cloud, ...qwen]);
  const pick = (r: any) => [r.arm, r.units, r.merged, r.shadowed, r.noVerdict, r.counted, r.escapes, r.localUnavailable, r.reviewUnavailable];
  assert.deepEqual(pick(rc), ["cloud", 5, 5, 4, 1, 2, 1, 0, 0]);
  assert.deepEqual(pick(rq), ["qwen", 2, 1, 1, 0, 1, 1, 1, 1]);
  near(rc.rate.p, 0.5, 1e-12);
  assert.deepEqual([rc.rate.k, rc.rate.n, rq.rate.k, rq.rate.n], [1, 2, 1, 1]);
});

test("context: the arm rows are in the router's order, an arm without a unit has a zero row, and units of another stratum or arm are not counted", () => {
  const rows = armRows(timed(e17Lines({ stratum: "small", arm: "qwen", n: 3, escapes: 0 }), FAR), ["cloud", "qwen"]);
  assert.deepEqual(rows.map((r) => [r.arm, r.units, r.merged, r.counted]), [["cloud", 0, 0, 0], ["qwen", 3, 3, 3]]);
  assert.ok(Number.isNaN(rows[0].rate.p), "no counted unit: no rate");
  const mixed = timed([...e17Lines({ stratum: "small", arm: "qwen", n: 2, escapes: 0 }), ...e17Lines({ stratum: "inert-like", arm: "qwen", n: 5, escapes: 0, base: 100 })], FAR);
  assert.deepEqual(armRows(mixed, ["cloud", "qwen"]).map((r) => r.units), [0, 7], "armRows counts the units it is given: the caller selects the stratum");
});

const share = (cloud: [number, number], qwen: [number, number]) => { // [merged, shadowed] per arm
  const mk = (arm: "cloud" | "qwen", [m, s]: [number, number], base: number) => Array.from({ length: m }, (_, j) => unitLines({ i: base + j, arm, stratum: "small", at: 0, shadow: j < s ? "approve" : "none" })).flat();
  return shareBalance(ROWS([...mk("cloud", cloud, 0), ...mk("qwen", qwen, 500)]));
};

test("context: shadow share is shadowed ÷ merged per arm; equal shares are no flag, 40 of 50 against 10 of 50 flags with Fisher's p", () => {
  const same = share([50, 25], [50, 25]);
  assert.equal(same.flag, false);
  near(same.p, 1, 1e-9);
  const apart = share([50, 40], [50, 10]);
  assert.equal(apart.flag, true);
  assert.equal(apart.p, fisherExact(40, 10, 10, 40).two);
  assert.ok(apart.p < 1e-6);
});

test("context: the flag is Fisher p < 0.01 — p between 0.01 and 0.05 is no flag; no merged unit in an arm is no flag", () => {
  const mid = share([50, 30], [50, 18]); // Fisher two-sided p of 30/50 vs 18/50 is about 0.017
  assert.ok(mid.p > 0.01 && mid.p < 0.05, `p = ${mid.p}`);
  assert.equal(mid.flag, false);
  assert.deepEqual([share([0, 0], [50, 25]).flag, share([0, 0], [0, 0]).p], [false, 1]);
});

test("context: a shadowed unit with no merge line is in `shadowed` but not in the share (the share is over merged units)", () => {
  const lone = unitLines({ i: 77, arm: "qwen", stratum: "small", at: 0, merge: false });
  const rows = ROWS([...unitLines({ i: 1, arm: "qwen", stratum: "small", at: 0 }), ...lone]);
  assert.deepEqual([rows[1].units, rows[1].merged, rows[1].shadowed, rows[1].share.k, rows[1].share.n], [2, 1, 2, 1, 1]);
});

// ── PA4-6: reverts, the pause flag, e17Harm ──
const AS_OF = iso(T0 + 30 * DAY);
/** Unit `i` merged at day `d` (a minute into it); a revert `after` days later is the pair for `repos`. */
const mergeAt = (d: number) => T0 + d * DAY + MIN;
const rvOf = (i: number, d: number, after: number): [string, number] => [sha(100 + i), mergeAt(d) + after * DAY];
const spec = (i: number, arm: "cloud" | "qwen", d: number, o: Record<string, unknown> = {}, stratum: "small" | "inert-like" = "small") => unitLines({ i, arm, stratum, at: d * DAY, ...o } as any);
const harm = (lines: any[], o: Record<string, unknown> = {}) => e17Harm({ outcomes: lines, asOf: AS_OF, repos: repos(), ...o } as any)!;
const revArm = (h: ReturnType<typeof harm>, stratum: string, arm: string) => h.strata.find((s) => s.stratum === stratum)!.reverts.arms.find((a) => a.arm === arm)!;

test("reverts: per arm — reverted, clean, pending (window open), not measurable (no clone), not merged; shadowed or not (Q2), the pause flag from the treat arm's reverted units only", () => {
  const other = (ls: any[]) => ls.map((l) => (l.event === "merge" ? { ...l, repoId: "other" } : l));
  const lines = [
    ...spec(1, "cloud", 5, { shadow: "none" }), ...spec(2, "cloud", 5), ...spec(3, "cloud", 5), ...spec(4, "cloud", 28), ...other(spec(5, "cloud", 5)), ...spec(6, "cloud", 5, { merge: false }),
    ...spec(11, "qwen", 5), ...spec(12, "qwen", 6, { shadow: "none" }), ...spec(13, "qwen", 5), ...spec(14, "qwen", 5), ...spec(15, "qwen", 28), ...spec(16, "qwen", 28),
  ];
  const h = harm(lines, { repos: repos(Object.fromEntries([rvOf(1, 5, 2), rvOf(11, 5, 3), rvOf(12, 6, 1), rvOf(16, 28, 1)])) });
  const pick = (a: any) => [a.reverted, a.clean, a.pending, a.notMeasurable, a.notMerged];
  assert.deepEqual(pick(revArm(h, "small", "cloud")), [1, 2, 1, 1, 1]);
  assert.deepEqual(pick(revArm(h, "small", "qwen")), [2, 2, 2, 0, 0], "unit 16 is reverted on day 29 of 30: its window is open, so it is pending, not in the table's reverted");
  const f = h.strata[0].reverts.fisher;
  assert.deepEqual([f.two, f.greater], [fisherExact(2, 2, 1, 2).two, fisherExact(2, 2, 1, 2).greater], "[[reverted_treat, clean_treat], [reverted_ref, clean_ref]]");
  assert.deepEqual(h.pause, [11, 12, 16].map((i) => ({ unit: `lm/b${i}@${sha(100 + i).slice(0, 7)}`, merged: iso(mergeAt(i === 12 ? 6 : i === 16 ? 28 : 5)) })), "every reverted treat unit, at once, by merge time; the ref arm's revert (unit 1) is none");
  assert.equal(h.reposConfigured, true);
});

test("reverts: a treat unit reverted on day 2 raises the flag before its 7 days are over and is not yet in Fisher; a ref-arm revert raises none", () => {
  const h = harm([...spec(1, "qwen", 28), ...spec(2, "cloud", 28)], { repos: repos(Object.fromEntries([rvOf(1, 28, 1)])) });
  assert.deepEqual(h.pause.map((p) => p.unit), [`lm/b1@${sha(101).slice(0, 7)}`]);
  assert.deepEqual([revArm(h, "small", "qwen").reverted, revArm(h, "small", "qwen").pending], [0, 1]);
  assert.deepEqual(h.strata[0].reverts.fisher, { two: 1, greater: 1 });
  const r = harm([...spec(1, "qwen", 5), ...spec(2, "cloud", 5)], { repos: repos(Object.fromEntries([rvOf(2, 5, 2)])) });
  assert.deepEqual([r.pause, revArm(r, "small", "cloud").reverted], [[], 1]);
});

test("reverts: Fisher compares the treat arm's reverted of (reverted + clean) with the ref arm's, per stratum and pooled over both", () => {
  const lines = [
    ...[1, 2, 3].flatMap((i) => spec(i, "cloud", 5)), ...[11, 12, 13, 14].flatMap((i) => spec(i, "qwen", 5)), // small: qwen 1 of 4 reverted, cloud 0 of 3
    ...[21, 22].flatMap((i) => spec(i, "cloud", 5, {}, "inert-like")), ...[31, 32].flatMap((i) => spec(i, "qwen", 5, {}, "inert-like")), // inert-like: qwen 1 of 2, cloud 0 of 2
  ];
  const h = harm(lines, { repos: repos(Object.fromEntries([rvOf(11, 5, 2), rvOf(31, 5, 2)])) });
  assert.deepEqual(h.strata.map((s) => s.reverts.fisher.two), [fisherExact(1, 3, 0, 3).two, fisherExact(1, 1, 0, 2).two]);
  assert.deepEqual(h.pooled.arms.map((a) => [a.arm, a.reverted, a.clean]), [["cloud", 0, 5], ["qwen", 2, 4]]);
  assert.deepEqual([h.pooled.fisher.two, h.pooled.fisher.greater], [fisherExact(2, 4, 0, 5).two, fisherExact(2, 4, 0, 5).greater]);
});

test("reverts: no repository configured — every merge is not measurable, no flag, the table says so", () => {
  const h = harm([...spec(1, "qwen", 5), ...spec(2, "cloud", 5)], { repos: undefined });
  assert.equal(h.reposConfigured, false);
  assert.deepEqual([revArm(h, "small", "qwen").notMeasurable, revArm(h, "small", "cloud").notMeasurable, h.pause, h.strata[0].reverts.fisher], [1, 1, [], { two: 1, greater: 1 }]);
});

test("reverts (H2): a leaf merged into its parent's branch is checked on main — a revert there on day 2 is a revert and raises the flag; no parent line: not measurable", () => {
  const leaf = spec(1, "qwen", 5).map((l: any) => (l.event === "merge" ? { ...l, target: "lm/p", node: "p.a" } : l));
  const c: Ctx = { sessionId: "s-1", branch: "lm/p", commit: sha(2000), stratum: "small", arm: "qwen" };
  const parent = merged(c, mergeAt(5) + DAY / 2, undefined, { target: "main", base: sha(2), node: "p" });
  const withParent = harm([...leaf, parent], { repos: repos(Object.fromEntries([rvOf(1, 5, 2)])) });
  assert.deepEqual(withParent.pause.map((p) => p.unit), [`lm/b1@${sha(101).slice(0, 7)}`], "fails with the logged target `lm/p` (not on target: the branch is gone)");
  assert.equal(revArm(withParent, "small", "qwen").reverted, 1);
  const without = harm(leaf, { repos: repos(Object.fromEntries([rvOf(1, 5, 2)])) });
  assert.deepEqual([revArm(without, "small", "qwen").notMeasurable, without.pause], [1, []]);
});

test("reverts (M6): a revert committed after the analysis instant is not seen — the unit stays pending, no flag", () => {
  const rv = repos(Object.fromEntries([rvOf(1, 28, 1.5)])); // merged day 28, reverted day 29.5
  const before = harm(spec(1, "qwen", 28), { repos: rv, asOf: iso(T0 + 29 * DAY) }), after = harm(spec(1, "qwen", 28), { repos: rv, asOf: iso(T0 + 30 * DAY) });
  assert.deepEqual([before.pause, revArm(before, "small", "qwen").pending], [[], 1]);
  assert.equal(after.pause.length, 1);
});

test("reverts: a unit of unknown stratum, reverted, raises the flag but is in no table (D17); the batched line and the unjoined shadow are left out, counted", () => {
  const strip = (ls: any[]) => ls.map((l) => { const { binding, ...r } = l; return r; });
  const lines = [...strip(spec(1, "qwen", 5)), ...spec(2, "qwen", 5)];
  const batched = { ...attempt(ctx({ branch: "lm/bb" }), T0), batch: ["lm/x", "lm/y"] }, stray = shadow(ctx({ branch: "lm/zz", commit: sha(999) }), T0 + MIN, "rv-nowhere");
  const h = harm([...lines, batched, stray], { repos: repos(Object.fromEntries([rvOf(1, 5, 2)])) });
  assert.deepEqual(h.pause.map((p) => p.unit), [`lm/b1@${sha(101).slice(0, 7)}`]);
  assert.deepEqual([revArm(h, "small", "qwen").reverted, revArm(h, "small", "qwen").clean, h.pooled.arms[1].reverted, h.pooled.arms[1].clean], [0, 1, 0, 1]);
  assert.deepEqual([h.leftOut.unknownStratum, h.leftOut.batched, h.leftOut.unjoined], [1, 1, 1]);
});

test("reverts: e17Harm is undefined without a gate line; both strata are always present, collecting when empty", () => {
  assert.equal(e17Harm({ outcomes: [merged(ctx(), T0, undefined), shadow(ctx({ arms: ["E3=on"] }), T0, "x")], asOf: AS_OF, repos: repos() }), undefined);
  const h = harm(spec(1, "qwen", 5));
  assert.deepEqual(h.strata.map((s) => [s.stratum, s.binding, s.delta, s.status]), [["small", true, 0.03, "collecting"], ["inert-like", false, 0.05, "collecting"]]);
  assert.deepEqual([h.ref, h.treat], ["cloud", "qwen"]);
  assert.deepEqual(h.strata[1].arms.map((a) => a.units), [0, 0]);
});

test("reverts: e17Harm joins the looks — 75 cloud units without an escape and 75 qwen units with fifteen: stop at looks 50 and 75, the first is reported, the next look 100; the inert-like stratum collects", () => {
  const lines = [...e17Lines({ stratum: "small", arm: "cloud", n: 75, escapes: 0 }), ...e17Lines({ stratum: "small", arm: "qwen", n: 75, escapes: (j) => j < 10 || (j >= 50 && j < 55), base: 1000 })];
  const h = harm(lines, { asOf: iso(T0 + 400 * DAY) });
  const s = h.strata[0];
  assert.equal(s.status, "stop");
  assert.deepEqual([s.looks.length, s.firstStop?.look, s.latest?.look, s.stoppedAt.map((x) => x.look), s.next.look], [2, 50, 75, [50, 75], 100]);
  assert.deepEqual(s.arms.map((a) => [a.counted, a.escapes]), [[75, 0], [75, 15]]);
  assert.equal(s.shadowShare.flag, false);
  assert.equal(h.strata[1].status, "collecting");
});

test("reverts: the result does not depend on the order of the lines (P13)", () => {
  const lines = [...e17Lines({ stratum: "small", arm: "cloud", n: 6, escapes: 1 }), ...e17Lines({ stratum: "small", arm: "qwen", n: 6, escapes: 2, base: 100 }), ...spec(40, "qwen", 3, {}, "inert-like")];
  const rv = repos(Object.fromEntries([rvOf(100, 0, 2)]));
  assert.deepEqual(harm([...lines].reverse(), { repos: rv }), harm(lines, { repos: rv }));
});

// ── pa34 review (n1 left-out counts, M1 summary, m4 digits of P) ──

test("n1: a shadow of a unit of another E17 level is counted once, as its unit: never also as unjoined; a failed advisory review's shadows are one unit", () => {
  const c: Ctx = { sessionId: "s-9", branch: "lm/z1", commit: sha(900), stratum: "small", arm: "zz" as any };
  const g = attempt(c, T0);
  const one = [g, merged(c, T0 + MIN, g.taskId as string), shadow(c, T0 + 2 * MIN, g.taskId as string)];
  const h1 = harm(one);
  assert.deepEqual([h1.leftOut.otherArm, h1.leftOut.unjoined], [1, 0], "its unit is left out once; its shadow joins no unit and is not counted apart");
  const d: Ctx = { ...c, branch: "lm/z2", commit: sha(901), stratum: "inert-like" };
  const two = [...one, shadow(d, T0 + 3 * MIN, `lm/z2@${sha(901)}`), shadow(d, T0 + 4 * MIN, `lm/z2@${sha(901)}`, { attempt: 2 })];
  const h2 = harm(two);
  assert.deepEqual([h2.leftOut.otherArm, h2.leftOut.unjoined], [2, 0], "two units of another level, one of them made from two shadows: counted once");
});

test("M1 summary: with repos configured, treat-arm merges that are not measurable are no clean bill: the summary says how many", () => {
  const r = repos();
  const notOnMain: RepoHistory = { has: r.has, clones: (id) => r.clones(id).map((c) => ({ ...c, onBranch: () => false })) };
  const h = harm(spec(1, "qwen", 5), { repos: notOnMain });
  assert.equal(renderE17Harm(h).split("\n")[0], "summary: small collecting, inert-like collecting; no reverted qwen-arm merge among 0 checked (1 not measurable)");
});

test("m4: P is printed with the digits that show its side of 0.9: 0.9004 is not 0.900 > 0.9", () => {
  assert.deepEqual([pText(0.9004), pText(0.8996), pText(0.9), pText(0.90004), pText(0.123456)], ["0.9004", "0.8996", "0.900", "0.90004", "0.123"]);
});
