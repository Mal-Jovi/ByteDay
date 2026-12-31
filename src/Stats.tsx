import { useMemo } from "react";
import { Dropdown } from "./Dropdown";
import { routineStart } from "./history";
import { CaretRight } from "./icons";
import { Add, type Go } from "./Planner";
import { rate, routineStats, type RoutineStats } from "./routineStats";
import { RoutineTrend } from "./RoutineTrend";
import { format, useApp } from "./store";

function Report({ stats }: { stats: RoutineStats }) {
  const { summary, monthlyAverage } = stats;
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
