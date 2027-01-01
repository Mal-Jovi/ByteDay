import { useId, useState } from "react";
import { format } from "./model";
import {
  periodLabel,
  rate,
  type Period,
  type TrendRange,
  type TrendSeries,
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

function yearColor(current: number, year: number) {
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

export type ChartSeries = TrendSeries & {
  id: string;
  title?: string;
  color: string;
  dash?: string;
};

export function seriesStyle(
  current: number,
  year: number,
  routine: number | null,
  lines: boolean,
) {
  // Thin strokes need more contrast than filled bars in light mode.
  const ink = (color: string) =>
    lines
      ? `light-dark(color-mix(in srgb, ${color} 76%, black), ${color})`
      : color;
  if (routine === null) return { color: ink(yearColor(current, year)) };
  // Color identifies the routine. Lighter shades and dashes indicate older years.
  const hue = (215 + (routine - 1) * 137.5) % 360;
  const base =
    routine === 0
      ? "var(--chart-current)"
      : `light-dark(hsl(calc(${hue} + var(--chart-offset, 0)) 68% 51%), hsl(calc(${hue} + var(--chart-offset, 0)) 82% 72%))`;
  const age = current - year;
  if (!age) return { color: ink(base) };
  return {
    color: ink(
      `color-mix(in srgb, ${base} ${lines ? 80 : 65 / age}%, var(--chart-previous))`,
    ),
    dash: ["7 5", "2 5", "8 4 2 4"][(age - 1) % 3],
  };
}

// Scale the coordinates with the plot while keeping strokes and dots in pixels.
// Start a fresh segment after any gap in tracking.
function linePath(periods: Period[], columns: number) {
  let command = "M";
  let path = "";
  periods.forEach((period, i) => {
    const value = rate(period);
    if (value === null) {
      command = "M";
      return;
    }
    path += command + ((i + 0.5) * 100) / columns + " " + (100 - value);
    command = "L";
  });
  return path;
}

export function TrendPlot({
  series,
  range,
  lines,
  touch = false,
}: {
  touch?: boolean;
  series: ChartSeries[];
  range: TrendRange;
  lines: boolean;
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
      <div
        className="trend-reading"
        data-multi={!!series[0].title}
        data-range={range}
        aria-hidden={!touch}
        aria-live={touch ? "polite" : undefined}
      >
        <strong>{periodLabel(focus)}</strong>
        {series.map(({ id, year, title, periods, color, dash }) => (
          <span key={id}>
            {lines ? (
              <svg width="22" height="8" className="trend-sample">
                <path d="M2 4H20" stroke={color} strokeDasharray={dash} />
              </svg>
            ) : (
              <i style={{ backgroundColor: color }} />
            )}
            {title && <b title={title}>{title}</b>}
            {dateLabel(year, periods[index])} · {reading(periods[index])}
          </span>
        ))}
      </div>
      {touch && (
        <label>
          Chart point
          <select
            value={active}
            onChange={(e) => {
              preview(null);
              select(Number(e.target.value));
            }}
          >
            {periods.map((p, i) => (
              <option key={p.first} value={i}>
                {periodLabel(p)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className={touch ? "plot-scroll" : "plot-container"}>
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
          {lines && (
            <svg
              className="trend-lines"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {series.map(({ id, periods, color, dash }) => (
                <path
                  key={id}
                  d={linePath(periods, columns)}
                  vectorEffect="non-scaling-stroke"
                  stroke={color}
                  strokeDasharray={dash}
                />
              ))}
            </svg>
          )}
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
                    .map(({ year, periods, title }) => {
                      const point = periods[i];
                      return (
                        (title ? title + " · " : "") +
                        (point ? periodLabel(point) : year) +
                        " · " +
                        reading(point)
                      );
                    })
                    .join(", ")}
                />
                {series.map(({ id, periods, color }) => {
                  const point = periods[i];
                  if (!lines)
                    return <Bar key={id} period={point} color={color} />;
                  if (!point?.possible) return null;
                  return (
                    <i
                      key={id}
                      className="trend-dot"
                      style={{
                        bottom: rate(point) + "%",
                        backgroundColor: color,
                      }}
                    />
                  );
                })}
                <small>{axis(i)}</small>
              </label>
            );
          })}
        </div>
      </div>
    </>
  );
}
