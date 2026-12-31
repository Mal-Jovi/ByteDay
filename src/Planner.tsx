import type { Palette } from "./useTheme";
import { readJournalPhotoCounts } from "./persistence";
import { JournalPhotos } from "./JournalPhotos";
import {
  ArrowUpRight,
  Plus,
  Check,
  ArrowRight,
  PencilSimple,
  GridNine,
  WarningCircle,
} from "./icons";
import { useEffect, useState } from "react";
import {
  useApp,
  Kind,
  Row,
  done,
  format,
  fresh,
  checked,
  titles,
} from "./store";
import { eligible, routineStart } from "./history";
import { ActiveGrid, activeGridGoal } from "./ActiveGrid";
import { Landscape } from "./Landscape";
export type Route =
  | "Today"
  | "Goals"
  | "Goal Grid"
  | "Daily Plan"
  | "Journal"
  | "Progress"
  | "Stats"
  | "Settings";
export type Go = (page: Route, id?: string) => void;
export function Add({
  kind,
  goal = "",
  small = false,
}: {
  kind: Kind;
  goal?: string;
  small?: boolean;
}) {
  const { edit, today } = useApp();
  return (
    <button
      className={small ? "" : "primary"}
      aria-label={small ? "Add " + titles[kind] : undefined}
      onClick={() =>
        edit(
          fresh(kind, {
            ...(kind === "task" ? { date: today } : {}),
            ...(kind === "routine" ? { start: today } : {}),
            ...(goal ? { goal } : {}),
          }),
        )
      }
    >
      <Plus />
      {!small && "New " + titles[kind]}
    </button>
  );
}
export function List({
  kind,
  items,
  goal,
  heading,
  allowAdd = true,
}: {
  heading?: string | false;
  allowAdd?: boolean;
  kind: Kind;
  items: Row[];
  goal?: string;
}) {
  const { toggle, edit, today, find } = useApp();
  const ordered =
    kind === "milestone" || kind === "step"
      ? [...items].sort(byTargetDate)
      : items;
  const entries = ordered.map((row) => {
    const routine = kind === "routine";
    const item = routine ? find(checked(row, today)) : row;
    const review = row.conflicts.length > 0 || item.conflicts.length > 0;
    const future = routine && !eligible(row, today, today);
    return { row, review, future, complete: !review && !future && done(item) };
  });
  return (
    <section>
      {heading !== false && (
        <div className="line">
          <h2>
            {heading ??
              (kind === "milestone" ? "Other goals" : titles[kind] + "s")}
          </h2>
          {items.length > 0 && allowAdd && (
            <small>
              {entries.filter((e) => e.complete).length} /{" "}
              {entries.filter((e) => !e.future && !e.review).length}
            </small>
          )}
          {allowAdd && items.length > 0 && kind !== "step" && (
            <Add kind={kind} small goal={goal} />
          )}
        </div>
      )}
      {entries.map(({ row: r, complete, future, review }) => (
        <div className={"item " + (complete ? "finished" : "")} key={r.id}>
          {review ? (
            <button
              aria-label={"Review " + r.fields.title}
              className="review-log accent"
              onClick={() =>
                edit(r.conflicts.length ? r : find(checked(r, today)))
              }
            >
              <WarningCircle />
            </button>
          ) : (
            <button
              className="box"
              role="checkbox"
              disabled={future}
              aria-checked={complete}
              aria-label={r.fields.title}
              onClick={() => toggle(r)}
            >
              {complete && <Check weight="bold" />}
            </button>
          )}
          <button className="name" onClick={() => edit(r)}>
            {r.fields.title}
          </button>
          {future && <small>Starts {format(routineStart(r))}</small>}
          {r.fields.date && (
            <small
              className={!complete && r.fields.date < today ? "accent" : ""}
            >
              {!complete && r.fields.date < today && "Overdue · "}
              {format(r.fields.date)}
            </small>
          )}
        </div>
      ))}
      {allowAdd && !items.length && kind !== "step" && (
        <button
          className="empty"
          onClick={() =>
            edit(
              fresh(kind, {
                goal: goal || "",
                ...(kind === "task"
                  ? { date: today }
                  : kind === "routine"
                    ? { start: today }
                    : {}),
              }),
            )
          }
        >
          <Plus />
          Add {titles[kind]}
        </button>
      )}
    </section>
  );
}
export function Today({
  go,
  goal,
  palette,
}: {
  go: Go;
  goal: string;
  palette: Palette;
}) {
  const { of, today, edit, find } = useApp();
  const goals = of("goal").filter((g) => !done(g));
  const activeGoal = activeGridGoal(goals, goal);
  const tasks = of("task")
    .filter(
      (t) =>
        t.fields.date &&
        (t.fields.date === today ||
          (t.fields.date < today &&
            (!done(t) || t.conflicts.length || t.fields.completed === today))),
    )
    .sort(byDate);
  const open = tasks.filter((t) => !done(t) || t.conflicts.length);
  const completed = tasks.filter((t) => done(t) && !t.conflicts.length);
  const routines = of("routine").filter((r) => eligible(r, today, today));
  const journal = find(fresh("journal", { date: today }, today));
  const hasReflection = journal.heads.length > 0 && !journal.deleted;
  return (
    <>
      <div className="line today-heading">
        <div>
          <h1>
            Today<span>.</span>
          </h1>
          <small>{format(today, true)}</small>
        </div>
        {activeGoal && (
          <ActiveGrid
            goal={activeGoal}
            open={() => go("Goal Grid", activeGoal.id)}
          />
        )}
        <Add kind="task" />
      </div>
      <div className="panorama" aria-hidden="true">
        <Landscape palette={palette} />
      </div>
      <div className="columns agenda">
        <section>
          <List
            kind="task"
            items={open}
            heading="Today's tasks"
            allowAdd={false}
          />
          {!open.length && (
            <p>
              {completed.length
                ? "All of today’s tasks are complete."
                : of("task").length
                  ? "No tasks due today."
                  : "Add your first task with New task."}
            </p>
          )}
          <CompletedTasks items={completed} />
        </section>
        <List kind="routine" items={routines} />
      </div>
      <div className="line">
        <h2>Goal progress</h2>
        <button onClick={() => go("Goals")}>
          All goals <ArrowRight />
        </button>
      </div>
      {goals.map((g) => (
        <Goal key={g.id} g={g} go={go} />
      ))}
      {!goals.length && (
        <button className="empty" onClick={() => edit(fresh("goal"))}>
          <Plus />
          Create a goal
        </button>
      )}
      <JournalPhotos
        key={journal.id + journal.heads.join(",")}
        journal={hasReflection ? journal.id : null}
        leadingTile={
          <button className="reflection" onClick={() => edit(journal)}>
            <PencilSimple aria-hidden="true" />
            <ArrowUpRight aria-hidden="true" />
            <span>{hasReflection ? "Review" : "Write"} today’s reflection</span>
          </button>
        }
      />
    </>
  );
}
export function Goal({ g, go }: { g: Row; go: Go }) {
  const { of, edit } = useApp();
  const planned = of("step").filter(
    (s) => s.fields.goal === g.id && !s.conflicts.length,
  );
  const count = planned.filter(done).length;
  return (
    <div className="item goal">
      <button className="name" onClick={() => edit(g)}>
        {done(g) && <Check />}
        {g.fields.title}
      </button>
      <small>{g.fields.date && format(g.fields.date)}</small>
      <progress
        value={count}
        max={planned.length || 1}
        aria-label={g.fields.title + " progress"}
        aria-valuetext={
          planned.length
            ? count + " of " + planned.length + " planned actions complete"
            : "No actions planned"
        }
      />
      <small>
        {planned.length
          ? count + " / " + planned.length + " planned"
          : "No actions planned"}
      </small>
      <button
        title="Open goal grid"
        aria-label={"Open planning tree for " + g.fields.title}
        onClick={() => go("Goal Grid", g.id)}
      >
        <GridNine />
      </button>
    </div>
  );
}
export function Goals({ go, goal }: { go: Go; goal: string }) {
  const { of, edit } = useApp();
  const goals = of("goal");
  const active = activeGridGoal(goals, goal);
  return (
    <>
      <div className="line">
        <h1>Goals</h1>
        <Add kind="goal" />
      </div>
      {goals.length ? (
        <ul className="goal-previews" aria-label="Goal grids">
          {goals.map((g) => (
            <li key={g.id}>
              <ActiveGrid
                goal={g}
                active={g.id === active?.id}
                open={() => go("Goal Grid", g.id)}
              />
              <button
                className="edit-goal"
                title="Edit goal"
                aria-label={"Edit goal " + g.fields.title}
                onClick={() => edit(g)}
              >
                <PencilSimple aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p>
          Create a long-term goal, then open its grid to map out the areas you
          want to work on.
        </p>
      )}
      <List kind="milestone" items={of("milestone")} />
    </>
  );
}
function byDate(a: Row, b: Row) {
  return (a.fields.date || "").localeCompare(b.fields.date || "");
}
function byTargetDate(a: Row, b: Row) {
  if (!a.fields.date || !b.fields.date)
    return Number(!a.fields.date) - Number(!b.fields.date);
  return byDate(a, b);
}
function CompletedTasks({ items }: { items: Row[] }) {
  if (!items.length) return null;
  return (
    <details className="completed-tasks">
      <summary>Completed tasks · {items.length}</summary>
      <List kind="task" heading={false} items={items} allowAdd={false} />
    </details>
  );
}
export function Plan() {
  const { of, today } = useApp();
  const tasks = of("task").sort(byDate);
  const groups: Record<string, Row[]> = {
    Overdue: [],
    Today: [],
    Upcoming: [],
    Unscheduled: [],
  };
  const completed: Row[] = [];
  for (const task of tasks) {
    if (done(task) && !task.conflicts.length) {
      completed.push(task);
      continue;
    }
    const date = task.fields.date;
    const group = !date
      ? "Unscheduled"
      : date === today
        ? "Today"
        : date < today
          ? "Overdue"
          : "Upcoming";
    groups[group].push(task);
  }
  return (
    <>
      <div className="line">
        <h1>Daily Plan</h1>
        <Add kind="task" />
      </div>
      {Object.entries(groups).map(
        ([heading, items]) =>
          items.length > 0 && (
            <List
              key={heading}
              kind="task"
              items={items}
              heading={heading}
              allowAdd={false}
            />
          ),
      )}
      {!tasks.length && <p>New tasks appear here by due date.</p>}
      <CompletedTasks items={completed} />
      <List kind="routine" items={of("routine")} />
      <List kind="milestone" items={of("milestone")} />
    </>
  );
}
export function Journal() {
  const { of, edit, editing, today, find } = useApp();
  const [dragging, setDragging] = useState(false);
  const [counts, setCounts] = useState<Record<string, number>>({});
  useEffect(() => {
    if (editing) return;
    let current = true;
    readJournalPhotoCounts()
      .then((result) => {
        if (current) setCounts(result);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [editing]);
  const [day, choose] = useState(today);
  const entries = of("journal").sort((a, b) =>
    b.fields.date.localeCompare(a.fields.date),
  );
  const selected = entries.find((r) => r.fields.date === day);
  const others = entries.filter((r) => r !== selected);
  const prompts = [
    ["wins", "What went well"],
    ["notes", "What got in the way"],
    ["next", "For tomorrow"],
  ] as const;
  return (
    <>
      <div className="line">
        <h1>Journal</h1>
        <input
          type="date"
          aria-label="Reflection date"
          value={day}
          onChange={(e) => choose(e.target.value || today)}
        />
      </div>
      <section
        className={"journal-day" + (dragging ? " is-dragging" : "")}
        aria-label="Selected day"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) {
            e.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={(e) => {
          if (!(
            e.relatedTarget instanceof Node &&
            e.currentTarget.contains(e.relatedTarget)
          ))
            setDragging(false);
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setDragging(false);
          edit(
            selected ?? find(fresh("journal", { date: day }, day)),
            Array.from(e.dataTransfer.files),
          );
        }}
      >
        <h2>{format(day, true)}</h2>
        {selected ? (
          <>
            {selected.fields.rating && (
              <small>Self-assessment · {selected.fields.rating} / 5</small>
            )}
            {prompts.map(
              ([key, label]) =>
                selected.fields[key] && (
                  <div className="journal-answer" key={key}>
                    <strong>{label}</strong>
                    <p>{selected.fields[key]}</p>
                  </div>
                ),
            )}
            <JournalPhotos
              key={selected.id + selected.heads.join(",")}
              journal={selected.id}
            />
          </>
        ) : (
          <p>
            No reflection for this day yet. Write a note or drop a photo here.
          </p>
        )}
        <button
          className="primary"
          onClick={() =>
            edit(selected ?? find(fresh("journal", { date: day }, day)))
          }
        >
          <PencilSimple />
          {selected?.conflicts.length
            ? "Review conflict"
            : selected
              ? "Edit reflection"
              : "Write reflection"}
        </button>
      </section>
      <h2>Past reflections</h2>
      {others.length === 0 && <p>No other reflections yet.</p>}
      {others.map((r) => (
        <button
          className="entry journal-preview"
          key={r.id}
          onClick={() => edit(r)}
        >
          <strong>{format(r.fields.date, true)}</strong>
          {counts[r.id] > 0 && (
            <small>
              {counts[r.id]} {counts[r.id] === 1 ? "photo" : "photos"}
            </small>
          )}
          {r.fields.rating && <small>{r.fields.rating} / 5</small>}
          <span>
            {prompts.map(([key]) => r.fields[key]?.trim()).find(Boolean) ||
              (counts[r.id]
                ? ""
                : r.fields.rating
                  ? "Rated reflection"
                  : "No written reflection")}
          </span>
        </button>
      ))}
    </>
  );
}
