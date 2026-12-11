// The data contract of pi's logs (<agentDir>/LOGS.md): the fields pi-analyse needs, per log, event and
// schema version. `check` reports every required field missing from lines of the period; `pi-analyse --check` exits
// non-zero on any. Relational rules (parentSessionId, arm) are what the joins need, so they are checked against the
// other logs: a child named by a spawn event must carry its parent; a session whose root has an experiment assignment
// must carry the arm from that assignment on.
import { readFileSync } from "node:fs";
import type { LogName, Logs } from "./analyse.ts";
import { leverViolations, type LeverState } from "./levers.ts";
import { isNonRequestKind } from "./kinds.ts";
import { ACTIONS, PHASES, PI_ACTIONS, POLICIES, REASONS as DECISION_REASONS, RETENTIONS, ROLES as DECISION_ROLES, STATES, TIERS } from "./warming-decision.ts";

export type Problem = { log: LogName; field: string; why: string; count: number; example: string };

const str = (v: unknown) => typeof v === "string" && v.length > 0;
const numb = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const time = (v: unknown) => typeof v === "string" && !Number.isNaN(Date.parse(v));
const oneOf = (...xs: unknown[]) => (v: unknown) => xs.includes(v);
const obj = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v);
const int0 = (v: unknown) => Number.isInteger(v) && (v as number) >= 0;
const int1 = (v: unknown) => Number.isInteger(v) && (v as number) >= 1;
const bool = (v: unknown) => typeof v === "boolean";
const sha = (v: unknown) => typeof v === "string" && /^[0-9a-f]{7,64}$/.test(v);
const num0 = (v: unknown) => numb(v) && (v as number) >= 0;
const present = (v: unknown) => v !== undefined && v !== null;
const strs = (v: unknown) => Array.isArray(v) && v.every(str);
/** A string, `""` allowed: the router writes `""` when it does not know the value (as `session.mainModel`; PE-3, D18). */
const s0 = (v: unknown) => typeof v === "string";

/** A factor of the router's registry (its core/strategy/arms.ts `FACTORS`): the unit drawn, the levels (the first is the
 *  default), the first release that runs it. */
export type RouterFactor = { unit: string; levels: string[]; from: string };
/** The router's exports a reader takes its lists from (its docs/outcome-log.md, version 2): `EVENTS_V2`, `ENUMS_V2`
 *  (`"<event>.<field>"` → the values of a field v2 added), `ARRAY_FIELDS_V2` (the `ENUMS_V2` keys of string[] fields, whose
 *  values apply per item; from 0.4.0, PE-2), `FALLBACKS` (`review.fallback`), `ROLES` (overseer roles), `REASONS` (merge refusal
 *  and error codes), `TRIGGERS` (replan triggers), `TRIPS` (tripwires) and `FACTORS`. */
export type RouterLists = {
  EVENTS_V2: string[]; ENUMS_V2: Record<string, (string | number)[]>; ARRAY_FIELDS_V2: string[]; FALLBACKS: string[]; ROLES: string[]; REASONS: string[];
  TRIGGERS: string[]; TRIPS: string[]; FACTORS: Record<string, RouterFactor>;
};
/** PE-1 (task-router plan §15.2): the lists as data, core/router-lists.json, which `nix run .#render` writes from the
 *  pi-task-router input and `render-package` compares; token-meter imports nothing of the router (it ships without it),
 *  so a later router value reaches the contract by a render. The lists only grow. */
