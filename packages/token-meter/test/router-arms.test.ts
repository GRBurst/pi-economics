// PA1-4 (arms per factor), PA1-5 (curves, frontier), PA1-6 (units not analysed): the generic per-factor tables.
import { test } from "node:test";
import assert from "node:assert/strict";
import { aggregates, armRows, curveOrder, effectOf, factorsSection, factorTable, markFrontier, ratioCI, type Agg, type ArmRow } from "../core/analyse/router-arms.ts";
import { type SessionUnit } from "../core/analyse/router-units.ts";
import { REVIEW_UNIT_FACTORS } from "../core/analyse/review-unit.ts";
import { agg, su, task } from "./router-kit.ts";
import { renderFactors } from "../core/analyse/render-router.ts";

const levels = (rows: Array<{ level: string }>) => rows.map((r) => r.level);

test("rows: a session-unit factor has one aggregate per session listing it, n = 1, its tasks' counts", () => {
  const us = [su("a", { E2: "small" }, 10, [task("1"), task("2", { accepted: false }), task("3", { judged: false, accepted: false })]), su("b", { E2: "large" }, 20), su("c", { E4: "on" }, 99, [task("9")])];
  const aggs = aggregates("E2", "session", us)["local-first"];
  assert.equal(aggs.length, 2, "c does not list E2 and adds nothing");
  assert.deepEqual(aggs[0], { cluster: "a", level: "small", cost: 10, exact: true, untimedLocal: 0, n: 1, judged: 2, accepted: 1, judgedC: 0, acceptedC: 0 });
  const rows = armRows(aggs, ["standard", "small", "large"], () => true);
  assert.deepEqual(levels(rows), ["small", "large"], "only levels with units: no default-fill of standard");
  assert.equal(rows[0].units, 1);
  assert.equal(rows[0].perUnit.mean, 10);
  assert.equal(rows[0].perAccepted.mean, 10);
  assert.equal(rows[0].acceptance.mean, 0.5);
  assert.ok(Number.isNaN(rows[1].perAccepted.mean), "no accepted task: $/accepted is undefined");
});

test("rows (property): Σ over levels of units = the aggregates listing F; a session not listing F leaves the table unchanged", () => {
  const base = [su("a", { E2: "small" }, 1), su("b", { E2: "large" }, 2), su("c", { E2: "small" }, 3)];
  const withOther = [...base, su("z", {}, 50, [task("t")]), su("y", { E4: "on" }, 60)];
  const rowsOf = (us: SessionUnit[]) => armRows(aggregates("E2", "session", us)["local-first"], ["small", "large"], () => true);
  assert.equal(rowsOf(base).reduce((s, r) => s + r.units, 0), 3);
  assert.deepEqual(rowsOf(withOther), rowsOf(base));
});

test("rows: a child-unit factor has one aggregate per (session, level) over the session's tasks listing it", () => {
  const us = [su("a", {}, 100, [task("1", { arms: { E13: "16k" }, cost: 2 }), task("2", { arms: { E13: "16k" }, cost: 4, accepted: false }), task("3", { arms: { E13: "32k" }, cost: 8 }), task("4", { cost: 16 })]),
    su("b", {}, 100, [task("5", { arms: { E13: "16k" }, cost: 1 })])];
  const aggs = aggregates("E13", "child", us)["local-first"];
  assert.equal(aggs.length, 3);
  assert.deepEqual(aggs.filter((a) => a.level === "16k").map((a) => [a.cluster, a.n, a.cost]), [["a", 2, 6], ["b", 1, 1]]);
  const rows = armRows(aggs, ["16k", "32k"], () => true);
  assert.deepEqual([rows[0].units, rows[0].sessions, rows[0].perUnit.mean], [3, 2, 7 / 3]);
  assert.equal(rows[0].perAccepted.mean, 7 / 2);
});

