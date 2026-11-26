// PA1-4 (arms per factor), PA1-5 (curves, frontier), PA1-6 (units not analysed): the generic per-factor tables.
import { test } from "node:test";
import assert from "node:assert/strict";
import { aggregates, armRows } from "../core/analyse/router-arms.ts";
import { type SessionUnit, type TaskUnit } from "../core/analyse/router-units.ts";

type TaskSpec = Partial<TaskUnit> & { cost?: number };
const task = (id: string, o: TaskSpec = {}): TaskUnit => ({ taskId: id, session: "", arms: {}, cost: 1, exact: true, judged: true, accepted: true, routerChecked: false, ...o });
const su = (id: string, arms: Record<string, string>, cost: number, tasks: TaskUnit[] = [], o: Partial<SessionUnit> = {}, profile = "local-first"): SessionUnit => ({
  snap: { id, ts: "", profile, version: "0.8.0", arms }, cost, exact: true, untimedLocal: 0, tasks, forced: 0, forcedCost: 0, ...o });
const levels = (rows: Array<{ level: string }>) => rows.map((r) => r.level);

test("rows: a session-unit factor has one aggregate per session listing it, n = 1, its tasks' counts", () => {
  const us = [su("a", { E2: "small" }, 10, [task("1"), task("2", { accepted: false }), task("3", { judged: false, accepted: false })]), su("b", { E2: "large" }, 20), su("c", { E4: "on" }, 99, [task("9")])];
  const aggs = aggregates("E2", "session", us)["local-first"];
  assert.equal(aggs.length, 2, "c does not list E2 and adds nothing");
  assert.deepEqual(aggs[0], { cluster: "a", level: "small", cost: 10, exact: true, n: 1, judged: 2, accepted: 1, judgedC: 0, acceptedC: 0 });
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
