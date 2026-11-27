// The analyser on assignments v2 (redesign M5c, §7.5, §9.4): units keyed (design, stratum), per-protocol over confirmed read-backs,
// refusal rates, overflow per active hour, the model-switch sensitivity row, design ids never pooled.
import { test } from "node:test";
import assert from "node:assert/strict";
import { analyse, applyKill, renderAnalysis, renderExperiment, type Logs, type Effect } from "../core/analyse.ts";
import { mulberry32 } from "../core/stats.ts";
import { iso, MIN, T0, turns } from "./world.ts";

const D = "a1b2c3d4e5f6", E = "0f9e8d7c6b5a";
const FACTORS: Array<[string, string, [string, string]]> = [
  ["warmPolicy", "cache-lifecycle.warmPolicy", ["native", "orchestrator-aware"]],
  ["mainCacheTtl", "cache-lifecycle.mainCacheTtl", ["5m", "1h"]],
];
const row = (sessionId: string, arm: string, stratum = "api", design = D, factors = FACTORS) => ({
  v: 2, ts: iso(T0), sessionId, design, mode: "explore", eligible: true, stratum, arm,
  factors: Object.fromEntries(factors.map(([name, lever, levels], i) => [name, { lever, assigned: levels[Number(arm[i])] }])),
});
/** A levers line of a root's main: per factor lever the read-back `rb` (default confirmed), v = a unless refused. */
const levers = (sessionId: string, arm: string, rb: Record<string, "confirmed" | "refused" | "unverified"> = {}, design = D) => ({
  v: 2, ts: iso(T0), sessionId, kind: "levers", eligible: true, design, stratum: "api", arm,
  levers: Object.fromEntries(FACTORS.map(([name, lever, levels], i) => {
    const a = levels[Number(arm[i])], r = rb[name] ?? "confirmed";
    return [lever, r === "refused" ? { v: levels[1 - Number(arm[i])], s: "ext", a, rb: r } : { v: a, s: "pe", a, rb: r }];
  })),
});
/** A cloud root of 1 active hour, `usd` in all. */
const cloud = (id: string, arm: string, usd: number, extra: Record<string, unknown> = {}, design = D) => turns(id, T0 + MIN, 7, { v: 2, arm, design, costUsd: usd / 7, ...extra });
const logs = (meter: Record<string, unknown>[], rows: Record<string, unknown>[], plans?: Logs["plans"]): Logs => ({ meter, outcomes: [], guards: [], assignments: rows, plans });
const stratumOf = (l: Logs, s = "api", d = D) => analyse(l).experiment.designs.find((x) => x.design === d)!.strata.find((x) => x.stratum === s)!;
const eff = (es: Effect[], f: string) => es.find((e) => e.factor === f)!;
const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

/** Eight units of 1 active h in four arms: warmPolicy low 10/12 $, high 20/24 $ (marginal ratios 11 and 22). */
const base = () => {
  const spec: Array<[string, string, number]> = [["a", "00", 10], ["b", "00", 10], ["c", "10", 20], ["d", "10", 20], ["e", "01", 12], ["f", "01", 12], ["g", "11", 24], ["h", "11", 24]];
  return spec.map(([id, arm, usd]) => ({ id, arm, usd }));
};

test("T5c.1: units are keyed (design, stratum) from the v2 rows: a stratum named by the row, the arm's factors from the row", () => {
  const us = base();
  const l = logs(us.flatMap((u) => cloud(u.id, u.arm, u.usd)), us.map((u, i) => row(u.id, u.arm, i < 4 ? "api" : "opus")));
  const d = analyse(l).experiment.designs.find((x) => x.design === D)!;
  assert.deepEqual(d.strata.map((s) => s.stratum).sort(), ["api", "opus"]);
  assert.deepEqual(d.strata.find((s) => s.stratum === "opus")!.balance.map((b) => [b.arm, b.units]), [["01", 2], ["11", 2]]);
});

