// The markdown of `## Router arms` (PA1-10, spec §4): E0, factors, E1, overlap. Pure text from the data of e0.ts, router-arms.ts,
// e1.ts, overlap.ts; empty-state lines never start with `_no ` (the goldens' rule).
import { type CI, type Prop } from "../stats.ts";
import { type E0Ratios, type E0Section, type E0Stratum } from "./e0.ts";
import { type ArmRow, type Effect, type FactorsSection, type FactorTable } from "./router-arms.ts";
import { type E1Section } from "./e1.ts";
import { type OverlapRow } from "./overlap.ts";
import { type RouterArms } from "./router-section.ts";
import { type RouterQuality } from "./router-quality.ts";
import { REVIEW_UNIT_FACTORS } from "./review-unit.ts";
import { type WorkTree } from "./work-tree.ts";
import { type LfEvents } from "./lf-events.ts";
import { type Binary, E0B_GATE, type E0bBlock, type E0bSection, type Ratio } from "./e0v2.ts";
import { ci, dur, f2, pc, pvalue, table } from "./fmt.ts";
import { type Lqueue, type Mqueue, type QuotaMatch, type RouterWaits } from "./router-waits.ts";

const num = (n: number): string => (Number.isFinite(n) ? String(n) : "–");
/** `mean (lo – hi)`; the interval is left off below the minimum n (NaN bounds); an unbounded upper bound is ∞. */
const cell = (c: CI, f: (n: number) => string, withCi = true): string => (withCi && Number.isFinite(c.lo) ? `${f(c.mean)} (${f(c.lo)} – ${c.hi === Infinity ? "∞" : f(c.hi)})` : f(c.mean));
const dollars = (c: CI): string => cell(c, f2);
const share = (p: Prop): string => (Number.isFinite(p.lo) ? `${pc(p.p)} (${pc(p.lo)} – ${pc(p.hi)})` : pc(p.p));
const ratio = (e: Effect): string => (Number.isFinite(e.ratio) ? `×${f2(e.ratio)}${Number.isFinite(e.lo) ? ` (${ci(e)})` : ""}` : "–");
const ratios = (r: E0Ratios): string => `as-used ÷ cloud-only: $/session ${ratio(r.perSession)}; $/accepted ${ratio(r.perAccepted)}; acceptance ${ratio(r.acceptance)}`;
const untimed = (n: number): string => (n > 0 ? `; ${n} local requests without durationMs` : "");

function stratumLines(s: E0Stratum): string {
  const rows = s.rows.map((r) => [r.arm, String(r.sessions), String(r.tasks), dollars(r.perSession), dollars(r.perAccepted), cell(r.acceptance, pc), cell(r.acceptanceChecked, pc), pc(r.checked),
    s.dollars.measurable ? `${r.forced} (${f2(r.forcedCost)} $)` : String(r.forced)]);
  const lines: string[] = [];
  if (!s.dollars.measurable) lines.push(`$ not measurable: local cost not in $ (currency.rates)${untimed(s.dollars.untimedLocal)}`);
  lines.push(ratios(s.ratios));
  lines.push(`as-used ≥ 0.9× cloud-only (G2's floor, applied to cloud-first as used; not the local-first vs cloud-only comparison): ${s.g2}`);
  if (s.ratios.dropped > 0) lines.push(`bootstrap draws dropped: ${s.ratios.dropped}`);
  const m = f2(s.mTilde.cost) + (f2(s.mTilde.acceptance) === f2(s.mTilde.cost) ? "" : ` (acceptance ${f2(s.mTilde.acceptance)})`);
  lines.push(`σ(ln $): session ${f2(s.sigma.session)} (n ${s.sigma.nSession}), task ${f2(s.sigma.task)} (n ${s.sigma.nTask}); ICC within sessions: cost ${f2(s.icc.cost)}, acceptance ${f2(s.icc.acceptance)}; cluster size m̃ ${m}; design effect: cost ${f2(s.deff.cost)}, acceptance ${f2(s.deff.acceptance)}`);
  lines.push(`n per arm: to detect a 25% cost difference ${num(s.n.costSessions)} sessions or ${num(s.n.costTasks)} tasks; to detect acceptance ${pc(s.n.pRef)} falling to 0.9×: ${num(s.n.acceptance)} tasks (power 0.8; not the power of the G2 reading)`);
  const alloc = table([s.blockedBy, "cloud-only", "as-used", "share cloud-only (95% CI)"], s.blocks.map((b) => [b.block, String(b.cloudOnly), String(b.asUsed), share(b.share)]));
  const after: string[] = [];
  if (s.allocationFlag) {
    // Plain text (the spec's brackets mark optional lines); a block line only for a block with ratios (≥ 5 sessions per arm).
    after.push(`allocation differs between ${s.blockedBy} blocks (${pvalue(s.allocationP!)}): the pooled ratios mix periods`);
    for (const b of s.blocks) if (b.ratios) after.push(`blocked ${b.block}: ${ratios(b.ratios)}`);
  }
  if (s.blockedBy === "routerVersion") {
    const n = s.blocks.reduce((t, b) => t + b.cloudOnly + b.asUsed, 0);
    after.push(s.withShare === 0 ? "cloudOnlyShare is not in the log: the owner keeps it fixed during E0 (Q2); blocks are routerVersions" : `cloudOnlyShare is on ${s.withShare} of ${n} E0 session lines only: blocks are routerVersions`);
  }
  const head = ["arm", "sessions", "tasks", "$/session (95% CI)", "$/accepted (95% CI)", "acceptance (95% CI)", "acceptance, router-checked only (95% CI)", "router-checked", "forced"];
  return [`#### profile ${s.stratum}`, table(head, rows), lines.join("\n"), alloc, ...(after.length ? [after.join("\n")] : [])].join("\n\n");
}

