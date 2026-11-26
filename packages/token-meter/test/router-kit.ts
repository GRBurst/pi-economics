// Fixture builders shared by the router-section tests: tasks, session units and aggregates written directly (no log lines).
import { type Agg } from "../core/analyse/router-arms.ts";
import { type SessionUnit, type TaskUnit } from "../core/analyse/router-units.ts";

export type TaskSpec = Partial<TaskUnit>;
export const task = (id: string, o: TaskSpec = {}): TaskUnit => ({ taskId: id, session: "", arms: {}, cost: 1, exact: true, untimedLocal: 0, judged: true, accepted: true, routerChecked: false, ...o });
export const su = (id: string, arms: Record<string, string>, cost: number, tasks: TaskUnit[] = [], o: Partial<SessionUnit> = {}, profile = "local-first"): SessionUnit => ({
  snap: { id, ts: "", profile, version: "0.8.0", arms }, cost, exact: true, untimedLocal: 0, tasks, forced: 0, forcedCost: 0, ...o });
export const agg = (cluster: string, level: string, cost: number, accepted: number, o: Partial<Agg> = {}): Agg => ({ cluster, level, cost, exact: true, untimedLocal: 0, n: 1, judged: 1, accepted, judgedC: 0, acceptedC: 0, ...o });
