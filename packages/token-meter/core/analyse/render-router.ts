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
import { ci, dur, f2, pc, pc1, pvalue, table } from "./fmt.ts";
import { type Lqueue, type Mqueue, type QuotaMatch, type RouterWaits } from "./router-waits.ts";
import { E17_RULE, type E17Harm, type HarmStratum, type Reverts } from "./e17-harm.ts";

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
  const rows = s.cells.map((c) => [c.period, c.version, c.model, c.followsOther ? "yes" : "no", c.followsOtherModel ? "yes" : "no", String(c.requests), int(c.median), int(c.p90), share(c.large), int(c.promptMedian), pc(c.prefixReuse)]);
  const cols = ["period", "routerVersion", "model", "after another session", "after another model", "requests", "uncached median", "uncached p90", "> 20k uncached (95% CI)", "prompt ms median", "prefix reuse"];
  const cover = `timings (promptMs, genMs, cacheN, promptN) on ${s.coverage.map((c) => `${c.timed} of ${c.requests} requests (${c.period})`).join(", ")}`;
  const caveat = "_After another session = the previous local request of the provider (end order, one slot) has another session id; after another model = it ran another model (fast and deep share one server: a swap). The cells carry the model, so a model switch and a router deploy separate in the table without a date; `e1SplitAt` splits the periods. Before/after, not randomized: the periods differ in workload too. Intervals count requests as independent; requests cluster in sessions._";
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

