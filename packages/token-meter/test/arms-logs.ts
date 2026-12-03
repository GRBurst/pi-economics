// The populated router fixture from log lines (router-golden's M6 golden router-logs.txt; analyse-golden's PE-3 non-interference over it).
import { iso, MIN, T0, turn } from "./world.ts";

const lAt = (m: number) => iso(T0 + m * MIN);
const lSession = (id: string, m: number, profile: string, arms: string[] | undefined, extra: Record<string, unknown> = {}) =>
  ({ v: 2, ts: lAt(m), event: "session", taskId: id, profile, mainModel: "m", startSet: false, routerVersion: "0.3.0", ...(arms ? { arms } : {}), ...extra });
const lSpawn = (taskId: string, child: string, parent: string, m: number, extra: Record<string, unknown> = {}) =>
  ({ v: 2, ts: lAt(m), event: "spawn", taskId, cardHash: "h", kind: "implement", workerTier: "qwen", workerEffort: "high", base: "qwen", importance: "normal", reasons: [], sessionId: child, parentSessionId: parent, ...extra });
const lVerdict = (taskId: string, m: number, verdict = "accepted") => ({ v: 1, ts: lAt(m), event: "verdict", taskId, verdict, note: "" });
const lCheck = (taskId: string, m: number, exit: number) => ({ v: 2, ts: lAt(m), event: "check", taskId, exit });
const lTurn = (id: string, m: number, usd: number, parent?: string) => turn(id, T0 + m * MIN, { costUsd: usd, ...(parent ? { parentSessionId: parent } : {}) });

/** E0 cloud-only (co1: one routed task, checked) and as-used (au1: a routed task, a forced spawn, a merge overseer's ticket spawn); a local-first
 *  session listing E2 whose tasks list E13 on their spawn lines; a legacy local-mode session. */
export function armsLogs() {
  const outcomes = [
    lSession("co1", 0, "cloud-first", ["E0=cloud-only"], { localMembers: "off" }), lSpawn("t1", "k1", "co1", 1), lCheck("t1", 2, 0), lVerdict("t1", 3),
    lSession("au1", 10, "cloud-first", ["E0=as-used"], { localMembers: "on" }), lSpawn("t2", "k2", "au1", 11), lVerdict("t2", 12, "rejected"),
    lSpawn("tf", "kf", "au1", 13, { forced: true }), lSpawn("ov", "ko", "au1", 14, { kind: "overseer", ticket: "merge", workerMember: "opus" }),
    lSession("lf", 20, "local-first", ["E2=small"]), lSpawn("t3", "k3", "lf", 21, { arms: ["E13=16k"] }), lVerdict("t3", 22),
    lSpawn("t4", "k4", "lf", 23, { arms: ["E13=32k"] }), lVerdict("t4", 24), lCheck("t4", 24, 1),
    lSession("old", 30, "local-mode", undefined),
  ];
  const meter = [lTurn("co1", 0, 4), lTurn("k1", 1, 1, "co1"), lTurn("au1", 10, 2), lTurn("k2", 11, 0.5, "au1"), lTurn("kf", 13, 7, "au1"), lTurn("ko", 14, 3, "au1"),
    lTurn("lf", 20, 1), lTurn("k3", 21, 0.25, "lf"), lTurn("k4", 23, 0.75, "lf"), lTurn("old", 30, 5)];
  return { meter, outcomes, assignments: [], guards: [] };
}
