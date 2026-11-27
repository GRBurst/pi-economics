// The router's lists as data for token-meter's contract (task-router plan §15.2, PE-1): the pi-task-router input's
// exports, read from its sources, printed as JSON. `nix run .#render` writes the output to
// packages/token-meter/core/router-lists.json and `render-package` compares the two; token-meter imports nothing of
// the router at runtime (it ships without it), so a later router value reaches the contract by a render, not an edit.
// Each list keeps the router's order; FACTORS keeps what a reader needs: the unit, the levels (the first is the
// default) and the first release.
//
// Where the lists are in task-router 0.3.0 (its docs/outcome-log.md says they all live in core/outcome.ts; they do not):
//   EVENTS_V2, ENUMS_V2, FALLBACKS  core/outcome.ts
//   ARRAY_FIELDS_V2                 core/outcome.ts, from 0.4.0 (PE-2): the ENUMS_V2 keys of string[] fields; an older
//                                   router has no such field, so its absence renders as []
//   FACTORS                         core/strategy/arms.ts
//   ROLES                           core/local/overseer.ts
//   REASONS                         core/local/merge.ts
//   TRIGGERS                        core/local/plan.ts
//   TRIPS                           core/local/tripwires.ts
// Only these six modules are imported: outcome.ts first (an older router fails there with the friendly message),
// then the five others. Their own imports are the router's; a new one there breaks the render.
//
// usage: node --experimental-strip-types router-lists.ts <the router's packages/task-router directory>
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = process.argv[2];
if (!dir) throw new Error("render: router-lists.ts needs the router's package directory");
const LATER = "(the lists exist from task-router 0.3.0)";
const load = async (file: string): Promise<Record<string, unknown>> => {
  try {
    return await import(pathToFileURL(join(dir, file)).href);
  } catch (e) {
    throw new Error(`render: the pi-task-router input has no loadable ${file} ${LATER}: ${(e as Error).message}`);
  }
};
const need = (m: Record<string, unknown>, name: string): any => {
  if (m[name] === undefined) throw new Error(`render: the pi-task-router input exports no ${name} ${LATER}`);
  return m[name];
};
const outcome = await load("core/outcome.ts");
need(outcome, "EVENTS_V2");
const [overseer, merge, plan, tripwires, arms] = await Promise.all(
  ["core/local/overseer.ts", "core/local/merge.ts", "core/local/plan.ts", "core/local/tripwires.ts", "core/strategy/arms.ts"].map(load),
);
type Factor = { unit: string; levels: readonly string[]; from: string };
const factors = need(arms, "FACTORS") as Record<string, Factor>;
const lists = {
  EVENTS_V2: need(outcome, "EVENTS_V2"),
  ENUMS_V2: need(outcome, "ENUMS_V2"),
  ARRAY_FIELDS_V2: outcome.ARRAY_FIELDS_V2 ?? [],
  FALLBACKS: need(outcome, "FALLBACKS"),
  ROLES: need(overseer, "ROLES"),
  REASONS: need(merge, "REASONS"),
  TRIGGERS: need(plan, "TRIGGERS"),
  TRIPS: need(tripwires, "TRIPS"),
  FACTORS: Object.fromEntries(Object.entries(factors).map(([id, f]) => [id, { unit: f.unit, levels: f.levels, from: f.from }])),
};
process.stdout.write(`${JSON.stringify(lists, null, 2)}\n`);