/** PE4: the as-used arm by the member its chains started on, and the drafts on the preferred member; empty without members (logs before 0.9.0). */
function e0bMembers(s: E0bSection): string[] {
  const m = s.members, d = s.drafts, rate = (k: number, n: number) => `${k} (${pc(k / n)})`;
  const asUsed = m.rows.reduce((n, r) => n + r.units, 0);
  const members = m.rows.length ? [["#### As-used arm by started member",
    table(["member", "units", "accepted", "escalated", "revised"], m.rows.map((r) => [r.member, String(r.units), rate(r.accepted, r.units), rate(r.escalated, r.units), rate(r.revised, r.units)])),
    `started on another member than planned: ${m.contention} of ${asUsed} as-used units (a busy server after \`queueMaxSec\`: a deep-planned card that waited behind a fast child falls to a cloud member; a member down or capped)`,
    "_Members differ in the kinds and cards they get (the router prefers fast for mechanical kinds), so the rows are descriptive, not a comparison of the members; the cloud-only arm is not split: its members are the cloud table's. The tier `qwen` of the other tables lumps fast and deep._"].join("\n\n")] : [];
  const of = (k: number, n: number) => (n ? rate(k, n) : "–");
  const drafts = d.some((c) => c.units) ? [["#### Drafts by started member (as-used units whose kind prefers a member)",
    table(["draft", "started", "units", "reviewed", "revised (of reviewed)", "escalated (of units)"], d.map((c) => [c.draft ? "draft" : "no draft", c.onPreferred ? "on the preferred member" : "not on it", String(c.units), String(c.reviewed), of(c.revised, c.reviewed), of(c.escalated, c.units)])),
    "_Started on the preferred member is post-treatment: a busy or down server sends a card elsewhere, so \"not on it\" is selected by load, and `preferred` exists in the as-used arm only: the table is descriptive, no arm or member comparison. A unit can be revised only if reviewed (the router's review leg decides): read revised against the reviewed count (Q3: review-revise and escalation rates of the drafts a fast member started)._"].join("\n\n")] : [];
  return [...members, ...drafts];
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
  const planned = "_planned (router 0.9.0: a kind that prefers a member plans on it, so another member may replace the one planned before, from the deploy) is pre-treatment (computed alike in both arms) and stays a covariate, but is left out of the model while it is a function of kind in an arm (collinear: the adjustment would fall back to the plain means). Read the periods before and after the deploy apart (`--since`, `--until`); not required._";
  return [head, gate, units, srm, ...blocks, ...e0bMembers(s), notes, planned, ...avail].join("\n\n");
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

// ── `## E17 harm rule` (pa34 PA4-7, spec §4) ──
const NO_E17 = "E17: no review line carries an E17 arm (E17 is off or not yet drawn)";
const NO_REPOS = "not measurable (no repository configured: setting repos, --repo)";
const STATUS_WORD = { collecting: "collecting", continue: "continue", stop: "STOP" } as const;
const ppOf = (d: number): string => `${Math.round(d * 1000) / 10} pp`;
const rate = (p: Prop): string => (Number.isFinite(p.p) ? `${pc1(p.p)} (${pc1(p.lo)} – ${pc1(p.hi)})` : "–");
/** m4: P with the digits that show its side of the threshold (0.9004 is not "0.900 > 0.9"): three digits, more while they read as the threshold. */
export const pText = (p: number): string => {
  for (let k = 3; k <= 12; k++) { const s = p.toFixed(k); if (Number(s) !== E17_RULE.threshold) return s; }
  return p.toFixed(3);
};
const merges = (n: number): string => (n === 1 ? "merge" : "merges"); // n4

function revertsLine(label: string, r: Reverts, h: E17Harm): string {
  if (!h.reposConfigured) return `${label}: ${NO_REPOS}`;
  const [ref, treat] = r.arms, sum = (k: "pending" | "notMeasurable" | "notMerged"): number => ref[k] + treat[k];
  return `${label}: ${ref.arm} ${ref.reverted} of ${ref.reverted + ref.clean}, ${treat.arm} ${treat.reverted} of ${treat.reverted + treat.clean} (Fisher exact, two-sided ${pvalue(r.fisher.two)}; ${treat.arm} > ${ref.arm} ${pvalue(r.fisher.greater)}); pending ${sum("pending")}, not measurable ${sum("notMeasurable")}, not merged ${sum("notMerged")}`;
}

function statusLine(s: HarmStratum, h: E17Harm): string {
  const [ref, treat] = [h.ref, h.treat], n = `${ref} ${s.next.n[ref]}, ${treat} ${s.next.n[treat]}`;
  if (s.status === "collecting") return `status: collecting (first look at ${s.next.look} counted units per arm: ${n})`;
  if (s.status === "continue") return `status: continue (look ${s.latest!.look}: P = ${pText(s.latest!.p)} ≤ ${E17_RULE.threshold}; next look at ${s.next.look}: ${n} counted)`;
  const first = s.firstStop!;
  return `status: STOP (first at look ${first.look}: P = ${pText(first.p)} > ${E17_RULE.threshold}; latest look ${s.latest!.look}: P = ${pText(s.latest!.p)}; ${ref} shadow-vs-gate disagreement ${rate(first.baseline)} at look ${first.look}): the owner decides (experiments.factors.E17.enabled)`;
}

function renderHarmStratum(s: HarmStratum, h: E17Harm): string {
  const head = `### ${s.stratum} (${s.binding ? "binding" : "advisory"}, δ ${ppOf(s.delta)})`;
  const arms = table(["arm", "units", "merged", "shadowed of merged (share)", "shadow without verdict", "counted (7 days)", "escapes", "escape rate (95% CI)", "local-unavailable", "review-unavailable"],
    s.arms.map((r) => [r.arm, String(r.units), String(r.merged), `${r.share.k} of ${r.share.n} (${pc(r.share.p)})`, String(r.noVerdict), String(r.counted), String(r.escapes), rate(r.rate), String(r.localUnavailable), String(r.reviewUnavailable)]));
  const looks = s.looks.length === 0 ? [] : [table(["look", "at", `${h.ref} n`, `${h.ref} escapes`, `${h.treat} n`, `${h.treat} escapes`, `P(p_${h.treat} − p_${h.ref} > ${ppOf(s.delta)})`, `${h.ref} shadow-vs-gate disagreement (95% CI)`, "result"],
    s.looks.map((l) => [String(l.look), l.at.slice(0, 10), String(l.n[h.ref]), String(l.escapes[h.ref]), String(l.n[h.treat]), String(l.escapes[h.treat]), pText(l.p), rate(l.baseline), l.stop ? "stop" : "continue"]))];
  return [head, arms, ...looks, [statusLine(s, h), ...(s.shadowShare.flag ? [`shadow share differs between arms (Fisher exact ${pvalue(s.shadowShare.p)}): the shadowed subsets may not be comparable`] : []),
    revertsLine("reverts within 7 days", s.reverts, h)].join("\n")].join("\n\n");
}

/** The body of `## E17 harm rule`; the summary comes first, so a STOP or a pause flag cannot hide below the tables (spec L5). */
export function renderE17Harm(h: E17Harm | undefined): string {
  if (!h) return NO_E17;
  const { ref, treat } = h, n = h.pause.length;
  const m = h.pooled.arms[1], checked = m.reverted + m.clean + m.pending; // M1: a treat merge not measurable is no clean bill
  const clear = m.notMeasurable > 0 ? `no reverted ${treat}-arm merge among ${checked} checked (${m.notMeasurable} not measurable)` : `no reverted ${treat}-arm merge`;
  const flag = n > 0 ? `PAUSE FOR OWNER REVIEW (${n} reverted ${treat}-arm ${merges(n)})` : h.reposConfigured ? clear : "reverts not checked (no repository configured)";
  const summary = `summary: ${h.strata.map((s) => `${s.stratum} ${STATUS_WORD[s.status]}`).join(", ")}; ${flag}`;
  const note = `_Pre-registered (router spec §2.7, PA-4), over the whole log${h.asOf !== undefined ? ` as of ${h.asOf}` : ""}: per stratum, the E17 reviews with an Opus shadow review whose merge is at least 7 days old; batched reviews are never in E17. Escape = the shadow asks for a revision where the unit's review did not (binding: it approved; advisory: it approved or gave no verdict). Arms as assigned: a ${treat} review that fell back to the cloud reviewer stays ${treat}. Beta(1,1) priors; looks at ${E17_RULE.firstLook} shadow-reviewed units per arm, then every ${E17_RULE.step}; STOP when P(p_${treat} − p_${ref} > δ) > ${E17_RULE.threshold} at any look; a STOP stays (the owner's decision is the switch). The report recommends; the switch is the owner's (experiments.factors.E17.enabled)._`;
  const l = h.leftOut;
  const left = `left out: ${l.batched} batched review lines carrying E17, ${l.unknownStratum} units of unknown stratum, ${l.otherArm} units of an E17 level outside the router's list, ${l.unjoined} shadows joined to no review; ${l.armConflict} units whose lines disagree on E17 (counted in their first line's arm), ${l.duplicateShadows} duplicate shadows, ${l.joinDisagree} shadows whose \`of\` and own branch/commit name different units, ${l.t0FromShadow} units timed from their shadow (no merged line)`;
  const pause = n > 0 ? [`PAUSE FOR OWNER REVIEW: ${n} ${treat}-arm ${merges(n)} reverted within 7 days (${h.pause.map((p) => `${p.unit} merged ${p.merged.slice(0, 10)}`).join(", ")})`] : [];
  return [summary, ...(h.asOf === undefined ? ["analysis time unknown: no unit is counted"] : []), note, ...h.strata.map((s) => renderHarmStratum(s, h)), [revertsLine("reverts within 7 days, both strata", h.pooled, h), ...pause, left].join("\n")].join("\n\n");
}