export const LISTS: RouterLists = JSON.parse(readFileSync(new URL("./router-lists.json", import.meta.url), "utf8"));
export const { TRIPS, ROLES, REASONS, TRIGGERS } = LISTS;
/** The events of outcome log v1 (closed: v2 adds events through `EVENTS_V2`). */
const EVENTS_V1 = ["spawn", "reroute", "check", "corrective", "escalate", "verdict", "spotcheck", "force", "hint", "review", "merge", "gatebypass", "plan"];
export const EVENTS = [...EVENTS_V1, ...LISTS.EVENTS_V2];
const ARRAY_FIELDS = new Set(LISTS.ARRAY_FIELDS_V2);
/** An `arms` value (outcome log v2): `"<factor>=<level>"` of the router's factors, sorted, each factor once. */
const armsOk = (v: unknown): boolean => {
  if (!Array.isArray(v)) return false;
  const ids = v.map((a) => {
    const [id, level, ...rest] = typeof a === "string" ? a.split("=") : [];
    return id !== undefined && rest.length === 0 && Object.hasOwn(LISTS.FACTORS, id) && LISTS.FACTORS[id]!.levels.includes(level!) ? id : undefined;
  });
  return ids.every((id, i) => id !== undefined && (i === 0 || v[i - 1] < v[i]) && ids.indexOf(id) === i);
};

type Rule = { field: string; why: string; when?: (l: any) => boolean; ok: (v: any, l: any) => boolean };
const every = (fields: Record<string, (v: any) => boolean>, why: string, when?: (l: any) => boolean): Rule[] =>
  Object.entries(fields).map(([field, ok]) => ({ field, why, when, ok }));
/** Optional fields: never required, only their type is checked when present. */
const optional = (fields: Record<string, (v: any) => boolean>, why: string, when?: (l: any) => boolean): Rule[] =>
  Object.entries(fields).map(([field, ok]) => ({ field, why: `optional: ${why}`, when: (l) => (!when || when(l)) && field in l, ok }));
const versioned: Rule = { field: "v", why: "schema version, an integer when present", ok: (v, l) => !("v" in l) || Number.isInteger(v) };

/** Levers lines (design §5.3) record settings, no request: the request rules skip them. */
const isLevers = (l: any) => l.kind === "levers";
/** Quota-wait lines (quota-wait design §6.3, their own `v: 1`) record a wait, no request: the request rules skip them too. */
const isQuotaWait = (l: any) => l.kind === "quota-wait";
/** The request rules skip every line of a non-request kind (kinds.ts: levers, quota-wait, …). */
const requests = (rules: Rule[]): Rule[] => rules.map((r) => ({ ...r, when: (l) => !isNonRequestKind(l.kind) && (!r.when || r.when(l)) }));
const phase = (...ps: string[]) => (l: any) => isQuotaWait(l) && ps.includes(l.phase);
const QW_WINDOW = oneOf("5h", "7d");
const QUOTA_WAIT: Rule[] = [
  ...every({ v: (v) => v === 1, ts: time, sessionId: str, provider: str, model: str, phase: oneOf("start", "end", "skip") }, "quota-wait line (v1)", isQuotaWait),
  ...every({ waitId: str, window: QW_WINDOW, resetAt: time, role: oneOf("lead", "follower"), mode: oneOf("hold", "restart") }, "quota-wait start and end", phase("start", "end")),
  ...every({ wakeAt: time, source: oneOf("failure-headers", "episode", "last-known", "usage-probe", "restart-record") }, "quota-wait start", phase("start")),
  ...every({ waitedMs: num0, rearms: int0, outcome: oneOf("resumed", "cancelled") }, "quota-wait end", phase("end")),
  ...every({ reason: oneOf("abort", "model-switch", "shutdown", "command", "superseded") }, "quota-wait end, cancelled", (l) => phase("end")(l) && l.outcome === "cancelled"),
  ...every({ reason: oneOf("beyond-max-wait", "no-reset", "loop") }, "quota-wait skip", phase("skip")),
  ...optional({ window: QW_WINDOW, resetAt: time }, "quota-wait skip", phase("skip")),
  ...optional({ scope: str, parentSessionId: str, arm: str, design: str, billing: oneOf("subscription", "api", "free", "local") }, "quota-wait line", isQuotaWait),
];
/** Warming-decision lines (CW R9, R11, their own `v: 1`) record a warming decision, no request: the request rules skip them. */
const isDecision = (l: any) => l.kind === "warming-decision";
const WARMING_DECISION_LINES: Rule[] = [
  ...every({ v: (v) => v === 1, ts: time, sessionId: str, provider: str, model: str, role: oneOf(...DECISION_ROLES), state: oneOf(...STATES), phase: oneOf(...PHASES),
    retention: oneOf(...RETENTIONS), piTier: oneOf(...TIERS), ping: int1, tokens: int0, idleMs: num0, running: int0,
    policy: oneOf(...POLICIES), piAction: oneOf(...PI_ACTIONS), action: oneOf(...ACTIONS), reason: oneOf(...DECISION_REASONS) }, "warming-decision line (v1)", isDecision),
  ...optional({ parentSessionId: str, arm: str, design: str, delayMs: int0, warmCost: num0, missCost: num0, continuation: num0 }, "warming-decision line", isDecision),
];
const leverStates = (v: unknown) => obj(v) && Object.values(v as object).every((x) => obj(x) && leverViolations(x as LeverState).length === 0);

