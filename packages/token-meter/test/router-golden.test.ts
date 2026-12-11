// PA1-10 (the E0, factor, E1 and overlap sections of `## Router arms`): the rendered text of fixed fixtures equals test/golden/router-*.txt byte
// for byte, plus literal assertions on the lines the goldens must not lose (the G2 label, `$ not measurable`, the empty states).
// A mismatch fails with the actual text on one `GOLDEN-ACTUAL <name> <json>` line, which is what the golden file is made from; the
// test never writes a golden.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { e0 } from "../core/analyse/e0.ts";
import { factorsSection } from "../core/analyse/router-arms.ts";
import { type Snapshots } from "../core/analyse/router-sessions.ts";
import { type SessionUnit } from "../core/analyse/router-units.ts";
import { e1, type E1Req } from "../core/analyse/e1.ts";
import { overlap } from "../core/analyse/overlap.ts";
import { e0bSection, type Availability, type E0v2Unit, type E0v2Units } from "../core/analyse/e0v2.ts";
import { renderE0, renderE0b, renderE1, renderFactors, renderOverlap, renderE17Harm, renderRouterArms, renderRouterQuality, renderRouterWaits } from "../core/analyse/render-router.ts";
import { routerWaits } from "../core/analyse/router-waits.ts";
import { e17Harm } from "../core/analyse/e17-harm.ts";
import { attempt, DAY, e17Lines, repos, sha, shadow, unitLines } from "./e17-kit.ts";
import { routerQuality, type RouterQuality } from "../core/analyse/router-quality.ts";
import { linksOf } from "../core/analyse/router-links.ts";
import { snapshots, treeOf } from "../core/analyse/router-sessions.ts";
import { type RevertRow, type RevertStatus } from "../core/analyse/reverts.ts";
import { iso, MIN, T0 } from "./world.ts";
import { routerArms } from "../core/analyse/router-section.ts";
import { su, task } from "./router-kit.ts";

const snaps = (o: Partial<Snapshots> = {}): Snapshots => ({ sessions: [], armsDisagree: [], lmDisagree: [], e0Contradict: [], malformed: 0, ...o });
const golden = (name: string, actual: string): void => {
  const file = new URL(`./golden/${name}.txt`, import.meta.url);
  const expected = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (actual !== expected) assert.fail(`golden ${name} differs\nGOLDEN-ACTUAL ${name} ${JSON.stringify(actual)}`);
};

/** `n` cloud-first E0 sessions of one arm: session i costs `base + 0.5 (i mod 4)`, has 3 tasks of which task k is accepted unless `reject` says no. */
const e0Sessions = (arm: "cloud-only" | "as-used", n: number, o: { base: number; reject?: (i: number, k: number) => boolean; share?: number; version?: string; prefix: string; checked?: boolean }): SessionUnit[] =>
  Array.from({ length: n }, (_, i) => {
    const cost = o.base + 0.5 * (i % 4);
    const tasks = [0, 1, 2].map((k) => task(`${o.prefix}${i}-${k}`, { cost: (cost * (k + 1)) / 6, accepted: !o.reject?.(i, k), routerChecked: !!o.checked && k === 0 }));
    const u = su(`${o.prefix}${i}`, { E0: arm }, cost, tasks, {}, "cloud-first");
    return { ...u, snap: { ...u.snap, version: o.version ?? "0.3.0", share: o.share } };
  });

/** Two shares inside one routerVersion: 0.1 (1 cloud-only, 15 as-used), 0.3 (6, 6): the allocation differs and the second block is blocked. */
const withShare = (): SessionUnit[] => [
  ...e0Sessions("cloud-only", 1, { base: 6, share: 0.1, prefix: "pc" }), ...e0Sessions("as-used", 15, { base: 4, share: 0.1, prefix: "pa", reject: (i, k) => i % 5 === 0 && k === 0 }),
  ...e0Sessions("cloud-only", 6, { base: 6, share: 0.3, prefix: "qc", checked: true }), ...e0Sessions("as-used", 6, { base: 4, share: 0.3, prefix: "qa", checked: true, reject: (i, k) => i % 2 === 0 && k === 1 }),
];
/** No session carries `cloudOnlyShare`: blocks are routerVersions. */
const noShare = (): SessionUnit[] => [
  ...e0Sessions("cloud-only", 6, { base: 5, version: "0.3.0", prefix: "vc" }), ...e0Sessions("as-used", 6, { base: 3, version: "0.3.0", prefix: "va", reject: (i, k) => i === 0 && k === 2 }),
  ...e0Sessions("cloud-only", 6, { base: 5, version: "0.10.0", prefix: "wc" }), ...e0Sessions("as-used", 6, { base: 3, version: "0.10.0", prefix: "wa" }),
];
/** Sessions of the with-share fixture that E0 leaves out: x0 (its lines disagree on localMembers), y0 and y1 (the E0 arm contradicts localMembers). */
const strays = (): SessionUnit[] => [...e0Sessions("as-used", 1, { base: 4, share: 0.3, prefix: "x" }), ...e0Sessions("cloud-only", 2, { base: 4, share: 0.3, prefix: "y" })];
const leftOut = snaps({ lmDisagree: ["x0"], e0Contradict: ["y0", "y1"] });

test("e0: both allocation shapes (cloudOnlyShare in the log, none) render to router-e0.txt", () => {
  golden("router-e0", [renderE0(e0([...withShare(), ...strays()], leftOut)), "=====", renderE0(e0(noShare(), snaps()))].join("\n"));
});

test("e0: the G2 label names what the floor is applied to; the left-out line counts both causes", () => {
  const t = renderE0(e0([...withShare(), ...strays()], leftOut)).split("\n");
  assert.ok(t.some((l) => l.startsWith("as-used ≥ 0.9× cloud-only (G2's floor, applied to cloud-first as used; not the local-first vs cloud-only comparison): ")));
  assert.ok(t.includes("left out of E0: 1 sessions whose lines disagree on localMembers, 2 whose E0 arm contradicts localMembers"));
});

test("e0: a stratum whose local cost is not in $ prints `$ not measurable` with the untimed local requests, and no $ cell", () => {
  const us = [...e0Sessions("cloud-only", 5, { base: 5, prefix: "c" }), ...e0Sessions("as-used", 5, { base: 3, prefix: "a" }).map((u) => ({ ...u, exact: false, untimedLocal: 4 }))];
  const t = renderE0(e0(us, snaps())).split("\n");
  assert.ok(t.includes("$ not measurable: local cost not in $ (currency.rates); 20 local requests without durationMs"));
  assert.ok(!t.some((l) => l.startsWith("| as-used") && l.includes("$")), "no $ in a cell");
  assert.ok(!renderE0(e0(withShare(), snaps())).split("\n").some((l) => l.startsWith("$ not measurable")), "measurable: no line");
});