test("T5c.2: a v2 stratum named by its row takes the objective from settings: wallMs = Σ durationMs of the main's requests per active hour", () => {
  const us = base();
  const meter = us.flatMap((u) => cloud(u.id, u.arm, u.usd, { durationMs: u.usd * 1000 }));
  const l = { ...logs(meter, us.map((u) => row(u.id, u.arm, "opus"))), expSettings: { strata: { opus: { objective: "wallMs" } } } };
  const s = stratumOf(l, "opus");
  assert.equal(s.objective, "wallMs");
  const e = eff(s.effects, "warmPolicy");
  assert.ok(!("notMeasurable" in e));
  if ("notMeasurable" in e) return;
  close(e.ratioA, 7 * 11 * 1000); close(e.ratioB, 7 * 22 * 1000);
});

test("T5c.3: per-protocol keeps the units whose every factor lever is read back 'confirmed'; unverified and refused units leave it", () => {
  const us = base();
  // c ("10") is unverified on warmPolicy, e ("01") refused on mainCacheTtl.
  const lv = us.map((u) => levers(u.id, u.arm, u.id === "c" ? { warmPolicy: "unverified" } : u.id === "e" ? { mainCacheTtl: "refused" } : {}));
  const s = stratumOf(logs([...us.flatMap((u) => cloud(u.id, u.arm, u.usd)), ...lv], us.map((u) => row(u.id, u.arm))));
  assert.ok(s.perProtocol, "a v2 stratum has a per-protocol block");
  assert.equal(s.perProtocol!.units, 6);
  assert.equal(s.perProtocol!.excluded, 2);
  const e = eff(s.perProtocol!.effects, "warmPolicy");
  assert.ok(!("notMeasurable" in e));
  if ("notMeasurable" in e) return;
  assert.deepEqual([e.nA, e.nB], [3, 3]); // low: a b f; high: d g h
  close(e.ratioA, 32 / 3); close(e.ratioB, 68 / 3);
  // The intention-to-treat estimate keeps every unit.
  const itt = eff(s.effects, "warmPolicy");
  if (!("notMeasurable" in itt)) assert.deepEqual([itt.nA, itt.nB], [4, 4]);
});

test("T5c.3: a unit without a levers line is not confirmed; the rendering labels per-protocol a non-randomized comparison", () => {
  const us = base();
  const l = logs(us.flatMap((u) => cloud(u.id, u.arm, u.usd)), us.map((u) => row(u.id, u.arm)));
  assert.equal(stratumOf(l).perProtocol!.units, 0);
  const text = renderExperiment(analyse(l).experiment.designs);
  assert.ok(text.includes("non-randomized comparison"), text);
  assert.ok(text.includes("Per-protocol"), text);
});

test("T5c.4: refusal rate per factor = refused ÷ eligible; above 0.20 the add-on is flagged broken (0.20 itself is not)", () => {
  const us = base().concat([{ id: "i", arm: "00", usd: 10 }, { id: "j", arm: "00", usd: 10 }]);
  const lv = (refused: string[]) => us.map((u) => levers(u.id, u.arm, refused.includes(u.id) ? { warmPolicy: "refused" } : {}));
  const world = (refused: string[]) => logs([...us.flatMap((u) => cloud(u.id, u.arm, u.usd)), ...lv(refused)], us.map((u) => row(u.id, u.arm)));
  const two = stratumOf(world(["a", "c"])).refusal!; // 2 / 10 = 0.20
  const w2 = two.find((r) => r.factor === "warmPolicy")!;
  assert.deepEqual([w2.eligible, w2.refused, w2.broken, w2.lever], [10, 2, false, "cache-lifecycle.warmPolicy"]);
  close(w2.rate, 0.2);
  const three = stratumOf(world(["a", "c", "e"])).refusal!;
  const w3 = three.find((r) => r.factor === "warmPolicy")!;
  assert.deepEqual([w3.refused, w3.broken], [3, true]);
  assert.equal(three.find((r) => r.factor === "mainCacheTtl")!.refused, 0);
  assert.ok(renderExperiment(analyse(world(["a", "c", "e"])).experiment.designs).includes("broken add-on"));
  assert.ok(!renderExperiment(analyse(world(["a"])).experiment.designs).includes("broken add-on"));
});

