// On-demand analysis of pi's own logs: cost, levers, experiment, delegation & routing, guards, data quality.
// Pure; bin/pi-analyse.ts does the I/O. Reads the meter log, the task-router outcome log, experiments/assignments.jsonl
// and guards/events.jsonl as plain JSON (packages do not import each other; <agentDir>/LOGS.md is the contract).
import { nextState } from "../arms.ts";
import { withSpawnArms } from "../guards.ts";
import { inPeriod, isRequestLine, type Logs, type Period } from "./logs.ts";
import { armInfo, rowsBySession } from "./designs.ts";
import { cost, type CostSection } from "./cost.ts";
import { everConfirmed, experiment, fitKey, type DesignResult, type Fits } from "./experiment.ts";
import { delegation, type DelegationSection } from "./delegation.ts";
import { guards, type GuardsSection } from "./guards.ts";
import { quality, type QualitySection } from "./quality.ts";
import { leverStates, levers, type LeversSection } from "./levers.ts";
import { budget, type BudgetSection } from "./budget.ts";
import { waitsOf } from "./waits.ts";
import { warmingByState, type WarmingSection } from "./warming.ts";
import { e17HarmSection, routerArms, routerBase, routerQualitySection, routerWaitsSection, type RouterArms } from "./router-section.ts";
import { type E17Harm } from "./e17-harm.ts";
import { type RouterWaits } from "./router-waits.ts";
import { type RouterQuality } from "./router-quality.ts";
import { type Plans } from "../plans.ts";

export { LOGS, inPeriod, versionOf, type FileInfo, type LogName, type Logs, type Period } from "./logs.ts";
export { DESIGNS, designOf } from "./designs.ts";
export { type CostSection, type Split } from "./cost.ts";
export { type CacheSection, type CauseRow, type MissCause } from "./cache.ts";
export { type BalanceRow, type DesignResult, type Effect, type Objective, type OverflowRow, type PerProtocol, type RefusalRow, type Sensitivity, type StratumResult, type Unit } from "./experiment.ts";
export { type Agreement, type DelegationSection, type MatrixCell, type ProfileTier, type ControlRows, type RandomRow, type Randomized, type Row, type RouterFactor, type Runaway, type SpotChecks } from "./delegation.ts";
export { type GuardsSection, type StratumGuard } from "./guards.ts";
export { type QualitySection } from "./quality.ts";
export { type LeverRow, type LeversSection } from "./levers.ts";
export { budget, windowsOf, type BudgetSection, type LocalRow, type SpendRow, type Window } from "./budget.ts";
export { waitsOf, type WaitRow } from "./waits.ts";
export { DEFAULT_DELAY_MS, warmingByState, type ResumeBand, type ResumeRow, type WarmingRow, type WarmingSection } from "./warming.ts";
export { betaOf, calibrate, estPoints, nnls, type Beta, type Fit, type Flag } from "./calibration.ts";
export { e17HarmSection, routerArms, routerQualitySection, routerWaitsSection, type RouterArms } from "./router-section.ts";
export { type E17Harm } from "./e17-harm.ts";
export { type RouterWaits } from "./router-waits.ts";
export { type RouterQuality } from "./router-quality.ts";
export { type Clone, type Commit, type RepoHistory, type RevertRow, type RevertStatus } from "./reverts.ts";
export { renderE0, renderE0b, renderE1, renderFactors, renderOverlap, renderRouterArms, renderRouterQuality, renderRouterWaits, renderE17Harm } from "./render-router.ts";
export { renderAnalysis, renderBudget, renderCache, renderCost, renderDelegation, renderExperiment, renderFolds, renderGuards, renderLevers, renderQuality, renderRandomized, renderRouterFactors, renderSpotChecks, renderWarming, reportName } from "./render.ts";

export type Analysis = { period: Period; budget: BudgetSection; cost: CostSection;
  /** Cache's warming decisions by state (CW R13, R13b); undefined without warming-decision lines in the period (not observable). */
  warming?: WarmingSection;
  levers: LeversSection; experiment: { designs: DesignResult[] }; delegation: DelegationSection; guards: GuardsSection; quality: QualitySection; routerArms: RouterArms; routerQuality: RouterQuality;
  /** Local-first waits (pa34 PA-3): the local and merge queues, the router's quota-wait lines against the meter's; an absent part has no line in the period. */
  routerWaits: RouterWaits;
  /** The E17 harm rule over the whole log (PA-4); undefined without an E17 review line. */ e17Harm?: E17Harm };

/** The quota calibrations of the Budget by provider and window kind: the points objectives of the experiment table read them. */
export function fitsOf(meter: readonly any[], plans: Plans | undefined, bud: BudgetSection = budget(meter, plans)): Fits {
  return new Map(bud.groups.map((g) => [fitKey(g.provider, g.kind), g.fit]));
}

export function analyse(all: Logs, period: Period = {}): Analysis {
  const logs = inPeriod(all, period);
  const meter = logs.meter.filter(isRequestLine); // levers lines record settings, no request (quality counts them as log lines)
  // quota-wait spec R31: the waits read the unfiltered meter of the period (isRequestLine drops their lines)
  const waits = waitsOf(logs.meter);
  const bud: BudgetSection = { ...budget(meter, all.plans, all.currencyRates), ...(waits === undefined ? {} : { waits }) };
  const fits = fitsOf(meter, all.plans, bud);
  const designs = experiment(meter, all.assignments, all.expSettings, all.plans, leverStates(all.meter, period), fits, all.currencyRates, everConfirmed(all.meter.filter((l) => period.until === undefined || l.ts.slice(0, 10) <= period.until)));
  const router = routerBase(all); // snapshots and the tree, shared by both router sections
  const flags = Object.fromEntries([...armInfo([...new Set(meter.filter((l) => typeof l?.arm === "string").map((l) => l.arm))], all.assignments)].map(([a, i]) => [a, i.flags]));
  return {
    period,
    budget: bud,
    cost: cost(meter, logs.outcomes, flags, rowsBySession(all.assignments), all.plans),
    // CW R13: the warming decisions read the unfiltered meter of the period (isRequestLine drops their lines)
    warming: warmingByState(logs.meter),
    levers: levers(all.meter, logs.meter, period),
    experiment: { designs },
    delegation: delegation(meter, logs.outcomes, all.routerSettings),
    guards: guards(designs, withSpawnArms(logs.outcomes, all.meter, all.assignments), logs.guards, all.expSettings, rowsBySession(all.assignments)),
    quality: quality(all, logs, period),
    routerArms: routerArms(all, period, router),
    routerQuality: routerQualitySection(all, period, router),
    routerWaits: routerWaitsSection(all, period, router),
    e17Harm: e17HarmSection(all, period),
  };
}

/** experiments/state.json after `--apply`: the kill-switch arms added to the disabled ones, a fresh posterior over every design's arms. */
// Arm ids repeat across designs (v2, v3): the newest design's stats shadow an older one's, so the posterior is the current experiment's.
// The v2 engine's designs are written per (design, stratum) under `designs` (T5c.9), never flat.
export const applyKill = (old: any, a: Analysis) => {
  const v2 = new Set(a.guards.perStratum.map((s) => s.design));
  const flat = [...new Map(a.experiment.designs.filter((d) => !v2.has(d.design)).flatMap((d) => d.arms).map((s) => [s.arm, s])).values()];
  return nextState(old, flat, a.guards.kill, a.guards.perStratum);
};
