// The local-first lines router 0.5.0 added (PE-3), counted: contacts and ladder steps. Values in the order of the router's lists
// (core/router-lists.json), others by name after them. Counts only: no rates, costs or waits (PA-3). Reading only. Pure.
import { LISTS } from "../contract.ts";
import { counted } from "./counts.ts";

type C = Record<string, number>;
export type LfEvents = {
  /** Main sessions (`sessionId`) with a contact or ladder line. */ sessions: number;
  /** Counted contacts (review tickets, hand-offs, workers: CON-2); a node is one (sessionId, node). */
  contacts: { n: number; nodes: number; byKind: C; byShape: C; byOutcome: C };
  /** Ladder steps taken (CON-4); `byTrip` over the steps with a breaker trip. */
  ladder: { n: number; nodes: number; byStep: C; byReason: C; byTrip: C; byOutcome: C };
};

const id = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
const by = (ls: readonly any[], event: string, field: string) => counted(ls.map((l) => l[field]), LISTS.ENUMS_V2[`${event}.${field}`] ?? []);
const nodes = (ls: readonly any[]) => new Set(ls.filter((l) => id(l.node)).map((l) => `${l.sessionId ?? ""}\0${l.node}`)).size;

export function lfEventsOf(outcomes: readonly any[]): LfEvents {
  const of = (e: string) => outcomes.filter((l) => l !== null && typeof l === "object" && l.event === e);
  const contacts = of("contact"), ladder = of("ladder");
  return {
    sessions: new Set([...contacts, ...ladder].map((l) => id(l.sessionId)).filter(Boolean)).size,
    contacts: { n: contacts.length, nodes: nodes(contacts), byKind: by(contacts, "contact", "kind"), byShape: by(contacts, "contact", "shape"),
      byOutcome: by(contacts, "contact", "outcome") },
    ladder: { n: ladder.length, nodes: nodes(ladder), byStep: by(ladder, "ladder", "step"), byReason: by(ladder, "ladder", "reason"),
      byTrip: by(ladder, "ladder", "trip"), byOutcome: by(ladder, "ladder", "outcome") },
  };
}
