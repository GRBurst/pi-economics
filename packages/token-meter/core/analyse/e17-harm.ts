// The `## E17 harm rule` data (pa34 PA-4, spec §2, §3): E17 (the local qwen model as the reviewer of the small and inert-like strata) judged by the
// router's pre-registered rule (router spec §2.7, Q25): per stratum, the E17 review units that an Opus shadow reviewed and whose merge is 7 days old,
// looks at 50, 75, … units per arm, STOP at P(p_qwen − p_cloud > δ) > 0.9, and PAUSE for the owner on any reverted qwen-reviewed merge. Pure.
// Decisions are cited `pa34 D<n>`, the owner questions `pa34 Q<n>`; each lives in one function (`escapeOf` Q1, `revertPopulation` Q2, `looksOf` Q3,
// `statusOf` Q4).
import { LISTS } from "../contract.ts";
import { isLine, push } from "./logs.ts";
import { revertsOf, WINDOW_MS, type RepoHistory, type RevertStatus } from "./reverts.ts";
import { mergeUnitKey, reviewUnitKey } from "./review-unit.ts";
import { parseArms } from "./router-sessions.ts";
import { fisherExact, probDiffExceeds, wilson, type Prop } from "../stats.ts";

/** D7: the rule's constants are code, not settings (a setting would allow a post-hoc change). δ in probability points (Q25). */
export const E17_RULE = { delta: { small: 0.03, "inert-like": 0.05 }, threshold: 0.9, firstLook: 50, step: 25, /** D13: Fisher p below which the arms' shadow shares differ. */ shareFlagP: 0.01 } as const;
export type Stratum = keyof typeof E17_RULE.delta;
export type Verdict = "approve" | "revise" | "invalid" | "timeout" | "error" | "none";
/** D12: the arms are the router's list, the reference first. */
const LEVELS: readonly string[] = LISTS.FACTORS.E17?.levels ?? [];

/** D1: the stratum is the gate line's `binding` (the router logs no stratum): true → small (Sonnet, binding), false → inert-like (Haiku, advisory). */
export const stratumOf = (l: any): Stratum | undefined => (l?.binding === true ? "small" : l?.binding === false ? "inert-like" : undefined);

export type E17Unit = {
  key: string; arm: string; stratum?: Stratum; /** The gate lines' review ids, and the outcome of each. */ ids: string[]; outcomeOf: Record<string, string>; sessionId: string; branch: string; commit: string;
  /** Its lines disagree on E17 (the first line's arm is kept). */ conflict: boolean; /** Some line fell back from qwen to the cloud reviewer. */ localUnavailable: boolean;
  /** Made from a shadow whose review has no line (a failed advisory review, `of` = `<branch>@<commit>`). */ created: boolean;
  shadows: any[]; shadowed: boolean; gate: Verdict; shadow: "approve" | "revise" | "none"; escape: boolean;
  merged?: { taskId: string; ts: string; line: any }; reviewUnavailable: boolean; t0?: string; t0FromShadow: boolean; countable: boolean;
};
export type LeftOut = { batched: number; unknownStratum: number; otherArm: number; unjoined: number; joinDisagree: number; armConflict: number; duplicateShadows: number; t0FromShadow: number };
export const noneLeft = (): LeftOut => ({ batched: 0, unknownStratum: 0, otherArm: 0, unjoined: 0, joinDisagree: 0, armConflict: 0, duplicateShadows: 0, t0FromShadow: 0 });

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const e17Of = (l: any): string | undefined => parseArms(l?.arms).arms.E17;
const at = (l: any): number => Date.parse(l.ts);
/** A gate review line of an E17 stratum: a review (not a spot-check) whose arms list E17. */
const isGate = (l: any): boolean => l?.event === "review" && l.role !== "spot" && isLine(l) && e17Of(l) !== undefined;
const emptyUnit = (key: string, arm: string, stratum: Stratum | undefined, l: any): E17Unit => ({ key, arm, ...(stratum && { stratum }), ids: [], outcomeOf: {}, sessionId: str(l.sessionId), branch: str(l.branch), commit: str(l.commit),
  conflict: false, localUnavailable: false, created: false, shadows: [], shadowed: false, gate: "none", shadow: "none", escape: false, reviewUnavailable: false, t0FromShadow: false, countable: false });

