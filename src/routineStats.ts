import { routineStart, scoreDays, total, type Score } from "./history";
import { date, format, type Row } from "./model";

export type Period = Score & { first: string; last: string };

export function periodLabel({ first, last }: Period) {
  const from =
    format(first) +
    (first.slice(0, 4) !== last.slice(0, 4) ? ", " + first.slice(0, 4) : "");
  return (
    (first === last ? from : from + " – " + format(last)) +
    ", " +
    last.slice(0, 4)
  );
}

export function rate(score: Score) {
  return score.possible ? (100 * score.hits) / score.possible : null;
}

export function pointChange(current: Score, previous: Score) {
  const a = rate(current);
  const b = rate(previous);
  if (a === null || b === null) return null;
  return Math.round((a - b) * 10) / 10;
}

export function routineStats(rows: Row[], routine: Row, today: string) {
  const start = routineStart(routine);
  const checks = new Map<string, Row>();
  for (const r of rows) {
    if (
      r.kind === "check" &&
      r.fields.routine === routine.id &&
      (!r.deleted || r.conflicts.length)
    )
      checks.set(routine.id + r.fields.date, r);
  }

  const now = new Date(today + "T12:00:00");
  const year = now.getFullYear();
  const month = now.getMonth();
  const day = now.getDate();

  function period(first: Date, length: number): Period {
    const days = Array.from({ length }, (_, i) => date(i, first));
    const { hits, possible } = scoreDays(routine, start, days, checks);
    return { first: days[0], last: days[length - 1], hits, possible };
  }

  // Clamp month-to-date and Feb 29 comparisons to the last real day.
  function monthLength(y: number, m: number) {
    return new Date(y, m + 1, 0, 12).getDate();
  }

  function calendarMonth(y: number, m: number, through = 31) {
    const length = monthLength(y, m);
    return period(new Date(y, m, 1, 12), Math.min(through, length));
  }

  function yearToDate(y: number) {
    const months = Array.from({ length: month + 1 }, (_, m) =>
      calendarMonth(y, m, m === month ? day : 31),
    );
    const summary = {
      ...total(months),
      first: months[0].first,
      last: months[month].last,
    };
    return { months, summary };
  }

  // Use the same trailing seven-day windows as Progress, including today.
  const weeks = Array.from({ length: 12 }, (_, i) =>
    period(new Date(year, month, day - 83 + 7 * i, 12), 7),
  );
  const current = yearToDate(year);
  const anniversary = date(
    0,
    new Date(year - 1, month, Math.min(day, monthLength(year - 1, month)), 12),
  );
  const previous = start < anniversary ? yearToDate(year - 1) : null;
  const trackedMonths = current.months.filter((m) => m.possible).length;
  return {
    current,
    previous,
    weeks,
    previousMonth: calendarMonth(year, month - 1, day),
    monthlyAverage: trackedMonths ? current.summary.hits / trackedMonths : null,
  };
}

export type RoutineStats = ReturnType<typeof routineStats>;