test("e0: the allocation line and the block lines only where the allocation is flagged; without cloudOnlyShare the log says so", () => {
  const a = renderE0(e0(withShare(), snaps())).split("\n"), b = renderE0(e0(noShare(), snaps())).split("\n");
  assert.ok(a.includes("allocation differs between share blocks (p = 0.021): the pooled ratios mix periods"));
  assert.ok(a.some((l) => l.startsWith("blocked 0.3: as-used ÷ cloud-only: $/session ×")));
  assert.ok(!a.some((l) => l.startsWith("[")), "plain text: the spec's brackets mark optional lines");
  assert.ok(!a.some((l) => l.startsWith("blocked: per block")), "no placeholder line");
  assert.ok(!a.some((l) => l.startsWith("cloudOnlyShare is not in the log")));
  assert.ok(b.includes("cloudOnlyShare is not in the log: the owner keeps it fixed during E0 (Q2); blocks are routerVersions"));
  assert.ok(!b.some((l) => l.includes("allocation differs")));
});

test("e0: a flagged allocation without a block of 5 sessions per arm prints no blocked line; a p below 0.001 reads p < 0.001", () => {
  const us = [...e0Sessions("cloud-only", 1, { base: 6, share: 0.1, prefix: "pc" }), ...e0Sessions("as-used", 14, { base: 4, share: 0.1, prefix: "pa" }),
    ...e0Sessions("cloud-only", 14, { base: 6, share: 0.9, prefix: "qc" }), ...e0Sessions("as-used", 1, { base: 4, share: 0.9, prefix: "qa" })];
  const t = renderE0(e0(us, snaps())).split("\n");
  assert.ok(t.includes("allocation differs between share blocks (p < 0.001): the pooled ratios mix periods"), t.join("\n"));
  assert.ok(!t.some((l) => l.startsWith("blocked")));
});

test("e0: when only some E0 sessions carry cloudOnlyShare the line says how many, not that the log lacks it", () => {
  const us = noShare().map((u, i) => (i < 3 ? { ...u, snap: { ...u.snap, share: 0.2 } } : u));
  const t = renderE0(e0(us, snaps())).split("\n");
  assert.ok(t.includes("cloudOnlyShare is on 3 of 24 E0 session lines only: blocks are routerVersions"), t.join("\n"));
  assert.ok(!t.some((l) => l.startsWith("cloudOnlyShare is not in the log")));
});

test("e0: when every E0 session is left out, the not-measurable line is followed by the left-out counts (M4)", () => {
  const t = renderE0(e0(strays(), leftOut)).split("\n");
  assert.ok(t.includes("E0: not measurable: no session line carries an E0 arm in the period"));
  assert.ok(t.includes("left out of E0: 1 sessions whose lines disagree on localMembers, 2 whose E0 arm contradicts localMembers"), t.join("\n"));
});

test("e0: no E0 session is an empty-state line that does not start with `_no `", () => {
  assert.equal(renderE0(e0([], snaps())), "### E0 (cloud-only reference)\n\nE0: not measurable: no session line carries an E0 arm in the period");
});

// ---- factors
const session = (id: string, profile: string, arms: Record<string, string>, cost: number, tasks: ReturnType<typeof task>[] = []): SessionUnit => su(id, arms, cost, tasks, {}, profile);
/** Local-first sessions: E2 in three levels (6 standard, 6 small, 5 large) and E13 on the tasks, one level outside the locked list. */
const factorUnits = (): SessionUnit[] => [
  ...Array.from({ length: 6 }, (_, i) => session(`s${i}`, "local-first", { E2: "standard" }, 8 + i, [task(`s${i}a`, { cost: 4 + i, arms: { E13: "unbounded" } }), task(`s${i}b`, { cost: 4, arms: { E13: "16k" }, accepted: i % 3 !== 0 })])),
  ...Array.from({ length: 6 }, (_, i) => session(`m${i}`, "local-first", { E2: "small" }, 5 + i, [task(`m${i}a`, { cost: 2 + i, arms: { E13: "16k" }, accepted: i % 2 === 0 }), task(`m${i}b`, { cost: 3, arms: { E13: "32k" }, routerChecked: true })])),
  ...Array.from({ length: 5 }, (_, i) => session(`l${i}`, "local-first", { E2: "large" }, 12 + i, [task(`l${i}a`, { cost: 6 + i, arms: { E13: "32k" } })])),
  session("w0", "local-first", { E2: "weird" }, 3, [task("w0a")]),
  session("e0", "cloud-first", { E0: "as-used", E2: "small" }, 2),
  session("old", "local-mode", {}, 1),
];
const reviews = [{ event: "review", arms: ["E3=opus"] }, { event: "review", arms: ["E3=sonnet"] }, { event: "spawn", arms: ["E3=opus", "E13=16k"] }];

test("factors: session and child factors per stratum, an unlisted level, a review-unit factor not analysed, render to router-factors.txt", () => {
  golden("router-factors", renderFactors(factorsSection(factorUnits(), reviews)));
});

test("factors: a table whose reference level has no units says so; a factor not analysed names its unit and lines", () => {
  const t = renderFactors(factorsSection(factorUnits().filter((u) => u.snap.arms.E2 !== "standard"), reviews)).split("\n");
  assert.ok(t.includes("reference standard has no units"));
  assert.ok(t.includes("E3: unit review, analysed in Router quality › By arm (3 lines)"));
  assert.ok(renderFactors({ tables: [], notAnalysed: [{ factor: "E17", unit: "review", lines: 2 }] }).split("\n").includes("E17: unit review not analysed yet (2 lines)"));
  assert.ok(renderFactors({ tables: [], notAnalysed: [{ factor: "E17", unit: "review", lines: 2, analysedIn: "E17 harm rule" }] }).split("\n").includes("E17: unit review, analysed in E17 harm rule (2 lines)"), "pa34 M3");
  assert.ok(t.some((l) => l.startsWith("| weird (not in the locked FACTORS) |")));
});

