import { useMemo, useState } from "react";
import { CaretLeft, CaretRight, Check, WarningCircle } from "./icons";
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
        <select
          aria-label="Reporting period"
          value={weeks}
          onChange={(e) => setWeeks(Number(e.target.value))}
        >
          <option value={1}>7 days</option>
          <option value={4}>4 weeks</option>
          <option value={12}>12 weeks</option>
        </select>
      </div>
      <div className="line period">
        <strong aria-live="polite">
          {range(days[0], periods[weeks - 1].days[6])}
        </strong>
        <button disabled={!back} onClick={() => setBack(0)}>
          Today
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
              (score.possible === 1 ? " eligible day" : " eligible days")
            : "No eligible days"}
        </small>
        <strong className="rate">{percent(score)}</strong>
      </div>
      {weeks === 1 ? (
        <Week days={days} logs={logs} />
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
          <dt>Action steps</dt>
          <dd>{report.step}</dd>
        </div>
        <div>
          <dt>Milestones</dt>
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
function Week({ days, logs }: { days: string[]; logs: Report["logs"] }) {
  const { toggle } = useApp();
  return (
    <>
      <div className="week">
        <span />
        {days.map((d) => (
          <small key={d} title={format(d, true)}>
            {d.slice(-2)}
          </small>
        ))}
        <small>Total</small>
      </div>
      {logs.map(({ routine, results, hits, possible }) => (
        <div className="week" key={routine.id}>
          <span>{routine.fields.title}</span>
          {results[0].days.map((status, i) => {
            const day = days[i];
            const label = routine.fields.title + " " + day;
            if (status === "before")
              return (
                <small
                  key={day}
                  title="Before start date"
                  aria-label={label + " before start date"}
                  role="img"
                >
                  —
                </small>
              );
            if (status === "review")
              return (
                <button
                  className="review-log accent"
                  key={day}
                  aria-label={"Review " + label}
                  onClick={() => toggle(routine, day)}
                >
                  <WarningCircle />
                </button>
              );
            return (
              <button
                key={day}
                aria-label={label}
                aria-pressed={status === "yes"}
                className={"box " + (status === "yes" ? "filled" : "")}
                onClick={() => toggle(routine, day)}
              >
                {status === "yes" && <Check />}
              </button>
            );
          })}
          <small>{possible ? hits + "/" + possible : "—"}</small>
        </div>
      ))}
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
          <th scope="col">Routine days</th>
          <th scope="col">Tasks</th>
          <th scope="col">Steps</th>
          <th scope="col">Milestones</th>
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
                    aria-label={"Routine days ending " + format(p.days[6])}
                    aria-valuetext={p.hits + " of " + p.possible}
                  />
                )}{" "}
                {percent(p)}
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