test("rows: acceptance among router-checked tasks, and the share of judged tasks the router vouched for", () => {
  const us = [su("a", { E2: "small" }, 5, [task("1", { routerChecked: true }), task("2", { routerChecked: true, accepted: false }), task("3"), task("4")])];
  const [r] = armRows(aggregates("E2", "session", us)["local-first"], ["small"], () => true);
  assert.equal(r.acceptance.mean, 0.75);
  assert.equal(r.acceptanceChecked.mean, 0.5);
  assert.equal(r.checked, 0.5);
});

test("rows: fewer than 5 units in an arm give no CI, 5 give one; strata are never pooled", () => {
  const mk = (n: number, profile: string) => Array.from({ length: n }, (_, i) => su(`${profile}${i}`, { E2: "small" }, 1 + i, [task("t", { accepted: i % 2 === 0 })], {}, profile));
  const by = aggregates("E2", "session", [...mk(4, "x"), ...mk(5, "y")]);
  assert.deepEqual(Object.keys(by).sort(), ["x", "y"]);
  const [x] = armRows(by.x, ["small"], () => true), [y] = armRows(by.y, ["small"], () => true);
  assert.ok(Number.isNaN(x.perUnit.lo) && Number.isNaN(x.acceptance.hi));
  assert.ok(Number.isFinite(y.perUnit.lo) && y.perUnit.lo <= y.perUnit.mean && y.perUnit.mean <= y.perUnit.hi);
});

test("rows: a level outside the order is its own row after the locked ones, marked by inList", () => {
  const us = [su("a", { E2: "tiny" }, 1), su("b", { E2: "small" }, 1)];
  const rows = armRows(aggregates("E2", "session", us)["local-first"], ["small", "tiny"], (l) => l === "small");
  assert.deepEqual(rows.map((r) => [r.level, r.inList]), [["small", true], ["tiny", false]]);
});

// ---- curves and frontier (PA1-5), reference and $ (PA1-4 c, e)
test("curve: numeric order when every level parses (k = ×1000, unbounded = +∞), else the order given", () => {
  assert.deepEqual(curveOrder(["unbounded", "16k", "32k"]), ["16k", "32k", "unbounded"]);
  assert.deepEqual(curveOrder(["300", "150", "1k", "20"]), ["20", "150", "300", "1k"]);
  assert.deepEqual(curveOrder(["2", "0.5", "10k"]), ["0.5", "2", "10k"]);
  assert.deepEqual(curveOrder(["5x150", "3x80"]), ["5x150", "3x80"]);
  assert.deepEqual(curveOrder(["on", "off", "3"]), ["on", "off", "3"]);
});

const row = (level: string, perAccepted: number, acceptance: number): ArmRow => {
  const ci = (mean: number) => ({ mean, lo: NaN, hi: NaN, n: 1 });
  return { level, inList: true, units: 1, sessions: 1, perUnit: ci(1), perAccepted: ci(perAccepted), acceptance: ci(acceptance), acceptanceChecked: ci(NaN), checked: NaN, frontier: "–" };
};
const frontier = (rs: ArmRow[]) => Object.fromEntries(markFrontier(rs).map((r) => [r.level, r.frontier]));

test("frontier: dominated iff another level has $/accepted ≤ and acceptance ≥, one strictly; ties and non-finite points", () => {
  const f = frontier([row("a", 10, 0.8), row("b", 12, 0.9), row("c", 12, 0.8), row("d", 10, 0.8), row("e", NaN, 0.99), row("f", 9, 0.5)]);
  assert.deepEqual(f, { a: "yes", b: "yes", c: "dominated by a", d: "yes", e: "–", f: "yes" });
});

test("frontier (property): no yes row is dominated, every dominated row is dominated by the level named", () => {
  const rs = [row("a", 5, 0.5), row("b", 6, 0.6), row("c", 7, 0.55), row("d", 4, 0.4), row("e", 8, 0.9)];
  const out = markFrontier(rs), by = new Map(out.map((r) => [r.level, r]));
  for (const r of out) {
    const dominates = (o: ArmRow) => o !== r && o.perAccepted.mean <= r.perAccepted.mean && o.acceptance.mean >= r.acceptance.mean && (o.perAccepted.mean < r.perAccepted.mean || o.acceptance.mean > r.acceptance.mean);
    if (r.frontier === "yes") assert.ok(!out.some(dominates), r.level);
    else assert.ok(dominates(by.get(r.frontier.replace("dominated by ", ""))!), r.level);
  }
});

