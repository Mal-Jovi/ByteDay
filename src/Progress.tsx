import { Dropdown } from "./Dropdown";
import { useMemo, useState } from "react";
import {
  CaretLeft,
  CaretRight,
  ChartLine,
  Check,
  WarningCircle,
} from "./icons";
import { format, useApp } from "./store";
import { history, percent } from "./history";
import { Add, Goal, type Go } from "./Planner";

function range(first: string, last: string) {
  return (
    format(first) +
    (first.slice(0, 4) !== last.slice(0, 4) ? ", " + first.slice(0, 4) : "") +
    " – " +
    format(last) +
    ", " +
    last.slice(0, 4)
  );
}

export function Progress({ go }: { go: Go }) {
  const { of, data, today, issues } = useApp();
  const [weeks, setWeeks] = useState(1);
  const [back, setBack] = useState(0);
  const report = useMemo(
    () => history(data.rows, today, weeks, back),
    [data.rows, today, weeks, back],
  );
  const { periods, score, logs } = report;
  const days = periods[0].days;
  const interval = weeks === 1 ? "week" : weeks + " weeks";
  return (
    <>
      <div className="line">
        <h1>Progress</h1>
        <Dropdown
          label="Reporting period"
          value={String(weeks)}
          onChange={(value) => setWeeks(Number(value))}
          options={[
            { value: "1", label: "Week" },
            { value: "4", label: "Month" },
            { value: "12", label: "Quarter" },
          ]}
        />
      </div>
      <div className="line period">
        <strong aria-live="polite">
          {range(days[0], periods[weeks - 1].days[6])}
        </strong>
        <button disabled={!back} onClick={() => setBack(0)}>
          Return to today
        </button>
        <button
          aria-label={"Previous " + interval}
          onClick={() => setBack(back + weeks)}
        >
          <CaretLeft />
        </button>
        <button
          aria-label={"Next " + interval}
          disabled={!back}
          onClick={() => setBack(Math.max(0, back - weeks))}
        >
          <CaretRight />
        </button>
      </div>
      <div className="line">
        <h2>Routine consistency</h2>
        <small>
          {score.possible
            ? score.hits +
              " of " +
              score.possible +
              (score.possible === 1
                ? " routine check-in"
                : " routine check-ins")
            : "No eligible check-ins"}
        </small>
        <strong className="rate">{percent(score)}</strong>
      </div>
      {weeks === 1 ? (
        <Week days={days} logs={logs} go={go} />
      ) : (
        <Trend
          periods={periods}
          openWeek={(offset) => {
            setWeeks(1);
            setBack(offset);
          }}
        />
      )}
      {!logs.length && <Add kind="routine" />}
      {issues.length > 0 && (
        <button className="accent" onClick={() => go("Settings")}>
          Review conflicts excluded from this report <CaretRight />
        </button>
      )}
      <h2>Completed in this period</h2>
      <dl className="summary">
        <div>
          <dt>Tasks</dt>
          <dd>{report.task}</dd>
        </div>
        <div>
          <dt>Goal actions</dt>
          <dd>{report.step}</dd>
        </div>
        <div>
          <dt>Other goals</dt>
          <dd>{report.milestone}</dd>
        </div>
        <div>
          <dt>Reflections</dt>
          <dd>{report.reflections}</dd>
        </div>
        <div>
          <dt>Avg. rating</dt>
          <dd>{report.rating ? report.rating + " / 5" : "—"}</dd>
        </div>
      </dl>
      <p className="helper-text">
        Counts use current completion dates. Reopening an item removes it from
        the total.
      </p>
      {of("goal").length > 0 && (
        <div className="line">
          <h2>Goal progress</h2>
          <small>As of {format(today, true)}</small>
        </div>
      )}
      {of("goal").map((g) => (
        <Goal key={g.id} g={g} go={go} />
      ))}
    </>
  );
}