test("T5c.5: context overflows per active hour per arm (errorKind), error lines add no hours", () => {
  const us = base();
  const errLine = (id: string, at: number, errorKind: string) => ({ v: 2, ts: iso(T0 + at * MIN), sessionId: id, provider: "anthropic", model: "claude-opus", kind: "turn", status: "error", errorKind, arm: "00", design: D });
  const l = logs([...us.flatMap((u) => cloud(u.id, u.arm, u.usd)), errLine("a", 5, "context_overflow"), errLine("a", 6, "context_overflow"), errLine("b", 5, "context_overflow"), errLine("a", 3, "rate_limit")], us.map((u) => row(u.id, u.arm)));
  const o = stratumOf(l).overflow!;
  const r = o.find((x) => x.arm === "00")!;
  assert.deepEqual([r.overflows, r.units], [3, 2]);
  close(r.hours, 2); close(r.perHour, 1.5);
  assert.equal(o.find((x) => x.arm === "11")!.overflows, 0);
  assert.ok(renderExperiment(analyse(l).experiment.designs).includes("Context overflows"));
});

test("T5c.6: the sensitivity row restricts a unit's objective to requests billed as its start class; a model switch is counted", () => {
  const us = base();
  const plans = { llama: { billing: "local" as const, windows: [] as ("5h" | "7d")[] } };
  // c switches its main to the local provider after 3 requests.
  const meter = us.flatMap((u) => cloud(u.id, u.arm, u.usd).map((x, i) => (u.id === "c" && i >= 3 ? { ...x, provider: "llama", model: "qwen" } : x)));
  const l = logs(meter, us.map((u) => row(u.id, u.arm)), plans);
  const s = stratumOf(l);
  assert.ok(s.sensitivity);
  assert.equal(s.sensitivity!.switched, 1);
  const e = eff(s.sensitivity!.effects, "warmPolicy");
  assert.ok(!("notMeasurable" in e));
  if ("notMeasurable" in e) return;
  close(e.ratioA, 11); close(e.ratioB, (60 / 7 + 20 + 24 + 24) / 4);
  const itt = eff(s.effects, "warmPolicy");
  if (!("notMeasurable" in itt)) close(itt.ratioB, 22); // the primary estimate counts every request
  assert.ok(renderExperiment(analyse(l).experiment.designs).includes("Sensitivity"));
});

test("T5c.7 property: two designs with equal factor names (distinct ids) are never pooled", () => {
  for (let seed = 1; seed <= 25; seed++) {
    const rand = mulberry32(seed);
    const meter: Record<string, unknown>[] = [], rows: Record<string, unknown>[] = [], onlyD: Record<string, unknown>[] = [], rowsD: Record<string, unknown>[] = [];
    const n = 6 + Math.floor(rand() * 10);
    for (let i = 0; i < n; i++) {
      const design = rand() < 0.5 ? D : E, id = `s${seed}-${i}`, arm = `${Math.floor(rand() * 2)}${Math.floor(rand() * 2)}`, usd = 1 + Math.floor(rand() * 30);
      const ls = cloud(id, arm, usd, {}, design), r = row(id, arm, rand() < 0.3 ? "opus" : "api", design);
      meter.push(...ls); rows.push(r);
      if (design === D) { onlyD.push(...ls); rowsD.push(r); }
    }
    const all = analyse(logs(meter, rows)).experiment.designs, d = analyse(logs(onlyD, rowsD)).experiment.designs;
    assert.deepEqual(all.map((x) => x.design).sort(), [...new Set(rows.map((r) => r.design as string))].sort(), `seed ${seed}`);
    assert.deepEqual(all.find((x) => x.design === D)?.strata, d.find((x) => x.design === D)?.strata, `seed ${seed}: design D's strata do not depend on E`);
  }
});

// ---- T5c.9: kill switch and posterior per (design, stratum), written where the v2 engine reads them ---------------------

/** Units a1..a3 (arm "00") and b1..b3 (arm "10") in each stratum; in "api" every task of an "10" unit is rejected, in "opus" all are accepted. */
function killWorld(): Logs {
  const meter: Record<string, unknown>[] = [], rows: Record<string, unknown>[] = [], outcomes: Record<string, unknown>[] = [];
  for (const stratum of ["api", "opus"]) for (const [prefix, arm] of [["a", "00"], ["b", "10"]]) for (let i = 1; i <= 3; i++) {
    const id = `${stratum}-${prefix}${i}`;
    meter.push(...cloud(id, arm, 10 + i));
    rows.push(row(id, arm, stratum));
    outcomes.push({ v: 1, ts: iso(T0 + 30 * MIN), event: "spawn", taskId: `t-${id}`, sessionId: `c-${id}`, parentSessionId: id },
      { v: 1, ts: iso(T0 + 40 * MIN), event: "verdict", taskId: `t-${id}`, verdict: stratum === "api" && arm === "10" ? "rejected" : "accepted" });
  }
  return { meter, outcomes, guards: [], assignments: rows, expSettings: { guards: { minSessions: 3, threshold: 0.2 } } };
}