/** PA4-1: the gate lines as units, one per (session, branch, commit); batched lines and units of an unknown E17 level are counted, not united. */
export function e17Units(outcomes: readonly any[], levels: readonly string[] = LEVELS): { units: E17Unit[]; leftOut: LeftOut; /** The units of another level, left out (counted in `leftOut.otherArm`). */ excluded: E17Unit[] } {
  const leftOut = noneLeft(), by = new Map<string, E17Unit>();
  const lines = outcomes.filter(isGate).sort((a, b) => at(a) - at(b));
  for (const l of lines) {
    if (Array.isArray(l.batch) && l.batch.length > 0) { leftOut.batched++; continue; } // a batch review never carries E17; its leaves have no review
    const key = reviewUnitKey(l), arm = e17Of(l)!;
    let u = by.get(key);
    if (u === undefined) by.set(key, (u = emptyUnit(key, arm, stratumOf(l), l)));
    else if (u.arm !== arm && !u.conflict) u.conflict = true;
    u.ids.push(str(l.taskId));
    u.outcomeOf[str(l.taskId)] = str(l.outcome);
    if (l.fallback === "local-unavailable") u.localUnavailable = true;
  }
  const units: E17Unit[] = [], excluded: E17Unit[] = [];
  for (const u of by.values()) {
    if (!levels.includes(u.arm)) { leftOut.otherArm++; excluded.push(u); continue; }
    if (u.conflict) leftOut.armConflict++;
    if (u.stratum === undefined) leftOut.unknownStratum++;
    units.push(u);
  }
  return { units, leftOut, excluded };
}

/** Q1 (pa34, owner-decided 2026-12-07: (a)): an escape is a shadow that asks for a revision where the unit's review did not (its verdict is not `revise`: a
 *  failed or absent verdict flags nothing). The verdict level; no finding text is logged. (b) would read the shadow's findings. */
export const escapeOf = (gate: Verdict, shadow: "approve" | "revise" | "none"): boolean => shadow === "revise" && gate !== "revise";
/** pa34 spec §2: P > 0.9, strictly. */
export const stops = (p: number): boolean => p > E17_RULE.threshold;

const isShadow = (l: any): boolean => l?.event === "review" && l.role === "spot" && l.sample === "shadow" && isLine(l) && e17Of(l) !== undefined;
const FAILED_ADVISORY = /^(.+)@([0-9a-f]{7,40})$/;
const verdictOf = (v: unknown): Verdict => (v === "approve" || v === "revise" || v === "invalid" || v === "timeout" || v === "error" ? v : "none");

/**
 * PA4-2 (pa34 D16, M5): the shadows of E17 reviews joined to their units, in order: (1) `of` is a review id of a unit of the shadow's session; (2) the shadow's
 * own session, branch and commit are a unit's key; (3) `of` is `<branch>@<commit>` (a failed advisory review with no attempt line): a unit made from the
 * shadow (inert-like, its arm, no gate verdict); (4) unjoined. A shadow without an E17 arm is another unit's spot-check: ignored. Each unit then has its
 * first shadow verdict (the first attempt that gave one), its gate verdict (the attempt `of` names) and its escape. Does not change its inputs.
 */
