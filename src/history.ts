import { date, done, type Row } from "./model";

function validDay(day: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    date(0, new Date(day + "T12:00:00")) === day
  );
}
export function routineStart(row: Row) {
  return validDay(row.fields.start)
    ? row.fields.start
    : date(0, new Date(row.created));
}
export function eligible(row: Row, day: string, today: string) {
  return !row.deleted && day >= routineStart(row) && day <= today;
}

export type Score = { hits: number; possible: number };
export const percent = ({ hits, possible }: Score) =>
  possible ? Math.round((100 * hits) / possible) + "%" : "—";
export function total(scores: Score[]) {
  return scores.reduce(
    (sum, s) => ({
      hits: sum.hits + s.hits,
      possible: sum.possible + s.possible,
    }),
    { hits: 0, possible: 0 },
  );
}
type Log = "before" | "review" | "yes" | "no";

export function scoreDays(
  routine: Row,
  start: string,
  dates: string[],
  checks: Map<string, Row>,
) {
  let hits = 0,
    possible = 0;
  const days = dates.map((day): Log => {
    if (routine.conflicts.length) return "review";
    if (day < start) return "before";
    const check = checks.get(routine.id + day);
    if (check?.conflicts.length) return "review";
    possible++;
    if (!check || !done(check)) return "no";
    hits++;
    return "yes";
  });
  return { days, hits, possible };
}

// Current records can describe when an item was last completed, but cannot
// establish the state of every goal at a point in the past.
export function history(
  rows: Row[],
  today: string,
  weeks: number,
  back: number,
) {
  const end = new Date(today + "T12:00:00");
  const periods = Array.from({ length: weeks }, (_, i) => {
    const offset = back + weeks - 1 - i;
    const days = Array.from({ length: 7 }, (_, d) =>
      date(d - 6 - 7 * offset, end),
    );
    return {
      offset,
      days,
      hits: 0,
      possible: 0,
      task: 0,
      step: 0,
      milestone: 0,
      reflections: 0,
      ratings: [] as number[],
    };
  });
  const byDate = new Map(
    periods.flatMap((p) => p.days.map((d) => [d, p] as const)),
  );
  const checks = new Map<string, Row>();
  const routines: Row[] = [];
  for (const r of rows) {
    if (r.deleted && !r.conflicts.length) continue;
    const { kind, fields } = r;
    if (kind === "check") {
      if (byDate.has(fields.date)) checks.set(fields.routine + fields.date, r);
    } else if (kind === "routine") routines.push(r);
    else if (!r.conflicts.length) {
      if (kind === "journal") {
        const p = byDate.get(fields.date);
        if (!p) continue;
        p.reflections++;
        if (/^[1-5]$/.test(fields.rating))
          p.ratings.push(Number(fields.rating));
      } else if (kind === "task" || kind === "step" || kind === "milestone") {
        const p = byDate.get(fields.completed);
        if (p && done(r)) p[kind]++;
      }
    }
  }
  const logs = routines.map((routine) => {
    const start = routineStart(routine);
    const results = periods.map((p) => {
      const result = scoreDays(routine, start, p.days, checks);
      p.hits += result.hits;
      p.possible += result.possible;
      return result;
    });
    return { routine, results, ...total(results) };
  });
  const ratings = periods.flatMap((p) => p.ratings);
  const sum = (key: "task" | "step" | "milestone" | "reflections") =>
    periods.reduce((n, p) => n + p[key], 0);
  return {
    periods,
    logs,
    score: total(periods),
    task: sum("task"),
    step: sum("step"),
    milestone: sum("milestone"),
    reflections: sum("reflections"),
    rating: ratings.length
      ? (ratings.reduce((a, b) => a + b) / ratings.length).toFixed(1)
      : null,
  };
}