export function renderE0(s: E0Section): string {
  const head = "### E0 (cloud-only reference)";
  const left = `left out of E0: ${s.leftOut.lmDisagree} sessions whose lines disagree on localMembers, ${s.leftOut.e0Contradict} whose E0 arm contradicts localMembers`;
  // Every E0 session left out still says why.
  if (!s.strata.length) return [head, "E0: not measurable: no session line carries an E0 arm in the period", ...(s.leftOut.lmDisagree + s.leftOut.e0Contradict > 0 ? [left] : [])].join("\n\n");
  return [head, ...s.strata.map(stratumLines), left].join("\n\n");
}

function factorTable(t: FactorTable): string {
  const m = t.dollars.measurable;
  const rows = t.rows.map((r: ArmRow) => [r.inList ? r.level : `${r.level} (not in the locked FACTORS)`, String(r.units), String(r.sessions), m ? f2(r.perUnit.mean) : "–", m ? dollars(r.perAccepted) : "–",
    cell(r.acceptance, pc), cell(r.acceptanceChecked, pc), pc(r.checked), m && r.effect ? ratio(r.effect) : "–", r.frontier]);
  const head = ["level", "units", "sessions", "$/unit", "$/accepted (95% CI)", "acceptance (95% CI)", "acceptance, router-checked only (95% CI)", "router-checked", `$/accepted vs ${t.reference} (95% CI)`, "frontier"];
  const lines: string[] = [];
  if (!m) lines.push(`$ not measurable: local cost not in $ (currency.rates)${untimed(t.dollars.untimedLocal)}`);
  if (t.referenceMissing) lines.push(`reference ${t.reference} has no units`);
  return [`#### ${t.factor} (unit ${t.unit}, profile ${t.stratum})`, table(head, rows), ...(lines.length ? [lines.join("\n")] : [])].join("\n\n");
}

export function renderFactors(s: FactorsSection): string {
  const head = "### Factors";
  if (!s.tables.length && !s.notAnalysed.length) return `${head}\n\nno factor other than E0 in the period`;
  const na = s.notAnalysed.map((n) => (n.analysedIn ? `${n.factor}: unit ${n.unit}, analysed in ${n.analysedIn} (${n.lines} lines)` : `${n.factor}: unit ${n.unit} not analysed yet (${n.lines} lines)`));
  return [head, ...s.tables.map(factorTable), ...(na.length ? [na.join("\n")] : [])].join("\n\n");
}

const int = (n: number): string => (Number.isFinite(n) ? String(Math.round(n)) : "–");

