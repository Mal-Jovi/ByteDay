import { useId, useState } from "react";
import { format } from "./model";
import {
  periodLabel,
  rate,
  type Period,
  type TrendRange,
} from "./routineStats";

const months = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export function yearColor(current: number, year: number) {
  const age = current - year;
  if (!age) return "var(--chart-current)";
  if (age === 1) return "var(--chart-previous)";
  return `light-dark(hsl(${age * 137.5 + 115} 56% 37%), hsl(${age * 137.5 + 115} 65% 70%))`;
}

function reading(period?: Period) {
  if (!period?.possible) return "No data";
  return `${rate(period)!.toFixed(1)}% (${period.hits}/${period.possible})`;
}

function Bar({ period, color }: { period?: Period; color: string }) {
  const value = period && rate(period);
  return value == null ? (
    <span className="missing-bar">—</span>
  ) : (
    <span
      className="routine-bar"
      style={{ height: value + "%", backgroundColor: color }}
    />
  );
}

type Series = { year: number; periods: Period[] };

export function TrendPlot({
  series,
  range,
  currentYear,
}: {
  series: Series[];
  range: TrendRange;
  currentYear: number;
}) {
  const group = useId();
  const [selected, select] = useState<number | null>(null);
  const [hover, preview] = useState<number | null>(null);
  // The longest series supplies any extra leap-day column.
  const { periods } = series.reduce((a, b) =>
    a.periods.length >= b.periods.length ? a : b,
  );
  const active =
    selected !== null && periods[selected] ? selected : periods.length - 1;
  const index = hover !== null && periods[hover] ? hover : active;
  const columns = range === "Year" ? 12 : periods.length;

  const focus = periods[index];
  function dateLabel(year: number, point?: Period) {
    if (!point) return year;
    const matchingDates =
      point.first.slice(5) === focus.first.slice(5) &&
      point.last.slice(5) === focus.last.slice(5);
    return matchingDates && point.first.startsWith(String(year))
      ? year
      : periodLabel(point);
  }

  function axis(i: number) {
    const p = periods[i];
    if (range === "Year") return months[i];
    if (range === "Month") return i + 1;
    return format(p.first);
  }

  return (
    <>
      <div className="trend-reading" data-range={range} aria-hidden="true">
        <strong>{periodLabel(focus)}</strong>
        {series.map(({ year, periods }) => (
          <span key={year}>
            <i style={{ backgroundColor: yearColor(currentYear, year) }} />
            {dateLabel(year, periods[index])} · {reading(periods[index])}
          </span>
        ))}
      </div>
      <div
        className="routine-plot"
        role="radiogroup"
        aria-label={range + " chart"}
        data-range={range}
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
      >
        {[100, 75, 50, 25, 0].map((n) => (
          <div
            className="plot-rule"
            key={n}
            style={{ bottom: n + "%" }}
            aria-hidden="true"
          >
            <span>{n}%</span>
          </div>
        ))}
        {Array.from({ length: columns }, (_, i) => {
          if (!periods[i])
            return (
              <div key={i} className="plot-column" aria-hidden="true">
                <small>{axis(i)}</small>
              </div>
            );
          return (
            <label key={i} className="plot-column" data-active={i === index}>
              <input
                type="radio"
                name={group}
                checked={active === i}
                onChange={() => select(i)}
                onKeyDown={() => preview(null)}
                onMouseEnter={() => preview(i)}
                onMouseLeave={() => preview(null)}
                aria-label={series
                  .map(({ year, periods }) => {
                    const point = periods[i];
                    return (
                      (point ? periodLabel(point) : year) +
                      " · " +
                      reading(point)
                    );
                  })
                  .join(", ")}
              />
              {series.map(({ year, periods }) => (
                <Bar
                  key={year}
                  period={periods[i]}
                  color={yearColor(currentYear, year)}
                />
              ))}
              <small>{axis(i)}</small>
            </label>
          );
        })}
      </div>
    </>
  );
}