const five = (level: string, cost: number, o: Partial<Agg> = {}) => Array.from({ length: 5 }, (_, i) => agg(`${level}${i}`, level, cost, 1, o));

test("reference: the first locked level; effects are ratios of $/accepted to it with a CI; the reference row has none", () => {
  const t = factorTable("E13", "child", "local-first", [...five("unbounded", 10), ...five("16k", 20)], ["unbounded", "16k", "32k"]);
  assert.equal(t.reference, "unbounded");
  assert.deepEqual(t.rows.map((r) => r.level), ["16k", "unbounded"], "curve order");
  assert.equal(t.rows[1].effect, undefined);
  assert.equal(t.rows[0].effect!.ratio, 2);
  assert.ok(t.rows[0].effect!.lo <= 2 && t.rows[0].effect!.hi >= 2);
  assert.equal(t.referenceMissing, false);
  assert.equal(t.dollars.measurable, true);
});

test("reference: a reference without units has no effect and is flagged", () => {
  const t = factorTable("E13", "child", "local-first", five("16k", 20), ["unbounded", "16k"]);
  assert.equal(t.referenceMissing, true);
  assert.equal(t.rows[0].effect, undefined);
});

test("reference: fewer than 5 units in an arm give an effect without a CI", () => {
  const t = factorTable("E2", "session", "local-first", [agg("a", "standard", 10, 1), agg("b", "small", 20, 1)], ["standard", "small"]);
  const e = t.rows.find((r) => r.level === "small")!.effect!;
  assert.equal(e.ratio, 2);
  assert.ok(Number.isNaN(e.lo));
  const none = effectOf([agg("a", "x", 10, 1)], [agg("b", "y", 10, 0)], (a) => a.cost, (a) => a.accepted);
  assert.equal(none.dropped, 0, "no interval, no bootstrap: no dropped draws to report");
});

test("effect: a draw where either arm has no accepted task is dropped and counted, never a kept 0 or an ∞ that only one side loses (M1)", () => {
  // two identical arms, 1 of 5 accepted: about 55% of the draws leave an arm without an accepted task
  const arm = (level: string) => Array.from({ length: 5 }, (_, i) => agg(`${level}${i}`, level, 10, i === 0 ? 1 : 0));
  const e = effectOf(arm("a"), arm("b"), (a) => a.cost, (a) => a.accepted);
  assert.equal(e.ratio, 1);
  assert.ok(e.lo > 0, `a draw with no accepted reference task is not a ratio 0 (lo ${e.lo})`);
  assert.ok(e.dropped > 1000 && e.dropped < 1200, `dropped ${e.dropped}`);
});

test("rows: a resample without an accepted task is an unbounded $/accepted draw: it is kept, so the upper bound can be ∞ (M1)", () => {
  const as = Array.from({ length: 5 }, (_, i) => agg(`s${i}`, "x", 10, i === 0 ? 1 : 0));
  const c = ratioCI(as, (a) => a.cost, (a) => a.accepted);
  assert.equal(c.mean, 50);
  assert.equal(c.hi, Infinity);
  assert.ok(Number.isFinite(c.lo));
  const md = renderFactors({ tables: [factorTable("E2", "session", "local-first", as, ["x"])], notAnalysed: [] });
  assert.ok(md.includes(`| 50.00 (${(c.lo).toFixed(2)} – ∞) |`), md);
});

test("$ measurable: one inexact aggregate blanks the table's $ cells and effects, keeps acceptance, counts untimed local requests", () => {
  const t = factorTable("E2", "session", "local-first", [...five("standard", 10), ...five("small", 5, { exact: false, untimedLocal: 2 })], ["standard", "small"]);
  assert.deepEqual(t.dollars, { measurable: false, untimedLocal: 10 });
  for (const r of t.rows) {
    assert.ok(Number.isNaN(r.perUnit.mean) && Number.isNaN(r.perAccepted.mean), r.level);
    assert.equal(r.effect, undefined);
    assert.equal(r.acceptance.mean, 1);
  }
  assert.deepEqual(frontier(t.rows), { standard: "–", small: "–" }, "no $/accepted, no frontier");
});

