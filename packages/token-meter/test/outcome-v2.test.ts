// PE-1 (task-router plan §15.2, router 0.3.0): the contract reads the router's outcome log v2 beside v ≤ 1: `v: 2` lines,
// spawns without `arm`, the `session` event, `arms` ("<factor>=<level>"), the merge fields a revert needs. Its lists are
// core/router-lists.json, the router's exports (`nix run .#render`): every value there passes, so a later router value
// is a fixture here, not a code change.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { check, EVENTS, LISTS, REASONS, renderProblems, ROLES, TRIGGERS, TRIPS } from "../core/contract.ts";
import { iso, MIN, T0, world } from "./world.ts";
import { PE3_EVENTS, pe3Base } from "./pe3-lines.ts";

const fields = (ps: ReturnType<typeof check>) => ps.map((p) => `${p.log}.${p.field}`);
const json = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const snapshot = JSON.parse(readFileSync(new URL("../core/router-lists.json", import.meta.url), "utf8"));

/** One outcome line more in world(): its problems, as `log.field`. */
const problemsOf = (line: Record<string, unknown>) => {
  const w = world();
  w.outcomes.push(json(line));
  return fields(check(w));
};

const SESSION = { v: 2, ts: iso(T0 + 70 * MIN), event: "session", taskId: "s-main", profile: "cloud-first", mainModel: "anthropic/claude-opus-5-5",
  startSet: false, localMembers: "off", routerVersion: "0.3.0", arms: ["E0=cloud-only"] };
const PLAIN = (({ localMembers, arms, ...r }) => r)(SESSION);
const MERGED = { v: 2, ts: iso(T0 + 71 * MIN), event: "merge", taskId: "lm/parser", base: "0123abc", outcome: "merged", commit: "89abcde", nLines: 42,
  nFiles: 2, reviewId: "rv-9a8b7c6d", repo: "app", target: "main", repoId: "a1b2c3d4e5f6" };
/** A valid line of each event an enumerated field of the lists belongs to (a new event of a later router needs one here). */
const BASE: Record<string, Record<string, unknown>> = {
  session: SESSION,
  merge: MERGED,
  review: { v: 2, ts: iso(T0 + 72 * MIN), event: "review", taskId: "rv-1", role: "merge", member: "opus", model: "anthropic/claude-opus-5-5", outcome: "approve" },
  hint: { v: 2, ts: iso(T0 + 73 * MIN), event: "hint", taskId: "main", trip: "churn", stage: "hint" },
  plan: { v: 2, ts: iso(T0 + 74 * MIN), event: "plan", taskId: "parser", action: "trigger" },
  spawn: { v: 2, ts: iso(T0 + 75 * MIN), event: "spawn", taskId: "ovs-1", kind: "overseer", workerTier: "T2", workerEffort: "high", sessionId: "o9", parentSessionId: "m4" },
  // PE-2 (task-router 0.4.0): the events it added, as its builders write them (core/outcome.ts)
  profile: { v: 2, ts: iso(T0 + 76 * MIN), event: "profile", taskId: "s-main", from: "cloud-first", to: "local-first", by: "command", arms: [] },
  node: { v: 2, ts: iso(T0 + 77 * MIN), event: "node", taskId: "auth.login", parent: "auth", depth: 1, kind: "leaf", fanout: 0, outcome: "started", tier: "small",
    class: "standard", profile: "local-first", sessionId: "s-main" },
  split: { v: 2, ts: iso(T0 + 78 * MIN), event: "split", taskId: "auth", node: "auth", reason: "choice", children: 3, depth: 0, planLines: 42, sessionId: "s-main" },
  crossing: { v: 2, ts: iso(T0 + 79 * MIN), event: "crossing", taskId: "auth.login", node: "auth.login", stage: 80, lines: 130, budget: 150, estimate: 100,
    tier: "standard", class: "standard", depth: 1, kind: "code", turn: 4, call: 17, sinceStartMs: 60_000, sessionId: "s-main" },
  // PE-3 (task-router 0.5.0): the events it added (test/pe3-lines.ts)
  ...pe3Base(iso(T0 + 81 * MIN)),
};
const without = (l: Record<string, unknown>, ...keys: string[]) => Object.fromEntries(Object.entries(l).filter(([k]) => !keys.includes(k)));