export function renderE1(s: E1Section): string {
  const head = "### E1 re-prefill (local requests)";
  const split = s.splitAt !== undefined ? `split at ${s.splitAt} (setting e1SplitAt)` : "no split date (setting e1SplitAt): one period";
  if (!s.cells.length) return [head, split, "no local request with a numeric input in the period"].join("\n\n");
  const rows = s.cells.map((c) => [c.period, c.version, c.followsOther ? "yes" : "no", String(c.requests), int(c.median), int(c.p90), share(c.large), int(c.promptMedian), pc(c.prefixReuse)]);
  const cols = ["period", "routerVersion", "after another session", "requests", "uncached median", "uncached p90", "> 20k uncached (95% CI)", "prompt ms median", "prefix reuse"];
  const cover = `timings (promptMs, genMs, cacheN, promptN) on ${s.coverage.map((c) => `${c.timed} of ${c.requests} requests (${c.period})`).join(", ")}`;
  const caveat = "_After another session = the previous local request of the provider (end order, one slot) has another session id. Before/after, not randomized: the periods differ in workload too. Intervals count requests as independent; requests cluster in sessions._";
  return [head, split, table(cols, rows), cover, caveat].join("\n\n");
}

export function renderOverlap(rows: readonly OverlapRow[]): string {
  const head = "### Overlap with pi-economics designs (R24)";
  if (!rows.length) return `${head}\n\nno session is in both a router factor and a pi-economics design`;
  return [head, table(["factor=level", "design", "arm", "sessions"], rows.map((r) => [r.arm, r.design, r.designArm, String(r.sessions)]))].join("\n\n");
}

// --- `### E0b (triggered task chains)` (PA1-13 to PA1-19, e0v2-delta §4.2)

const times = (r: Ratio, unit = false): string => {
  const c = unit ? r.ciUnit : r.ci;
  return Number.isFinite(r.est) ? `×${f2(r.est)}${c && Number.isFinite(c[0]) ? ` (${f2(c[0])} – ${f2(c[1])})` : ""}` : "–";
};
const pp = (d: number): string => (Number.isFinite(d) ? `${d < 0 ? "−" : "+"}${Math.abs(100 * d).toFixed(1)} pp` : "–");
const signed = (x: number): string => (100 * x).toFixed(1).replace(/^-/, "−");
const ppCi = (c: [number, number]): string => (Number.isFinite(c[0]) ? `${signed(c[0])} – ${signed(c[1])}` : "–");

function e0bBlock(b: E0bBlock): string {
  const e = b.estimates!, m = b.dollars.measurable;
  const dropped = ([["Lin-adjusted $/unit", e.perUnit.adjusted.dropped + (e.perUnit.adjusted.droppedUnit ?? 0)], ["unadjusted $/unit", e.perUnit.unadjusted.dropped + (e.perUnit.unadjusted.droppedUnit ?? 0)],
    ["$/accepted unit", e.perAccepted.dropped + (e.perAccepted.droppedUnit ?? 0)], ["geometric", e.geometric.dropped + (e.geometric.droppedUnit ?? 0)],
    ...(Object.keys(e.binary) as Binary[]).map((k): [string, number] => [k, e.binary[k].dropped])] as [string, number][]).filter(([, n]) => n > 0);
  const head = ["arm", "units", "$/unit", "accepted", "escalated", "revised", "refused", "main $/unit", "reverted ≤ 7 d (yes/no/n/a)"];
  const rows = b.rows.map((r) => [r.arm, String(r.units), m ? f2(r.cost) : "–", String(r.accepted), String(r.escalated), String(r.revised),
    String(r.refused), m ? f2(r.mainCost) : "–", `${r.reverted.yes}/${r.reverted.no}/${r.reverted.na}`]);
  const lines = [
    `as-used ÷ cloud-only, $/unit: ${times(e.perUnit.adjusted)} Lin-adjusted (${e.perUnit.model.join("; ") || "no covariate"}); ${times(e.perUnit.unadjusted)} unadjusted`,
    `as-used ÷ cloud-only: $/accepted unit ${times(e.perAccepted)} (Σ $ ÷ accepted units); geometric mean $/unit ${times(e.geometric)}`,
    ...(m && e.zeroCost.asUsed + e.zeroCost.cloudOnly ? [`geometric mean leaves out units that cost 0: cloud-only ${e.zeroCost.cloudOnly}, as-used ${e.zeroCost.asUsed} (a refused chain without a retry is one)`] : []),
    ...(e.perUnit.adjusted.ciUnit ? [`unit-level CIs (the clustering ignored): Lin-adjusted ${times(e.perUnit.adjusted, true)}; unadjusted ${times(e.perUnit.unadjusted, true)}; $/accepted unit ${times(e.perAccepted, true)}; geometric ${times(e.geometric, true)}`] : []),
    `as-used − cloud-only (95% CI: Newcombe; session bootstrap): ${(Object.keys(e.binary) as Binary[]).map((k) => `${k} ${pp(e.binary[k].diff)} (${ppCi(e.binary[k].newcombe)}; ${ppCi(e.binary[k].cluster)})`).join(", ")}`,
    `95% CIs of the ratios: bootstrap over ${e.clusters} main sessions (m̄ ${f2(e.mBar)} units each)`,
    ...(dropped.length ? [`bootstrap draws dropped (an arm without units or a denominator 0 in the resample): ${dropped.reduce((s, [, n]) => s + n, 0)} (${dropped.map(([k, n]) => `${k} ${n}`).join(", ")})`] : []),
    ...e.warnings.map((w) => `warning: ${w}`),
    ...(m ? [] : [`$ not measurable: local cost not in $ (currency.rates)${untimed(b.dollars.untimedLocal)}`]),
  ];
  return [`#### share ${b.block}`, table(head, rows), lines.join("\n")].join("\n\n");
}

