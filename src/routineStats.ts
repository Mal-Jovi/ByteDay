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

  function aggregate(parts: Period[]): Period {
    return { ...total(parts), first: parts[0].first, last: parts.at(-1)!.last };
  }

  function months(y: number, first: number, last: number, through: number) {
    return Array.from({ length: last - first + 1 }, (_, i) =>
      calendarMonth(y, first + i, first + i === last ? through : 31),
    );
  }

  const years = Array.from(
    { length: year - Number(start.slice(0, 4)) + 1 },
    (_, i) => year - i,
  );
  const currentMonths = months(year, 0, month, day);
  const summary = aggregate(currentMonths);
  const trackedMonths = currentMonths.filter((m) => m.possible).length;
  const anniversary = date(
    0,
    new Date(year - 1, month, Math.min(day, monthLength(year - 1, month)), 12),
  );

  // Build the chart and comparison from the same dates. Hiding the current
  // year opens complete historical years. Paging back opens full periods.
  function trend(range: TrendRange, selected: number[], back: number) {
    const toDate = selected.includes(year);
    const endMonth = toDate ? month : 11;
    const cutoff = toDate ? day : 31;
    return selected.map((y) => {
      if (range === "Week") {
        const end = Math.min(cutoff, monthLength(y, endMonth)) - back * 7;
        const periods = Array.from({ length: 7 }, (_, i) =>
          period(new Date(y, endMonth, end - 6 + i, 12), 1),
        );
        return {
          year: y,
          periods,
          current: aggregate(periods),
          previous: period(new Date(y, endMonth, end - 13, 12), 7),
        };
      }

      // Calendar month offsets can be negative. Date rolls them into the
      // previous year, so January and the first quarter need no special case.
      const span = { Month: 1, Quarter: 3, Year: 12 }[range];
      const first = endMonth - (endMonth % span) - back * span;
      const last = back ? first + span - 1 : endMonth;
      const through = back ? 31 : cutoff;
      const prior = aggregate(months(y, first - span, last - span, through));
      const previous = range === "Year" && start >= prior.last ? null : prior;

      const periods: Period[] = [];
      if (range === "Year") {
        periods.push(
          ...(y === year ? currentMonths : months(y, first, last, through)),
        );
      } else {
        // Use calendar lengths rather than eligible counts to keep the bars
        // aligned when tracking starts mid-period or a day has a conflict.
        let days = Math.min(through, monthLength(y, last));
        for (let m = first; m < last; m++) days += monthLength(y, m);
        const step = range === "Quarter" ? 7 : 1;
        for (let i = 0; i < days; i += step)
          periods.push(
            period(new Date(y, first, i + 1, 12), Math.min(step, days - i)),
          );
      }
      return { year: y, periods, current: aggregate(periods), previous };
    });
  }

  return {
    routineId: routine.id,
    title: routine.fields.title,
    start,
    years,
    trend,
    summary,
    hasPriorYear: start < anniversary,
    monthlyAverage: trackedMonths ? summary.hits / trackedMonths : null,
  };
}

export type RoutineStats = ReturnType<typeof routineStats>;
export type TrendSeries = ReturnType<RoutineStats["trend"]>[number];