test("frontier: levels outside the locked list are rows of their own, marked", () => {
  const t = factorTable("E2", "session", "local-first", [...five("standard", 10), ...five("odd", 5)], ["standard", "small"]);
  assert.deepEqual(t.rows.map((r) => [r.level, r.inList]), [["standard", true], ["odd", false]]);
});

// ---- the section (PA1-6)
const FACTORS = { E0: { unit: "session", levels: ["as-used", "cloud-only"], from: "0.3.0" }, E2: { unit: "session", levels: ["standard", "small"], from: "x" }, E13: { unit: "child", levels: ["unbounded", "16k"], from: "x" },
  E3: { unit: "review", levels: ["opus", "sonnet"], from: "x" }, E17: { unit: "review", levels: ["off", "shadow"], from: "x" }, E6: { unit: "request", levels: ["recursive", "flat"], from: "x" } };

test("not analysed (PE-3): E0b, unit chain, is named with the section that analyses it, never a table nor skipped as E0", () => {
  const s = factorsSection([], [{ event: "spawn", arms: ["E0b=cloud-only"] }, { event: "refuse", arms: ["E0b=as-used"] }],
    { ...FACTORS, E0b: { unit: "chain", levels: ["as-used", "cloud-only"] } });
  assert.deepEqual(s.notAnalysed, [{ factor: "E0b", unit: "chain", lines: 2, analysedIn: "Router arms › E0b (triggered task chains)" }], "pi-economics: E0b points to its section");
  assert.deepEqual(s.tables, [], "pi-economics: E0b has no factor table");
});

test("not analysed: a factor of another unit that some line lists is named with its line count; one no line lists is not", () => {
  const out = [{ event: "spawn", arms: ["E3=opus", "E13=16k"] }, { event: "review", arms: ["E3=sonnet"] }, { event: "session", arms: ["E0=as-used"] }, { event: "merge" }];
  const s = factorsSection([], out, FACTORS);
  assert.deepEqual(s.notAnalysed, [{ factor: "E3", unit: "review", lines: 2, analysedIn: "Router quality › By arm" }], "E3 is analysed as review units in Router quality");
  // a review-unit factor is analysed there only when REVIEW_UNIT_FACTORS lists it (one place: core/analyse/review-unit.ts); E17 (router 0.8.0) is analysed per unit in `## E17 harm rule`
  assert.deepEqual(Object.keys(REVIEW_UNIT_FACTORS), ["E3"]);
  assert.deepEqual(factorsSection([], [{ event: "review", arms: ["E17=shadow"] }], FACTORS).notAnalysed, [{ factor: "E17", unit: "review", lines: 1, analysedIn: "E17 harm rule" }], "pa34 M3: E17 points to its section");
  assert.deepEqual(s.tables, []);
});

test("factors: E0 is in no table; tables are per factor and stratum in registry order; a level outside the locked list stays", () => {
  const sess = (id: string, profile: string, arms: Record<string, string>, tasks: any[] = []) => ({ snap: { id, ts: "", profile, version: "1", arms }, cost: 1, exact: true, untimedLocal: 0, tasks, forced: 0, forcedCost: 0 });
  const t = (arms: Record<string, string>) => task("t", { arms });
  const s = factorsSection([sess("a", "local-first", { E2: "small", E0: "as-used" }, [t({ E13: "16k" })]), sess("b", "local-first", { E2: "weird" }), sess("c", "cloud-first", { E2: "small" })], [], FACTORS);
  assert.deepEqual(s.tables.map((x) => [x.factor, x.stratum]), [["E2", "cloud-first"], ["E2", "local-first"], ["E13", "local-first"]]);
  assert.deepEqual(s.tables[1].rows.map((r) => [r.level, r.inList]), [["small", true], ["weird", false]]);
  assert.equal(s.tables[1].referenceMissing, true, "standard has no units");
});
