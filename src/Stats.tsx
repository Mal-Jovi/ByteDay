import { useMemo } from "react";
import { Dropdown } from "./Dropdown";
import { routineStart } from "./history";
import { ArrowDown, ArrowUp, CaretRight } from "./icons";
import { Add, type Go } from "./Planner";
import {
  periodLabel,
  percentChange,
  rate,
  routineStats,
  type Period,
  type RoutineStats,
} from "./routineStats";
import { RoutineTrend } from "./RoutineTrend";
import { format, useApp } from "./store";

const percent = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});

function PeriodCell({ period }: { period: Period }) {
  const value = rate(period);
  return (
    <td>
      {value === null ? (
        "No data"
      ) : (
        <>
          {value.toFixed(1)}%{" "}
          <span>
            ({period.hits}/{period.possible})
          </span>
        </>
      )}
      <small>{periodLabel(period)}</small>
    </td>
  );
}

function Comparison({
  label,
  current,
  previous,
}: {
  label: string;
  current: Period;
  previous: Period;
}) {
  const change = percentChange(current, previous);
  const rising = change === "from-zero" || (change !== null && change > 0);
  const Arrow = rising ? ArrowUp : ArrowDown;
  return (
    <tr>
      <th scope="row">{label}</th>
      <PeriodCell period={current} />
      <PeriodCell period={previous} />
      <td>
        {change === null ? (
          "—"
        ) : change === 0 ? (
          "No change"
        ) : (
          <span className="stats-delta" data-direction={rising ? "up" : "down"}>
            <Arrow aria-hidden="true" weight="bold" />
            {change === "from-zero" ? "From 0%" : percent.format(change) + "%"}
          </span>
        )}
      </td>
    </tr>
  );
}

function Report({ stats }: { stats: RoutineStats }) {
  const { current, previous, weeks, previousMonth, monthlyAverage } = stats;
  const { summary } = current;
  const daily = rate(summary);
  return (
    <>
      <dl className="summary stats-summary">
        <div>
          <dt>Check-ins in {summary.first.slice(0, 4)}</dt>
          <dd>
            {summary.hits} <span>of {summary.possible} days</span>
          </dd>
        </div>
        <div>
          <dt>Daily average</dt>
          <dd>{daily === null ? "—" : daily.toFixed(1) + "%"}</dd>
        </div>
        <div>
          <dt>Monthly average</dt>
          <dd>
            {monthlyAverage === null ? "—" : monthlyAverage.toFixed(1)}{" "}
            <span>check-ins</span>
          </dd>
        </div>
      </dl>
      <RoutineTrend stats={stats} />
      <div className="stats-scroll">
        <table
          className="stats-changes"
          aria-label="Changes in routine consistency"
        >
          <thead>
            <tr>
              <th scope="col">Comparison</th>
              <th scope="col">Current</th>
              <th scope="col">Previous</th>
              <th scope="col">Change</th>
            </tr>
          </thead>
          <tbody>
            <Comparison
              label="Last 7 days"
              current={weeks[11]}
              previous={weeks[10]}
            />
            <Comparison
              label="Month to date"
              current={current.months.at(-1)!}
              previous={previousMonth}
            />
            {previous && (
              <Comparison
                label="Year to date"
                current={summary}
                previous={previous.summary}
              />
            )}
          </tbody>
        </table>
      </div>
      <p className="helper-text">
        Changes are relative to the previous completion rate. Averages include
        partial months from the routine’s start date.
      </p>
    </>
  );
}

export function Stats({ go, selected }: { go: Go; selected: string }) {
  const { data, today, of, issues } = useApp();
  const routines = of("routine").filter((r) => !r.conflicts.length);
  const routine = routines.find((r) => r.id === selected) ?? routines[0];
  const stats = useMemo(
    () => routine && routineStats(data.rows, routine, today),
    [data.rows, routine, today],
  );
  return (
    <div className="stats">
      <div className="line">
        <h1>Stats</h1>
        {routine && (
          <>
            <small>Routine</small>
            <Dropdown
              label="Routine"
              value={routine.id}
              options={routines.map((r) => ({
                value: r.id,
                label: r.fields.title,
              }))}
              onChange={(id) => go("Stats", id)}
            />
          </>
        )}
      </div>
      {!routine ? (
        <>
          <p>
            Add a routine to see your check-ins and how they change over time.
          </p>
          <Add kind="routine" />
        </>
      ) : routineStart(routine) > today ? (
        <p>Tracking starts on {format(routineStart(routine), true)}.</p>
      ) : (
        <Report stats={stats} />
      )}
      {issues.some((r) => r.kind === "routine" || r.kind === "check") && (
        <button className="accent" onClick={() => go("Settings")}>
          Review conflicts excluded from Stats <CaretRight />
        </button>
      )}
    </div>
  );
}