type Report = ReturnType<typeof history>;
function Week({
  days,
  logs,
  go,
}: {
  days: string[];
  logs: Report["logs"];
  go: Go;
}) {
  const { toggle, today } = useApp();
  return (
    <>
      <div className="week-scroll">
        <table className="week" aria-label="Weekly routine check-ins">
          <thead>
            <tr>
              <th scope="col">Routine</th>
              {days.map((day) => (
                <th
                  key={day}
                  scope="col"
                  aria-current={day === today ? "date" : undefined}
                >
                  <time dateTime={day} title={format(day, true)}>
                    {new Date(day + "T12:00:00").toLocaleDateString("en-US", {
                      weekday: "short",
                    })}
                    <small>{format(day)}</small>
                  </time>
                  {day === today && <small className="accent">Today</small>}
                </th>
              ))}
              <th scope="col">Total</th>
              <th scope="col">Stats</th>
            </tr>
          </thead>
          <tbody>
            {logs.map(({ routine, results, hits, possible }) => (
              <tr key={routine.id}>
                <th scope="row">{routine.fields.title}</th>
                {results[0].days.map((status, i) => {
                  const day = days[i];
                  const label = routine.fields.title + " " + day;
                  return (
                    <td key={day}>
                      {status === "before" ? (
                        <span
                          role="img"
                          aria-label={label + " before start date"}
                          title="Before start date"
                        >
                          —
                        </span>
                      ) : status === "review" ? (
                        <button
                          className="review-log accent"
                          aria-label={"Review " + label}
                          onClick={() => toggle(routine, day)}
                        >
                          <WarningCircle />
                        </button>
                      ) : (
                        <button
                          className="check-hit"
                          aria-label={label}
                          aria-pressed={status === "yes"}
                          onClick={() => toggle(routine, day)}
                        >
                          <span
                            className={
                              "box " + (status === "yes" ? "filled" : "")
                            }
                          >
                            {status === "yes" && <Check />}
                          </span>
                        </button>
                      )}
                    </td>
                  );
                })}
                <td>{possible ? hits + "/" + possible : "—"}</td>
                <td>
                  <button
                    className="routine-stats-link accent"
                    aria-label={"View stats for " + routine.fields.title}
                    title={
                      routine.conflicts.length
                        ? "Resolve the routine conflict to view stats"
                        : "View stats for " + routine.fields.title
                    }
                    disabled={routine.conflicts.length > 0}
                    onClick={() => go("Stats", routine.id)}
                  >
                    <ChartLine aria-hidden="true" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {logs.some((l) => l.results[0].days.includes("before")) && (
        <p className="helper-text">
          A dash marks days before a routine started.
        </p>
      )}
    </>
  );
}

function Trend({
  periods,
  openWeek,
}: {
  periods: Report["periods"];
  openWeek: (offset: number) => void;
}) {
  return (
    <table className="trend">
      <thead>
        <tr>
          <th scope="col">Week ending</th>
          <th scope="col">Routine check-ins</th>
          <th scope="col">Tasks</th>
          <th scope="col">Goal actions</th>
          <th scope="col">Other goals</th>
          <th scope="col">Reflections</th>
        </tr>
      </thead>
      <tbody>
        {periods.map((p) => (
          <tr key={p.offset}>
            <th scope="row">
              <button
                aria-label={
                  "Review week ending " +
                  format(p.days[6]) +
                  ", " +
                  p.days[6].slice(0, 4)
                }
                onClick={() => openWeek(p.offset)}
              >
                {format(p.days[6])}
                <CaretRight />
              </button>
            </th>
            <td>
              <div className="meter">
                {p.possible > 0 && (
                  <progress
                    value={p.hits}
                    max={p.possible}
                    aria-label={"Routine check-ins ending " + format(p.days[6])}
                    aria-valuetext={p.hits + " of " + p.possible}
                  />
                )}{" "}
                <span>
                  {percent(p)}
                  {p.possible > 0 && (
                    <small>
                      {p.hits} / {p.possible}
                    </small>
                  )}
                </span>
              </div>
            </td>
            <td>{p.task}</td>
            <td>{p.step}</td>
            <td>{p.milestone}</td>
            <td>{p.reflections}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