export function joinShadows(units: readonly E17Unit[], outcomes: readonly any[], levels: readonly string[] = LEVELS, excluded: readonly E17Unit[] = []): { units: E17Unit[]; unjoined: number; joinDisagree: number; duplicates: number; otherArm: number } {
  const out = units.map((u) => ({ ...u, shadows: [] as any[] })), byKey = new Map(out.map((u) => [u.key, u])), byId = new Map<string, E17Unit>();
  for (const u of out) for (const id of u.ids) byId.set(`${u.sessionId}\0${id}`, u);
  // n1: a unit of another level is counted once, in leftOut.otherArm (e17Units): its shadows are not joined, and not counted apart either.
  const exIds = new Set<string>(), exKeys = new Set<string>(), otherKeys = new Set<string>();
  for (const x of excluded) { exKeys.add(x.key); for (const id of x.ids) exIds.add(`${x.sessionId}\0${id}`); }
  const r = { unjoined: 0, joinDisagree: 0, duplicates: 0, otherArm: 0 };
  const shadows = outcomes.filter(isShadow).sort((a, b) => at(a) - at(b));
  for (const s of shadows) {
    const byOf = byId.get(`${str(s.sessionId)}\0${str(s.of)}`), byOwn = str(s.commit) ? byKey.get(reviewUnitKey(s)) : undefined;
    if (byOf && byOwn && byOf !== byOwn) r.joinDisagree++;
    let u = byOf ?? byOwn;
    if (!u) {
      const own = str(s.commit) ? reviewUnitKey(s) : undefined;
      if (exIds.has(`${str(s.sessionId)}\0${str(s.of)}`) || (own !== undefined && exKeys.has(own))) continue;
      const m = FAILED_ADVISORY.exec(str(s.of));
      if (!m) { r.unjoined++; continue; }
      const key = own ?? reviewUnitKey({ sessionId: s.sessionId, branch: m[1], commit: m[2] });
      if (exKeys.has(key)) continue;
      u = byKey.get(key);
      if (!u) {
        const arm = e17Of(s)!;
        if (!levels.includes(arm)) { otherKeys.add(key); continue; }
        u = { ...emptyUnit(key, arm, "inert-like", { sessionId: s.sessionId, branch: str(s.commit) ? s.branch : m[1], commit: str(s.commit) ? s.commit : m[2] }), created: true };
        byKey.set(key, u);
        out.push(u);
      }
    }
    u.shadows.push(s);
  }
  r.otherArm = otherKeys.size;
  const groups = new Map<string, number>();
  for (const s of shadows) if ((s.attempt ?? 1) === 1) groups.set(`${str(s.sessionId)}\0${str(s.of)}`, (groups.get(`${str(s.sessionId)}\0${str(s.of)}`) ?? 0) + 1);
  r.duplicates = [...groups.values()].filter((n) => n >= 2).length;
  for (const u of out) {
    if (!u.shadows.length) continue;
    const v = u.shadows.find((s) => s.outcome === "approve" || s.outcome === "revise");
    u.shadowed = true;
    u.shadow = v ? v.outcome : "none";
    u.gate = verdictOf(u.outcomeOf[str(u.shadows[0].of)]);
    u.escape = escapeOf(u.gate, u.shadow);
  }
  return { units: out, ...r };
}

/**
 * PA4-3: each unit's merge, t0 and whether it counts. The merge is the unit's first `merged` line (by ts) whose `reviewId` is one of its review ids (in
 * its session) or whose session, branch and commit are its key (a failed advisory review's merge has no `reviewId`); t0 is its ts, else the unit's first
 * shadow's (counted: later than the merge, so the unit counts no earlier). Countable: shadow-reviewed (a verdict), t0 known, and asOf at least 7 days
 * after t0. `reviewUnavailable`: a merge that failed `review-unavailable` for the unit's key. Does not change its inputs.
 */
