import { useEffect, useState, type ReactNode } from "react";
import { CaretLeft, CaretRight } from "./icons";
import {
  trendRanges,
  type RoutineStats,
  type TrendRange,
} from "./routineStats";
import { TrendComparison } from "./TrendComparison";
import { TrendPlot, yearColor } from "./TrendPlot";

// Keep the old plot for one transition only. Its radio group is inert and
// separate from the live chart so keyboard focus stays with the controls.
type Frame = { view: string; children: ReactNode };
function Crossfade({ view, children }: Frame) {
  const [current, setCurrent] = useState({ view, children });
  const [outgoing, setOutgoing] = useState<Frame | null>(null);
  if (current.view !== view || current.children !== children) {
    if (current.view !== view) {
      setOutgoing(
        matchMedia("(prefers-reduced-motion: reduce)").matches ? null : current,
      );
    }
    setCurrent({ view, children });
  }
  useEffect(() => {
    if (!outgoing) return;
    const timer = window.setTimeout(() => setOutgoing(null), 300);
    return () => window.clearTimeout(timer);
  }, [outgoing]);
  return (
    <div className="trend-stage">
      {outgoing && (
        <div key={outgoing.view} inert aria-hidden="true">
          {outgoing.children}
        </div>
      )}
      <div key={view}>{children}</div>
    </div>
  );
}

export function RoutineTrend({ stats }: { stats: RoutineStats }) {
  const { years, routineId, hasPriorYear } = stats;
  const [range, setRange] = useState<TrendRange>("Year");
  const key = routineId + ":" + years[0] + ":" + stats.start;
  const [filters, setFilters] = useState<{
    key: string;
    visible: number[];
    back: number;
  }>();
  const { visible, back } =
    filters?.key === key
      ? filters
      : {
          visible: years.slice(0, hasPriorYear ? 2 : 1),
          back: 0,
        };
  const series = stats.trend(range, visible, back);
  const setBack = (back: number) => setFilters({ key, visible, back });
  const first = series[0].periods[0].first;
  const canGoBack = first > visible[0] + "-01-01" && first > stats.start;

  function toggle(year: number) {
    if (visible.length === 1 && visible.includes(year)) return;
    const next = years.filter((y) =>
      y === year ? !visible.includes(y) : visible.includes(y),
    );
    setFilters({ key, visible: next, back: year === years[0] ? 0 : back });
  }

  return (
    <>
      <section aria-labelledby="consistency-title" className="routine-trend">
        <div className="line">
          <h2 id="consistency-title">Consistency</h2>
          <div className="trend-years" role="group" aria-label="Years on chart">
            {years.map((year) => (
              <button
                key={year}
                aria-pressed={visible.includes(year)}
                aria-disabled={visible.length === 1 && visible.includes(year)}
                onClick={() => toggle(year)}
              >
                <i
                  style={{
                    backgroundColor: visible.includes(year)
                      ? yearColor(years[0], year)
                      : undefined,
                  }}
                />
                {year}
              </button>
            ))}
          </div>
          <div
            className="appearances"
            role="radiogroup"
            aria-label="Trend period"
          >
            {trendRanges.map((label) => (
              <label key={label}>
                <input
                  type="radio"
                  name="trend-period"
                  checked={range === label}
                  onChange={() => {
                    setRange(label);
                    setBack(0);
                  }}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="trend-body">
          {range !== "Year" && (
            <div className="trend-page">
              <button
                aria-label={"Previous " + range.toLowerCase()}
                disabled={!canGoBack}
                onClick={() => setBack(back + 1)}
              >
                <CaretLeft />
              </button>
              <button
                aria-label={"Next " + range.toLowerCase()}
                disabled={!back}
                onClick={() => setBack(back - 1)}
              >
                <CaretRight />
              </button>
            </div>
          )}
          <Crossfade view={[routineId, range, back, ...visible].join(":")}>
            <TrendPlot series={series} range={range} currentYear={years[0]} />
          </Crossfade>
        </div>
      </section>
      <TrendComparison range={range} series={series} />
    </>
  );
}
