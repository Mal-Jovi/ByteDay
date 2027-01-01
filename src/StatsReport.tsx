import { useMemo } from "react";
import { routineStart } from "./history";
import { CaretRight } from "./icons";
import type { ReactNode } from "react";
import { RoutinePicker } from "./RoutinePicker";
import { rate, routineStats, type RoutineStats } from "./routineStats";
import { RoutineTrend } from "./RoutineTrend";
import { format, type Row } from "./model";

function Summary({
  reports,
  multi,
}: {
  reports: RoutineStats[];
  multi: boolean;
}) {
  const labels = [
    "Check-ins in " + reports[0].summary.first.slice(0, 4),
    "Daily average",
    "Monthly average",
  ];
  function values({ summary, monthlyAverage }: RoutineStats) {
    const daily = rate(summary);
    return [
      <>
        {summary.hits} <span>of {summary.possible} days</span>
      </>,
      daily === null ? "—" : daily.toFixed(1) + "%",
      <>
        {monthlyAverage === null ? "—" : monthlyAverage.toFixed(1)}{" "}
        <span>check-ins</span>
      </>,
    ];
  }
  if (!multi)
    return (
      <dl className="summary stats-summary">
        {values(reports[0]).map((value, i) => (
          <div key={labels[i]}>
            <dt>{labels[i]}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    );
  return (
    <div className="stats-scroll stats-overview">
      <table className="stats-changes" aria-label="Year-to-date averages">
        <thead>
          <tr>
            <th scope="col">Routine</th>
            {labels.map((label) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {reports.map((report) => (
            <tr key={report.routineId}>
              <th scope="row">{report.title}</th>
              {values(report).map((value, i) => (
                <td key={labels[i]}>{value}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function StatsReport({
  rows,
  today,
  issues,
  selected,
  onSelect,
  heading,
  add,
  review,
  touch = false,
}: {
  touch?: boolean;
  rows: Row[];
  today: string;
  issues: Row[];
  selected: string[];
  onSelect: (ids: string[]) => void;
  heading: ReactNode;
  add: ReactNode;
  review: () => void;
}) {
  const { routines, chosen, reports, future } = useMemo(() => {
    const routines = rows.filter(
      (r) => r.kind === "routine" && !r.deleted && !r.conflicts.length,
    );
    const byId = new Map(routines.map((r) => [r.id, r]));
    const chosen = selected
      .map((id) => byId.get(id))
      .filter((r) => r !== undefined);
    if (!chosen.length && routines.length) chosen.push(routines[0]);
    const reports = chosen
      .filter((r) => routineStart(r) <= today)
      .map((r) => routineStats(rows, r, today));
    const future = chosen.filter((r) => routineStart(r) > today);
    return { routines, chosen, reports, future };
  }, [rows, selected, today]);

  return (
    <div className="stats">
      {heading}
      {!routines.length ? (
        <>
          <p>
            Add a routine to see your check-ins and how they change over time.
          </p>
          {add}
        </>
      ) : (
        <>
          {!!reports.length && (
            <Summary reports={reports} multi={chosen.length > 1} />
          )}
          <RoutineTrend
            touch={touch}
            reports={reports}
            picker={
              <RoutinePicker
                routines={routines}
                selected={chosen}
                onSelect={onSelect}
              />
            }
          />
          {future.map((r) => (
            <p key={r.id}>
              {chosen.length > 1 && <strong>{r.fields.title} · </strong>}
              Tracking starts on {format(routineStart(r), true)}.
            </p>
          ))}
        </>
      )}
      {issues.some((r) => r.kind === "routine" || r.kind === "check") && (
        <button className="accent" onClick={review}>
          Review conflicts excluded from Stats <CaretRight />
        </button>
      )}
    </div>
  );
}
