// The work tree of local-first sessions (task-router 0.4.0, PE-2): its `node`, `split` and `crossing` lines, counted. A node is
// one (sessionId, node id) and counts by its last outcome in the period; splits count by reason, size stages by stage. Values come
// in the order of the router's lists (core/router-lists.json), others by name after them. Reading only. Pure.
import { LISTS } from "../contract.ts";

export type WorkTree = {
  /** Distinct nodes and the main sessions (`sessionId`) with a work-tree line. */ nodes: number; sessions: number;
  byOutcome: Record<string, number>; byKind: Record<string, number>;
  splits: number; byReason: Record<string, number>;
  /** `planSplits`: crossings of kind `plan`, a split plan above `planLines` (stage 100). */ crossings: number; byStage: Record<string, number>; planSplits: number;
};

const id = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Counts of `values`, keyed in the order of the router's list `key`, then the others by name. */
function counted(values: readonly unknown[], key: string): Record<string, number> {
  const n = new Map<string, number>();
  for (const v of values) if (typeof v === "string" || typeof v === "number") n.set(String(v), (n.get(String(v)) ?? 0) + 1);
  const order = (LISTS.ENUMS_V2[key] ?? []).map(String);
  const keys = [...order.filter((k) => n.has(k)), ...[...n.keys()].filter((k) => !order.includes(k)).sort(cmp)];
  return Object.fromEntries(keys.map((k) => [k, n.get(k)!]));
}

export function workTreeOf(outcomes: readonly any[]): WorkTree {
  const lines = outcomes.filter((l) => l && typeof l === "object" && ["node", "split", "crossing"].includes(l.event) && id(l.taskId))
    .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  const last = new Map<string, any>();
  for (const l of lines) if (l.event === "node") last.set(`${l.sessionId ?? ""}\0${l.taskId}`, l);
  const nodes = [...last.values()], splits = lines.filter((l) => l.event === "split"), crossings = lines.filter((l) => l.event === "crossing");
  return {
    nodes: nodes.length, sessions: new Set(lines.map((l) => id(l.sessionId)).filter(Boolean)).size,
    byOutcome: counted(nodes.map((l) => l.outcome), "node.outcome"), byKind: counted(nodes.map((l) => l.kind), "node.kind"),
    splits: splits.length, byReason: counted(splits.map((l) => l.reason), "split.reason"),
    crossings: crossings.length, byStage: counted(crossings.map((l) => l.stage), "crossing.stage"), planSplits: crossings.filter((l) => l.kind === "plan").length,
  };
}
