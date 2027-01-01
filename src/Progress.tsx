import { Dropdown } from "./Dropdown";
import { useMemo, useState } from "react";
import { CaretLeft, CaretRight } from "./icons";
import { format, useApp } from "./store";
import { history, percent } from "./history";
import { Add, Goal, type Go } from "./Planner";

import { Week, Trend, Totals, range } from "./ProgressTables";
export function Progress({ go }: { go: Go }) {
  const { of, data, toggle, today, issues } = useApp();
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
        <Week
          days={days}
          logs={logs}
          today={today}
          toggle={toggle}
          stats={(id) => go("Stats", id)}
        />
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
      <Totals report={report} />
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
