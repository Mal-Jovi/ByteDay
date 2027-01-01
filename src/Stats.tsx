import { Add, type Go } from "./Planner";
import { useApp } from "./store";
import { StatsReport } from "./StatsReport";

export function Stats({
  go,
  selected,
  onSelect,
}: {
  go: Go;
  selected: string[];
  onSelect: (ids: string[]) => void;
}) {
  const { data, today, issues } = useApp();
  return (
    <StatsReport
      rows={data.rows}
      today={today}
      issues={issues}
      selected={selected}
      onSelect={onSelect}
      heading={<h1>Stats</h1>}
      add={<Add kind="routine" />}
      review={() => go("Settings")}
    />
  );
}
