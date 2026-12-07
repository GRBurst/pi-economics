// sched REP-1, REP-3..6: the input manifest of a pi-analyse run (types, the UTC day rule, the file entries, the md section).
export const utcDayBefore = (now: Date): string =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1)).toISOString().slice(0, 10);