test("PE-1 the contract's lists are core/router-lists.json's, the router's exports", () => {
  assert.ok((LISTS.EVENTS_V2 as string[]).includes("session"), "the router's v2 lists carry the session event");
  assert.ok(EVENTS.includes("session") && EVENTS.includes("spawn"), "the contract reads v1 and v2 events");
  for (const k of ["EVENTS_V2", "ENUMS_V2", "FALLBACKS", "ROLES", "REASONS", "TRIGGERS", "TRIPS", "FACTORS"]) assert.ok(k in snapshot, `router-lists.json has ${k}`);
  assert.deepEqual([ROLES, REASONS, TRIGGERS, TRIPS], [snapshot.ROLES, snapshot.REASONS, snapshot.TRIGGERS, snapshot.TRIPS]);
  for (const [id, f] of Object.entries(snapshot.FACTORS as Record<string, { levels: string[] }>)) assert.ok(f.levels.length >= 2, `${id}: a factor has levels`);
});

test("PE-1 v2 lines: every v1 event at v 2 passes; a v2 spawn needs no arm", () => {
  const w = world();
  w.outcomes = w.outcomes.map((e: any) => (({ arm, ...r }) => ({ ...r, v: 2 }))(e));
  assert.ok(w.outcomes.some((e: any) => e.event === "spawn"), "the fixture has spawns");
  assert.deepEqual(check(w), []);
});

test("PE-1 session lines: E0's arm, outside E0, a resume's repeat and local mode pass; required fields and enums", () => {
  const w = world();
  w.outcomes.push(json(SESSION), json({ ...SESSION, ts: iso(T0 + 80 * MIN) }), json(PLAIN), json({ ...PLAIN, taskId: "s-x", mainModel: "" }),
    json({ ...SESSION, taskId: "s-on", localMembers: "on", arms: ["E0=as-used"] }), json({ ...PLAIN, taskId: "s-local", profile: "local-mode", startSet: true }));
  const ps = check(w);
  assert.deepEqual(ps, [], renderProblems(ps));
  for (const [bad, field] of [
    [{ profile: undefined }, "profile"], [{ profile: "cloud" }, "profile"], [{ mainModel: undefined }, "mainModel"], [{ mainModel: 1 }, "mainModel"],
    [{ startSet: undefined }, "startSet"], [{ startSet: "no" }, "startSet"], [{ routerVersion: undefined }, "routerVersion"], [{ routerVersion: "" }, "routerVersion"],
    [{ localMembers: "maybe" }, "localMembers"], [{ taskId: "" }, "taskId"],
  ] as const) assert.deepEqual(problemsOf({ ...SESSION, ...bad }), [`outcomes.${field}`], JSON.stringify(bad));
});

test("PE-1 arms: sorted \"<factor>=<level>\" of the router's FACTORS, on any line; anything else is a problem", () => {
  assert.deepEqual(problemsOf({ ...SESSION, arms: [] }), []);
  assert.deepEqual(problemsOf({ ...BASE.spawn, arms: ["E12=medium", "E13=16k", "E18=lean"] }), []);
  for (const arms of ["E0=cloud-only", ["E0"], ["E0=on"], ["E99=on"], ["E2=small", "E0=cloud-only"], ["E0=as-used", "E0=as-used"], [1],
    ["constructor=x"], ["__proto__=x"], ["toString=x"]])
    assert.deepEqual(problemsOf({ ...SESSION, arms }), ["outcomes.arms"], JSON.stringify(arms));
});