const METER: Rule[] = [
  versioned,
  ...requests([
    ...every({ ts: time, sessionId: str, provider: str, model: str, kind: oneOf("turn", "warming", "nested", "compaction"), status: (v) => numb(v) || v === "error" }, "every meter line"),
    // Meter line v2 (design §5.2): the retry extension's counts were on every line up to v1; native ones are present iff observed.
    ...every({ retries: numb, retryWaitMs: numb }, "every meter line up to v1", (l) => !(Number.isInteger(l.v) && l.v >= 2)),
    ...every({ billing: oneOf("subscription", "api", "free", "local") }, "every meter line from v2", (l) => Number.isInteger(l.v) && l.v >= 2),
    ...optional({ retries: int0, retryWaitMs: (v) => numb(v) && v >= 0, design: str, cacheWrite1h: int0, durationMs: int0, ttftMs: int0, promptMs: int0, genMs: int0, cacheN: int0, promptN: int0, errorKind: oneOf("context_overflow", "rate_limit", "other"),
      systemHash: (v) => typeof v === "string" && /^[0-9a-f]{16}$/.test(v), aborted: bool }, "meter line v2"),
    ...every({ input: numb, cacheRead: numb, cacheWrite: numb, output: numb, costUsd: numb }, "usage of a successful request (an aborted line may have none)", (l) => l.status !== "error" && l.aborted !== true),
  ]),
  ...every({ v: (v) => v === 2, ts: time, sessionId: str, eligible: bool, levers: leverStates }, "levers line (design §5.3: v2, every lever state valid)", isLevers),
  ...optional({ parentSessionId: str, arm: str, design: str, stratum: str }, "levers line", isLevers),
  ...QUOTA_WAIT,
  ...WARMING_DECISION_LINES,
];
const OUTCOMES: Rule[] = [
  versioned,
  ...every({ ts: time, event: oneOf(...EVENTS) }, "every outcome event"),
  // A session-level line (task-router local mode, design §3.0.3) has `taskId: ""`: `force`, and a `merge` refused before a
  // branch was known (no branch given, none active).
  { field: "taskId", why: "every outcome event (force, merge: a string, may be empty)", ok: (v, l) => (l?.event === "force" || l?.event === "merge" ? typeof v === "string" : str(v)) },
  ...every({ kind: str, workerTier: str, workerEffort: str, sessionId: str, parentSessionId: str }, "spawn: tier mix, child-session join", (l) => l.event === "spawn"),
  ...optional({ assigned: oneOf("router", "random"), routeBase: str, unresolved: (v) => typeof v === "boolean", cwd: str, reviewOf: str }, "spawn: randomized routing, unresolved cards, working directory, spot-check review", (l) => l.event === "spawn"),
  ...every({ verdict: oneOf("accepted", "partial", "rejected", "unjudged") }, "verdict", (l) => l.event === "verdict"),
  ...optional({ reviewOf: str }, "verdict of a spot-check review: the task reviewed", (l) => l.event === "verdict"),
  ...optional({ requested: (v) => v === true }, "spotcheck: requested is true", (l) => l.event === "spotcheck"),
  ...every({ exit: numb }, "check", (l) => l.event === "check"),
  ...every({ from: str, to: str }, "escalate/reroute", (l) => l.event === "escalate" || l.event === "reroute"),
  ...optional({
    ability: str, level: int0, draft: (v) => v === true, workerLevel: int0, reviewLevel: int0,
    workerMember: str, workerModel: str, startEffort: str, waitMs: (v) => numb(v) && v >= 0,
  }, "spawn: requirement, levels, started member, model, effort, wait (router 2026-10-17)", (l) => l.event === "spawn"),
  ...optional({ fromModel: str, toModel: str }, "reroute/escalate: the models on both routes (router 2026-10-17); escalate.fromModel absent when the attempt is unknown", (l) => l.event === "escalate" || l.event === "reroute"),
  ...optional({ ability: str, fromLevel: int0, toLevel: int0 }, "escalate: ability and levels (router 2026-10-17); fromLevel absent when the attempt is unknown", (l) => l.event === "escalate"),
  // task-router local mode L2 (design §3.6): the force override's line and a forced spawn's fields
  ...every({ action: oneOf("set", "clear", "used", "expired", "rejected"), source: oneOf("command", "settings") }, "force", (l) => l.event === "force"),
  ...optional({ model: str, effort: oneOf("off", "minimal", "low", "medium", "high", "xhigh", "max"), reason: oneOf("unknown-model", "usage") }, "force", (l) => l.event === "force"),
  ...optional({ forced: (v) => v === true, forceSource: oneOf("command", "settings"), routedModel: str, routedEffort: str }, "spawn: a forced spawn", (l) => l.event === "spawn"),
  // task-router local mode L3 (design §3.1): a hint to the main session (taskId "main") or a child
  ...every({ trip: oneOf(...TRIPS), stage: oneOf("hint", "steer", "parent") }, "hint", (l) => l.event === "hint"),
  ...optional({ count: int0, sessionId: str }, "hint", (l) => l.event === "hint"),
  // task-router local mode L4 (design §3.0.3): an overseer attempt (taskId = the review id) and a ticket child's spawn
  ...every({ role: oneOf(...ROLES), member: str, model: str, outcome: oneOf("approve", "revise", "invalid", "timeout", "error") }, "review", (l) => l.event === "review"),
  ...optional({ blocking: int0, findings: int0, fallback: oneOf(...LISTS.FALLBACKS), inconsistent: bool, attempt: int1, durationMs: int0, commit: sha, branch: str },
    "review", (l) => l.event === "review"),
  ...optional({ preferred: str }, "spawn: the member the kind prefers (router 0.9.0, profiles.<kind>.member)", (l) => l.event === "spawn"),
  ...optional({ ticket: oneOf(...ROLES, "fixer") }, "spawn: the router's own child (overseer, fixer)", (l) => l.event === "spawn"),
  // task-router local mode L6 (design §3.0.3): one request_merge call (taskId = the branch); main moved outside the gate
  ...every({ outcome: oneOf("merged", "refused", "revise", "fixer", "failed") }, "merge", (l) => l.event === "merge"),
  ...optional({ reason: oneOf(...REASONS), commit: sha, nLines: int0, nFiles: int0, reviewId: str, pushed: bool }, "merge", (l) => l.event === "merge"),
  ...every({ from: sha, to: sha }, "gatebypass (taskId = the main branch)", (l) => l.event === "gatebypass"),
  ...optional({ repo: str }, "gatebypass: the repository's directory name", (l) => l.event === "gatebypass"),
  // task-router local mode L7 (design §3.0.3): a plan's skeleton, approval, replan trigger, amendment or rejection (taskId = the slug)
  ...every({ action: oneOf("skeleton", "approve", "trigger", "amend", "reject") }, "plan", (l) => l.event === "plan"),
  ...optional({ trigger: oneOf(...TRIGGERS), nTasks: int1, reviewId: str, full: bool }, "plan", (l) => l.event === "plan"),
  // outcome log v2 (task-router 0.3.0, PE-1): `v: 2`, spawns without `arm`; a main session's start (taskId = the session id;
  // `mainModel` "" when unknown); what a revert needs on a merge line; the levels of the router's factors on any line
  ...every({ profile: str, mainModel: (v) => typeof v === "string", startSet: bool, routerVersion: str }, "session (outcome log v2)", (l) => l.event === "session"),
  ...optional({ base: sha, target: str, repo: str, repoId: (v) => typeof v === "string" && /^[0-9a-f]{12}$/.test(v) }, "merge v2: what a revert needs", (l) => l.event === "merge"),
  ...optional({ arms: armsOk }, "outcome log v2: arms, sorted <factor>=<level> of the router's FACTORS"),
  // task-router 0.4.0 (PE-2): a routing-profile switch (taskId = the session id); a node of the work tree and its split (taskId =
  // the node id); a size stage reached (taskId = the node). An enumerated field is required here by presence, its values below.
  ...every({ from: str, to: str, by: str }, "profile (outcome log v2, router 0.4.0)", (l) => l.event === "profile"),
  ...every({ depth: int0, kind: str, fanout: int0, outcome: str, tier: str, profile: str }, "node (outcome log v2, router 0.4.0)", (l) => l.event === "node"),
  ...optional({ parent: str, class: str }, "node: the parent node, the class", (l) => l.event === "node"),
  ...every({ node: str, reason: str, children: int0, depth: int0, planLines: int0 }, "split (outcome log v2, router 0.4.0)", (l) => l.event === "split"),
  ...every({ node: str, stage: present, lines: num0, budget: num0, estimate: int0, tier: str, class: str, depth: int0, kind: str, turn: num0, call: num0,
    sinceStartMs: int0 }, "crossing (outcome log v2, router 0.4.0)", (l) => l.event === "crossing"),
  // The local-first gate's review and merge fields (router 0.4.0, written behind localFirst.experimental); `sessionId` is the main
  // session's (absent when unknown, owner's decision PA Q1), on the gate's lines and the work tree's.
  ...optional({ overCap: bool, binding: bool, rereview: bool, of: str, batch: strs }, "review: the local-first gate (router 0.4.0)", (l) => l.event === "review"),
  ...optional({ node: str }, "merge: the node merged (router 0.4.0)", (l) => l.event === "merge"),
  ...optional({ sessionId: str }, "the main session's id (router 0.4.0; the queues', contacts', ladder's and quota lines from 0.5.0)",
    (l) => ["review", "merge", "plan", "gatebypass", "node", "split", "crossing", "lqueue", "mqueue", "contact", "ladder", "quota"].includes(l.event)),
  // task-router 0.5.0 (PE-3). E0 v2 (outcome-log ¤): the counterfactual and the estimate on a routed spawn, the share on a session
  // line; a spawn refused after its E0b level applied (taskId = the task, sessionId = the main session's, "" when unknown; no child).
  ...optional({ planned: str, localUp: bool, triggered: bool, estTokens: int0 }, "spawn: E0 v2's counterfactual and estimate (router 0.5.0)", (l) => l.event === "spawn"),
  ...optional({ cloudOnlyShare: (v) => typeof v === "number" && v > 0 && v <= 1 }, "session: the share E0 drew with, 0 < s ≤ 1 (router 0.5.0)", (l) => l.event === "session"),
  ...every({ kind: str, importance: str, ability: str, sessionId: s0, reason: present, triggered: bool, arms: present }, "refuse (router 0.5.0, E0 v2)", (l) => l.event === "refuse"),
  ...optional({ attemptOf: str, planned: str, localUp: bool, estTokens: int0 }, "refuse", (l) => l.event === "refuse"),
  ...every({ parentSessionId: (v) => v === undefined, workerTier: (v) => v === undefined }, "refuse: an E0b unit without a child", (l) => l.event === "refuse"),
  // the local queue (taskId = the waiting session's name) and the merge queue (taskId = the node; branch "" for a lock released
  // after a restart whose node is gone); sessionId the main session's
  ...every({ waiter: present, waitedMs: int0, outcome: present }, "lqueue (router 0.5.0)", (l) => l.event === "lqueue"),
  ...every({ target: str, branch: s0, waitMs: int0, outcome: present }, "mqueue (router 0.5.0)", (l) => l.event === "mqueue"),
  ...optional({ rereview: bool }, "mqueue: the review read a rebased tree", (l) => l.event === "mqueue"),
  // contacts and the ladder (taskId = the node); a contact's model is "" for a member without a routed model, its member "" for a
  // forced non-member's worker contact
  ...every({ node: str, kind: present, shape: present, member: s0, model: s0, class: present, tier: present, round: int1, durationMs: int0, outcome: present },
    "contact (router 0.5.0)", (l) => l.event === "contact"),
  ...optional({ reviewId: str }, "contact: the ticket's review id", (l) => l.event === "contact"),
  ...every({ node: str, step: present, reason: present, outcome: present }, "ladder (router 0.5.0)", (l) => l.event === "ladder"),
  // the router's quota line (not the meter's quota-wait line): a reading, a fallback decision, or a quota-wait wait as the router saw
  // it (an `end` carries waitedMs only when quota-wait gave a number)
  ...every({ provider: str, source: present, kind: present }, "quota (router 0.5.0)", (l) => l.event === "quota"),
  ...optional({ utilization: num0, waitedMs: int0, resetAt: time }, "quota", (l) => l.event === "quota"),
  ...every({ utilization: num0 }, "quota threshold: the reading", (l) => l.event === "quota" && l.kind === "threshold"),
  ...every({ outcome: present }, "quota fallback: the decision", (l) => l.event === "quota" && l.kind === "fallback"),
  // The values of the fields v2 added (`ENUMS_V2`, "<event>.<field>"): checked when present; the event's rule requires the field. A key
  // in `ARRAY_FIELDS_V2` is a string[] field: each item is one of the values.
  ...Object.entries(LISTS.ENUMS_V2).flatMap(([key, values]) => {
    const [event, field] = key.split(".") as [string, string], one = oneOf(...values);
    return ARRAY_FIELDS.has(key)
      ? optional({ [field]: (v) => Array.isArray(v) && v.every(one) }, `${event}: a list of the router's ENUMS_V2 values (ARRAY_FIELDS_V2)`, (l) => l.event === event)
      : optional({ [field]: one }, `${event}: one of the router's ENUMS_V2 values`, (l) => l.event === event);
  }),
];
/** assignments v2 (the experiments engine of M5b.1, design §5.4); before it the v1 engine's rows (no v, or v 1). */
const isV2 = (l: any): boolean => Number.isInteger(l.v) && l.v >= 2;
/** A row whose session has an arm: every v1-engine row, an eligible v2 row. */
const armed = (l: any): boolean => !isV2(l) || l.eligible === true;
const ASSIGNMENTS: Rule[] = [
  versioned,
  ...every({ ts: time, sessionId: str, mode: str }, "every assignment"),
  ...every({ arm: str, flags: obj }, "a v1 engine's assignment (v < 2)", (l) => !isV2(l)),
  ...every({ design: str }, "design of a v1 assignment (v1 vs v2 arms)", (l) => Number.isInteger(l.v) && l.v === 1),
  ...every({ mode: oneOf("off", "explore", "exploit"), eligible: bool }, "assignments v2", isV2),
  // A stratum without factors has one arm, named "" (no bits).
  ...every({ design: str, stratum: str, arm: (v) => typeof v === "string", factors: obj }, "an eligible v2 assignment", (l) => isV2(l) && l.eligible === true),
  ...every({ arm: (v) => v === undefined, factors: (v) => v === undefined }, "an ineligible v2 assignment has neither arm nor factors", (l) => isV2(l) && l.eligible === false),
  ...every({ reason: (v) => v === undefined }, "an eligible v2 assignment has no reason", (l) => isV2(l) && l.eligible === true),
  ...optional({ design: str, stratum: str, parentSessionId: str }, "assignments v2", isV2),
  ...optional({ reason: str }, "an ineligible v2 assignment may say why", (l) => isV2(l) && l.eligible === false),
];
const GUARDS: Rule[] = [
  versioned,
  ...every({ ts: time, sessionId: str, event: oneOf("peek-after-mask", "correction", "rating") }, "every guard event"),
  ...every({ value: (v) => Number.isInteger(v) && v >= 1 && v <= 5 }, "rating value 1–5", (l) => l.event === "rating"),
];

