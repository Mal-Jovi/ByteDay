import {
  ArrowUpRight,
  Plus,
  Check,
  ArrowRight,
  PencilSimple,
  GridNine,
  WarningCircle,
} from "./icons";
import { useState } from "react";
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
import { Landscape } from "./Landscape";
export type Route =
  | "Overview"
  | "Goals"
  | "Goal grid"
  | "Daily plan"
  | "Journal"
  | "Progress"
  | "Settings";
export type Go = (page: Route, goal?: string) => void;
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
      aria-label={small ? "Add " + kind : undefined}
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
      {!small && "New " + kind}
    </button>
  );
}
export function List({
  kind,
  items,
  goal,
}: {
  kind: Kind;
  items: Row[];
  goal?: string;
}) {
  const { toggle, edit, today, find } = useApp();
  const entries = items.map((row) => {
    const routine = kind === "routine";
    const item = routine ? find(checked(row, today)) : row;
    const review = row.conflicts.length > 0 || item.conflicts.length > 0;
    const future = routine && !eligible(row, today, today);
    return { row, review, future, complete: !review && !future && done(item) };
  });
  return (
    <section>
      <div className="line">
        <h2>{kind === "step" ? "Action steps" : titles[kind] + "s"}</h2>
        <small>
          {entries.filter((e) => e.complete).length} /{" "}
          {entries.filter((e) => !e.future && !e.review).length}
        </small>
        {kind !== "step" && <Add kind={kind} small goal={goal} />}
      </div>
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
              {format(r.fields.date)}
            </small>
          )}
        </div>
      ))}
      {!items.length && kind !== "step" && (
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
          Add a {titles[kind]}
        </button>
      )}
    </section>
  );
}
export function Overview({ go, dark }: { go: Go; dark: boolean }) {
  const { of, today, edit, find } = useApp();
  const goals = of("goal").filter((g) => !done(g));
  const tasks = of("task").filter(
    (t) =>
      !t.fields.date ||
      t.fields.date === today ||
      (!done(t) && t.fields.date < today),
  );
  const journal = find(fresh("journal", { date: today }, today));
  return (
    <>
      <div className="line">
        <h1>
          Today<span>.</span>
        </h1>
        <Add kind="task" />
      </div>
      <div className="panorama">
        <Landscape dark={dark} />
        <div>
          <div className="eyebrow">{format(today, true)}</div>
          <h2>{goals[0]?.fields.title || "Set your first goal"}</h2>
          {goals.length ? (
            <button onClick={() => go("Goal grid", goals[0].id)}>
              View goal grid <ArrowUpRight />
            </button>
          ) : (
            <button onClick={() => edit(fresh("goal"))}>
              Create a goal <ArrowRight />
            </button>
          )}
        </div>
      </div>
      <div className="columns">
        <List kind="routine" items={of("routine")} />
        <List kind="task" items={tasks} />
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
        <p>
          Add a goal to start your planning tree and track completed actions
          here.
        </p>
      )}
      <button className="reflection" onClick={() => edit(journal)}>
        <PencilSimple />
        {journal.heads.length ? "Review" : "Write"} today’s reflection{" "}
        <ArrowUpRight />
      </button>
    </>
  );
}
export function Goal({ g, go }: { g: Row; go: Go }) {
  const { of, edit } = useApp();
  const count = of("step").filter(
    (s) => s.fields.goal === g.id && !s.conflicts.length && done(s),
  ).length;
  return (
    <div className="item goal">
      <button className="name" onClick={() => edit(g)}>
        {done(g) && <Check />}
        {g.fields.title}
      </button>
      <small>{g.fields.date && format(g.fields.date)}</small>
      <progress
        value={count}
        max={64}
        aria-label={g.fields.title + " progress"}
        aria-valuetext={count + " of 64 actions completed"}
      />
      <small>{count} / 64</small>
      <button
        title="Open planning tree"
        aria-label={"Open planning tree for " + g.fields.title}
        onClick={() => go("Goal grid", g.id)}
      >
        <GridNine />
      </button>
    </div>
  );
}
export function Goals({ go }: { go: Go }) {
  const { of } = useApp();
  return (
    <>
      <div className="line">
        <h1>Goals</h1>
        <Add kind="goal" />
      </div>
      {of("goal").map((g) => (
        <div key={g.id}>
          <Goal g={g} go={go} />
          <p>{g.fields.notes}</p>
        </div>
      ))}
      {!of("goal").length && (
        <p>
          Create a long-term goal, then open its grid to map out the areas you
          want to work on.
        </p>
      )}
      <List kind="milestone" items={of("milestone")} />
    </>
  );
}
export function Plan() {
  const { of } = useApp();
  return (
    <>
      <h1>Daily plan</h1>
      <List kind="routine" items={of("routine")} />
      <List
        kind="task"
        items={of("task").sort((a, b) =>
          (a.fields.date || "").localeCompare(b.fields.date || ""),
        )}
      />
      <List kind="milestone" items={of("milestone")} />
    </>
  );
}
export function Journal() {
  const { of, edit, today, find } = useApp();
  const [day, choose] = useState(today);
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
        <button
          className="primary"
          onClick={() => edit(find(fresh("journal", { date: day }, day)))}
        >
          <PencilSimple />
          Reflect
        </button>
      </div>
      {!of("journal").length && (
        <p>
          Reflect on what went well, what got in the way, and what you’ll try
          tomorrow.
        </p>
      )}
      {of("journal")
        .sort((a, b) => b.fields.date.localeCompare(a.fields.date))
        .map((r) => (
          <button className="entry" key={r.id} onClick={() => edit(r)}>
            <h2>{format(r.fields.date, true)}</h2>
            <small>
              {r.fields.rating &&
                "Self-assessment · " + r.fields.rating + " / 5"}
            </small>
            <p>
              {[r.fields.wins, r.fields.notes, r.fields.next]
                .filter(Boolean)
                .join("\n")}
            </p>
          </button>
        ))}
    </>
  );
}
