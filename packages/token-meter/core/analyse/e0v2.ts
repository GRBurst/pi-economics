// E0 v2 (PA1-13 to PA1-19; e0v2-delta §4.2): the router's per-task-chain cloud-only reference, factor `E0b`, unit `chain`.
// A unit is (main session, root of the `attemptOf` chain) from its first line that carries `E0b=…` on (ITT). Pure: it reads logs and reports.
import { type Plans } from "../plans.ts";
import { byTs } from "./logs.ts";
import { type RevertRow } from "./reverts.ts";
import { parseArms, type Snapshots, type Tree } from "./router-sessions.ts";

export type E0bArm = "as-used" | "cloud-only";
export const E0B_ARMS: readonly E0bArm[] = ["cloud-only", "as-used"];

export type E0v2Unit = {
  /** `<main session>:<root taskId>`, the router's unit (docs/outcome-log.md, "Task chain"). */ u: string; session: string; arm: E0bArm;
  /** The main session line's `cloudOnlyShare` (NaN without one). */ share: number;
  /** Covariates (PA1-15), from the chain's first E0b line: pre-treatment. */ kind: string; estTokens: number; importance: string; ability: string; planned: string;
  /** The chain's lines before its first E0b line (excluded from the outcomes). */ preTreatment: number;
  /** A `refuse` line in the chain from its start on. */ refused: boolean; /** A later line of the chain carries the other level (kept with the first arm). */ conflicting: boolean;
};
export type E0v2Units = { units: E0v2Unit[]; /** Units with a `refuse` line. */ refused: number; /** Units with conflicting draws (0 expected, D109). */ conflicting: number;
  /** Forced lines that carry `E0b=…`: never a unit's start (MEAS-10 makes it structural). */ forced: number;
  /** Σ preTreatment. */ preTreatment: number };

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const levelOf = (l: any): E0bArm | undefined => {
  const v = parseArms(l?.arms).arms.E0b;
  return v === "as-used" || v === "cloud-only" ? v : undefined;
};

/** The main session of a chain line: a `refuse` line's `sessionId` (`""` when the router did not know it: none), a spawn's spawner
 *  (`parentSessionId`), each up the parent chain. */
const mainOf = (l: any, tree: Tree): string | undefined => {
  const s = str(l.event === "refuse" ? l.sessionId : l.parentSessionId);
  return s ? tree.root(s) : undefined;
};

/** The chain lines (`spawn`, `refuse`) per unit id, each group in ts order; the root follows `attemptOf` within the main session. */
function chains(outcomes: readonly any[], tree: Tree): Map<string, { session: string; lines: any[] }> {
  const lines = outcomes.filter((e) => (e?.event === "spawn" || e?.event === "refuse") && str(e.taskId) && typeof e.ts === "string").sort(byTs);
  const prev = new Map<string, string>(); // `<main>\0<taskId>` → attemptOf (its first line's)
  const mains = lines.map((l) => mainOf(l, tree));
  lines.forEach((l, i) => {
    const k = `${mains[i]}\0${l.taskId}`;
    if (mains[i] !== undefined && str(l.attemptOf) && !prev.has(k)) prev.set(k, l.attemptOf);
  });
  const rootOf = (main: string, id: string): string => {
    const seen = new Set<string>([id]);
    for (let p = prev.get(`${main}\0${id}`); p !== undefined && !seen.has(p); p = prev.get(`${main}\0${p}`)) { seen.add(p); id = p; }
    return id;
  };
  const out = new Map<string, { session: string; lines: any[] }>();
  lines.forEach((l, i) => {
    const main = mains[i];
    if (main === undefined) return;
    const u = `${main}:${rootOf(main, l.taskId)}`;
    if (!out.has(u)) out.set(u, { session: main, lines: [] });
    out.get(u)!.lines.push(l);
  });
  return out;
}

export function e0v2Units(i: { meter: readonly any[]; outcomes: readonly any[]; snaps: Snapshots; tree: Tree; plans: Plans; rates: Readonly<Record<string, number>>; reverts: readonly RevertRow[] }): E0v2Units {
  const shares = new Map(i.snaps.sessions.map((s) => [s.id, s.share ?? NaN]));
  const units: E0v2Unit[] = [];
  let forced = 0;
  for (const [u, c] of chains(i.outcomes, i.tree)) {
    forced += c.lines.filter((l) => l.forced === true && levelOf(l) !== undefined).length;
    const start = c.lines.findIndex((l) => l.forced !== true && levelOf(l) !== undefined);
    if (start < 0) continue;
    const s = c.lines[start], from = c.lines.slice(start);
    units.push({ u, session: c.session, arm: levelOf(s)!, share: shares.get(c.session) ?? NaN, kind: str(s.kind), estTokens: typeof s.estTokens === "number" ? s.estTokens : 0,
      importance: str(s.importance), ability: str(s.ability), planned: str(s.planned), preTreatment: start,
      refused: from.some((l) => l.event === "refuse"), conflicting: from.some((l) => levelOf(l) !== undefined && levelOf(l) !== levelOf(s)) });
  }
  return { units, refused: units.filter((x) => x.refused).length, conflicting: units.filter((x) => x.conflicting).length, forced, preTreatment: units.reduce((n, x) => n + x.preTreatment, 0) };
}