/** E0 v2 per task chain: the gate line, the units, the allocation check per share block, a flagged block's flag instead of its ratios, availability. */
export function renderE0b(s: E0bSection): string {
  const head = "### E0b (triggered task chains)";
  const gate = `E0b gate (≥ ${E0B_GATE} units per arm): ${s.gate.met ? "met" : "not met"} (cloud-only ${s.gate.cloudOnly}, as-used ${s.gate.asUsed})`;
  const avail = s.availability.length
    ? [table(["week (from Monday)", "routed", "planned local (share)", "uptime", "trigger rate"], s.availability.map((a) => [a.week, String(a.routed),
      `${a.plannedLocal} (${pc(a.plannedLocal / a.routed)})`, pc(a.up / a.plannedLocal), pc(a.triggered / a.plannedLocal)])),
      "routed: spawn and refuse lines with the counterfactual; uptime = localUp ÷ planned local; trigger rate = triggered ÷ planned local"]
    : ["no routed spawn or refuse line carries the counterfactual (`triggered`) in the period"];
  if (!s.units) return [head, gate, "no task chain carries an E0b arm in the period", ...avail].join("\n\n");
  const units = [`units: ${s.units} task chains (main session, attemptOf root) from their first E0b line on (ITT), in ${s.clusters} main sessions; refused ${s.refused} (kept in their arm); pre-treatment attempts excluded: ${s.preTreatment}; forced E0b lines (never a start): ${s.forced}`,
    `E0b: ${s.conflicting} units with conflicting draws`, ...(s.noShare ? [`units without a session share (in no block, no estimate): ${s.noShare}`] : []),
    ...(s.unplaced ? [`E0b lines without a main session (in no unit): ${s.unplaced}`] : [])].join("\n");
  const srm = table(["share", "units", "cloud-only", "expected", "binomial", "allocation"], s.blocks.map((b) => [String(b.block), String(b.n), String(b.cloudOnly),
    (b.n * b.block).toFixed(1), pvalue(b.p), b.flagged ? "trigger may differ between arms" : "as drawn"]));
  const blocks = s.blocks.map((b) => (b.flagged ? `share ${b.block}: trigger may differ between arms (${pvalue(b.p)}): its ratios are not printed` : e0bBlock(b)));
  const notes = "Read an estimate with the share it was measured at: at share s only 1 − s of the triggered chains use the local slot, a lighter load than in production (E10r). main $/unit splits each request of the main session equally over the session's tasks open at it (a task that is no unit takes a share too): a model, secondary (E6r).";
  return [head, gate, units, srm, ...blocks, notes, ...avail].join("\n\n");
}

const UNITS = "_Units: main sessions with a `session` line (task-router ≥ 0.3.0). A factor counts only in the sessions or tasks whose `arms` list it; strata (profile) are never pooled. Accepted = the parent accepted it, the router's check (if any) passed and no spot review asked for a revision. Cost = API-equivalent $ plus local hours × rate in USD (a table with local cost that cannot be converted prints no $)._";