test("factors: a table whose $ is not measurable prints '–' in its $ cells and its effect column", () => {
  const us = factorUnits().map((u) => (u.snap.arms.E2 === "small" ? { ...u, exact: false, untimedLocal: 1 } : u));
  const t = renderFactors(factorsSection(us, [])).split("\n");
  const row = t.find((l) => l.startsWith("| small |") && l.includes("| 6 | 6 |"));
  assert.ok(row, "small row of E2");
  const cells = row!.split("|").map((c) => c.trim());
  assert.deepEqual([cells[4], cells[5], cells[9]], ["–", "–", "–"], "$/unit, $/accepted, effect");
});

test("factors: nothing but E0 is an empty-state line that does not start with `_no `", () => {
  assert.equal(renderFactors(factorsSection([], [])), "### Factors\n\nno factor other than E0 in the period");
});

// ---- E1 and overlap
/** Local requests: `n` per (period, version, followsOther, followsOtherModel) cell, uncached input growing from `input` in steps of 1500, timings on those with `timed`. */
const e1Reqs = (period: E1Req["period"], version: string, followsOther: boolean, n: number, input: number, timed: boolean, swap = false): E1Req[] =>
  Array.from({ length: n }, (_, i) => ({ ts: `2026-10-0${1 + (i % 9)}T10:00:00.000Z`, period, version, followsOther, followsOtherModel: swap, model: "local/q", input: input + 1500 * i, timed,
    ...(timed ? { promptMs: 800 + 100 * i, genMs: 300, cacheN: 4000 + 200 * i, promptN: 1000 } : {}) }));
const split = (): E1Req[] => [
  ...e1Reqs("before", "0.8.0", false, 12, 2000, true), ...e1Reqs("before", "0.8.0", true, 6, 16000, true),
  ...e1Reqs("after", "0.9.0", false, 10, 1500, true), ...e1Reqs("after", "0.9.0", true, 8, 3000, false),
  ...e1Reqs("after", "0.9.0", false, 5, 4000, true, true),
];
const noSplit = (): E1Req[] => [...e1Reqs("all", "0.8.0", false, 7, 2000, true), ...e1Reqs("all", "0.8.0", true, 5, 12000, false)];
const designs = [{ sessionId: "s1", design: "v4", arm: "+--" }, { sessionId: "s2", design: "v4", arm: "-+-" }, { sessionId: "s2", design: "v3", arm: "---" }];
const snapOf = (id: string, arms: Record<string, string>) => ({ id, ts: "", profile: "local-first", version: "0.8.0", arms });

test("e1: cells of period × routerVersion × after-another-session, the timing coverage and the caveat render to router-e1.txt with the overlap", () => {
  const ov = overlap(snaps({ sessions: [snapOf("s1", { E2: "small", E0: "as-used" }), snapOf("s2", { E2: "small", E13: "16k" }), snapOf("s3", { E2: "large" })] }), designs);
  golden("router-e1", [renderE1(e1(split(), "2026-10-05")), renderOverlap(ov)].join("\n\n"));
});

test("e1: without a split date there is one period and the text says which setting sets it", () => {
  const t = renderE1(e1(noSplit())).split("\n");
  assert.ok(t.includes("no split date (setting e1SplitAt): one period"));
  assert.ok(t.some((l) => l.startsWith("| all | 0.8.0 | local/q | no | no | 7 |")));
  assert.ok(renderE1(e1(split(), "2026-10-05")).split("\n").includes("split at 2026-10-05 (setting e1SplitAt)"));
});

test("e1: timing coverage per period and the not-randomized caveat; no local request is an empty-state line", () => {
  const t = renderE1(e1(split(), "2026-10-05")).split("\n");
  assert.ok(t.includes("timings (promptMs, genMs, cacheN, promptN) on 18 of 18 requests (before), 15 of 23 requests (after)"));
  assert.ok(t.some((l) => l.startsWith("_After another session = the previous local request of the provider (end order, one slot) has another session id; after another model = it ran another model")));
  assert.equal(renderE1(e1([])), "### E1 re-prefill (local requests)\n\nno split date (setting e1SplitAt): one period\n\nno local request with a numeric input in the period");
});

test("overlap: an empty overlap is an empty-state line that does not start with `_no `", () => {
  assert.equal(renderOverlap([]), "### Overlap with pi-economics designs (R24)\n\nno session is in both a router factor and a pi-economics design");
});

test("router arms: the unit definition, the left-out line, then E0, E0b, Factors, E1, Overlap in that order; malformed arms entries only when there are some", () => {
  const empty = routerArms({ meter: [], outcomes: [], assignments: [], guards: [] });
  const text = renderRouterArms({ ...empty, leftOut: { armsDisagree: 2, forced: 3, forcedCost: 4.5, malformedArms: 0, malformedSpawnArms: 0 } });
  const lines = text.split("\n");
  assert.ok(lines[0].startsWith("_Units: main sessions with a `session` line"));
  assert.ok(lines[0].endsWith("(a table with local cost that cannot be converted prints no $)._"));
  assert.ok(lines.includes("left out: 2 sessions whose session lines disagree on arms, 3 forced spawns (4.50 $)"));
  assert.ok(!text.includes("arms entries malformed"));
  const heads = lines.filter((l) => l.startsWith("### "));
  assert.deepEqual(heads, ["### E0 (cloud-only reference)", "### E0b (triggered task chains)", "### Factors", "### E1 re-prefill (local requests)", "### Overlap with pi-economics designs (R24)"]);
  assert.ok(!text.includes("profile switched"));
  const switched = renderRouterArms({ ...empty, switched: [{ session: "s1", profiles: ["cloud-first", "local-first"] }, { session: "s2", profiles: ["local-first", "cloud-first", "local-first"] }] }).split("\n");
  assert.ok(switched.includes("routing profile switched in 2 sessions (kept in the profile and arms of their session line; no stratum rule yet): s1 cloud-first → local-first; s2 local-first → cloud-first → local-first"));
  const malformed = (a: number, b: number) => renderRouterArms({ ...empty, leftOut: { armsDisagree: 0, forced: 0, forcedCost: 0, malformedArms: a, malformedSpawnArms: b } }).split("\n");
  assert.ok(malformed(4, 0).includes("arms entries malformed (skipped): 4 on session lines, 0 on spawn lines"));
  assert.ok(malformed(0, 2).includes("arms entries malformed (skipped): 0 on session lines, 2 on spawn lines"));
});