test("T5c.9: the kill switch runs per (design, stratum): an arm bad in one stratum is disabled there only; the flat kill list holds no v2 arm", () => {
  const g = analyse(killWorld()).guards;
  assert.deepEqual(g.perStratum.map((s) => [s.design, s.stratum, Object.keys(s.kill)]), [[D, "api", ["10"]], [D, "opus", []]]);
  assert.match(g.perStratum[0].kill["10"], /acceptance 0% \(0\/3\) vs baseline 100% \(3\/3\)/);
  assert.deepEqual(g.kill, {});
});

test("T5c.9: applyKill writes designs.<id>.<stratum> = { disabled, posterior (reward by arm), reasons }, keeps the flat keys and other designs, and writes no v2 arm flat", () => {
  const a = analyse(killWorld());
  const old = { disabled: ["-+-"], posterior: { "-+-": { mean: -1, sd: 1 } }, reasons: { "-+-": "old" },
    designs: { [D]: { api: { disabled: ["11"], reasons: { "11": "earlier" }, extra: true } }, "ffffffffffff": { api: { disabled: ["1"] } } } };
  const s = applyKill(old, a) as any;
  assert.deepEqual(s.disabled, ["-+-"]);
  assert.deepEqual(Object.keys(s.posterior), []);
  assert.deepEqual(s.designs[D].api.disabled, ["11", "10"]);
  assert.deepEqual(s.designs[D].api.reasons["11"], "earlier");
  assert.ok(String(s.designs[D].api.reasons["10"]).startsWith("acceptance"));
  assert.equal(s.designs[D].api.extra, true);
  assert.deepEqual(s.designs[D].opus.disabled, []);
  assert.deepEqual(Object.keys(s.designs[D].opus.posterior).sort(), ["00", "10"]);
  const p = s.designs[D].api.posterior["00"];
  assert.ok(p.mean < 0 && p.sd >= 0, "a reward: minus dollars per active hour");
  assert.deepEqual(s.designs.ffffffffffff, { api: { disabled: ["1"] } });
});

test("T5c.9: the guards section lists the v2 engine's kill switch per design and stratum", () => {
  const text = renderAnalysis(analyse(killWorld()), new Date(T0));
  assert.ok(text.includes(`- design ${D} stratum api: disable \`10\`: acceptance`), text);
  assert.ok(text.includes(`- design ${D} stratum opus: no arm would be disabled`), text);
});

test("review M1: the posterior follows the stratum's objective: only apiUsd has an estimator (API-eq $/h); any other writes an empty posterior, so the engine falls back to the blocks", () => {
  const w = killWorld();
  const l = { ...w, meter: w.meter.map((x) => ({ ...x, durationMs: 1000 })), expSettings: { ...w.expSettings, strata: { opus: { objective: "wallMs" } } } };
  const s = applyKill({}, analyse(l)) as any;
  assert.deepEqual(s.designs[D].opus.posterior, {}, "wallMs: no posterior, never { mean 0, sd 0 } arms");
  assert.deepEqual(Object.keys(s.designs[D].api.posterior).sort(), ["00", "10"], "apiUsd unchanged");
  assert.equal(analyse(l).guards.perStratum.find((x) => x.stratum === "opus")!.objective, "wallMs");
  assert.deepEqual(s.designs[D].opus.disabled, [], "the kill switch (acceptance, signals) does not depend on the objective");
});