/** The body of `## Router arms`: the unit definition, what was left out, then E0, E0b, the factor tables, E1 and the overlap. */
export function renderRouterArms(r: RouterArms): string {
  const left = `left out: ${r.leftOut.armsDisagree} sessions whose session lines disagree on arms, ${r.leftOut.forced} forced spawns (${f2(r.leftOut.forcedCost)} $)`
    + (r.leftOut.malformedArms + r.leftOut.malformedSpawnArms > 0 ? `\narms entries malformed (skipped): ${r.leftOut.malformedArms} on session lines, ${r.leftOut.malformedSpawnArms} on spawn lines` : "");
  const switched = r.switched.length ? `\nrouting profile switched in ${r.switched.length} sessions (kept in the profile and arms of their session line; no stratum rule yet): ${r.switched.map((s) => `${s.session} ${s.profiles.join(" → ")}`).join("; ")}` : "";
  return [UNITS, left + switched, renderE0(r.e0), renderE0b(r.e0v2), renderFactors(r.factors), renderE1(r.e1), renderOverlap(r.overlap)].join("\n\n");
}

// --- `## Router quality` (PA2-8, spec §4)

const OUTCOMES = ["approve", "revise", "invalid", "timeout", "error"];
const heuristic = (n: number): string => (n > 0 ? ` (heuristic: ${n})` : "");
const repoCell = (id: string): string => id || "–";

function renderReviews(q: RouterQuality): string {
  const head = "### Reviews";
  if (!q.reviews.length) return `${head}\n\nno reviews in the period`;
  const rows = q.reviews.map((r) => [r.role, r.binding, String(r.attempts), String(r.runs), ...OUTCOMES.map((o) => String(r.outcomes[o] ?? 0)), share(r.firstApprove), String(r.retries)]);
  const cols = ["role", "binding", "attempts", "review runs", ...OUTCOMES, "first-attempt approve (95% CI)", "retries (attempt ≥ 2)"];
  return [head, table(cols, rows), `inconsistent verdicts: ${q.inconsistent}`].join("\n\n");
}

function renderMerges(q: RouterQuality): string {
  const head = "### Merges", m = q.merges;
  if (!m.byOutcome.length) return `${head}\n\nno merge requests in the period`;
  const line = `branches ${m.branches}; merged ${m.merged}; merged on the first request ${m.firstMerged.k} (${share(m.firstMerged)}); requests per merged branch ${f2(m.requestsPerMerged)}`;
  return [head, table(["outcome", "reason", "requests"], m.byOutcome.map((o) => [o.outcome, o.reason, String(o.requests)])), line].join("\n\n");
}

function renderReverts(q: RouterQuality): string {
  const head = "### Reverts within 7 days", r = q.reverts;
  if (!r.byRepo.length) return `${head}\n\nno merged lines in the period`;
  const rows = r.byRepo.map((x) => [x.repo || "–", repoCell(x.repoId), String(x.merged), String(x.clean), String(x.reverted), String(x.pending),
    String(x["no base"] + x["repository not configured"] + x["commits unknown"] + x["not on target"] + x.unknown)]);
  const n = r.notMeasurable;
  const rate = `revert rate ${share(r.rate)} of ${r.rate.n} merges with a closed window; not on the target branch (a reset or force-push looks revert-like): ${r.notOnTarget}`;
  const gaps = `not measurable: ${n["no base"]} no base or repoId, ${n["repository not configured"]} repository not configured (setting repos, --repo), ${n["commits unknown"]} commits unknown, ${n["not on target"]} not on the target branch, ${n.unknown} unknown (git failed or timed out)`;
  return [head, table(["repo", "repoId", "merged", "clean", "reverted", "pending", "not measurable"], rows), `${rate}\n${gaps}`].join("\n\n");
}