// --- quality (PA2-8): reviews, merges, reverts and the arms of an attributed line
const at = (m: number) => T0 + m * MIN;
const sess = (id: string, arms: string[]) => ({ v: 2, ts: iso(at(-60)), event: "session", taskId: id, profile: "cloud-first", routerVersion: "0.3.0", arms });
const tick = (child: string, parent: string, m: number, role: string) => ({ v: 2, ts: iso(at(m)), event: "spawn", taskId: child, sessionId: child, parentSessionId: parent, kind: "overseer", ticket: role, workerMember: "opus" });
const rvw = (id: string, m: number, o: Record<string, unknown>) => ({ v: 2, ts: iso(at(m)), event: "review", taskId: id, role: "merge", member: "opus", outcome: "approve", attempt: 1, durationMs: 3 * MIN, ...o });
const mrg = (branch: string, m: number, o: Record<string, unknown>) => ({ v: 2, ts: iso(at(m)), event: "merge", taskId: branch, outcome: "merged", repo: "r", repoId: "aaaaaaaaaaaa", ...o });
const rvt = (branch: string, m: number, status: RevertStatus, repo = "r", repoId = "aaaaaaaaaaaa"): RevertRow => ({ id: `${branch}@${iso(at(m))}`, branch, repo, repoId, ts: iso(at(m)), status });
const qLines = [
  sess("s-main", ["E0=cloud-only"]), tick("o1", "s-main", 9, "merge"), tick("o2", "s-x", 30, "plan-author"), tick("o3", "s-y", 31, "plan-author"),
  rvw("rv-1", 1, { arms: ["E2=small"] }), rvw("rv-2", 2, { arms: ["E2=small"], outcome: "revise", inconsistent: true }), rvw("rv-3", 3, { sessionId: "s-main" }),
  rvw("rv-4", 10, { outcome: "revise" }), rvw("rv-5", 4, { sessionId: "s-main", attempt: 2, outcome: "error" }), rvw("rv-6", 32, { role: "plan-author", outcome: "timeout" }),
  rvw("rv-7", 50, { role: "steer", outcome: "invalid" }), rvw("rv-8", 51, { role: "spot", outcome: "approve" }),
  mrg("a", 20, { sessionId: "s-main" }), mrg("b", 21, { arms: ["E2=small"] }), mrg("c", 22, { outcome: "revise", reviewId: "rv-4" }), mrg("c", 23, { reviewId: "rv-4" }),
  mrg("d", 24, { outcome: "refused", reason: "size" }), mrg("e", 25, { outcome: "refused", reason: "dirty" }), mrg("e", 26, { outcome: "failed", reason: "git" }),
  ...Object.values(pe3Base(iso(at(40)), "s-main", "t9", "r.a")), // PE-3: one line per event router 0.5.0 added (Local-first events)
];
const qReverts = [
  rvt("a", 20, "reverted"), rvt("b", 21, "clean"), rvt("c", 23, "pending"), rvt("p", 5, "clean", "app", "bbbbbbbbbbbb"), rvt("q", 6, "no base", "app", ""),
  rvt("x", 7, "repository not configured", "lib", "cccccccccccc"), rvt("y", 8, "commits unknown", "lib", "cccccccccccc"), rvt("z", 9, "not on target", "lib", "cccccccccccc"), rvt("u", 10, "unknown", "lib", "cccccccccccc"),
];
const qualityOf = (lines: any[], reverts: RevertRow[]): RouterQuality => routerQuality(lines, reverts, snapshots(lines), linksOf(lines, treeOf([], lines)));

test("quality: reviews, merges, reverts and the arms of an attributed line render to router-quality.txt", () => {
  golden("router-quality", renderRouterQuality(qualityOf(qLines, qReverts)));
});

test("quality: review rows say whether the verdict binds; attempts ≥ 2 are retries", () => {
  const lines = renderRouterQuality(qualityOf([rvw("rv-1", 1, { binding: true }), rvw("rv-2", 2, { binding: false, outcome: "revise" }), rvw("rv-3", 3, { binding: false, attempt: 2 })], [])).split("\n");
  assert.ok(lines.includes("| role | binding | attempts | review runs | approve | revise | invalid | timeout | error | first-attempt approve (95% CI) | retries (attempt ≥ 2) |"), lines.join("\n"));
  assert.ok(lines.some((l) => l.startsWith("| merge | binding | 1 | 1 | 1 |")));
  assert.ok(lines.some((l) => l.startsWith("| merge | advisory | 2 | 1 | 1 | 1 |")));
});

test("quality: an empty period is six empty-state lines that do not start with `_no `", () => {
  const text = renderRouterQuality(qualityOf([], []));
  for (const l of ["no reviews in the period", "no merge requests in the period", "no merged lines in the period", "no line with arms in the period",
    "no node, split or crossing lines in the period (local-first, router ≥ 0.4.0)",
    "no contact, ladder, lqueue, mqueue, quota or hint lines and no review fields of router 0.5.0 in the period (local-first)"]) assert.ok(text.split("\n").includes(l), l);
  assert.ok(!text.includes("\n_no "));
  assert.deepEqual(text.split("\n").filter((l) => l.startsWith("### ")), ["### Reviews", "### Merges", "### Reverts within 7 days", "### By arm", "### Work tree", "### Local-first events"]);
});

test("quality: when no line is attributable the footer still says how many were not (0.3.0 logs)", () => {
  const ls = [rvw("rv-1", 1, {}), mrg("a", 2, { outcome: "refused", reason: "size" })];
  const text = renderRouterQuality(qualityOf(ls, [])), lines = text.split("\n");
  assert.ok(lines.includes("no line with arms in the period"));
  assert.ok(lines.includes("not attributable to an arm: 1 review lines, 1 merge lines (0 ambiguous links, 2 none)"), text);
  assert.ok(!renderRouterQuality(qualityOf([], [])).includes("not attributable"), "no review or merge line: no footer");
});

test("quality: the revert line, the gaps line and the attribution footer carry the spec's wording", () => {
  const lines = renderRouterQuality(qualityOf(qLines, qReverts)).split("\n");
  assert.ok(lines.includes("revert rate 33% (6% – 79%) of 3 merges with a closed window; not on the target branch (a reset or force-push looks revert-like): 1"));
  assert.ok(lines.includes("not measurable: 1 no base or repoId, 1 repository not configured (setting repos, --repo), 1 commits unknown, 1 not on the target branch, 1 unknown (git failed or timed out)"));
  assert.ok(lines.includes("attribution: 3 lines by their own arms, 3 by a logged session id, 3 by a heuristic link (merge → review → ticket spawn, labelled)"));
  assert.ok(lines.includes("_Intervals count lines as independent; lines cluster in sessions._"));
});