test("PE-1 merge v2 fields: base a sha, target and repo names, repoId 12 hex; all optional", () => {
  assert.deepEqual(problemsOf(MERGED), []);
  assert.deepEqual(problemsOf((({ base, target, repo, repoId, ...r }) => r)(MERGED)), []);
  for (const [bad, field] of [
    [{ base: "main" }, "base"], [{ target: "" }, "target"], [{ repo: "" }, "repo"], [{ repoId: "a1b2c3" }, "repoId"], [{ repoId: "A1B2C3D4E5F6" }, "repoId"],
    [{ repoId: "a1b2c3d4e5f6a" }, "repoId"],
  ] as const) assert.deepEqual(problemsOf({ ...MERGED, ...bad }), [`outcomes.${field}`], JSON.stringify(bad));
});

test("PE-1 every value of the router's lists passes; one outside them fails", () => {
  const enums: Record<string, readonly string[]> = {
    ...snapshot.ENUMS_V2, "review.fallback": snapshot.FALLBACKS, "review.role": snapshot.ROLES, "spawn.ticket": [...snapshot.ROLES, "fixer"],
    "merge.reason": snapshot.REASONS, "plan.trigger": snapshot.TRIGGERS, "hint.trip": snapshot.TRIPS,
  };
  // PE-2: an ARRAY_FIELDS_V2 key's field is a string[]: each value is checked as an item
  const arrays = new Set<string>(snapshot.ARRAY_FIELDS_V2 ?? []);
  for (const [key, values] of Object.entries(enums)) {
    const [event, field] = key.split(".") as [string, string];
    const as = (v: unknown) => (arrays.has(key) ? [v] : v);
    assert.ok(BASE[event], `no fixture line for the event ${event} (${key})`);
    for (const value of values) assert.deepEqual(problemsOf({ ...BASE[event], [field]: as(value) }), [], `${key} = ${value}`);
    assert.deepEqual(problemsOf({ ...BASE[event], [field]: as("x-unknown") }), [`outcomes.${field}`], `${key} = x-unknown`);
  }
  for (const e of snapshot.EVENTS_V2 as string[]) assert.ok(BASE[e], `no fixture line for the v2 event ${e}`);
  for (const [id, f] of Object.entries(snapshot.FACTORS as Record<string, { levels: string[] }>))
    for (const level of f.levels) assert.deepEqual(problemsOf({ ...SESSION, arms: [`${id}=${level}`] }), [], `${id}=${level}`);
});

test("PE-1 an event outside v1's and the router's EVENTS_V2 fails", () => {
  assert.deepEqual(problemsOf({ ...SESSION, event: "x-unknown" }), ["outcomes.event"]);
});

// PE-2 (task-router plan §15.2, router 0.4.0): the events `profile`, `node`, `split`, `crossing`; the local-first gate's review and
// merge fields; `sessionId` (the main session's) on the gate's and the work tree's lines; `ARRAY_FIELDS_V2`, whose keys' values apply
// per item of a string[] field; new roles and fallbacks. The values come from core/router-lists.json (the render of router 0.4.0).
const PE2 = {
  events: ["profile", "node", "split", "crossing"], arrays: ["review.classBy", "merge.classBy"],
  roles: ["spot", "fit", "corrective", "integration"], fallbacks: ["local-unavailable", "transient"],
};
const lacking = (have: readonly unknown[], want: readonly string[]) => want.filter((v) => !have.includes(v));

test("PE-2 the lists of task-router 0.4.0: its events, ARRAY_FIELDS_V2 (ENUMS_V2 keys), roles, fallbacks, the local-first profile", () => {
  assert.ok(Array.isArray(snapshot.ARRAY_FIELDS_V2), "router-lists.json has ARRAY_FIELDS_V2");
  assert.deepEqual(LISTS.ARRAY_FIELDS_V2, snapshot.ARRAY_FIELDS_V2);
  for (const k of snapshot.ARRAY_FIELDS_V2) assert.ok(Object.hasOwn(snapshot.ENUMS_V2, k), `${k}: an ARRAY_FIELDS_V2 key is an ENUMS_V2 key`);
  assert.deepEqual([lacking(snapshot.EVENTS_V2, PE2.events), lacking(snapshot.ARRAY_FIELDS_V2, PE2.arrays), lacking(ROLES, PE2.roles),
    lacking(snapshot.FALLBACKS, PE2.fallbacks), lacking(snapshot.ENUMS_V2["session.profile"], ["local-first"])], [[], [], [], [], []]);
});

