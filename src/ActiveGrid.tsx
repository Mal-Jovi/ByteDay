import { cells } from "./gridLayout";
import { done, type Row, useApp } from "./store";

export function activeGridGoal(goals: Row[], selected: string) {
  return (
    goals.find((g) => g.id === selected && !done(g)) ??
    goals.find((g) => !done(g))
  );
}

export function ActiveGrid({
  goal,
  open,
  active = true,
}: {
  goal: Row;
  open: () => void;
  active?: boolean;
}) {
  const { of } = useApp();
  const slots = new Map(
    of("step")
      .filter((step) => step.fields.goal === goal.id && !step.conflicts.length)
      .map((step) => [step.fields.slot, step]),
  );
  const complete = [...slots.values()].filter(done).length;
  return (
    <button
      className="active-grid"
      onClick={open}
      title={"Open goal grid for " + goal.fields.title}
    >
      <span className="grid-miniature" aria-hidden="true">
        {cells.map((block) => (
          <span className="mini-block" key={block}>
            {cells.map((cell) => {
              const area = block === 4 || cell === 4;
              const step = !area && slots.get(block + "-" + cell);
              const state =
                block === 4 && cell === 4
                  ? "center"
                  : area
                    ? "area"
                    : step
                      ? done(step)
                        ? "complete"
                        : "planned"
                      : "empty";
              return <span key={cell} data-state={state} />;
            })}
          </span>
        ))}
      </span>
      <span className="grid-caption">
        <small>
          {done(goal) ? "Completed grid" : active ? "Active grid" : "Goal grid"}
        </small>
        <strong>{goal.fields.title}</strong>
        <small>
          {slots.size
            ? complete + " of " + slots.size + " actions complete"
            : "No actions planned"}
        </small>
      </span>
    </button>
  );
}
