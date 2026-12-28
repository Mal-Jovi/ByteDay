import { useState } from "react";
import { format } from "./model";
import {
  periodLabel,
  rate,
  type Period,
  type RoutineStats,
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

function reading(period: Period) {
  const value = rate(period);
  return value !== null
    ? `${value.toFixed(1)}% (${period.hits}/${period.possible})`
    : "No data";
}

function Bar({ period }: { period: Period }) {
  const value = rate(period);
  return value === null ? (
    <span className="missing-bar">—</span>
  ) : (
    <span className="routine-bar" style={{ height: value + "%" }} />
  );
}

export function RoutineTrend({ stats }: { stats: RoutineStats }) {
  const { current, previous, weeks } = stats;
  const [weekly, setWeekly] = useState(false);
  const [selected, select] = useState<number | null>(null);
  const [hover, preview] = useState<number | null>(null);
  const periods = weekly ? weeks : current.months;
  const comparison = weekly ? null : previous;
  const active =
    selected !== null && periods[selected] ? selected : periods.length - 1;
  const index = hover !== null && periods[hover] ? hover : active;
  const currentPeriod = periods[index];
  const priorPeriod = comparison?.months[index];

  return (
    <section aria-labelledby="consistency-title" className="routine-trend">
      <div className="line">
        <h2 id="consistency-title">Consistency</h2>
        <div
          className="appearances"
          role="radiogroup"
          aria-label="Trend period"
        >
          {["12 weeks", "This year"].map((label, i) => (
            <label key={label}>
              <input
                type="radio"
                name="trend-period"
                checked={weekly === (i === 0)}
                onChange={() => {
                  setWeekly(i === 0);
                  select(null);
                  preview(null);
                }}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </div>
      <div className="trend-reading" aria-hidden="true">
        <strong>{periodLabel(currentPeriod)}</strong>
        <span>
          {priorPeriod && currentPeriod.last.slice(0, 4) + " · "}
          {reading(currentPeriod)}
        </span>
        {priorPeriod && (
          <span>
            {priorPeriod.last.slice(0, 4)} · {reading(priorPeriod)}
          </span>
        )}
      </div>
      <div
        className="routine-plot"
        role="radiogroup"
        aria-label={weekly ? "Weeks ending" : "Months this year"}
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
        {Array.from({ length: 12 }, (_, i) => {
          const period = periods[i];
          const last = comparison?.months[i];
          const label = weekly ? format(period.last) : months[i];
          if (!period)
            return (
              <div key={i} className="plot-column" aria-hidden="true">
                <small>{label}</small>
              </div>
            );
          return (
            <label key={i} className="plot-column" data-active={i === index}>
              <input
                type="radio"
                name="trend-point"
                checked={active === i}
                onChange={() => select(i)}
                onKeyDown={() => preview(null)}
                onMouseEnter={() => preview(i)}
                onMouseLeave={() => preview(null)}
                aria-label={
                  periodLabel(period) +
                  " · " +
                  reading(period) +
                  (last ? ", " + periodLabel(last) + " · " + reading(last) : "")
                }
              />
              <Bar period={period} />
              {last && <Bar period={last} />}
              <small>{label}</small>
            </label>
          );
        })}
      </div>
    </section>
  );
}