test("PE-2 an ARRAY_FIELDS_V2 field: each item one of its ENUMS_V2 values; [] passes; a bare value, a non-array or an unknown item fails", () => {
  for (const key of snapshot.ARRAY_FIELDS_V2 as string[]) {
    const [event, field] = key.split(".") as [string, string], values = snapshot.ENUMS_V2[key] as string[];
    assert.ok(BASE[event], `no fixture line for the event ${event} (${key})`);
    assert.deepEqual(problemsOf({ ...BASE[event], [field]: [] }), [], `${key} = []`);
    assert.deepEqual(problemsOf({ ...BASE[event], [field]: values }), [], `${key} = every value`);
    for (const bad of [values[0], "x-unknown", [values[0], "x-unknown"], [1], {}, null])
      assert.deepEqual(problemsOf({ ...BASE[event], [field]: bad }), [`outcomes.${field}`], `${key} = ${JSON.stringify(bad)}`);
  }
});

const REQUIRED_PE2: Record<string, string[]> = {
  profile: ["from", "to", "by"], node: ["depth", "kind", "fanout", "outcome", "tier", "profile"], split: ["node", "reason", "children", "depth", "planLines"],
  crossing: ["node", "stage", "lines", "budget", "estimate", "tier", "class", "depth", "kind", "turn", "call", "sinceStartMs"],
};

test("PE-2 profile, node, split, crossing: the router's lines pass; a required field missing, a count not an integer ≥ 0, an empty id fail", () => {
  for (const e of PE2.events) assert.deepEqual(problemsOf(BASE[e]!), [], e);
  assert.deepEqual(problemsOf(without(BASE.node!, "parent", "class", "sessionId")), [], "the request node: no parent, no class");
  assert.deepEqual(problemsOf({ ...BASE.crossing!, stage: 100, kind: "plan", budget: 120, lines: 200 }), [], "a split above planLines");
  for (const [e, fields] of Object.entries(REQUIRED_PE2))
    for (const f of fields) assert.deepEqual(problemsOf(without(BASE[e]!, f)), [`outcomes.${f}`], `${e} without ${f}`);
  // the router's docs/outcome-log.md types depth, fanout, planLines, estimate, sinceStartMs as int ≥ 0; lines, budget, turn, call as numbers
  for (const [e, f] of [["node", "depth"], ["node", "fanout"], ["split", "children"], ["split", "depth"], ["split", "planLines"], ["crossing", "estimate"],
    ["crossing", "depth"], ["crossing", "sinceStartMs"], ["crossing", "lines"], ["crossing", "budget"], ["crossing", "turn"], ["crossing", "call"]] as const)
    for (const bad of [-1, "3", null, ...(["lines", "budget", "turn", "call"].includes(f) ? [] : [1.5])])
      assert.deepEqual(problemsOf({ ...BASE[e]!, [f]: bad }), [`outcomes.${f}`], `${e}.${f} = ${JSON.stringify(bad)}`);
  for (const [e, f] of [["node", "tier"], ["node", "profile"], ["node", "parent"], ["node", "class"], ["split", "node"], ["crossing", "node"], ["profile", "taskId"],
    ["node", "taskId"], ["split", "taskId"], ["crossing", "taskId"]] as const)
    assert.deepEqual(problemsOf({ ...BASE[e]!, [f]: "" }), [`outcomes.${f}`], `${e}.${f} = ""`);
});

const GATEBYPASS = { v: 2, ts: iso(T0 + 80 * MIN), event: "gatebypass", taskId: "main", from: "0123abc", to: "4567def", repo: "app" };