test("review m1: the refusal denominator is the units with a levers line (as in the Levers section); units without one are counted apart and in Data quality", () => {
  const us = base().concat([{ id: "i", arm: "00", usd: 10 }, { id: "j", arm: "00", usd: 10 }]);
  const noLine = ["g", "h", "j"]; // 3 of 10 units have no levers line
  const lv = us.filter((u) => !noLine.includes(u.id)).map((u) => levers(u.id, u.arm, u.id === "a" || u.id === "c" ? { warmPolicy: "refused" } : {}));
  const l = logs([...us.flatMap((u) => cloud(u.id, u.arm, u.usd)), ...lv], us.map((u) => row(u.id, u.arm)));
  const w = stratumOf(l).refusal!.find((r) => r.factor === "warmPolicy")!;
  assert.deepEqual([w.eligible, w.refused, w.noLevers, w.broken], [7, 2, 3, true]); // 2/7 = 29 % (2/10 would be 20 %: not flagged)
  close(w.rate, 2 / 7);
  const text = renderAnalysis(analyse(l), new Date(T0));
  assert.ok(text.includes("3 without a levers line"), text);
  const q = analyse(l).quality.unjoinable.find((x) => x.what.startsWith("eligible units"));
  assert.equal(q?.n, 3);
});

test("P12: an ineligible session (a reason, no arm: no feasible level) is in no refusal rate", () => {
  const us = base();
  const lv = us.map((u) => levers(u.id, u.arm, u.id === "a" ? { warmPolicy: "refused" } : {}));
  const ineligible = ["x", "y", "z"].map((id) => ({ v: 2, ts: iso(T0), sessionId: id, mode: "explore", eligible: false, stratum: "api", design: D, reason: "no feasible level" }));
  const mk = (extra: Record<string, unknown>[]) => logs([...us.flatMap((u) => cloud(u.id, u.arm, u.usd)), ...lv, ...extra.flatMap((r) => turns(r.sessionId as string, T0 + MIN, 7, { costUsd: 1 }))], [...us.map((u) => row(u.id, u.arm)), ...extra]);
  const plain = stratumOf(mk([])).refusal!.find((r) => r.factor === "warmPolicy")!;
  const withIne = stratumOf(mk(ineligible)).refusal!.find((r) => r.factor === "warmPolicy")!;
  assert.deepEqual(withIne, plain, "ineligible sessions change neither numerator, denominator nor noLevers");
  assert.equal(withIne.refused, 1);
});

test("review m2/m3: v2 designs' texts say what is per stratum and what is pooled; the primary table is titled intention-to-treat", () => {
  const us = base();
  const text = renderExperiment(analyse(logs(us.flatMap((u) => cloud(u.id, u.arm, u.usd)), us.map((u) => row(u.id, u.arm, "opus")))).experiment.designs);
  assert.ok(text.includes("named by each root's assignment row"), text);
  assert.ok(!text.includes("the billing class of the provider of a root session's main"), "a v2 stratum is no billing class");
  assert.ok(text.includes("Per arm (pooled over the design's strata, descriptive only: the kill switch and the posterior are per stratum"), text);
  assert.ok(!text.includes("feed the kill switch and the arm posterior"), text);
  assert.ok(text.includes("Intention-to-treat (primary)"), text);
  assert.ok(text.includes("as the intention-to-treat table"), text);
  assert.ok(!text.includes("as the table above"), text);
  const g = renderAnalysis(analyse(killWorld()), new Date(T0));
  assert.ok(g.includes("rows of a v2 design are pooled across its strata"), g);
});

test("review m4: for a points objective the sensitivity row is not measurable (the quota is the account's, not split by billing class), never a copy of the ITT row", () => {
  const us = base();
  const l = { ...logs(us.flatMap((u) => cloud(u.id, u.arm, u.usd)), us.map((u) => row(u.id, u.arm))), expSettings: { strata: { api: { objective: "points5h" } } } };
  const s = stratumOf(l);
  assert.equal(s.objective, "points5h");
  const e = eff(s.sensitivity!.effects, "warmPolicy");
  assert.ok("notMeasurable" in e);
  if ("notMeasurable" in e) assert.ok(e.notMeasurable.includes("billing class"), e.notMeasurable);
});

test("review L2/N3: the per-protocol text says which levers line decides (the root's last up to the period's end) and that units without a line are left out", () => {
  const us = base();
  const text = renderExperiment(analyse(logs(us.flatMap((u) => cloud(u.id, u.arm, u.usd)), us.map((u) => row(u.id, u.arm)))).experiment.designs);
  assert.ok(text.includes("last levers line"), text);
  assert.ok(text.includes("or without a levers line"), text);
});

