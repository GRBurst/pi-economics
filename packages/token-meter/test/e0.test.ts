// PA1-7 (E0 reference rows, ratios, the G2 reading), PA1-8 (σ, clustering, n), PA1-9 (allocation): E0 is cloud-first's randomized design.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deff, icc, mTilde, nCost, nProp, pooledSd } from "../core/stats.ts";
import { e0 } from "../core/analyse/e0.ts";
import { renderE0 } from "../core/analyse/render-router.ts";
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

test("reference: an inexact unit makes the cost design numbers – too (σ, ICC, DEFF, n for cost); acceptance's and the counts stay (M2)", () => {
  // one as-used session has accepted tasks: $/accepted resamples without one would be dropped draws
  const asUsed = arm("as-used", 6, { unit: { exact: false } }).map((u, i) => ({ ...u, cost: 10 + i, tasks: u.tasks.map((t, k) => ({ ...t, cost: 1 + ((i * k) % 4), accepted: i === 0 })) }));
  const [st] = e0([...asUsed, ...arm("cloud-only", 6, { accepted: 9 })], snaps()).strata;
  for (const [k, v] of Object.entries({ "sigma.session": st.sigma.session, "sigma.task": st.sigma.task, "icc.cost": st.icc.cost, "deff.cost": st.deff.cost, "n.costSessions": st.n.costSessions, "n.costTasks": st.n.costTasks }))
    assert.ok(Number.isNaN(v), `${k} = ${v}`);
  assert.deepEqual([st.sigma.nSession, st.sigma.nTask], [12, 120]);
  assert.ok(Number.isFinite(st.deff.acceptance) && Number.isFinite(st.n.acceptance) && Number.isFinite(st.n.pRef));
  assert.equal(st.ratios.dropped, st.ratios.acceptance.dropped, "dropped counts only the ratios that print (the blanked $/accepted's are not)");
  const md = renderE0({ strata: [st], leftOut: { lmDisagree: 0, e0Contradict: 0 } });
  assert.ok(md.includes("σ(ln $): session – (n 12), task – (n 120); ICC within sessions: cost –, acceptance "), md);
  assert.ok(md.includes("n per arm: to detect a 25% cost difference – sessions or – tasks; to detect acceptance "), md);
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

// ---- σ, clustering, n (PA1-8)
const ln = Math.log;
const costed = (name: string, n: number, costs: (i: number, k: number) => number, o: { tasks?: number; accepted?: (i: number, k: number) => boolean; prefix?: string } = {}): SessionUnit[] =>
  Array.from({ length: n }, (_, i) => {
    const tasks = Array.from({ length: o.tasks ?? 3 }, (_, k) => task(`t${i}-${k}`, { cost: costs(i, k), accepted: o.accepted?.(i, k) ?? true }));
    return su(`${o.prefix ?? name}${i}`, { E0: name }, tasks.reduce((s, t) => s + t.cost, 0), tasks, {}, "cloud-first");
  });
const demean = (obs: number[][]): number[][] => { const all = obs.flat(), m = all.reduce((s, x) => s + x, 0) / all.length; return obs.map((c) => c.map((y) => y - m)); };

test("sigma: pooled within arms over cost > 0 for sessions and tasks; ICC of ln cost within sessions after the arm mean; recomputed from the primitives", () => {
  const co = costed("cloud-only", 6, (i, k) => (i + 1) * (k + 1) + (i === 2 && k === 0 ? -(i + 1) : 0)); // one task of cost 0
  const au = costed("as-used", 6, (i, k) => 2 * (i + 1) * (k + 1) ** 2, { accepted: (i, k) => (i + k) % 2 === 0 });
  const [st] = e0([...co, ...au], snaps()).strata;
  const lnS = (us: SessionUnit[]) => us.map((u) => u.cost).filter((c) => c > 0).map(ln);
  const lnT = (us: SessionUnit[]) => us.flatMap((u) => u.tasks.map((t) => t.cost)).filter((c) => c > 0).map(ln);
  assert.equal(st.sigma.session, pooledSd([lnS(co), lnS(au)]));
  assert.equal(st.sigma.task, pooledSd([lnT(co), lnT(au)]));
  assert.deepEqual([st.sigma.nSession, st.sigma.nTask], [12, 36], "zero-cost units are counted");
  const clusters = (us: SessionUnit[]) => us.map((u) => u.tasks.map((t) => t.cost).filter((c) => c > 0).map(ln));
  assert.equal(st.icc.cost, icc([...demean(clusters(co)), ...demean(clusters(au))]));
  const acc = (us: SessionUnit[]) => us.map((u) => u.tasks.filter((t) => t.judged).map((t) => (t.accepted ? 1 : 0)));
  assert.equal(st.icc.acceptance, icc([...demean(acc(co)), ...demean(acc(au))]));
  assert.ok(st.icc.cost >= 0 && st.icc.cost <= 1);
});

test("sigma: cluster size and design effect from M5; n per arm from M6 (the design numbers 190, 427, 211 are stats.test's)", () => {
  const co = costed("cloud-only", 6, (i, k) => (i + 1) * (k + 1)), au = costed("as-used", 6, (i, k) => 3 * (i + 1) * (k + 2), { accepted: (_, k) => k < 2 });
  const [st] = e0([...co, ...au], snaps()).strata;
  const m = mTilde(Array(12).fill(3));
  assert.equal(st.mTilde.cost, m);
  assert.equal(st.deff.cost, deff(st.icc.cost, m));
  assert.equal(st.deff.acceptance, deff(st.icc.acceptance, m));
  assert.equal(st.n.costSessions, nCost(st.sigma.session));
  assert.equal(st.n.costTasks, Math.ceil(nCost(st.sigma.task) * st.deff.cost));
  assert.equal(st.n.pRef, 1);
  assert.equal(st.n.acceptance, Math.ceil(nProp(1, 0.9) * st.deff.acceptance));
});

test("sigma: one task per session gives m̃ = 1 and DEFF 1, not NaN (ρ is NaN there)", () => {
  const co = costed("cloud-only", 6, (i) => i + 1, { tasks: 1 }), au = costed("as-used", 6, (i) => 2 * (i + 1), { tasks: 1 });
  const [st] = e0([...co, ...au], snaps()).strata;
  assert.ok(Number.isNaN(st.icc.cost));
  assert.deepEqual([st.mTilde.cost, st.deff.cost, st.deff.acceptance], [1, 1, 1]);
  assert.equal(st.n.costTasks, nCost(st.sigma.task));
});

test("sigma: nothing to estimate is NaN, not an error", () => {
  const [st] = e0(arm("as-used", 1, { tasks: 0 }), snaps()).strata;
  assert.ok(Number.isNaN(st.sigma.session) && Number.isNaN(st.n.costSessions));
});

// ---- allocation (PA1-9)
/** E0 sessions of one stratum: `[cloudOnly, asUsed]` sessions, each carrying `share` and `version`. */
const block = (co: number, au: number, o: { share?: number; version?: string; prefix: string }): SessionUnit[] =>
  [...arm("cloud-only", co, { prefix: `${o.prefix}c`, tasks: 1 }), ...arm("as-used", au, { prefix: `${o.prefix}a`, tasks: 1 })].map((u) => ({ ...u, snap: { ...u.snap, version: o.version ?? "0.3.0", share: o.share } }));
const stratum = (us: SessionUnit[]) => e0(us, snaps()).strata[0];

test("allocation: blocks are the snapshots' cloudOnlyShare when every E0 session of the stratum has one: a share change inside one version flags", () => {
  const st = stratum([...block(2, 28, { share: 0.1, prefix: "p" }), ...block(10, 20, { share: 0.3, prefix: "q" })]);
  assert.equal(st.blockedBy, "share");
  assert.deepEqual(st.blocks.map((b) => [b.block, b.cloudOnly, b.asUsed]), [["0.1", 2, 28], ["0.3", 10, 20]]);
  assert.ok(st.allocationP! < 0.05);
  assert.equal(st.allocationFlag, true);
  assert.ok(Math.abs(st.blocks[0].share.p - 2 / 30) < 1e-12 && st.blocks[0].share.lo < 2 / 30 && 2 / 30 < st.blocks[0].share.hi);
});

test("allocation: without the field the blocks are routerVersions; the same two draws flag by version", () => {
  const st = stratum([...block(2, 28, { version: "0.3.0", prefix: "p" }), ...block(10, 20, { version: "0.4.0", prefix: "q" })]);
  assert.equal(st.blockedBy, "routerVersion");
  assert.deepEqual(st.blocks.map((b) => b.block), ["0.3.0", "0.4.0"]);
  assert.equal(st.allocationFlag, true);
});

test("allocation: a stratum where only some E0 sessions carry the share falls back to routerVersions, never mixed", () => {
  const st = stratum([...block(2, 28, { share: 0.1, prefix: "p" }), ...block(10, 20, { prefix: "q" })]);
  assert.equal(st.blockedBy, "routerVersion");
  assert.deepEqual(st.blocks.map((b) => b.block), ["0.3.0"]);
  assert.equal(st.allocationFlag, false);
});

test("allocation: noise at share 0.1 with 10 sessions per block does not flag", () => {
  for (const [a, b] of [[1, 2], [0, 2], [2, 1]]) {
    const st = stratum([...block(a, 10 - a, { share: 0.1, version: "0.3.0", prefix: "p" }), ...block(b, 10 - b, { share: 0.1, version: "0.4.0", prefix: "q" })]);
    assert.equal(st.allocationFlag, false, `${a} vs ${b}`);
  }
});

test("allocation: blocks with fewer than 10 sessions take no part in the test; one block never flags", () => {
  const small = stratum([...block(0, 9, { share: 0.1, prefix: "p" }), ...block(15, 15, { share: 0.5, prefix: "q" })]);
  assert.equal(small.allocationFlag, false);
  assert.equal(small.allocationP, undefined);
  assert.equal(stratum(block(5, 25, { share: 0.1, prefix: "p" })).allocationFlag, false);
});

test("allocation: version blocks in semantic order (0.10.0 after 0.9.0)", () => {
  const st = stratum([...block(1, 9, { version: "0.10.0", prefix: "p" }), ...block(1, 9, { version: "0.9.0", prefix: "q" })]);
  assert.deepEqual(st.blocks.map((b) => b.block), ["0.9.0", "0.10.0"]);
});

// ---- blocked ratios (PA1-9)
test("blocked: when the allocation is flagged, each block with at least 5 sessions per arm carries the ratios of its own sessions", () => {
  const st = stratum([...block(5, 25, { share: 0.1, prefix: "p" }), ...block(15, 15, { share: 0.5, prefix: "q" }), ...block(2, 20, { share: 0.9, prefix: "r" })]);
  assert.equal(st.allocationFlag, true);
  assert.deepEqual(st.blocks.map((b) => b.ratios !== undefined), [true, true, false], "0.9 has only 2 cloud-only sessions");
  assert.equal(st.blocks[0].ratios!.perSession.ratio, 1);
});

test("blocked: a block's ratios use its own sessions, not the pool's", () => {
  const dear = (us: SessionUnit[]) => us.map((u) => ({ ...u, cost: 40 }));
  const st = stratum([...block(5, 25, { share: 0.1, prefix: "p" }), ...dear(block(15, 15, { share: 0.5, prefix: "q" }).filter((u) => u.snap.arms.E0 === "as-used")), ...block(15, 0, { share: 0.5, prefix: "z" })]);
  assert.equal(st.allocationFlag, true);
  assert.equal(st.blocks[1].ratios!.perSession.ratio, 4);
  assert.equal(st.blocks[0].ratios!.perSession.ratio, 1);
});

test("blocked: no block carries ratios when the allocation is not flagged", () => {
  const st = stratum([...block(3, 27, { share: 0.1, prefix: "p" }), ...block(3, 27, { share: 0.1, version: "0.4.0", prefix: "q" })]);
  assert.equal(st.allocationFlag, false);
  assert.ok(st.blocks.every((b) => b.ratios === undefined));
});
