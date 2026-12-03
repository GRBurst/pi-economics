// The work tree of local-first sessions (task-router 0.4.0, PE-2): its `node`, `split` and `crossing` lines, counted. A node is
// one (sessionId, node id) and counts by its last outcome in the period; splits count by reason, size stages by stage. Values come
// in the order of the router's lists (core/router-lists.json), others by name after them. Reading only. Pure.
import { LISTS } from "../contract.ts";
import { counted } from "./counts.ts";

export type WorkTree = {
  /** Distinct nodes and the main sessions (`sessionId`) with a work-tree line. */ nodes: number; sessions: number;
  byOutcome: Record<string, number>; byKind: Record<string, number>;
  splits: number; byReason: Record<string, number>;
  /** `planSplits`: crossings of kind `plan`, a split plan above `planLines` (stage 100). */ crossings: number; byStage: Record<string, number>; planSplits: number;
};

const id = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
/** Counts of `values` in the order of the router's list `key` (counts.ts). */
const by = (values: readonly unknown[], key: string) => counted(values, LISTS.ENUMS_V2[key] ?? []);

export function workTreeOf(outcomes: readonly any[]): WorkTree {
  const lines = outcomes.filter((l) => l && typeof l === "object" && ["node", "split", "crossing"].includes(l.event) && id(l.taskId))
    .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  const last = new Map<string, any>();
  for (const l of lines) if (l.event === "node") last.set(`${l.sessionId ?? ""}\0${l.taskId}`, l);
  const nodes = [...last.values()], splits = lines.filter((l) => l.event === "split"), crossings = lines.filter((l) => l.event === "crossing");
  return {
    nodes: nodes.length, sessions: new Set(lines.map((l) => id(l.sessionId)).filter(Boolean)).size,
    byOutcome: by(nodes.map((l) => l.outcome), "node.outcome"), byKind: by(nodes.map((l) => l.kind), "node.kind"),
    splits: splits.length, byReason: by(splits.map((l) => l.reason), "split.reason"),
    crossings: crossings.length, byStage: by(crossings.map((l) => l.stage), "crossing.stage"), planSplits: crossings.filter((l) => l.kind === "plan").length,
  };
}
