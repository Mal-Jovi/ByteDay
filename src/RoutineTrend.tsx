import { useEffect, useState, type ReactNode } from "react";
import { CaretLeft, CaretRight, ChartLine, ChartBar } from "./icons";
import {
  trendRanges,
  type RoutineStats,
  type TrendRange,
} from "./routineStats";
import { TrendComparison } from "./TrendComparison";
import { TrendPlot, seriesStyle } from "./TrendPlot";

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

export function RoutineTrend({
  reports,
  picker,
  touch = false,
}: {
  reports: RoutineStats[];
  picker: ReactNode;
  touch?: boolean;
}) {
  const [range, setRange] = useState<TrendRange>("Year");
  const [lines, setLines] = useState(true);
  const [filters, setFilters] = useState<{ visible: number[]; back: number }>();
  const oldest = reports.reduce<RoutineStats | undefined>(
    (first, report) => (!first || report.start < first.start ? report : first),
    undefined,
  );
  const years = oldest?.years ?? [];
  const multi = reports.length > 1;
  const retained = filters?.visible.filter((y) => years.includes(y));
  const visible = retained?.length
    ? retained
    : years.slice(0, oldest?.hasPriorYear ? 2 : 1);
  const back = retained?.length && filters ? filters.back : 0;
  const setBack = (back: number) => setFilters({ visible, back });
  const series = reports.flatMap((report, index) =>
    report
      .trend(range, visible, back)
      .filter((row) => report.years.includes(row.year))
      .map((row) => ({
        ...row,
        id: report.routineId + ":" + row.year,
        title: multi ? report.title : undefined,
        ...seriesStyle(years[0], row.year, multi ? index : null, lines),
      })),
  );
  const current = series.find((s) => s.year === visible[0])?.current;
  const canGoBack =
    oldest &&
    current &&
    current.first > visible[0] + "-01-01" &&
    current.first > oldest.start;
  // Drop years or pages that no longer exist after removing a routine.
  if (
    filters &&
    oldest &&
    (retained?.length !== filters.visible.length ||
      (back && current && current.last < oldest.start))
  ) {
    setFilters({ visible, back: 0 });
  }
  function toggle(year: number) {
    if (visible.length === 1 && visible.includes(year)) return;
    const next = years.filter((y) =>
      y === year ? !visible.includes(y) : visible.includes(y),
    );
    setFilters({ visible: next, back: year === years[0] ? 0 : back });
  }

  return (
    <>
      <section aria-labelledby="consistency-title" className="routine-trend">
        <div className="line">
          <div className="trend-heading">
            <h2 id="consistency-title">Consistency</h2>
            {picker}
          </div>
          {!!oldest && (
            <>
              <div
                className="appearances chart-type"
                role="radiogroup"
                aria-label="Chart type"
              >
                {(
                  [
                    ["Line", ChartLine],
                    ["Bar", ChartBar],
                  ] as const
                ).map(([type, Icon]) => (
                  <label key={type} title={type + " chart"}>
                    <input
                      type="radio"
                      name="chart-type"
                      aria-label={type + " chart"}
                      checked={lines === (type === "Line")}
                      onChange={() => setLines(type === "Line")}
                    />
                    <span>
                      <Icon aria-hidden="true" />
                    </span>
                  </label>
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
            </>
          )}
        </div>
        {oldest && (
          <>
            <div
              className="trend-years"
              data-multi={multi}
              role="group"
              aria-label="Years on chart"
            >
              {years.map((year) => (
                <button
                  key={year}
                  aria-pressed={visible.includes(year)}
                  aria-disabled={visible.length === 1 && visible.includes(year)}
                  onClick={() => toggle(year)}
                >
                  {!multi && (
                    <i
                      style={{
                        backgroundColor: visible.includes(year)
                          ? seriesStyle(years[0], year, null, lines).color
                          : undefined,
                      }}
                    />
                  )}
                  {year}
                </button>
              ))}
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
              <Crossfade
                view={JSON.stringify([
                  reports.map((r) => r.routineId),
                  range,
                  lines,
                  back,
                  visible,
                ])}
              >
                <TrendPlot
                  touch={touch}
                  series={series}
                  range={range}
                  lines={lines}
                />
              </Crossfade>
            </div>
          </>
        )}
      </section>
      {!!series.length && <TrendComparison range={range} series={series} />}
    </>
  );
}
