import { routineStart, scoreDays, total, type Score } from "./history";
import { date, format, type Row } from "./model";

export const trendRanges = ["Week", "Month", "Quarter", "Year"] as const;
export type TrendRange = (typeof trendRanges)[number];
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

export function percentChange(current: Score, previous: Score) {
  const now = rate(current);
  const before = rate(previous);
  if (now === null || before === null) return null;
  if (before === 0) return now === 0 ? 0 : "from-zero";
  return Math.round(((now - before) / before) * 1000) / 10;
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

  function yearToDate(y: number, lastMonth: number, through: number) {
    const months = Array.from({ length: lastMonth + 1 }, (_, m) =>
      calendarMonth(y, m, m === lastMonth ? through : 31),
    );
    const summary = {
      ...total(months),
      first: months[0].first,
      last: months[lastMonth].last,
    };
    return { months, summary };
  }

  // Each year has an eligible day for every date since the routine began,
  // even when no check-ins were completed during that year.
  const years = Array.from(
    { length: year - Number(start.slice(0, 4)) + 1 },
    (_, i) => year - i,
  );

  // Compare matching dates while this year is visible. Hiding it opens
  // the full historical years, including dates later in the calendar.
  function trend(range: TrendRange, selected: number[], back: number) {
    const toDate = selected.includes(year);
    const lastMonth = toDate ? month : 11;
    const through = toDate ? day : 31;
    return selected.map((y) => {
      const end = new Date(
        y,
        lastMonth,
        Math.min(through, monthLength(y, lastMonth)),
        12,
      );
      if (range === "Year") {
        return { year: y, periods: yearToDate(y, lastMonth, through).months };
      }
      if (range === "Month") {
        const m = lastMonth - back;
        const days = back === 0 ? end.getDate() : monthLength(y, m);
        return {
          year: y,
          periods: Array.from({ length: days }, (_, d) =>
            period(new Date(y, m, d + 1, 12), 1),
          ),
        };
      }
      if (range === "Quarter") {
        const firstMonth = lastMonth - (lastMonth % 3) - 3 * back;
        const last = back === 0 ? end : new Date(y, firstMonth + 3, 0, 12);
        let days = last.getDate();
        for (let m = firstMonth; m < last.getMonth(); m++)
          days += monthLength(y, m);
        const periods: Period[] = [];
        for (let i = 0; i < days; i += 7)
          periods.push(
            period(new Date(y, firstMonth, i + 1, 12), Math.min(7, days - i)),
          );
        return { year: y, periods };
      }
      end.setDate(end.getDate() - back * 7);
      const periods = Array.from({ length: 7 }, (_, i) =>
        period(new Date(y, end.getMonth(), end.getDate() + i - 6, 12), 1),
      );
      return { year: y, periods };
    });
  }

  // Use the same trailing seven-day windows as Progress, including today.
  const weeks = Array.from({ length: 12 }, (_, i) =>
    period(new Date(year, month, day - 83 + 7 * i, 12), 7),
  );
  const current = yearToDate(year, month, day);
  const anniversary = date(
    0,
    new Date(year - 1, month, Math.min(day, monthLength(year - 1, month)), 12),
  );
  const previous =
    start < anniversary ? yearToDate(year - 1, month, day) : null;
  const trackedMonths = current.months.filter((m) => m.possible).length;
  return {
    routineId: routine.id,
    start,
    years,
    trend,
    current,
    previous,
    weeks,
    previousMonth: calendarMonth(year, month - 1, day),
    monthlyAverage: trackedMonths ? current.summary.hits / trackedMonths : null,
  };
}

export type RoutineStats = ReturnType<typeof routineStats>;