const MAX_DEPTH = 64;

/** Problems in `logs` (the period); `all` (every line read) resolves joins across the period edge. */
export function check(logs: Logs, all: Logs = logs): Problem[] {
  const parent = new Map<string, string>();
  for (const e of all.outcomes) if (e?.event === "spawn" && str(e.sessionId) && str(e.parentSessionId)) parent.set(e.sessionId, e.parentSessionId);
  for (const l of all.meter) if (str(l?.sessionId) && str(l.parentSessionId)) parent.set(l.sessionId, l.parentSessionId);
  const assigned = new Map<string, number>();
  for (const r of all.assignments) if (str(r?.sessionId) && time(r.ts) && armed(r) && !assigned.has(r.sessionId)) assigned.set(r.sessionId, Date.parse(r.ts));
  /** An arm is due when the session or an ancestor was assigned one at or before `ts`. */
  const armDue = (sid: unknown, ts: unknown): boolean => {
    if (!str(sid) || !time(ts)) return false;
    const seen = new Set<string>();
    for (let s: string | undefined = sid as string, i = 0; s !== undefined && i < MAX_DEPTH && !seen.has(s); i++, s = parent.get(s)) {
      seen.add(s);
      const at = assigned.get(s);
      if (at !== undefined && at <= Date.parse(ts as string)) return true;
    }
    return false;
  };
  const children = new Set(all.outcomes.filter((e) => e?.event === "spawn" && str(e.sessionId)).map((e) => e.sessionId));
  const arm: Rule = { field: "arm", why: "the session's root has an experiment assignment", ok: (v) => typeof v === "string" }; // "" = the one arm of a design without factors
  const rules: Record<LogName, Rule[]> = {
    meter: [...METER, { field: "parentSessionId", why: "a spawn event names this session as a child", when: (l) => children.has(l.sessionId), ok: str },
      { ...arm, when: (l) => armDue(l.parentSessionId ?? l.sessionId, l.ts) || armDue(l.sessionId, l.ts) }],
    // (M5b.2) A spawn needs no arm: routers no longer read pi-economics; the analyses join the root assignment (withSpawnArms).
    outcomes: OUTCOMES,
    assignments: ASSIGNMENTS,
    guards: [...GUARDS, { ...arm, when: (l) => armDue(l.sessionId, l.ts) }],
  };
  const out: Problem[] = [];
  for (const log of Object.keys(rules) as LogName[]) {
    for (const r of rules[log]) {
      const bad = logs[log].filter((l) => l && typeof l === "object" && (!r.when || r.when(l)) && !r.ok(l[r.field], l));
      if (bad.length) out.push({ log, field: r.field, why: r.why, count: bad.length, example: [bad[0].sessionId ?? bad[0].taskId, bad[0].ts].filter(Boolean).join(" @ ") || JSON.stringify(bad[0]).slice(0, 80) });
    }
  }
  return out;
}

export const renderProblems = (ps: Problem[]): string =>
  ps.length ? ps.map((p) => `${p.log}: ${p.count} line(s) miss ${p.field} (${p.why}; e.g. ${p.example})`).join("\n") + "\n" : "contract ok: every required field present\n";
