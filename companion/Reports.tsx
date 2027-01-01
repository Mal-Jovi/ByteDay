import { useMemo, type ReactNode } from "react";
import { Check, CaretLeft, CaretRight } from "../src/icons";
import { type Row, done, format } from "../src/model";
import { history, percent, eligible } from "../src/history";
import { Week, Trend, Totals, range } from "../src/ProgressTables";
import { StatsReport } from "../src/StatsReport";
import "../src/stats.css";
import "./reports.css";

type Window = { weeks: number; back: number; date: string };
type Props = {
  page: "Stats" | "Progress";
  rows: Row[];
  today: string;
  period: Window;
  change: (window: Window) => void;
  selected: string[];
  onSelect: (ids: string[]) => void;
  openStats: (id: string) => void;
  review: (row?: Row) => void;
  disabled: boolean;
  tick: (row: Row, date: string, log?: Row) => void;
  add: ReactNode;
  goals: ReactNode;
};
export function Reports({
  page,
  rows,
  today,
  period,
  change,
  selected,
  onSelect,
  openStats,
  review,
  disabled,
  tick,
  add,
  goals,
}: Props) {
  const { weeks, back } = period;
  const report = useMemo(
    () => history(rows, today, weeks, back),
    [rows, today, weeks, back],
  );
  const issues = rows.filter((r) => r.conflicts.length);
  const reportIssues = () =>
    review(issues.find((r) => r.kind === "routine" || r.kind === "check"));
  if (page === "Stats")
    return (
      <StatsReport
        touch
        {...{
          rows,
          today,
          issues,
          selected,
          onSelect,
          add,
          review: reportIssues,
        }}
        heading={<h2>Year to date</h2>}
      />
    );
  const { score, periods, logs } = report;
  const first = periods[0].days[0],
    last = periods[weeks - 1].days[6];
  const date = period.date >= first && period.date <= last ? period.date : last;
  const lookup = new Map(
    rows
      .filter((r) => r.kind === "check")
      .map((r) => [r.fields.routine + r.fields.date, r]),
  );
  const toggle = (r: Row, date: string) =>
    tick(r, date, lookup.get(r.id + date));
  const step = (offset: number) =>
    change({ ...period, back: offset, date: "" });
  return (
    <section className="report">
      <label>
        Reporting period
        <select
          value={weeks}
          onChange={(e) =>
            change({ weeks: Number(e.target.value), back, date: "" })
          }
        >
          <option value="1">Week</option>
          <option value="4">Month</option>
          <option value="12">Quarter</option>
        </select>
      </label>
      <div className="goal-tools">
        <button aria-label="Previous period" onClick={() => step(back + weeks)}>
          <CaretLeft />
        </button>
        <button disabled={!back} onClick={() => step(0)}>
          Return to today
        </button>
        <button
          aria-label="Next period"
          disabled={!back}
          onClick={() => step(Math.max(0, back - weeks))}
        >
          <CaretRight />
        </button>
      </div>
      <h2>{weeks === 1 && !back ? "Last seven days" : weeks + " weeks"}</h2>
      <small aria-live="polite">{range(first, last)}</small>
      <h2>
        Routine consistency<strong>{percent(score)}</strong>
      </h2>
      <small>
        {score.hits} of {score.possible} eligible check-ins
      </small>
      {weeks === 1 ? (
        <Week
          days={periods[0].days}
          logs={logs}
          today={today}
          toggle={toggle}
          disabled={disabled}
          stats={openStats}
          review={(r, d) =>
            review(r.conflicts.length ? r : lookup.get(r.id + d))
          }
        />
      ) : (
        <div className="week-scroll">
          <Trend
            periods={periods}
            openWeek={(offset) => change({ weeks: 1, back: offset, date: "" })}
          />
        </div>
      )}
      {!logs.length && add}
      {!!issues.length && (
        <button className="line" onClick={reportIssues}>
          Review conflicts excluded from this report
        </button>
      )}
      <Totals report={report} />
      {logs.length > 0 && (
        <>
          <h2>Routine check-ins</h2>
          <label>
            Check-in date
            <input
              type="date"
              max={today}
              value={date}
              onChange={(e) => {
                const next = e.target.value;
                if (!next || next > today) return;
                const days = (Date.parse(today) - Date.parse(next)) / 86400000;
                change({
                  ...period,
                  date: next,
                  back:
                    next >= first && next <= last
                      ? back
                      : Math.floor(days / (7 * weeks)) * weeks,
                });
              }}
            />
          </label>
          {logs.map(({ routine: r, hits, possible }) => {
            const log = lookup.get(r.id + date);
            const conflict = !!(r.conflicts.length || log?.conflicts.length);
            const allowed = eligible(r, date, today);
            return (
              <div className="line" key={r.id}>
                <button
                  className="tick"
                  role="checkbox"
                  aria-label={r.fields.title + " on " + date}
                  aria-checked={!conflict && !!log && done(log)}
                  disabled={disabled || !allowed || conflict}
                  onClick={() => toggle(r, date)}
                >
                  <span className="mark round">
                    {!conflict && log && done(log) && <Check />}
                  </span>
                </button>
                <div>
                  <button
                    className="edit-name"
                    disabled={!!r.conflicts.length}
                    aria-label={"Stats for " + r.fields.title}
                    onClick={() => openStats(r.id)}
                  >
                    {r.fields.title}
                  </button>
                  <small>
                    {!allowed
                      ? "Before start date"
                      : hits + " / " + possible + " this period"}
                  </small>
                  {conflict && (
                    <button
                      onClick={() => review(r.conflicts.length ? r : log)}
                    >
                      Review conflict
                    </button>
                  )}
                </div>
                <CaretRight />
              </div>
            );
          })}
        </>
      )}
      <small>Current goals as of {format(today, true)}</small>
      {goals}
    </section>
  );
}