export function timeUnits(units: readonly E17Unit[], outcomes: readonly any[], asOf?: string): E17Unit[] {
  const lines = outcomes.filter((l) => l?.event === "merge" && isLine(l)).sort((a, b) => at(a) - at(b));
  const byId = new Map<string, any[]>(), byKey = new Map<string, any[]>(), failed = new Set<string>();
  for (const m of lines) {
    if (m.outcome === "merged") {
      if (str(m.reviewId)) push(byId, `${str(m.sessionId)}\0${m.reviewId}`, m);
      const k = mergeUnitKey(m);
      if (k) push(byKey, k, m);
    } else if (m.outcome === "failed" && m.reason === "review-unavailable") {
      const k = mergeUnitKey(m);
      if (k) failed.add(k);
    }
  }
  const now = asOf === undefined ? NaN : Date.parse(asOf);
  return units.map((u) => {
    const cands = [...u.ids.flatMap((id) => byId.get(`${u.sessionId}\0${id}`) ?? []), ...(byKey.get(u.key) ?? [])].sort((a, b) => at(a) - at(b));
    const m = cands[0], shadowTs = u.shadows[0]?.ts as string | undefined, t0 = m?.ts ?? shadowTs;
    return { ...u, ...(m && { merged: { taskId: str(m.taskId), ts: m.ts as string, line: m } }), reviewUnavailable: failed.has(u.key), ...(t0 && { t0 }), t0FromShadow: m === undefined && t0 !== undefined,
      countable: u.shadow !== "none" && t0 !== undefined && !Number.isNaN(now) && now >= Date.parse(t0) + WINDOW_MS };
  });
}

export type Look = { look: number; at: string; n: Record<string, number>; escapes: Record<string, number>; p: number; stop: boolean; /** The reference arm's shadow-vs-gate disagreement among its units in the look (units with a gate verdict). */ baseline: Prop };

/**
 * PA4-4 (pa34 D5, Q3 (pa34, owner-decided 2026-12-07: calendar cut)): the looks over a stratum's countable units. A look at L (50, 75, …) is the first
 * moment T (a unit's t0) at which each arm has L countable units, taken over every unit of either arm with t0 ≤ T (the faster arm's extra units are in it);
 * later units leave it unchanged. P is P(p_treat − p_ref > δ) for Beta(1 + escapes, 1 + n − escapes) posteriors. `next` is the first look not yet reached
 * and the current countable count of each arm. The arms are the router's list, the reference first. Several looks can share one moment.
 */
