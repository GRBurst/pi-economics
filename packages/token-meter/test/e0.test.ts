// PA1-7 (E0 reference rows, ratios, the G2 reading), PA1-8 (σ, clustering, n), PA1-9 (allocation): E0 is cloud-first's randomized design.
import { test } from "node:test";
import assert from "node:assert/strict";
import { e0 } from "../core/analyse/e0.ts";
import { type Snapshots } from "../core/analyse/router-sessions.ts";
import { type SessionUnit } from "../core/analyse/router-units.ts";
import { su, task } from "./router-kit.ts";

const snaps = (o: Partial<Snapshots> = {}): Snapshots => ({ sessions: [], armsDisagree: [], lmDisagree: [], e0Contradict: [], malformed: 0, ...o });
/** `n` sessions of an E0 arm in a stratum, each with `tasks` tasks of which `accepted` are accepted; session cost `cost`. */
const arm = (name: string, n: number, o: { tasks?: number; accepted?: number; cost?: number; profile?: string; prefix?: string; unit?: Partial<SessionUnit>; taskCost?: number } = {}): SessionUnit[] =>
  Array.from({ length: n }, (_, i) => su(`${o.prefix ?? name}${i}`, { E0: name }, o.cost ?? 10, Array.from({ length: o.tasks ?? 10 }, (_, k) => task(`t${i}-${k}`, { accepted: k < (o.accepted ?? 10), cost: o.taskCost ?? 1 })), o.unit, o.profile ?? "cloud-first"));

test("reference: cloud-only first, as-used second, per stratum; counts, means", () => {
  const s = e0([...arm("as-used", 6, { cost: 20, accepted: 5 }), ...arm("cloud-only", 5, { cost: 10 }), ...arm("as-used", 5, { profile: "other" })], snaps());
  assert.deepEqual(s.strata.map((x) => x.stratum), ["cloud-first", "other"]);
  const [c, a] = s.strata[0].rows;
  assert.deepEqual([c.arm, a.arm, c.sessions, a.sessions, c.tasks, a.tasks], ["cloud-only", "as-used", 5, 6, 50, 60]);
  assert.equal(c.perSession.mean, 10);
  assert.equal(a.perSession.mean, 20);
  assert.equal(a.perAccepted.mean, 120 / 30);
  assert.equal(c.acceptance.mean, 1);
  assert.equal(a.acceptance.mean, 0.5);
});

test("reference: ratios as-used ÷ cloud-only of $/session, $/accepted, acceptance", () => {
  const [st] = e0([...arm("as-used", 6, { cost: 20, accepted: 5 }), ...arm("cloud-only", 6, { cost: 10 })], snaps()).strata;
  assert.equal(st.ratios.perSession.ratio, 2);
  assert.equal(st.ratios.perAccepted.ratio, 4);
  assert.equal(st.ratios.acceptance.ratio, 0.5);
  assert.ok(st.ratios.perSession.lo <= 2 && 2 <= st.ratios.perSession.hi);
});

test("reference: G2's floor reads met, not met or undecided from the acceptance ratio's interval", () => {
  const g2 = (asUsed: SessionUnit[], co: SessionUnit[]) => e0([...asUsed, ...co], snaps()).strata[0].g2;
  assert.equal(g2(arm("as-used", 6), arm("cloud-only", 6)), "met");
  assert.equal(g2(arm("as-used", 6, { accepted: 5 }), arm("cloud-only", 6)), "not met");
  const accepted = [2, 0, 1, 1, 2, 0], noisy = accepted.map((k, i) => su(`n${i}`, { E0: "as-used" }, 1, [task("a", { accepted: k > 0 }), task("b", { accepted: k > 1 })], {}, "cloud-first"));
  assert.equal(g2(noisy, arm("cloud-only", 6, { accepted: 5 })), "undecided");
});

test("reference: an arm with fewer than 5 sessions with judged tasks leaves G2 undecided, whatever the ratio", () => {
  assert.equal(e0([...arm("as-used", 4), ...arm("cloud-only", 6)], snaps()).strata[0].g2, "undecided");
  const unjudged = arm("as-used", 6).map((u) => ({ ...u, tasks: u.tasks.map((t) => ({ ...t, judged: false, accepted: false })) }));
  assert.equal(e0([...unjudged, ...arm("cloud-only", 6)], snaps()).strata[0].g2, "undecided");
});

test("reference: non-finite bootstrap draws are carried in `dropped`", () => {
  const asUsed = arm("as-used", 5, { accepted: 0 }).map((u, i) => (i === 0 ? { ...u, tasks: u.tasks.map((t) => ({ ...t, accepted: true })) } : u));
  const [st] = e0([...asUsed, ...arm("cloud-only", 5)], snaps()).strata;
  assert.ok(st.ratios.dropped > 0);
  const [clean] = e0([...arm("as-used", 5), ...arm("cloud-only", 5)], snaps()).strata;
  assert.equal(clean.ratios.dropped, 0);
});

test("reference: an inexact unit blanks every $ cell and $ ratio of the stratum; acceptance stays", () => {
  const asUsed = arm("as-used", 6, { unit: { exact: false, untimedLocal: 3 } });
  const [st] = e0([...asUsed, ...arm("cloud-only", 6)], snaps()).strata;
  assert.deepEqual(st.dollars, { measurable: false, untimedLocal: 18 });
  for (const r of st.rows) assert.ok(Number.isNaN(r.perSession.mean) && Number.isNaN(r.perAccepted.mean), r.arm);
  assert.ok(Number.isNaN(st.ratios.perSession.ratio) && Number.isNaN(st.ratios.perAccepted.ratio));
  assert.equal(st.ratios.acceptance.ratio, 1);
});

test("reference: sessions left out of E0 (lines disagree on localMembers, E0 arm contradicts it) are in no row and counted; forced spawns are reported per arm", () => {
  const us = [...arm("as-used", 6, { unit: { forced: 2, forcedCost: 5 } }), ...arm("cloud-only", 6), ...arm("as-used", 1, { prefix: "lm" }), ...arm("cloud-only", 2, { prefix: "bad" })];
  const s = e0(us, snaps({ lmDisagree: ["lm0"], e0Contradict: ["bad0", "bad1"] }));
  assert.deepEqual(s.leftOut, { lmDisagree: 1, e0Contradict: 2 });
  assert.deepEqual(s.strata[0].rows.map((r) => r.sessions), [6, 6]);
  assert.deepEqual([s.strata[0].rows[1].forced, s.strata[0].rows[1].forcedCost], [12, 30]);
});

test("reference: sessions without an E0 arm, or with another value, are no E0 session; none at all is no stratum", () => {
  assert.deepEqual(e0([su("x", {}, 1), su("y", { E0: "weird" }, 1)], snaps()).strata, []);
});