test("PE-2 sessionId (the main session's id, absent when unknown) on review, merge, plan, gatebypass, node, split, crossing: a non-empty string", () => {
  const lines = { review: BASE.review!, merge: MERGED, plan: BASE.plan!, gatebypass: GATEBYPASS, node: BASE.node!, split: BASE.split!, crossing: BASE.crossing! };
  for (const [e, l] of Object.entries(lines)) {
    assert.deepEqual(problemsOf({ ...l, sessionId: "s-main" }), [], e);
    assert.deepEqual(problemsOf(without(l, "sessionId")), [], `${e} without sessionId`);
    for (const bad of ["", 7]) assert.deepEqual(problemsOf({ ...l, sessionId: bad }), ["outcomes.sessionId"], `${e}.sessionId = ${JSON.stringify(bad)}`);
  }
});

const REVIEW_LF = { ...BASE.review!, role: "spot", attempt: 3, fallback: "transient", class: "elevated", classBy: ["risk", "ci"], tier: "standard", actualTier: "over",
  reviewer: "qwen", binding: false, overCap: true, rereview: true, of: "lm/parser", sample: "shadow", batch: ["rv-1", "rv-2"], sessionId: "s-main" };
const MERGE_LF = { ...MERGED, class: "standard", classBy: [], tier: "small", actualTier: "standard", node: "auth.login", sessionId: "s-main" };

test("PE-2 the local-first gate's review and merge fields pass; booleans, strings and string[] are typed", () => {
  assert.deepEqual(problemsOf(REVIEW_LF), []);
  assert.deepEqual(problemsOf(MERGE_LF), []);
  assert.deepEqual(problemsOf(without(MERGE_LF, "reviewId")), [], "an inert merge, a failed advisory review: no reviewId");
  for (const [bad, field] of [[{ overCap: "yes" }, "overCap"], [{ binding: 1 }, "binding"], [{ rereview: "true" }, "rereview"], [{ of: "" }, "of"], [{ of: 3 }, "of"],
    [{ batch: "rv-1" }, "batch"], [{ batch: [1] }, "batch"], [{ batch: [""] }, "batch"], [{ attempt: 0 }, "attempt"]] as const)
    assert.deepEqual(problemsOf({ ...REVIEW_LF, ...bad }), [`outcomes.${field}`], JSON.stringify(bad));
  for (const [bad, field] of [[{ node: "" }, "node"], [{ node: 3 }, "node"]] as const)
    assert.deepEqual(problemsOf({ ...MERGE_LF, ...bad }), [`outcomes.${field}`], JSON.stringify(bad));
});

// PE-3 (task-router plan §15.2, router 0.5.0): the events `refuse` (E0 v2), `lqueue`, `contact`, `ladder`, `quota`, `mqueue`
// (local-first); merge reasons, trips and contact kinds it added; the factor E0b (one draw per triggered task chain).
const PE3 = { events: [...PE3_EVENTS], reasons: ["conflict", "aborted-queue"],
  trips: ["context-fold", "uncached", "budget-unsupported", "same-test", "diff-apply", "verify", "turns"], kinds: ["worker", "fit", "integration"] };

test("PE-3 the lists of task-router 0.5.0: six events, merge reasons, trips, contact kinds, E0b (unit chain, from 0.5.0)", () => {
  assert.deepEqual([lacking(snapshot.EVENTS_V2, PE3.events), lacking(REASONS, PE3.reasons), lacking(TRIPS, PE3.trips),
    lacking(snapshot.ENUMS_V2["contact.kind"] ?? [], PE3.kinds)], [[], [], [], []]);
  assert.deepEqual({ unit: snapshot.FACTORS.E0b?.unit, from: snapshot.FACTORS.E0b?.from }, { unit: "chain", from: "0.5.0" });
});

/** The router's docs/outcome-log.md, *Examples: 0.5.0*: an E0 v2 session with a triggered spawn, an untriggered one and a refuse line;
 *  an E0 v1 session resumed under 0.5.0 (its share on the session line, the E0 v2 fields on its spawns). */