// ---- M6: the whole `## Router arms` body from log lines (outcome and meter lines through analyse), not from hand-made units
import { analyse } from "../core/analyse.ts";
import { pe3Base } from "./pe3-lines.ts";
import { armsLogs } from "./arms-logs.ts";


test("arms from log lines: child-unit factors from spawn arms, a forced and a ticket spawn in an E0 session, a local-mode session render to router-logs.txt (M6)", () => {
  const text = renderRouterArms(analyse(armsLogs()).routerArms);
  golden("router-logs", text);
  const lines = text.split("\n");
  assert.ok(lines.includes("left out: 0 sessions whose session lines disagree on arms, 1 forced spawns (7.00 $)"));
  assert.ok(lines.some((l) => l.startsWith("| cloud-only | 1 | 1 | 5.00 | 5.00 | 100% | 100% | 100% | 0 (0.00 $) |")), "co1: its task's cost in the session, router-checked");
  assert.ok(lines.some((l) => l.startsWith("| as-used | 1 | 1 | 5.50 | – | 0% | – | 0% | 1 (7.00 $) |")), "au1: the overseer's 3 $ stay in it, the forced 7 $ do not; the ticket spawn is no task");
  assert.ok(lines.includes("#### E13 (unit child, profile local-first)"));
  assert.ok(lines.some((l) => l.startsWith("| 16k | 1 | 1 | 0.25 | 0.25 | 100% |")));
  assert.ok(lines.some((l) => l.startsWith("| 32k | 1 | 1 | 0.75 | – | 0% | 0% | 100% |")), "a failed check: not accepted");
  assert.ok(!lines.some((l) => l.includes("local-mode")), "a local-mode session is in no table");
});

test("the package's analyse module exports every router renderer, renderRouterArms included", async () => {
  const api: Record<string, unknown> = await import("../core/analyse.ts");
  for (const f of ["renderE0", "renderE0b", "renderE1", "renderFactors", "renderOverlap", "renderRouterArms", "renderRouterQuality"]) assert.equal(typeof api[f], "function", f);
});

// PA1-13 to PA1-19 (E0 v2, e0v2-delta §4.2): `### E0b (triggered task chains)`.
/** An E0b unit of main session `s<session>` (accepted; covariates fixed but kind and estTokens). */
const e0bUnit = (i: number, session: number, arm: E0v2Unit["arm"], cost: number, o: Partial<E0v2Unit> = {}): E0v2Unit => ({
  u: `s${session}:t${i}`, session: `s${session}`, arm, share: 0.5, kind: i % 3 ? "implement" : "test", estTokens: 800 + 50 * (i % 5), importance: "normal",
  ability: "write", planned: "qwen-local", preTreatment: 0, refused: false, conflicting: false, cost, exact: true, untimedLocal: 0, verdict: "accepted", judged: true, accepted: true,
  escalated: false, revised: false, mainCost: 0.2, reverted7d: "n/a", member: "", preferred: "", draft: false, reviewed: false, ...o });
const e0bUnits = (units: E0v2Unit[], o: Partial<E0v2Units> = {}): E0v2Units => ({ units, refused: units.filter((u) => u.refused).length,
  conflicting: units.filter((u) => u.conflicting).length, forced: 0, preTreatment: units.reduce((n, u) => n + u.preTreatment, 0), unplaced: 0, ...o });
/** n units of one arm, all of block `share`, numbered from `from`; refused ones are not accepted. */
const armUnits = (from: number, n: number, arm: E0v2Unit["arm"], share: number, refused = 0) =>
  Array.from({ length: n }, (_, k) => e0bUnit(from + k, from + k, arm, 1, { share, ...(k < refused ? { refused: true, accepted: false, verdict: "refused", judged: false } : {}) }));
const EO = { B: 200, seed: "g" };
const has = (text: string, line: string): boolean => text.split("\n").includes(line);

test("e0v2: the gate line: met at 30 units per arm, refused units counted; not met below, each arm's units named", () => {
  const met = renderE0b(e0bSection(e0bUnits([...armUnits(0, 30, "cloud-only", 0.5, 2), ...armUnits(100, 30, "as-used", 0.5)]), [], EO));
  assert.ok(has(met, "E0b gate (≥ 30 units per arm): met (cloud-only 30, as-used 30)"), `pi-economics: the gate line, met:\n${met}`);
  const not = renderE0b(e0bSection(e0bUnits([...armUnits(0, 29, "cloud-only", 0.5), ...armUnits(100, 40, "as-used", 0.5)]), [], EO));
  assert.ok(has(not, "E0b gate (≥ 30 units per arm): not met (cloud-only 29, as-used 40)"), `pi-economics: the gate line, not met:\n${not}`);
});

test("e0v2: no unit and no routed line: the gate line, then empty-state lines that do not start with `_no `", () => {
  const text = renderE0b(e0bSection(e0bUnits([]), [], EO));
  assert.deepEqual(text.split("\n"), ["### E0b (triggered task chains)", "", "E0b gate (≥ 30 units per arm): not met (cloud-only 0, as-used 0)", "",
    "no task chain carries an E0b arm in the period", "", "no routed spawn or refuse line carries the counterfactual (`triggered`) in the period"],
  "pi-economics: the empty E0b section");
});

/** Block 0.5: 22 units per arm over 22 main sessions; block 0.2: 20 of 30 units cloud-only (flagged); a unit without a session share. */
const e0bFixture = (): E0v2Units => {
  const half = Array.from({ length: 44 }, (_, i) => {
    const arm = i % 2 ? "as-used" : "cloud-only";
    return e0bUnit(i, i % 22, arm, arm === "as-used" ? 0.6 + 0.1 * (i % 5) : 1 + 0.1 * (i % 4), {
      ...(i === 4 || i === 10 ? { refused: true, accepted: false, verdict: "refused", judged: false } : {}),
      ...(i === 5 || i === 9 ? { escalated: true } : {}), ...(i === 7 ? { revised: true, accepted: false, verdict: "rejected" } : {}),
      ...(i === 1 ? { reverted7d: "no" } : i === 2 ? { reverted7d: "yes" } : {}), mainCost: 0.1 + 0.05 * (i % 3) });
  });
  const skewed = Array.from({ length: 30 }, (_, i) => e0bUnit(100 + i, 100 + (i % 10), i < 20 ? "cloud-only" : "as-used", 2, { share: 0.2 }));
  return e0bUnits([...half, ...skewed, e0bUnit(200, 200, "cloud-only", 1, { share: NaN })], { forced: 1, preTreatment: 2 });
};
const e0bAvail: Availability[] = [{ week: "2026-10-05", routed: 50, plannedLocal: 40, up: 36, triggered: 30 }, { week: "2026-10-12", routed: 20, plannedLocal: 10, up: 5, triggered: 4 }];

