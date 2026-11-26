// PE-1 (task-router plan §15.2, router 0.3.0): the contract reads the router's outcome log v2 beside v ≤ 1: `v: 2` lines,
// spawns without `arm`, the `session` event, `arms` ("<factor>=<level>"), the merge fields a revert needs. Its lists are
// core/router-lists.json, the router's exports (`nix run .#render`): every value there passes, so a later router value
// is a fixture here, not a code change.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { check, EVENTS, LISTS, REASONS, renderProblems, ROLES, TRIGGERS, TRIPS } from "../core/contract.ts";
import { iso, MIN, T0, world } from "./world.ts";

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
};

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
  for (const [key, values] of Object.entries(enums)) {
    const [event, field] = key.split(".") as [string, string];
    assert.ok(BASE[event], `no fixture line for the event ${event} (${key})`);
    for (const value of values) assert.deepEqual(problemsOf({ ...BASE[event], [field]: value }), [], `${key} = ${value}`);
    assert.deepEqual(problemsOf({ ...BASE[event], [field]: "x-unknown" }), [`outcomes.${field}`], `${key} = x-unknown`);
  }
  for (const e of snapshot.EVENTS_V2 as string[]) assert.ok(BASE[e], `no fixture line for the v2 event ${e}`);
  for (const [id, f] of Object.entries(snapshot.FACTORS as Record<string, { levels: string[] }>))
    for (const level of f.levels) assert.deepEqual(problemsOf({ ...SESSION, arms: [`${id}=${level}`] }), [], `${id}=${level}`);
});

test("PE-1 an event outside v1's and the router's EVENTS_V2 fails", () => {
  assert.deepEqual(problemsOf({ ...SESSION, event: "x-unknown" }), ["outcomes.event"]);
});
