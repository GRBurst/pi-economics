// The `## E17 harm rule` data (pa34 PA-4, spec §2, §3): E17 (the local qwen model as the reviewer of the small and inert-like strata) judged by the
// router's pre-registered rule (router spec §2.7, Q25): per stratum, the E17 review units that an Opus shadow reviewed and whose merge is 7 days old,
// looks at 50, 75, … units per arm, STOP at P(p_qwen − p_cloud > δ) > 0.9, and PAUSE for the owner on any reverted qwen-reviewed merge. Pure.
// Decisions are cited `pa34 D<n>`, the owner questions `pa34 Q<n>`; each lives in one function (`escapeOf` Q1, `revertPopulation` Q2, `looksOf` Q3,
// `statusOf` Q4).
import { LISTS } from "../contract.ts";
import { isLine } from "./logs.ts";
import { reviewUnitKey } from "./review-unit.ts";
import { parseArms } from "./router-sessions.ts";

/** D7: the rule's constants are code, not settings (a setting would allow a post-hoc change). δ in probability points (Q25). */
export const E17_RULE = { delta: { small: 0.03, "inert-like": 0.05 }, threshold: 0.9, firstLook: 50, step: 25 } as const;
export type Stratum = keyof typeof E17_RULE.delta;
export type Verdict = "approve" | "revise" | "invalid" | "timeout" | "error" | "none";
/** D12: the arms are the router's list, the reference first. */
const LEVELS: readonly string[] = LISTS.FACTORS.E17?.levels ?? [];

/** D1: the stratum is the gate line's `binding` (the router logs no stratum): true → small (Sonnet, binding), false → inert-like (Haiku, advisory). */
export const stratumOf = (l: any): Stratum | undefined => (l?.binding === true ? "small" : l?.binding === false ? "inert-like" : undefined);

export type E17Unit = {
  key: string; arm: string; stratum?: Stratum; /** The gate lines' review ids. */ ids: string[]; sessionId: string; branch: string; commit: string;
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
const emptyUnit = (key: string, arm: string, stratum: Stratum | undefined, l: any): E17Unit => ({ key, arm, ...(stratum && { stratum }), ids: [], sessionId: str(l.sessionId), branch: str(l.branch), commit: str(l.commit),
  conflict: false, localUnavailable: false, created: false, shadows: [], shadowed: false, gate: "none", shadow: "none", escape: false, reviewUnavailable: false, t0FromShadow: false, countable: false });

/** PA4-1: the gate lines as units, one per (session, branch, commit); batched lines and units of an unknown E17 level are counted, not united. */
export function e17Units(outcomes: readonly any[], levels: readonly string[] = LEVELS): { units: E17Unit[]; leftOut: LeftOut } {
  const leftOut = noneLeft(), by = new Map<string, E17Unit>();
  const lines = outcomes.filter(isGate).sort((a, b) => at(a) - at(b));
  for (const l of lines) {
    if (Array.isArray(l.batch) && l.batch.length > 0) { leftOut.batched++; continue; } // a batch review never carries E17; its leaves have no review
    const key = reviewUnitKey(l), arm = e17Of(l)!;
    let u = by.get(key);
    if (u === undefined) by.set(key, (u = emptyUnit(key, arm, stratumOf(l), l)));
    else if (u.arm !== arm && !u.conflict) u.conflict = true;
    u.ids.push(str(l.taskId));
    if (l.fallback === "local-unavailable") u.localUnavailable = true;
  }
  const units: E17Unit[] = [];
  for (const u of by.values()) {
    if (!levels.includes(u.arm)) { leftOut.otherArm++; continue; }
    if (u.conflict) leftOut.armConflict++;
    if (u.stratum === undefined) leftOut.unknownStratum++;
    units.push(u);
  }
  return { units, leftOut };
}
