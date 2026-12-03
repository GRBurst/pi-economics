// The local-first lines router 0.5.0 added (PE-3), counted: contacts, ladder steps, local- and merge-queue turns, the router's quota
// lines (not the meter's quota-wait lines), hints, and the review fields 0.5.0 writes. Values in the order of the router's lists
// (core/router-lists.json), others by name after them. Counts only: no rates, costs or waits (PA-3). Reading only. Pure.
import { LISTS, TRIPS } from "../contract.ts";
import { counted } from "./counts.ts";

type C = Record<string, number>;
export type LfEvents = {
  /** Main sessions (`sessionId`) with a contact, ladder, lqueue, mqueue or quota line. */ sessions: number;
  /** Counted contacts (review tickets, hand-offs, workers: CON-2); a node is one (sessionId, node). */
  contacts: { n: number; nodes: number; byKind: C; byShape: C; byOutcome: C };
  /** Ladder steps taken (CON-4); `byTrip` over the steps with a breaker trip. */
  ladder: { n: number; nodes: number; byStep: C; byReason: C; byTrip: C; byOutcome: C };
  /** Waits in the local (inference-stream) queue. */ lqueue: { n: number; byWaiter: C; byOutcome: C };
  /** Turns of the merge queue (one per queued request_merge); `rereview`: turns whose review read a rebased tree. */
  mqueue: { n: number; byOutcome: C; rereview: number };
  /** The router's quota lines (`source: headers` readings and fallbacks, `source: quota-wait` its view of a wait); `fallbacks` by outcome. */
  quota: { n: number; bySource: C; byKind: C; fallbacks: C };
  /** Hints (main and children), by trip and stage. */ hints: { n: number; byTrip: C; byStage: C };
  /** Review lines: re-review rounds, spot-checks by what they sample, batch reviews and the leaves they cover. */
  reviews: { rereview: number; spotBySample: C; batches: number; batchLeaves: number };
};

const id = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
const by = (ls: readonly any[], event: string, field: string) => counted(ls.map((l) => l[field]), LISTS.ENUMS_V2[`${event}.${field}`] ?? []);
const nodes = (ls: readonly any[]) => new Set(ls.filter((l) => id(l.node)).map((l) => `${l.sessionId ?? ""}\0${l.node}`)).size;

export function lfEventsOf(outcomes: readonly any[]): LfEvents {
  const of = (e: string) => outcomes.filter((l) => l !== null && typeof l === "object" && l.event === e);
  const contacts = of("contact"), ladder = of("ladder"), lqueue = of("lqueue"), mqueue = of("mqueue"), quota = of("quota"), hints = of("hint");
  const reviews = of("review"), spots = reviews.filter((l) => l.role === "spot"), batches = reviews.filter((l) => Array.isArray(l.batch));
  return {
    sessions: new Set([...contacts, ...ladder, ...lqueue, ...mqueue, ...quota].map((l) => id(l.sessionId)).filter(Boolean)).size,
    contacts: { n: contacts.length, nodes: nodes(contacts), byKind: by(contacts, "contact", "kind"), byShape: by(contacts, "contact", "shape"),
      byOutcome: by(contacts, "contact", "outcome") },
    ladder: { n: ladder.length, nodes: nodes(ladder), byStep: by(ladder, "ladder", "step"), byReason: by(ladder, "ladder", "reason"),
      byTrip: by(ladder, "ladder", "trip"), byOutcome: by(ladder, "ladder", "outcome") },
    lqueue: { n: lqueue.length, byWaiter: by(lqueue, "lqueue", "waiter"), byOutcome: by(lqueue, "lqueue", "outcome") },
    mqueue: { n: mqueue.length, byOutcome: by(mqueue, "mqueue", "outcome"), rereview: mqueue.filter((l) => l.rereview === true).length },
    quota: { n: quota.length, bySource: by(quota, "quota", "source"), byKind: by(quota, "quota", "kind"),
      fallbacks: by(quota.filter((l) => l.kind === "fallback"), "quota", "outcome") },
    hints: { n: hints.length, byTrip: counted(hints.map((l) => l.trip), TRIPS), byStage: counted(hints.map((l) => l.stage), ["hint", "steer", "parent"]) },
    reviews: { rereview: reviews.filter((l) => l.rereview === true).length, spotBySample: by(spots, "review", "sample"), batches: batches.length,
      batchLeaves: batches.reduce((s, l) => s + l.batch.length, 0) },
  };
}