const E0V2_EXAMPLES = [
  { v: 2, ts: "2026-12-03T09:00:00.000Z", event: "session", taskId: "s-main", profile: "cloud-first", mainModel: "anthropic/claude-opus-5-5", startSet: false,
    routerVersion: "0.5.0", cloudOnlyShare: 0.5 },
  { v: 2, ts: "2026-12-03T09:01:00.000Z", event: "spawn", taskId: "t1", cardHash: "988975daea7ef376", kind: "implement", workerTier: "haiku", workerEffort: "medium",
    workerMember: "haiku", workerModel: "anthropic/claude-haiku-5-5", planned: "qwen-local", localUp: true, triggered: true, estTokens: 4200, sessionId: "s-t1",
    parentSessionId: "s-main", arms: ["E0b=cloud-only"] },
  { v: 2, ts: "2026-12-03T09:05:00.000Z", event: "spawn", taskId: "t2", cardHash: "74e46dd9f1e7dcc2", kind: "lookup", workerTier: "T1", workerEffort: "high",
    workerMember: "sonnet", workerModel: "anthropic/claude-sonnet-5-5", planned: "sonnet", triggered: false, estTokens: 900, sessionId: "s-t2", parentSessionId: "s-main" },
  { v: 2, ts: "2026-12-03T09:20:00.000Z", event: "refuse", taskId: "t3", kind: "implement", importance: "normal", sessionId: "s-main", reason: "no-member-up",
    ability: "write", planned: "qwen-local", localUp: true, triggered: true, estTokens: 4200, arms: ["E0b=cloud-only"] },
  { v: 2, ts: "2026-12-02T09:00:00.000Z", event: "session", taskId: "s-main", profile: "cloud-first", mainModel: "anthropic/claude-opus-5-5", startSet: false,
    localMembers: "off", cloudOnlyShare: 0.1, routerVersion: "0.5.0", arms: ["E0=cloud-only"] },
];

test("PE-3 e0v2 fields: spawn planned, localUp, triggered, estTokens; session cloudOnlyShare (0 < s ≤ 1); optional, typed", () => {
  const w = world();
  w.outcomes.push(...json(E0V2_EXAMPLES));
  const ps = check(w);
  assert.deepEqual(ps, [], renderProblems(ps));
  assert.deepEqual(problemsOf(BASE.spawn!), [], "a spawn without them");
  assert.deepEqual(problemsOf({ ...BASE.spawn!, triggered: false }), [], "a cloud-only session's spawn whose as-used plan failed: { triggered: false }");
  for (const [bad, field] of [[{ estTokens: -1 }, "estTokens"], [{ estTokens: 1.5 }, "estTokens"], [{ triggered: "yes" }, "triggered"], [{ localUp: 1 }, "localUp"],
    [{ planned: "" }, "planned"], [{ planned: 3 }, "planned"]] as const)
    assert.deepEqual(problemsOf({ ...BASE.spawn!, ...bad }), [`outcomes.${field}`], JSON.stringify(bad));
  for (const s of [2, 0, -0.1, "0.5"]) assert.deepEqual(problemsOf({ ...SESSION, cloudOnlyShare: s }), ["outcomes.cloudOnlyShare"], `cloudOnlyShare ${s}`);
  assert.deepEqual(problemsOf({ ...SESSION, cloudOnlyShare: 1 }), [], "cloudOnlyShare 1");
});

const REQUIRED_REFUSE = ["kind", "importance", "ability", "sessionId", "reason", "triggered", "arms"];

test("PE-3 refuse: an E0b unit without a child; required fields; sessionId may be \"\" (the router's default when the main's id is unknown)", () => {
  assert.deepEqual(problemsOf(BASE.refuse!), []);
  assert.deepEqual(problemsOf(without(BASE.refuse!, "planned", "localUp", "estTokens")), [], "no planned: the plan found no member");
  assert.deepEqual(problemsOf({ ...BASE.refuse!, attemptOf: "t2" }), [], "a re-spawn of a chain");
  for (const f of REQUIRED_REFUSE) assert.deepEqual(problemsOf(without(BASE.refuse!, f)), [`outcomes.${f}`], `refuse without ${f}`);
  // D18: core/shell.ts:177 writes sessionId: mainSid ?? "" (router follow-up: its doc row says so since 7008799)
  assert.deepEqual(problemsOf({ ...BASE.refuse!, sessionId: "" }), [], "sessionId \"\"");
  for (const [bad, field] of [[{ sessionId: 3 }, "sessionId"], [{ parentSessionId: "s-x" }, "parentSessionId"], [{ workerTier: "T2" }, "workerTier"],
    [{ reason: "x" }, "reason"], [{ triggered: "yes" }, "triggered"], [{ estTokens: -1 }, "estTokens"], [{ kind: "" }, "kind"], [{ importance: "" }, "importance"],
    [{ ability: "" }, "ability"], [{ attemptOf: "" }, "attemptOf"], [{ arms: ["E0b=x"] }, "arms"]] as const)
    assert.deepEqual(problemsOf({ ...BASE.refuse!, ...bad }), [`outcomes.${field}`], JSON.stringify(bad));
});