// M8 T8.5: points5h / points7d = Σ_c β_c × the API-eq $ of component c over the unit's requests (the M4 calibration), per provider and window kind.
// The Thompson posterior is written only for apiUsd strata (M5c): no estimator for points objectives, so `posterior` stays {} for them.
import { experiment } from "../core/analyse/experiment.ts";
import { allocate } from "../core/analyse/units.ts";
const fit = (beta: number): any => ({ n: 12, beta: { input: beta, cacheRead: beta, cacheWrite: beta, output: beta }, r2: 0.99, sigma: 1, share: { input: 0.25, cacheRead: 0.25, cacheWrite: 0.25, output: 0.25 }, usdPerPoint: [], flags: [] });
const pointsWorld = (objective: string) => {
  const us = base(), meter = us.flatMap((u) => cloud(u.id, u.arm, u.usd)), rows = us.map((u) => row(u.id, u.arm));
  return { meter, rows, expSettings: { strata: { api: { objective } } } };
};
const strat = (ds: ReturnType<typeof experiment>) => ds.find((d) => d.design === D)!.strata.find((s) => s.stratum === "api")!;

test("T8.5 points5h: Σ β × the unit's API-eq $ with the provider's 5h fit (β = 2 everywhere: twice the API-eq $ per hour); the 7d fit is not the 5h one", () => {
  const w = pointsWorld("points5h"), fits = new Map([["anthropic\u00005h", fit(2)]]);
  const api = strat(experiment(w.meter, w.rows, { strata: { api: { objective: "apiUsd" } } }, {}, new Map())), pts = strat(experiment(w.meter, w.rows, w.expSettings, {}, new Map(), fits));
  assert.equal(pts.objective, "points5h");
  const a = eff(api.effects, "warmPolicy"), p = eff(pts.effects, "warmPolicy");
  assert.ok(!("notMeasurable" in a) && !("notMeasurable" in p));
  if ("notMeasurable" in a || "notMeasurable" in p) return;
  close(p.ratioA, 2 * a.ratioA, 1e-6); close(p.ratioB, 2 * a.ratioB, 1e-6);
  const seven = strat(experiment(w.meter, w.rows, { strata: { api: { objective: "points7d" } } }, {}, new Map(), fits));
  assert.ok("notMeasurable" in eff(seven.effects, "warmPolicy"), "pi-economics: a 5h fit gives no 7d points");
});

test("T8.5 points5h: no fit or fewer than 8 complete windows (notEnough) is not measurable, the reason names the calibration; never 0", () => {
  const w = pointsWorld("points5h");
  for (const fits of [undefined, new Map(), new Map([["anthropic\u00005h", { n: 3, notEnough: true } as any]])]) {
    const e = eff(strat(experiment(w.meter, w.rows, w.expSettings, {}, new Map(), fits)).effects, "warmPolicy");
    assert.ok("notMeasurable" in e, `${fits === undefined ? "no fits" : "fits"}`);
    if ("notMeasurable" in e) assert.ok(e.notMeasurable.includes("calibration"), e.notMeasurable);
  }
});

test("T8.5 a points stratum writes no posterior (the engine falls back to blocks): { } for the stratum", () => {
  const w = pointsWorld("points5h"), l = { ...logs(w.meter, w.rows), expSettings: w.expSettings };
  const state = applyKill({}, analyse(l));
  assert.deepEqual((state.designs as any)[D].api.posterior, {}, "pi-economics: points objective, no posterior");
});

test("review M8 #4a: a component under 1 % of the windows' $ is not identifiable: its β (noise, 1000 here) adds nothing to the points", () => {
  const w = pointsWorld("points5h");
  const noisy: any = { ...fit(2), beta: { input: 1000, cacheRead: 2, cacheWrite: 2, output: 2 }, share: { input: 0.0001, cacheRead: 0.3, cacheWrite: 0.3, output: 0.3999 } };
  const zero: any = { ...noisy, beta: { ...noisy.beta, input: 0 } };
  const ratio = (f: any) => { const e = eff(strat(experiment(w.meter, w.rows, w.expSettings, {}, new Map(), new Map([["anthropic\u00005h", f]]))).effects, "warmPolicy"); return "notMeasurable" in e ? NaN : e.ratioA; };
  close(ratio(noisy), ratio(zero), 1e-9);
  assert.ok(ratio(zero) > 0);
});