export function looksOf(units: readonly E17Unit[], ref: string, treat: string, delta: number): { looks: Look[]; next: { look: number; n: Record<string, number> } } {
  const us = units.filter((u) => u.t0 !== undefined && (u.arm === ref || u.arm === treat)).sort((a, b) => Date.parse(a.t0!) - Date.parse(b.t0!) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const n: Record<string, number> = { [ref]: 0, [treat]: 0 }, k: Record<string, number> = { [ref]: 0, [treat]: 0 }, base = { k: 0, n: 0 };
  const looks: Look[] = [];
  let next = E17_RULE.firstLook;
  for (let i = 0; i < us.length; ) {
    const t = Date.parse(us[i].t0!), first = us[i].t0!;
    for (; i < us.length && Date.parse(us[i].t0!) === t; i++) {
      const u = us[i];
      n[u.arm]++;
      if (u.escape) k[u.arm]++;
      if (u.arm === ref && (u.gate === "approve" || u.gate === "revise")) { base.n++; if (u.gate !== u.shadow) base.k++; }
    }
    for (; Math.min(n[ref], n[treat]) >= next; next += E17_RULE.step) {
      const p = probDiffExceeds(1 + k[treat], 1 + n[treat] - k[treat], 1 + k[ref], 1 + n[ref] - k[ref], delta);
      looks.push({ look: next, at: first, n: { ...n }, escapes: { ...k }, p, stop: stops(p), baseline: wilson(base.k, base.n) });
    }
  }
  const count = (arm: string): number => units.filter((u) => u.arm === arm && u.t0 !== undefined).length;
  return { looks, next: { look: next, n: { [ref]: count(ref), [treat]: count(treat) } } };
}

/** Q4 (pa34, owner-decided 2026-12-07: (a)): a STOP is lasting — the status is stop when any look stopped (the first look reports it), not when the latest does. */
export const statusOf = (looks: readonly Look[]): "collecting" | "continue" | "stop" => (looks.length === 0 ? "collecting" : looks.some((l) => l.stop) ? "stop" : "continue");

/** Q2 (pa34, owner-decided 2026-12-07): reverts are counted over every merged E17 unit, not only the shadowed ones (a revert is a harm of the merge, whatever the shadow said). */
export const revertPopulation = (u: E17Unit): boolean => u.merged !== undefined;

export type ArmRow = {
  arm: string; units: number; merged: number; shadowed: number; /** Shadowed, but no shadow attempt gave a verdict. */ noVerdict: number; /** Shadow-reviewed with the merge 7 days old. */ counted: number;
  escapes: number; /** Escapes among the counted units. */ rate: Prop; localUnavailable: number; reviewUnavailable: number; /** Merged units that were shadowed, of the merged units. */ share: Prop;
};

/** PA4-5: one row per arm (the router's order) over the units given (one stratum's): the counts that say how the arms' shadowed subsets came to be. */
export function armRows(units: readonly E17Unit[], arms: readonly string[]): ArmRow[] {
  return arms.map((arm) => {
    const us = units.filter((u) => u.arm === arm), counted = us.filter((u) => u.countable), merged = us.filter((u) => u.merged !== undefined);
    const escapes = counted.filter((u) => u.escape).length;
    return { arm, units: us.length, merged: merged.length, shadowed: us.filter((u) => u.shadowed).length, noVerdict: us.filter((u) => u.shadowed && u.shadow === "none").length, counted: counted.length, escapes,
      rate: wilson(escapes, counted.length), localUnavailable: us.filter((u) => u.localUnavailable).length, reviewUnavailable: us.filter((u) => u.reviewUnavailable).length,
      share: wilson(merged.filter((u) => u.shadowed).length, merged.length) };
  });
}

/** pa34 D13: the router samples the shadow at the same share in both arms (REV-11), so a difference (Fisher two-sided p < 0.01) means the shadowed subsets are not comparable. */
export function shareBalance(rows: readonly ArmRow[]): { p: number; flag: boolean } {
  const [r, t] = rows, p = fisherExact(r.share.k, r.share.n - r.share.k, t.share.k, t.share.n - t.share.k).two;
  return { p, flag: p < E17_RULE.shareFlagP };
}

export type RevertArm = { arm: string; reverted: number; clean: number; pending: number; notMeasurable: number; notMerged: number };
export type Reverts = { arms: RevertArm[]; /** Treat's reverted of (reverted + clean) against ref's: two-sided and "treat has more". */ fisher: { two: number; greater: number } };

/**
 * PA4-6: the revert table of some units (one stratum's, or both): per arm, the merges `reverted` or `clean` once their 7 days are over (the Fisher
 * population), `pending` (the window is open, whatever was found so far), `notMeasurable` (no clone, a branch git cannot answer, no base) and `notMerged`.
 * Q2 (pa34, owner-decided 2026-12-07) is `revertPopulation`: the units counted are every merged unit.
 */
function revertTable(units: readonly E17Unit[], status: ReadonlyMap<E17Unit, RevertStatus>, arms: readonly string[], asOf: string | undefined): Reverts {
  const now = asOf === undefined ? NaN : Date.parse(asOf);
  const rows: RevertArm[] = arms.map((arm) => {
    const r: RevertArm = { arm, reverted: 0, clean: 0, pending: 0, notMeasurable: 0, notMerged: 0 };
    for (const u of units.filter((x) => x.arm === arm)) {
      const s = status.get(u);
      if (!revertPopulation(u)) r.notMerged++;
      else if (s === "clean") r.clean++;
      else if (s === "reverted") { if (now >= Date.parse(u.merged!.ts) + WINDOW_MS) r.reverted++; else r.pending++; }
      else if (s === "pending") r.pending++;
      else r.notMeasurable++;
    }
    return r;
  });
  const [ref, treat] = rows;
  return { arms: rows, fisher: fisherExact(treat.reverted, treat.clean, ref.reverted, ref.clean) };
}

export type HarmStratum = {
  stratum: Stratum; binding: boolean; delta: number; arms: ArmRow[]; looks: Look[]; status: "collecting" | "continue" | "stop"; stoppedAt: Array<{ look: number; p: number }>;
  firstStop?: Look; latest?: Look; next: { look: number; n: Record<string, number> }; shadowShare: { p: number; flag: boolean }; reverts: Reverts;
};
export type E17Harm = {
  asOf?: string; ref: string; treat: string; /** A `repos` history was given (false: no revert could be checked). */ reposConfigured: boolean; strata: HarmStratum[]; /** Both strata in one table. */ pooled: Reverts;
  /** Treat-arm merges reverted within their 7 days, in any stratum, by merge time: `<branch>@<commit 7>`. */ pause: Array<{ unit: string; merged: string }>; leftOut: LeftOut;
};

/**
 * The PA-4 data (spec §2–§3): `outcomes` are the router lines up to the analysis instant `asOf` (the caller cuts them; `since` never cuts), `repos` the git
 * history for the reverts, `levels` the router's E17 arms (reference first). Undefined without a gate line (E17 off or not yet drawn). Pure but for `repos`.
 */
export function e17Harm(i: { outcomes: readonly any[]; asOf?: string; repos?: RepoHistory; levels?: readonly string[] }): E17Harm | undefined {
  const levels = i.levels ?? LEVELS;
  if (!i.outcomes.some(isGate)) return undefined;
  const { units: gated, leftOut, excluded } = e17Units(i.outcomes, levels), joined = joinShadows(gated, i.outcomes, levels, excluded), units = timeUnits(joined.units, i.outcomes, i.asOf);
  const [ref, treat] = levels, arms = [ref, treat];
  const merged = units.filter(revertPopulation), rows = revertsOf(merged.map((u) => u.merged!.line), i.repos, i.asOf, i.outcomes);
  const status = new Map<E17Unit, RevertStatus>(merged.map((u, k) => [u, rows[k].status]));
  const known = units.filter((u) => u.stratum !== undefined);
  const strata: HarmStratum[] = (Object.keys(E17_RULE.delta) as Stratum[]).map((stratum) => {
    const us = known.filter((u) => u.stratum === stratum), rowsOf = armRows(us, arms), delta = E17_RULE.delta[stratum];
    const { looks, next } = looksOf(us.filter((u) => u.countable), ref, treat, delta);
    return { stratum, binding: stratum === "small", delta, arms: rowsOf, looks, status: statusOf(looks), stoppedAt: looks.filter((l) => l.stop).map((l) => ({ look: l.look, p: l.p })),
      ...(looks.some((l) => l.stop) && { firstStop: looks.find((l) => l.stop) }), ...(looks.length > 0 && { latest: looks[looks.length - 1] }), next, shadowShare: shareBalance(rowsOf),
      reverts: revertTable(us, status, arms, i.asOf) };
  });
  const pause = merged.filter((u) => u.arm === treat && status.get(u) === "reverted").sort((a, b) => Date.parse(a.merged!.ts) - Date.parse(b.merged!.ts) || (a.key < b.key ? -1 : 1))
    .map((u) => ({ unit: `${str(u.merged!.taskId)}@${str(u.merged!.line.commit).slice(0, 7)}`, merged: u.merged!.ts }));
  return { ...(i.asOf !== undefined && { asOf: i.asOf }), ref, treat, reposConfigured: i.repos !== undefined, strata, pooled: revertTable(known, status, arms, i.asOf), pause,
    leftOut: { ...leftOut, otherArm: leftOut.otherArm + joined.otherArm, unjoined: joined.unjoined, joinDisagree: joined.joinDisagree, duplicateShadows: joined.duplicates, t0FromShadow: known.filter((u) => u.t0FromShadow).length } };
}