const REQUIRED_PE3: Record<string, string[]> = {
  lqueue: ["waiter", "waitedMs", "outcome"], mqueue: ["target", "branch", "waitMs", "outcome"],
};
const requiredHold = (e: string) => { for (const f of REQUIRED_PE3[e]!) assert.deepEqual(problemsOf(without(BASE[e]!, f)), [`outcomes.${f}`], `${e} without ${f}`); };

test("PE-3 lqueue, mqueue: required fields, whole ms ≥ 0, sessionId the main's; mqueue.branch may be \"\" (a lock released after a restart)", () => {
  for (const e of ["lqueue", "mqueue"]) {
    assert.deepEqual(problemsOf(BASE[e]!), [], e);
    assert.deepEqual(problemsOf(without(BASE[e]!, "sessionId")), [], `${e} without sessionId`);
    requiredHold(e);
    for (const bad of ["", 7]) assert.deepEqual(problemsOf({ ...BASE[e]!, sessionId: bad }), ["outcomes.sessionId"], `${e}.sessionId = ${JSON.stringify(bad)}`);
  }
  assert.deepEqual(problemsOf(without(BASE.lqueue!, "holder")), [], "an lqueue line without a holder");
  assert.deepEqual(problemsOf(without(BASE.mqueue!, "rereview")), [], "an mqueue line without rereview");
  for (const o of snapshot.ENUMS_V2["mqueue.outcome"] as string[]) assert.deepEqual(problemsOf({ ...BASE.mqueue!, outcome: o }), [], `mqueue.outcome ${o}`);
  // D18: core/shell.ts:407 writes branch: tree.tree().nodes[x.node]?.branch ?? "" (router follow-up: its doc row says so since 7008799)
  assert.deepEqual(problemsOf({ ...BASE.mqueue!, branch: "" }), [], "mqueue.branch \"\"");
  for (const [e, bad, field] of [["lqueue", { waitedMs: 1.5 }, "waitedMs"], ["lqueue", { waitedMs: -1 }, "waitedMs"], ["mqueue", { waitMs: -1 }, "waitMs"],
    ["mqueue", { waitMs: "0" }, "waitMs"], ["mqueue", { rereview: "no" }, "rereview"], ["mqueue", { branch: 3 }, "branch"], ["mqueue", { target: "" }, "target"]] as const)
    assert.deepEqual(problemsOf({ ...BASE[e]!, ...bad }), [`outcomes.${field}`], `${e} ${JSON.stringify(bad)}`);
});

REQUIRED_PE3.contact = ["node", "kind", "shape", "member", "model", "class", "tier", "round", "durationMs", "outcome"];
REQUIRED_PE3.ladder = ["node", "step", "reason", "outcome"];

