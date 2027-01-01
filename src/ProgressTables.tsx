import { CaretRight, ChartLine, Check, WarningCircle } from "./icons";
import { format, type Row } from "./model";
import { history, percent } from "./history";
export function range(first: string, last: string) {
  return (
    format(first) +
    (first.slice(0, 4) !== last.slice(0, 4) ? ", " + first.slice(0, 4) : "") +
    " – " +
    format(last) +
    ", " +
    last.slice(0, 4)
  );
}

export function Totals({ report }: { report: Report }) {
  return (
    <>
      {" "}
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
    </>
  );
}
type Report = ReturnType<typeof history>;
export function Week({
  days,
  logs,
  stats,
  toggle,
  today,
  disabled = false,
  review,
}: {
  days: string[];
  logs: Report["logs"];
  stats: (id: string) => void;
  toggle: (r: Row, date: string) => void;
  today: string;
  disabled?: boolean;
  review?: (r: Row, date: string) => void;
}) {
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
                          onClick={() => (review ?? toggle)(routine, day)}
                        >
                          <WarningCircle />
                        </button>
                      ) : (
                        <button
                          className="check-hit"
                          disabled={disabled}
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
                    onClick={() => stats(routine.id)}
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

export function Trend({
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