test("e0v2: two share blocks, one flagged, a unit without a share, availability per week render to router-e0v2.txt", () => {
  golden("router-e0v2", renderE0b(e0bSection(e0bFixture(), e0bAvail, EO)));
});

test("e0v2: a flagged block prints the flag, not its ratios; the conflicting-draws count is always printed", () => {
  const text = renderE0b(e0bSection(e0bFixture(), e0bAvail, EO));
  assert.ok(has(text, "share 0.2: trigger may differ between arms (p < 0.001): its ratios are not printed"), `pi-economics: the flagged block:\n${text}`);
  assert.ok(!has(text, "#### share 0.2"), "pi-economics: a flagged block has no subsection of ratios");
  assert.ok(has(text, "#### share 0.5"), "pi-economics: an unflagged block has its subsection");
  assert.ok(has(text, "E0b: 0 units with conflicting draws"), "pi-economics: the conflicting-draws line (PA1-13)");
});

test("e0v2: chain lines without a main session are counted in the units paragraph, only when there are some", () => {
  const us = [...armUnits(0, 3, "cloud-only", 0.5), ...armUnits(100, 3, "as-used", 0.5)];
  assert.ok(has(renderE0b(e0bSection(e0bUnits(us, { unplaced: 2 }), [], EO)), "E0b lines without a main session (in no unit): 2"), "pi-economics: the unplaced line");
  assert.ok(!renderE0b(e0bSection(e0bUnits(us), [], EO)).includes("without a main session"), "pi-economics: none unplaced: no such line");
});

test("e0v2: dropped bootstrap draws are printed when there are some, with the intervals they belong to", () => {
  const us = [...Array.from({ length: 3 }, (_, i) => e0bUnit(i, 1, "as-used", 1)), ...Array.from({ length: 3 }, (_, i) => e0bUnit(10 + i, 2, "cloud-only", 2))];
  const text = renderE0b(e0bSection(e0bUnits(us), [], EO));
  assert.ok(text.split("\n").some((l) => l.startsWith("bootstrap draws dropped (an arm without units or a denominator 0 in the resample): ") && l.includes("(Lin-adjusted $/unit ")), `pi-economics: the dropped line:\n${text}`);
  assert.ok(!renderE0b(e0bSection(e0bFixture(), e0bAvail, EO)).includes("draws dropped"), "pi-economics: nothing dropped: no such line");
});

test("e0v2: units that cost 0 are named beside the geometric ratio, which leaves them out; none: no such line", () => {
  const us = [...armUnits(0, 20, "cloud-only", 0.5), ...armUnits(100, 20, "as-used", 0.5)].map((u, i) => (i < 3 ? { ...u, cost: 0 } : u));
  const text = renderE0b(e0bSection(e0bUnits(us), [], EO));
  assert.ok(has(text, "geometric mean leaves out units that cost 0: cloud-only 3, as-used 0 (a refused chain without a retry is one)"), `pi-economics: the zero-cost line:\n${text}`);
  assert.ok(!renderE0b(e0bSection(e0bFixture(), e0bAvail, EO)).includes("leaves out units"), "pi-economics: no zero-cost unit: no such line");
});

test("e0v2: a block with an inexact unit prints '–' for its $ cells and ratios, says why with the untimed count, keeps the binary rows", () => {
  const us = [...armUnits(0, 20, "cloud-only", 0.5), ...armUnits(100, 20, "as-used", 0.5)].map((u, i) => (i === 30 ? { ...u, exact: false, untimedLocal: 3 } : u));
  const text = renderE0b(e0bSection(e0bUnits(us), [], EO));
  assert.ok(has(text, "$ not measurable: local cost not in $ (currency.rates); 3 local requests without durationMs"), `pi-economics: the not-measurable line:\n${text}`);
  assert.ok(text.split("\n").some((l) => l.startsWith("| cloud-only | 20 | – | 20 | 0 | 0 | 0 | – |")), `pi-economics: the $ cells of a row:\n${text}`);
  assert.ok(text.split("\n").some((l) => l.startsWith("as-used ÷ cloud-only, $/unit: – Lin-adjusted (") && l.endsWith("; – unadjusted")), `pi-economics: the ratios:\n${text}`);
  assert.ok(text.split("\n").some((l) => l.startsWith("as-used ÷ cloud-only: $/accepted unit – (Σ $ ÷ accepted units); geometric mean $/unit –")), `pi-economics: the per-accepted and geometric ratios:\n${text}`);
  assert.ok(text.split("\n").some((l) => l.startsWith("as-used − cloud-only (95% CI: Newcombe; session bootstrap): accepted +0.0 pp (")), `pi-economics: the binary rows stay:\n${text}`);
  assert.ok(!renderE0b(e0bSection(e0bFixture(), e0bAvail, EO)).includes("$ not measurable"), "pi-economics: an all-exact block has no such line");
});