test("review M8 #4b: the cacheWrite component of the points is the 5-minute and the 1-hour write together (a line with cacheWrite1h)", () => {
  const us = base(), extra = { cacheWrite: 1000, cacheWrite1h: 600, input: 100, cacheRead: 5000, output: 50 };
  const meter = us.flatMap((u) => cloud(u.id, u.arm, u.usd, extra)), rows = us.map((u) => row(u.id, u.arm));
  const only = (c: string): any => ({ ...fit(0), beta: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, [c]: 10 } });
  const e = eff(strat(experiment(meter, rows, { strata: { api: { objective: "points5h" } } }, {}, new Map(), new Map([["anthropic\u00005h", only("cacheWrite")]]))).effects, "warmPolicy");
  assert.ok(!("notMeasurable" in e));
  if ("notMeasurable" in e) return;
  const low = new Set(["a", "b", "e", "f"]); // warmPolicy low: arms 00 and 01, 4 units of 1 active h
  const pts = meter.filter((l) => low.has(String(l.sessionId))).reduce((t, l) => { const x = allocate(l, 600); assert.ok(x.cacheWrite1h > 0 && x.cacheWrite5m > 0); return t + 10 * (x.cacheWrite5m + x.cacheWrite1h); }, 0);
  close(e.ratioA, pts / 4, 1e-9);
});

// ---- live-fix (dbg-live report): per-protocol reason, sensitivity reason, switched, refusal split ----

test("fix1: a per-protocol row with no unit fully confirmed says so with the count, not 'under 0.05 active h'", () => {
  const us = base();
  const lv = us.map((u) => levers(u.id, u.arm, { warmPolicy: "refused" }));
  const s = stratumOf(logs([...us.flatMap((u) => cloud(u.id, u.arm, u.usd)), ...lv], us.map((u) => row(u.id, u.arm))));
  assert.equal(s.perProtocol!.units, 0);
  const e = s.perProtocol!.effects[0]!;
  assert.ok("notMeasurable" in e);
  if ("notMeasurable" in e) {
    assert.ok(e.notMeasurable.includes("confirmed") && e.notMeasurable.includes("0 of 8"), e.notMeasurable);
    assert.ok(!e.notMeasurable.includes("under 0.05"), e.notMeasurable);
  }
});

const NUDGE: Array<[string, string, [string, string]]> = [["nudge", "infinite-context.nudgeAtTokens", ["low", "high"]]];
const nudgeLine = (id: string, at: number, arm: string, state: Record<string, unknown>) =>
  ({ v: 2, ts: iso(T0 + at * MIN), sessionId: id, kind: "levers", eligible: true, design: D, stratum: "api", arm, levers: { "infinite-context.nudgeAtTokens": state } });
const nudgeWorld = (units: Array<[string, string, Array<Record<string, unknown>>]>) =>
  logs([...units.flatMap(([id, arm]) => cloud(id, arm, 10)), ...units.flatMap(([id, arm, states]) => states.map((s, i) => nudgeLine(id, i * 30, arm, s)))],
    units.map(([id, arm]) => row(id, arm, "api", D, NUDGE)));
const confirmed = { v: 175000, s: "pe", a: 175000, rb: "confirmed", tier: "seed" };
const gate = { v: 400000, s: "fixed", a: 0.75, rb: "refused", tier: "seed" };

test("fix2: a refusal of a seed-tier rule with no range (fixed) is 'rule has no range', not a broken add-on", () => {
  const r = stratumOf(nudgeWorld([["a", "0", [gate]], ["b", "0", [gate]], ["c", "1", [confirmed]]])).refusal!.find((x) => x.factor === "nudge")!;
  assert.deepEqual([r.eligible, r.refused, r.noRange, r.broken], [3, 0, 2, false]);
});

test("fix2: a unit that confirmed the seed and then ran on a rule with no range is counted as such, not as a refusal", () => {
  const r = stratumOf(nudgeWorld([["a", "0", [confirmed, gate]], ["b", "0", [gate]], ["c", "1", [confirmed]]])).refusal!.find((x) => x.factor === "nudge")!;
  assert.deepEqual([r.refused, r.noRange, r.noRangeAfter, r.broken], [0, 2, 1, false]);
});

test("fix2: an adoption failure (the extension redrew the seed, source ext) still flags the add-on", () => {
  const ext = { v: 123456, s: "ext", a: 175000, rb: "refused", tier: "seed" };
  const r = stratumOf(nudgeWorld([["a", "0", [ext]], ["b", "0", [confirmed]], ["c", "1", [confirmed]]])).refusal!.find((x) => x.factor === "nudge")!;
  assert.deepEqual([r.refused, r.noRange, r.broken], [1, 0, true]);
});