test("PE-3 contact, ladder: required fields, round ≥ 1, sessionId the main's; contact.model and .member may be \"\" (the router's defaults)", () => {
  for (const e of ["contact", "ladder"]) {
    assert.deepEqual(problemsOf(BASE[e]!), [], e);
    assert.deepEqual(problemsOf(without(BASE[e]!, "sessionId")), [], `${e} without sessionId`);
    requiredHold(e);
    for (const bad of ["", 7]) assert.deepEqual(problemsOf({ ...BASE[e]!, sessionId: bad }), ["outcomes.sessionId"], `${e}.sessionId = ${JSON.stringify(bad)}`);
  }
  assert.deepEqual(problemsOf({ ...without(BASE.contact!, "reviewId"), kind: "worker", shape: "open", outcome: "done", durationMs: 0 }), [], "a worker contact");
  assert.deepEqual(problemsOf(without(BASE.ladder!, "trip")), [], "a ladder line without a trip");
  assert.deepEqual(problemsOf({ ...BASE.ladder!, reason: "check", step: "stop", outcome: "done", trip: undefined }), [], "a stop after a red check");
  // D18: model "" for a member without a routed model (core/local/ladderdrive.ts:163, planreview.ts:104, :130, corrective.ts:93); member ""
  // for a forced t2 package card's worker contact (core/shell.ts:532 takes the child's member, "" for a forced non-member: core/policy.ts:390)
  assert.deepEqual(problemsOf({ ...BASE.contact!, kind: "handoff", shape: "open", model: "", reviewId: undefined, outcome: "done" }), [], "contact.model \"\"");
  assert.deepEqual(problemsOf({ ...BASE.contact!, kind: "worker", shape: "open", member: "", reviewId: undefined, outcome: "done" }), [], "contact.member \"\"");
  for (const [e, bad, field] of [["contact", { round: 0 }, "round"], ["contact", { round: 1.5 }, "round"], ["contact", { durationMs: -1 }, "durationMs"],
    ["contact", { reviewId: 3 }, "reviewId"], ["contact", { reviewId: "" }, "reviewId"], ["contact", { model: 3 }, "model"], ["contact", { member: 3 }, "member"],
    ["contact", { node: "" }, "node"], ["contact", { kind: "x" }, "kind"], ["ladder", { node: "" }, "node"], ["ladder", { trip: "churn" }, "trip"],
    ["ladder", { step: "x" }, "step"]] as const)
    assert.deepEqual(problemsOf({ ...BASE[e]!, ...bad }), [`outcomes.${field}`], `${e} ${JSON.stringify(bad)}`);
});

REQUIRED_PE3.quota = ["provider", "source", "kind"];

test("PE-3 quota (the router's, not the meter's quota-wait line): a threshold needs its reading, a fallback its decision; an end needs no waitedMs", () => {
  assert.deepEqual(problemsOf(BASE.quota!), []);
  assert.deepEqual(problemsOf(without(BASE.quota!, "sessionId")), [], "quota without sessionId");
  requiredHold("quota");
  const qw = { ...without(BASE.quota!, "window", "utilization", "outcome"), taskId: "s-qw", source: "quota-wait" };
  for (const [l, why] of [
    [{ ...qw, kind: "start", window: "5h", resetAt: "2026-12-03T14:00:00.000Z" }, "a quota-wait start"],
    [{ ...qw, kind: "end", waitedMs: 5000 }, "a quota-wait end"],
    [{ ...qw, kind: "end" }, "a quota-wait end without waitedMs (core/quota.ts:121 adds it only when quota-wait gave a number)"],
    [{ ...qw, kind: "skip" }, "a skip without a window"],
    [{ ...without(BASE.quota!, "outcome"), kind: "threshold", resetAt: "2026-12-03T14:00:00.000Z" }, "a threshold reading"],
    [{ ...without(BASE.quota!, "window", "utilization"), outcome: "queue" }, "a queue fallback: no deciding reading"],
  ] as const) assert.deepEqual(problemsOf(l), [], why);
  for (const [bad, field] of [[{ kind: "threshold", utilization: undefined, outcome: undefined }, "utilization"], [{ outcome: undefined }, "outcome"],
    [{ resetAt: "x" }, "resetAt"], [{ utilization: -0.1 }, "utilization"], [{ waitedMs: -1 }, "waitedMs"], [{ waitedMs: 1.5 }, "waitedMs"], [{ provider: "" }, "provider"],
    [{ sessionId: "" }, "sessionId"], [{ window: "1d" }, "window"], [{ outcome: "go" }, "outcome"]] as const)
    assert.deepEqual(problemsOf({ ...BASE.quota!, ...bad }), [`outcomes.${field}`], JSON.stringify(bad));
});
