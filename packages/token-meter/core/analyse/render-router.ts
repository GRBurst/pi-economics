// The markdown of `## Router arms` (PA1-10, spec §4): E0, factors, E1, overlap. Pure text from the data of e0.ts, router-arms.ts,
// e1.ts, overlap.ts; empty-state lines never start with `_no ` (the goldens' rule).
import { type CI, type Prop } from "../stats.ts";
import { type E0Ratios, type E0Section, type E0Stratum } from "./e0.ts";
import { type ArmRow, type Effect, type FactorsSection, type FactorTable } from "./router-arms.ts";
import { type E1Section } from "./e1.ts";
import { type OverlapRow } from "./overlap.ts";
import { type RouterArms } from "./router-section.ts";
import { ci, f2, pc, table } from "./fmt.ts";

const num = (n: number): string => (Number.isFinite(n) ? String(n) : "–");
const pvalue = (p: number): string => (p < 0.001 ? "< 0.001" : p.toFixed(3));
/** `mean (lo – hi)`; the interval is left off below the minimum n (NaN bounds). */
const cell = (c: CI, f: (n: number) => string, withCi = true): string => (withCi && Number.isFinite(c.lo) ? `${f(c.mean)} (${f(c.lo)} – ${f(c.hi)})` : f(c.mean));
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
    after.push(`[allocation differs between ${s.blockedBy} blocks (p = ${pvalue(s.allocationP!)}): the pooled ratios mix periods]`, "[blocked: per block the ratios of the line above]");
    for (const b of s.blocks) if (b.ratios) after.push(`blocked ${b.block}: ${ratios(b.ratios)}`);
  }
  if (s.blockedBy === "routerVersion") after.push("cloudOnlyShare is not in the log: the owner keeps it fixed during E0 (Q2); blocks are routerVersions");
  const head = ["arm", "sessions", "tasks", "$/session (95% CI)", "$/accepted (95% CI)", "acceptance (95% CI)", "acceptance, router-checked only (95% CI)", "router-checked", "forced"];
  return [`#### profile ${s.stratum}`, table(head, rows), lines.join("\n"), alloc, ...(after.length ? [after.join("\n")] : [])].join("\n\n");
}

export function renderE0(s: E0Section): string {
  const head = "### E0 (cloud-only reference)";
  if (!s.strata.length) return `${head}\n\nE0: not measurable: no session line carries an E0 arm in the period`;
  const out = [head, ...s.strata.map(stratumLines)];
  out.push(`left out of E0: ${s.leftOut.lmDisagree} sessions whose lines disagree on localMembers, ${s.leftOut.e0Contradict} whose E0 arm contradicts localMembers`);
  return out.join("\n\n");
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
  const na = s.notAnalysed.map((n) => `${n.factor}: unit ${n.unit} not analysed yet (${n.lines} lines)`);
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

const UNITS = "_Units: main sessions with a `session` line (task-router ≥ 0.3.0). A factor counts only in the sessions or tasks whose `arms` list it; strata (profile) are never pooled. Accepted = the parent accepted it, the router's check (if any) passed and no spot review asked for a revision. Cost = API-equivalent $ plus local hours × rate in USD (a table with local cost that cannot be converted prints no $)._";

/** The body of `## Router arms`: the unit definition, what was left out, then E0, the factor tables, E1 and the overlap. */
export function renderRouterArms(r: RouterArms): string {
  const left = `left out: ${r.leftOut.armsDisagree} sessions whose session lines disagree on arms, ${r.leftOut.forced} forced spawns (${f2(r.leftOut.forcedCost)} $)`
    + (r.leftOut.malformedArms > 0 ? `\narms entries malformed (skipped): ${r.leftOut.malformedArms}` : "");
  return [UNITS, left, renderE0(r.e0), renderFactors(r.factors), renderE1(r.e1), renderOverlap(r.overlap)].join("\n\n");
}