// ── pa34 PA3-4: `## Router waits` (spec §4) ──
const wl = (event: string, m: number, o: Record<string, unknown>) => ({ v: 2, ts: iso(T0 + m * MIN), event, ...o });
const lqLine = (m: number, o: Record<string, unknown>) => wl("lqueue", m, { taskId: "main", waiter: "main", outcome: "granted", sessionId: "s1", ...o });
const mqLine = (m: number, o: Record<string, unknown>) => wl("mqueue", m, { taskId: "r.a", target: "lm/r", branch: "lm/r.a", outcome: "merged", rereview: false, sessionId: "s1", ...o });
const RESET = "2026-10-05T12:00:00.000Z";
const qmLine = (phase: string, sid: string, m: number, o: Record<string, unknown> = {}) => ({ v: 1, ts: iso(T0 + m * MIN), sessionId: sid, kind: "quota-wait", phase, provider: "anthropic", window: "5h", resetAt: RESET, ...o });
const qrLine = (kind: string, m: number, o: Record<string, unknown> = {}) => wl("quota", m, { taskId: "main", provider: "anthropic", window: "5h", source: "quota-wait", kind, resetAt: RESET, sessionId: "s1", ...o });
const waitsFixture = () => {
  const outcomes = [
    wl("session", -5, { taskId: "s1", profile: "local-first", arms: [] }), wl("session", -5, { taskId: "s2", profile: "cloud-first", arms: [] }),
    wl("spawn", -4, { taskId: "c1", sessionId: "k1", parentSessionId: "s1" }),
    lqLine(1, { waitedMs: 1200, holder: "child" }), lqLine(2, { waitedMs: 300, holder: "review" }), lqLine(3, { waitedMs: 0, holder: "child", sessionId: "s2" }), lqLine(4, { outcome: "aborted", waitedMs: 40, holder: "child" }),
    lqLine(5, { waiter: "child", taskId: "c1", waitedMs: 2500, holder: "main" }), lqLine(6, { waiter: "review", taskId: "rv-1", waitedMs: 61_000, holder: "child", sessionId: undefined }),
    lqLine(7, { waiter: "review", taskId: "rv-2", outcome: "timeout", waitedMs: 900_000, holder: "child" }), lqLine(8, { waitedMs: undefined }),
    mqLine(10, { waitMs: 0 }), mqLine(11, { waitMs: 1500, rereview: true }), mqLine(12, { outcome: "conflict", waitMs: 800 }), mqLine(13, { outcome: "left", waitMs: 20_000 }), mqLine(14, { waitMs: undefined }),
    qrLine("start", 20), qrLine("end", 40, { waitedMs: 1_200_000 }), qrLine("end", 50, { provider: "lm", waitedMs: 5000 }),
  ];
  const meter = [qmLine("start", "s1", 20), qmLine("end", "k1", 40, { waitedMs: 1_199_000, parentSessionId: "s1" }), qmLine("skip", "s1", 30, { window: "7d", scope: "opus", resetAt: undefined }),
    qmLine("start", "s2", 21), { v: 3, ts: iso(T0), sessionId: "s1", kind: "turn" }];
  return routerWaits({ meter, outcomes, tree: treeOf(meter, outcomes), snaps: snapshots(outcomes) });
};

test("waits: the rendered section equals the golden (local queue, merge queue, quota reconciliation)", () => {
  const text = renderRouterWaits(waitsFixture());
  golden("router-waits", text);
  const lines = text.split("\n");
  assert.ok(lines.includes("matched ends whose waitedMs differ: 1 (Σ |Δ| 1.0 s)"), text);
  assert.deepEqual(lines.filter((l) => l.startsWith("### ")), ["### Local queue", "### Merge queue", "### Quota waits: router and meter"]);
});

test("waits: an empty period is three empty-state lines that do not start with `_no `, the three subsections kept", () => {
  const text = renderRouterWaits(routerWaits({ meter: [], outcomes: [], tree: treeOf([], []), snaps: snapshots([]) }));
  const lines = text.split("\n");
  for (const l of ["no lqueue lines in the period (local-first)", "no mqueue lines in the period (local-first)", "no quota-wait line in the meter and no router quota line of source quota-wait in the period"]) assert.ok(lines.includes(l), l);
  assert.ok(!text.includes("\n_no "));
  assert.deepEqual(lines.filter((l) => l.startsWith("### ")), ["### Local queue", "### Merge queue", "### Quota waits: router and meter"]);
});

test("waits: untimed lines are told apart; the unmatched meter lines are split by the session's profile", () => {
  const lines = renderRouterWaits(waitsFixture()).split("\n");
  assert.ok(lines.includes("lqueue lines without waitedMs: 1"));
  assert.ok(lines.includes("mqueue lines without waitMs: 1"));
  assert.ok(lines.some((l) => l.startsWith("| skip | 1 | 0 | 0 | 1 | 0 | 0 |")), "a local-first skip with no router line");
  assert.ok(lines.some((l) => l.startsWith("| start | 2 | 1 | 1 | 0 | 1 | 0 |")), "the cloud-first session's start is meter-only, other sessions");
});

// ── pa34 PA4-7: `## E17 harm rule` (spec §4) ──
const E17_ASOF = iso(T0 + 400 * DAY);
const kctx = (branch: string, o: Record<string, unknown> = {}) => ({ sessionId: "s-9", branch, commit: sha(9000), stratum: "small" as const, arm: "qwen" as const, ...o });
/** Small: look 50 stops (qwen 10 of 50, cloud none), look 75 does not (cloud 6 more); one qwen merge reverted on day 2. Inert-like: collecting. A batched line, a shadow of no review, a shadow without a merge. */
const e17Fixture = (o: { asOf?: string | null; repos?: boolean } = {}) => {
  const lines = [
    ...e17Lines({ stratum: "small", arm: "cloud", n: 75, escapes: (j) => j >= 50 && j < 56 }), ...e17Lines({ stratum: "small", arm: "qwen", n: 75, escapes: (j) => j < 10, base: 1000 }),
    ...e17Lines({ stratum: "inert-like", arm: "cloud", n: 12, escapes: 1, base: 2000 }), ...e17Lines({ stratum: "inert-like", arm: "qwen", n: 8, escapes: 0, base: 3000 }),
    ...unitLines({ i: 3100, arm: "qwen", stratum: "inert-like", at: 0, merge: false }),
    { ...attempt(kctx("lm/batch"), T0), batch: ["lm/x", "lm/y"] }, shadow(kctx("lm/stray", { commit: sha(9001) }), T0 + MIN, "rv-nowhere"),
  ];
  return e17Harm({ outcomes: lines, ...(o.asOf !== null && { asOf: o.asOf ?? E17_ASOF }), ...(o.repos !== false && { repos: repos({ [sha(1103)]: T0 + 31 * MIN + 2 * DAY }) }) });
};

test("e17: the rendered section equals the golden — a STOP that the last look no longer shows, a collecting stratum, a reverted qwen merge, the left-out counts", () => {
  const text = renderE17Harm(e17Fixture());
  golden("e17-harm", text);
  const lines = text.split("\n");
  assert.equal(lines[0], "summary: small STOP, inert-like collecting; PAUSE FOR OWNER REVIEW (1 reverted qwen-arm merge)", "STOP and PAUSE are the first line");
  assert.ok(lines.some((l) => l.startsWith("status: STOP (first at look 50: P = 0.9") && l.includes("; latest look 75: P = ") && l.endsWith("at look 50): the owner decides (experiments.factors.E17.enabled)")), text);
  assert.ok(lines.includes("status: collecting (first look at 50 counted units per arm: cloud 12, qwen 9)"), text);
  assert.ok(lines.includes(`PAUSE FOR OWNER REVIEW: 1 qwen-arm merge reverted within 7 days (lm/b1003@${sha(1103).slice(0, 7)} merged 2026-10-05)`), text);
  assert.ok(lines.some((l) => l.startsWith("reverts within 7 days, both strata: cloud 0 of 87, qwen 1 of 83 (Fisher exact, two-sided p = ")), text);
  assert.ok(lines.includes("left out: 1 batched review lines carrying E17, 0 units of unknown stratum, 0 units of an E17 level outside the router's list, 1 shadows joined to no review; 0 units whose lines disagree on E17 (counted in their first line's arm), 0 duplicate shadows, 0 shadows whose `of` and own branch/commit name different units, 1 units timed from their shadow (no merged line)"), text);
  assert.deepEqual(lines.filter((l) => l.startsWith("### ")), ["### small (binding, δ 3 pp)", "### inert-like (advisory, δ 5 pp)"]);
  assert.ok(!text.includes("\n_no "));
});