function renderByArm(q: RouterQuality): string {
  const head = "### By arm", a = q.attribution;
  const unattributed = `not attributable to an arm: ${a.reviews} review lines, ${a.merges} merge lines (${a.ambiguous} ambiguous links, ${a.none} none)`;
  const e = q.e3, hasE3 = e.units + e.outside + e.disagree + e.branches + e.mixed > 0, e3 = hasE3
    ? [`E3 counts review units (session, branch, commit: attempts and retries are one), class standard at actualTier standard only: ${e.units} unit(s); ${e.outside} review lines with E3 outside them; ${e.disagree} units whose lines disagree on E3`,
      `E3 branches: ${e.branches} joined to a unit (merge.reviewId, else commit), in its first unit's cell; ${e.mixed} with later units of another E3 level`]
    : [];
  // On 0.3.0 logs no line may be attributable: the footer still says how many were not.
  if (!q.byArm.length) return [head, "no line with arms in the period", ...(a.reviews + a.merges > 0 ? [unattributed] : []), ...e3].join("\n\n");
  const rows = q.byArm.map((x) => [x.arm, `${x.reviewRuns}${heuristic(x.heuristic.reviews)}`, `${share(x.firstApprove)}${heuristic(x.heuristic.reviews)}`, `${x.branches}${heuristic(x.heuristic.branches)}`,
    `${share(x.mergedFirst)}${heuristic(x.heuristic.branches)}`, `${x.reverted.k} / ${x.reverted.n}${heuristic(x.heuristic.reverts)}`]);
  const unitFactors = Object.keys(REVIEW_UNIT_FACTORS).filter((f) => q.byArm.some((x) => x.arm.startsWith(`${f}=`))); // their cells count units, not runs
  const cols = ["factor=level", unitFactors.length ? `review runs (${unitFactors.map((f) => `${f}: units`).join(", ")})` : "review runs", "first-attempt approve", "branches", "merged first", "reverted / measurable"];
  const foot = [`attribution: ${a.own} lines by their own arms, ${a.logged} by a logged session id, ${a.heuristic} by a heuristic link (merge → review → ticket spawn, labelled)`,
    unattributed, ...e3].join("\n");
  return [head, table(cols, rows), foot, "_Intervals count lines as independent; lines cluster in sessions._", ...(hasE3 ? ["_E3 intervals count units and branches as independent: no clustering by node or session._"] : [])].join("\n\n");
}

const counts = (c: Record<string, number>): string => Object.entries(c).map(([k, n]) => `${k} ${n}`).join(", ") || "–";

/** `### Work tree` (PE-2): local-first's nodes by their last outcome and kind, splits by reason, size stages by stage. */
export function renderWorkTree(t: WorkTree): string {
  const head = "### Work tree";
  if (!t.nodes && !t.splits && !t.crossings) return `${head}\n\nno node, split or crossing lines in the period (local-first, router ≥ 0.4.0)`;
  const stages = Object.entries(t.byStage).map(([k, n]) => `${k}: ${n}`).join(", ") || "–";
  return [head, "", `nodes ${t.nodes} in ${t.sessions} session(s) (last outcome: ${counts(t.byOutcome)}; kind: ${counts(t.byKind)})`,
    `splits ${t.splits} (reason: ${counts(t.byReason)})`, `size crossings ${t.crossings} (stage ${stages}; split plans above planLines: ${t.planSplits})`].join("\n");
}

/** Router 0.5.0's local-first lines, counted (PE-3): counts only, no rates, costs or waits. */
export function renderLfEvents(e: LfEvents): string {
  const head = "### Local-first events";
  if (!e.contacts.n && !e.ladder.n && !e.lqueue.n && !e.mqueue.n && !e.quota.n && !e.hints.n && !e.reviews.rereview && !e.reviews.batches && !Object.keys(e.reviews.spotBySample).length)
    return `${head}\n\nno contact, ladder, lqueue, mqueue, quota or hint lines and no review fields of router 0.5.0 in the period (local-first)`;
  return [head, "",
    `contacts ${e.contacts.n} on ${e.contacts.nodes} node(s) (kind: ${counts(e.contacts.byKind)}; shape: ${counts(e.contacts.byShape)}; outcome: ${counts(e.contacts.byOutcome)})`,
    `ladder steps ${e.ladder.n} on ${e.ladder.nodes} node(s) (step: ${counts(e.ladder.byStep)}; reason: ${counts(e.ladder.byReason)}; trip: ${counts(e.ladder.byTrip)}; outcome: ${counts(e.ladder.byOutcome)})`,
    `local-queue waits ${e.lqueue.n} (waiter: ${counts(e.lqueue.byWaiter)}; outcome: ${counts(e.lqueue.byOutcome)})`,
    `merge-queue turns ${e.mqueue.n} (outcome: ${counts(e.mqueue.byOutcome)}; re-reviews ${e.mqueue.rereview})`,
    `router quota lines ${e.quota.n} (source: ${counts(e.quota.bySource)}; kind: ${counts(e.quota.byKind)}; fallback outcome: ${counts(e.quota.fallbacks)}); quota-wait's own lines: Budget › Quota waits`,
    `hints ${e.hints.n} (trip: ${counts(e.hints.byTrip)}; stage: ${counts(e.hints.byStage)})`,
    `reviews: re-reviews ${e.reviews.rereview}; spot-checks by sample: ${counts(e.reviews.spotBySample)}; batch reviews ${e.reviews.batches} covering ${e.reviews.batchLeaves} leaves`,
  ].join("\n");
}

