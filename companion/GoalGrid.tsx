import { useLayoutEffect, useRef, useState } from "react";
import { Check, Plus } from "../src/icons";
import { done, format, type Row } from "../src/model";
import { PlanningGrid } from "../src/PlanningGrid";
import {
  gridCell,
  cellAt,
  cells,
  areas,
  displayNumber,
  position,
  slotAt,
} from "../src/gridLayout";

type Props = {
  resolve: (id: string) => void;
  goal: Row;
  goals: Row[];
  areas: Row[];
  steps: Row[];
  progress: { planned: Row[]; count: number };
  select: (row: Row) => void;
  full: boolean;
  disabled: boolean;
  editing: boolean;
  edit: (row: Row) => void;
  tick: (row: Row) => void;
};
export function GoalGrid({
  resolve,
  goal,
  goals,
  areas: blocks,
  steps,
  progress,
  select,
  full,
  disabled,
  editing,
  edit,
  tick,
}: Props) {
  const slots = new Map(
    [...blocks, ...steps]
      .filter((r) => r.fields.goal === goal.id)
      .map((r) => [r.fields.slot, r]),
  );
  function cell(kind: "area" | "step", slot: string) {
    return slots.get(slot) ?? gridCell(goal.id, kind, slot);
  }
  const areaRows = cells.map((i) => (i === 4 ? goal : cell("area", String(i))));
  const [overview, show] = useState(false);
  const [active, setActive] = useState(() => {
    const first =
      areas.find((i) => areas.some((j) => slots.has(i + "-" + j))) ??
      areas.find((i) => slots.has(String(i))) ??
      0;
    return position(first, 4);
  });
  const tree = useRef<HTMLDivElement>(null);

  const restore = useRef(false);
  const selected = slotAt(active);
  const area = selected === 4 ? 0 : selected;
  const block = areaRows[area];
  const actions = areas.map((j) => cell("step", area + "-" + j));
  const actionSlot = cellAt(active);
  const current =
    selected === 4
      ? goal
      : actionSlot === 4 || active === position(4, selected)
        ? block
        : actions[areas.indexOf(actionSlot)];
  const next = actions.find((r) => !r.heads.length && !r.conflicts.length);
  const planned = actions.filter((r) => r.heads.length && !r.conflicts.length);
  function link(row: Row) {
    const target = goal.conflicts.length
      ? goal
      : row.conflicts.length
        ? row
        : areaRows[Number(row.fields.slot[0])];
    return full ? (
      <button onClick={() => resolve(target.id)}>Review conflict</button>
    ) : (
      <small>Review on desktop</small>
    );
  }
  const review = (row: Row) =>
    !!(
      row.conflicts.length ||
      goal.conflicts.length ||
      (row.kind === "step" &&
        areaRows[Number(row.fields.slot[0])].conflicts.length)
    );
  function focus(index: number) {
    const el = tree.current?.querySelector<HTMLButtonElement>(
      '[data-position="' + index + '"]',
    );
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "center", inline: "center" });
  }
  useLayoutEffect(() => {
    if (!editing && restore.current) {
      if (overview) focus(active);
      restore.current = false;
    }
  }, [overview, editing]);
  function open(row: Row) {
    if (!full || disabled || review(row)) return;
    restore.current = overview;
    edit(row);
  }
  return (
    <section className="goal-grid">
      {goals.length > 1 ? (
        <label>
          Goal
          <select
            value={goal.id}
            onChange={(e) =>
              select(goals.find((g) => g.id === e.target.value)!)
            }
          >
            {goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.fields.title}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <h2>{goal.fields.title}</h2>
      )}
      {goal.fields.notes && <p>{goal.fields.notes}</p>}
      {review(goal) ? (
        link(goal)
      ) : (
        <small>
          {done(goal) ? "Completed" : "Open goal"}
          {goal.fields.date && " · " + format(goal.fields.date)}
        </small>
      )}
      <div className="goal-tools">
        {full && !review(goal) && (
          <>
            <button disabled={disabled} onClick={() => open(goal)}>
              Edit goal
            </button>
            <button disabled={disabled} onClick={() => tick(goal)}>
              {done(goal) ? "Reopen goal" : "Complete goal"}
            </button>
          </>
        )}
      </div>
      <strong>
        {progress.count} of {progress.planned.length} planned actions complete
      </strong>
      <progress
        aria-label="Grid slots complete"
        value={progress.count}
        max={64}
      />
      <small>{progress.count} / 64 grid slots complete</small>
      <div className="goal-tools">
        <button
          onClick={() => {
            restore.current = !overview;
            if (overview && selected === 4) setActive(position(0, 4));
            show(!overview);
          }}
        >
          {overview ? "Area detail" : "Full grid"}
        </button>
        {overview && <button onClick={() => focus(40)}>Center goal</button>}
      </div>
      {overview ? (
        <>
          <small>
            Scroll to explore. Arrow keys move between cells. Escape returns to
            the goal.
          </small>
          <div className="grid-scroll">
            <PlanningGrid
              {...{ tree, active, setActive, areaRows, cell }}
              viewOnly={!full}
              edit={open}
            />
          </div>
          <div className="selection">
            <small aria-live="polite">
              {current.fields.title ||
                (current.kind === "area" ? "Unnamed area" : "Empty action")}
              {current.fields.date && " · " + format(current.fields.date)}
            </small>
            {review(current) && link(current)}
            {full &&
              current.kind === "step" &&
              current.heads.length > 0 &&
              !review(current) && (
                <button disabled={disabled} onClick={() => tick(current)}>
                  {done(current) ? "Reopen action" : "Complete action"}
                </button>
              )}
          </div>
        </>
      ) : (
        <>
          <div className="areas" role="group" aria-label="Goal areas">
            {areaRows.map((r, i) =>
              i === 4 ? (
                <button
                  key={i}
                  className="primary"
                  disabled={!full || disabled || review(r)}
                  onClick={() => open(r)}
                  aria-label={"Central goal · " + r.fields.title}
                >
                  {r.fields.title}
                </button>
              ) : (
                <button
                  key={i}
                  aria-pressed={area === i}
                  aria-description={"Area " + displayNumber(i)}
                  onClick={() => setActive(position(i, 4))}
                >
                  {r.fields.title || "Area " + displayNumber(i)}
                  <small>
                    {r.conflicts.length
                      ? "Review conflict"
                      : areas.filter((j) => slots.has(i + "-" + j)).length +
                        " / 8 filled"}
                  </small>
                </button>
              ),
            )}
          </div>
          <h2>
            {block.fields.title || "Area " + displayNumber(area)}
            <small>{displayNumber(area)} / 8</small>
          </h2>
          {block.fields.notes && <p>{block.fields.notes}</p>}
          <small>
            {planned.filter(done).length} of {planned.length} actions complete
          </small>
          {review(block)
            ? link(block)
            : full && (
                <div className="goal-tools">
                  <button disabled={disabled} onClick={() => open(block)}>
                    {block.fields.title
                      ? "Edit area"
                      : blocks.some((r) => r.fields.goal === goal.id)
                        ? "Name area"
                        : "Name your first area"}
                  </button>
                  <button
                    disabled={disabled || !next}
                    onClick={() => {
                      if (next) {
                        setActive(position(area, areas[actions.indexOf(next)]));
                        open(next);
                      }
                    }}
                  >
                    <Plus />
                    Add action
                  </button>
                </div>
              )}
          {!next && <small>All eight action slots are in use.</small>}
          {actions.map((r, i) => {
            const empty = !r.heads.length;
            const canEdit = full && !review(r);
            const name = r.fields.title || "Action " + (i + 1);
            return (
              <div
                className={"line" + (!review(r) && done(r) ? " finished" : "")}
                key={r.id}
              >
                {!empty && canEdit ? (
                  <button
                    className="tick"
                    role="checkbox"
                    aria-checked={done(r)}
                    aria-label={name}
                    disabled={disabled}
                    onClick={() => tick(r)}
                  >
                    <span className="mark">
                      {done(r) && <Check weight="bold" />}
                    </span>
                  </button>
                ) : (
                  <small>{!review(r) && done(r) ? "✓" : i + 1}</small>
                )}
                <div>
                  {canEdit ? (
                    <button
                      className="edit-name"
                      disabled={disabled}
                      onClick={() => {
                        setActive(position(area, areas[i]));
                        open(r);
                      }}
                    >
                      {empty ? "Add action " + (i + 1) : name}
                    </button>
                  ) : (
                    name
                  )}
                  {review(r) && link(r)}
                  {r.fields.notes && <small>{r.fields.notes}</small>}
                </div>
                {r.fields.date && <small>{format(r.fields.date)}</small>}
              </div>
            );
          })}
        </>
      )}
    </section>
  );
}