test("fix3: a refusal of a control-tier lever with source fixed (pi clamped it) still flags the add-on", () => {
  const ctl = { v: "off", s: "fixed", a: "on", rb: "refused", tier: "control" };
  const r = stratumOf(nudgeWorld([["a", "0", [ctl]], ["b", "0", [confirmed]], ["c", "1", [confirmed]]])).refusal!.find((x) => x.factor === "nudge")!;
  assert.deepEqual([r.refused, r.noRange, r.broken], [1, 0, true]);
});

test("fix4: switched counts a unit recorded local whose requests ran on a cloud provider", () => {
  const us = base();
  const plans = { llama: { billing: "local" as const, windows: [] as ("5h" | "7d")[] } };
  const l = logs(us.flatMap((u) => cloud(u.id, u.arm, u.usd)), us.map((u) => row(u.id, u.arm, "local")), plans);
  assert.equal(stratumOf(l, "local").sensitivity!.switched, 8);
});

test("fix5: a localCost sensitivity row says the unit has no local request in its start class, not the quota points", () => {
  const us = base();
  const l = { ...logs(us.flatMap((u) => cloud(u.id, u.arm, u.usd)), us.map((u) => row(u.id, u.arm, "local"))), expSettings: { strata: { local: { objective: "localCost" } } } };
  const e = eff(stratumOf(l, "local").sensitivity!.effects, "warmPolicy");
  assert.ok("notMeasurable" in e);
  if ("notMeasurable" in e) {
    assert.ok(e.notMeasurable.includes("start class") && e.notMeasurable.includes("localCost"), e.notMeasurable);
    assert.ok(!e.notMeasurable.includes("quota points"), e.notMeasurable);
  }
});

// ---- review fixes: the confirmed history reads the whole log up to the period's end; the narrow rule; switched needs a plan ----

const PERIOD_DAY = { since: "2026-10-05", until: "2026-10-05" };
const refusalNudge = (l: Logs, period = {}) => analyse(l, period).experiment.designs.find((x) => x.design === D)!.strata.find((x) => x.stratum === "api")!.refusal!.find((x) => x.factor === "nudge")!;

test("fix6: a unit that confirmed the seed before the period and is gated in it reads 'after a confirmation' (the period alone is not the history)", () => {
  const before = nudgeLine("a", -2 * 24 * 60, "0", confirmed);
  const l = logs([...["a", "b", "c"].flatMap((id) => cloud(id, id === "c" ? "1" : "0", 10)), before, nudgeLine("a", 0, "0", gate), nudgeLine("b", 0, "0", gate), nudgeLine("c", 0, "1", confirmed)],
    ["a", "b", "c"].map((id) => row(id, id === "c" ? "1" : "0", "api", D, NUDGE)));
  const r = refusalNudge(l, PERIOD_DAY);
  assert.deepEqual([r.noRange, r.noRangeAfter, r.refused], [2, 1, 0]);
});

test("fix7: a factor's seed rule with source fixed counts as 'rule has no range' only for infinite-context's nudge; another lever's seed refusal flags the add-on", () => {
  const other = { v: 0.5, s: "fixed", a: 0.25, rb: "refused", tier: "seed" };
  const l = logs([...["a", "b", "c"].flatMap((id) => cloud(id, "0", 10)), ...["a", "b", "c"].map((id) => ({ ...nudgeLine(id, 0, "0", other), levers: { "pi.seed-thing": other } }))],
    ["a", "b", "c"].map((id) => row(id, "0", "api", D, [["nudge", "pi.seed-thing", ["low", "high"]]])));
  const r = stratumOf(l).refusal!.find((x) => x.factor === "nudge")!;
  assert.deepEqual([r.refused, r.noRange, r.broken], [3, 0, true]);
});

test("fix8: switched needs a known billing class: a unit recorded local with no plans is not switched by the default 'api' guess", () => {
  const us = base();
  const l = logs(us.flatMap((u) => cloud(u.id, u.arm, u.usd)), us.map((u) => row(u.id, u.arm, "local")));
  assert.equal(stratumOf(l, "local").sensitivity!.switched, 0);
});