/** The body of `## Router quality`. */
export function renderRouterQuality(q: RouterQuality): string {
  return [renderReviews(q), renderMerges(q), renderReverts(q), renderByArm(q), renderWorkTree(q.workTree), renderLfEvents(q.lfEvents)].join("\n\n");
}

// ── `## Router waits` (pa34 PA3-4, spec §4) ──
const WAITS_NOTE = "_Local-first waits: for the local model's single stream (`lqueue`, one line per wait), for a merge target's lock (`mqueue`, one line per queued merge), and quota-wait's pauses as the router logged them (`quota`, source quota-wait) against the meter's quota-wait lines. Quantiles are nearest rank. A quota wait's time is in Budget › Quota waits (the meter's lines)._";
const QUOTA_NOTE = "_Matched = same main session, provider, phase, window and reset, within 60 s. The router logs quota-wait's events only while its local-first features are on: a meter-only line of another session is expected._";

function renderLqueue(q: Lqueue | undefined): string {
  const head = "### Local queue";
  if (!q) return `${head}\n\nno lqueue lines in the period (local-first)`;
  const rows = q.rows.map((r) => [r.waiter, r.outcome, String(r.n), dur(r.totalMs), dur(r.median), dur(r.p90), dur(r.max)]);
  const holders = q.holders.map((h) => [h.waiter, ...q.holderOrder.map((k) => String(h.cells[k]))]);
  const sessions = `${q.sessions} main sessions waited; total wait per session: median ${dur(q.perSession.median)}, max ${dur(q.perSession.max)}${q.noSession > 0 ? `; ${q.noSession} lines without sessionId` : ""}`;
  return [head, rows.length ? table(["waiter", "outcome", "waits", "total", "median", "p90", "max"], rows) : "no lqueue line with waitedMs in the period",
    ...(rows.length ? [table(["waiter", ...q.holderOrder.map((h) => (h === "–" ? "holder not logged" : `held by ${h}`))], holders), sessions] : []),
    ...(q.untimed > 0 ? [`lqueue lines without waitedMs: ${q.untimed}`] : [])].join("\n\n");
}

function renderMqueue(q: Mqueue | undefined): string {
  const head = "### Merge queue";
  if (!q) return `${head}\n\nno mqueue lines in the period (local-first)`;
  const rows = q.rows.map((r) => [r.outcome, String(r.n), dur(r.totalMs), dur(r.median), dur(r.p90), dur(r.max), String(r.rereview)]);
  return [head, rows.length ? table(["outcome", "turns", "total", "median", "p90", "max", "re-reviews"], rows) : "no mqueue line with waitMs in the period",
    ...(q.untimed > 0 ? [`mqueue lines without waitMs: ${q.untimed}`] : [])].join("\n\n");
}

function renderQuotaWaits(q: QuotaMatch | undefined): string {
  const head = "### Quota waits: router and meter";
  if (!q) return `${head}\n\nno quota-wait line in the meter and no router quota line of source quota-wait in the period`;
  const rows = q.rows.map((r) => [r.phase, String(r.meter), String(r.router), String(r.matched), String(r.meterOnlyLocalFirst), String(r.meterOnlyOther), String(r.routerOnly)]);
  const cols = ["phase", "meter lines", "router lines", "matched", "meter only, local-first", "meter only, other sessions", "router only"];
  return [head, table(cols, rows), ...(q.waitedDiff.n > 0 ? [`matched ends whose waitedMs differ: ${q.waitedDiff.n} (Σ |Δ| ${dur(q.waitedDiff.sumAbsMs)})`] : []), QUOTA_NOTE].join("\n\n");
}

/** The body of `## Router waits`. */
export function renderRouterWaits(w: RouterWaits): string {
  return [WAITS_NOTE, renderLqueue(w.lqueue), renderMqueue(w.mqueue), renderQuotaWaits(w.quota)].join("\n\n");
}
