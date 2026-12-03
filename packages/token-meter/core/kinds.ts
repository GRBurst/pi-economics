// Meter-line kinds that record no request (LOGS.md): levers lines record settings (design §5.3), quota-wait lines a
// wait (quota-wait spec R30), warming-decision lines a warming decision (CW R10). Every reader of requests skips them
// through this one list (CW D10), so a new kind cannot miss a reader. No imports: the bench imports this file
// (packages/bench/package.nix copies it).

/** Each kind is written from one bus channel of its own (token-meter's shell). */
export const NON_REQUEST_KINDS = ["levers", "quota-wait", "warming-decision"] as const;
export const isNonRequestKind = (k: unknown): boolean => (NON_REQUEST_KINDS as readonly unknown[]).includes(k);