test("e17: no gate line — the one no-data line; no analysis time — said under the summary, nothing counted; no repository — the revert lines say not measurable", () => {
  assert.equal(renderE17Harm(undefined), "E17: no review line carries an E17 arm (E17 is off or not yet drawn)");
  const noTime = renderE17Harm(e17Fixture({ asOf: null })).split("\n");
  assert.equal(noTime[0], "summary: small collecting, inert-like collecting; PAUSE FOR OWNER REVIEW (1 reverted qwen-arm merge)", "a revert found is final: the flag needs no analysis time");
  assert.ok(noTime.includes("analysis time unknown: no unit is counted"));
  assert.ok(noTime.some((l) => l.startsWith("| cloud | 75 | 75 | 75 of 75 (100%) | 0 | 0 | 0 |")), noTime.join("\n"));
  const noRepos = renderE17Harm(e17Fixture({ repos: false })).split("\n");
  assert.equal(noRepos.filter((l) => l === "reverts within 7 days: not measurable (no repository configured: setting repos, --repo)").length, 2, "one per stratum");
  assert.ok(noRepos.includes("reverts within 7 days, both strata: not measurable (no repository configured: setting repos, --repo)"));
  assert.ok(noRepos[0].endsWith("; reverts not checked (no repository configured)"), noRepos[0]);
  assert.ok(!noRepos.some((l) => l.startsWith("PAUSE FOR OWNER REVIEW:")));
});

test("e17: a continue status names the look and the next one; an unbalanced shadow share is flagged", () => {
  const even = e17Harm({ outcomes: [...e17Lines({ stratum: "small", arm: "cloud", n: 55, escapes: 2 }), ...e17Lines({ stratum: "small", arm: "qwen", n: 52, escapes: 2, base: 1000 })], asOf: E17_ASOF, repos: repos() });
  const lines = renderE17Harm(even).split("\n");
  assert.ok(lines.some((l) => /^status: continue \(look 50: P = 0\.\d{3} ≤ 0\.9; next look at 75: cloud 55, qwen 52 counted\)$/.test(l)), lines.join("\n"));
  assert.equal(lines[0], "summary: small continue, inert-like collecting; no reverted qwen-arm merge");
  assert.ok(!lines.some((l) => l.startsWith("shadow share differs")));
  const skew = [...Array.from({ length: 50 }, (_, j) => unitLines({ i: j, arm: "cloud", stratum: "small", at: 0, shadow: j < 40 ? "approve" : "none" })).flat(), ...Array.from({ length: 50 }, (_, j) => unitLines({ i: 500 + j, arm: "qwen", stratum: "small", at: 0, shadow: j < 10 ? "approve" : "none" })).flat()];
  const flagged = renderE17Harm(e17Harm({ outcomes: skew, asOf: E17_ASOF, repos: repos() })).split("\n");
  assert.ok(flagged.some((l) => /^shadow share differs between arms \(Fisher exact p < 0\.001\): the shadowed subsets may not be comparable$/.test(l)), flagged.join("\n"));
});

// qf (router 0.9.0, PE4): the as-used arm by started member, with the confound note and the contention count, and the drafts on the preferred member.
test("e0v2: the as-used arm by started member and the drafts on the preferred member render under the blocks; nothing without a member", () => {
  const us = [...armUnits(0, 30, "cloud-only", 0.5), ...armUnits(100, 4, "as-used", 0.5).map((u, k) => ({ ...u, planned: "qwen-fast", member: k < 3 ? "qwen-fast" : "haiku", preferred: "qwen-fast", draft: k < 2, reviewed: k < 2, revised: k === 0 }))];
  const text = renderE0b(e0bSection(e0bUnits(us), [], EO));
  const lines = text.split("\n");
  assert.ok(lines.includes("#### As-used arm by started member"), `pi-economics: no member heading:\n${text}`);
  assert.ok(lines.some((l) => l.startsWith("| qwen-fast | 3 | ")), "pi-economics: the qwen-fast row");
  assert.ok(lines.some((l) => l.startsWith("started on another member than planned: 1 of 4 as-used units")), "pi-economics: the contention line");
  assert.ok(lines.some((l) => l.startsWith("_Members differ in the kinds and cards they get")), "pi-economics: the confound note");
  assert.ok(lines.includes("#### Drafts by started member (as-used units whose kind prefers a member)"), "pi-economics: no drafts heading");
  assert.ok(lines.some((l) => l.startsWith("| draft | on the preferred member | 2 | 2 | 1 (50%) | 0 (0%) |")), "pi-economics: the draft × on the preferred member row");
  assert.ok(lines.some((l) => l.startsWith("| draft | not on it | 0 | 0 | – | – |")), "pi-economics: the empty cell is printed");
  assert.ok(lines.some((l) => l.startsWith("_Started on the preferred member is post-treatment")), "pi-economics: the post-treatment note");
  assert.ok(!renderE0b(e0bSection(e0bUnits(armUnits(0, 3, "as-used", 0.5)), [], EO)).includes("started member"), "pi-economics: a member section without members");
});

// qf (router 0.9.0, PE5): E0b's `planned` may name the preferred member from the deploy; the report says how it is handled.
test("e0v2: the notes say planned stays a covariate unless a function of kind, and that the deploy is a split point", () => {
  const text = renderE0b(e0bSection(e0bUnits(armUnits(0, 30, "cloud-only", 0.5).concat(armUnits(100, 30, "as-used", 0.5))), [], EO));
  assert.ok(text.split("\n").some((l) => l.startsWith("_planned (router 0.9.0: a kind that prefers a member plans on it, so another member may replace the one planned before, from the deploy)")), `pi-economics: the planned note:\n${text}`);
});
