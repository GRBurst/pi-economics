// The router's `session` lines (outcome log v2, task-router 0.3.0; PE-1): one per session_start of a main session, `taskId`
// its session id; a resume or a reload repeats it. A reader keeps the first line per session (by `ts`), and a session whose
// lines disagree on `localMembers` (E0's arm) is left out of E0 (the router's docs/outcome-log.md, "Session").

export type Sessions = { first: Map<string, any>; disagree: string[] };

export function sessionsOf(outcomes: any[]): Sessions {
  const lines = outcomes.filter((e) => e?.event === "session" && typeof e.taskId === "string" && e.taskId !== "" && typeof e.ts === "string");
  const first = new Map<string, any>(), members = new Map<string, Set<unknown>>();
  for (const e of [...lines].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))) {
    if (!first.has(e.taskId)) first.set(e.taskId, e);
    members.set(e.taskId, (members.get(e.taskId) ?? new Set()).add(e.localMembers));
  }
  return { first, disagree: [...members].filter(([, m]) => m.size > 1).map(([id]) => id).sort() };
}
