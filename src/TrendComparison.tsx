import { ArrowDown, ArrowUp } from "./icons";
import {
  percentChange,
  periodLabel,
  rate,
  type Period,
  type TrendRange,
} from "./routineStats";
import type { ChartSeries } from "./TrendPlot";

const percent = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});

function PeriodCell({
  period,
  label,
}: {
  period: Period | null;
  label: string;
}) {
  const value = period && rate(period);
  return (
    <td>
      <small className="compact-period" aria-hidden="true">
        {label}
      </small>
      {!period ? (
        "—"
      ) : value === null ? (
        "No data"
      ) : (
        <>
          {value.toFixed(1)}%{" "}
          <span>
            ({period.hits}/{period.possible})
          </span>
        </>
      )}
      {period && <small>{periodLabel(period)}</small>}
    </td>
  );
}

function Comparison({
  year,
  title,
  current,
  previous,
  unit,
}: ChartSeries & { unit: string }) {
  const change = previous && percentChange(current, previous);
  const rising = change === "from-zero" || (change !== null && change > 0);
  const Arrow = rising ? ArrowUp : ArrowDown;
  return (
    <tr>
      <th scope="row">
        {title && <>{title} · </>}
        {year}
      </th>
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
      <PeriodCell period={current} label={"Selected " + unit} />
      <PeriodCell period={previous} label={"Previous " + unit} />
    </tr>
  );
}

export function TrendComparison({
  range,
  series,
}: {
  range: TrendRange;
  series: ChartSeries[];
}) {
  const unit = range.toLowerCase();
  return (
    <>
      <div className="stats-scroll">
        <table
          className="stats-changes period-comparison"
          aria-label="Changes in routine consistency"
        >
          <thead>
            <tr>
              <th scope="col">Comparison</th>
              <th scope="col">Change</th>
              <th scope="col">Selected {unit}</th>
              <th scope="col">Previous {unit}</th>
            </tr>
          </thead>
          <tbody>
            {series.map((row) => (
              <Comparison key={row.id} {...row} unit={unit} />
            ))}
          </tbody>
        </table>
      </div>
      <p className="helper-text">
        {range === "Year" && series.some((row) => !row.previous)
          ? "Yearly changes appear after more than a year of tracking."
          : "Changes are relative to the previous " +
            unit +
            "’s completion rate."}
      </p>
    </>
  );
}
