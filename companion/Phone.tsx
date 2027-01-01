import { useState, useEffect, useLayoutEffect, useRef } from "react";
import {
  SunHorizon,
  CheckSquare,
  Target,
  BookOpen,
  SquaresFour,
  CaretRight,
  Check,
  ChartLine,
  ChartBar,
  GearSix,
  Desktop,
  WarningCircle,
} from "../src/icons";
import { type Kind, type Row, format, done } from "../src/model";
import {
  todayAgenda,
  dailyPlan,
  goalProgress,
  byTargetDate,
} from "../src/agenda";
import { eligible, history as progress, percent } from "../src/history";
import { routineStats } from "../src/routineStats";
import { GridShortcut } from "../src/GridShortcut";
import { Landscape } from "../src/Landscape";
import { palettes, type Palette } from "../src/useTheme";
import { GoalGrid } from "./GoalGrid";
import type { Planner, Session } from "./client";
import { PlanEditor, type Editing } from "./PlanEditor";
import {
  writer,
  command,
  details,
  editable,
  gridContext,
  type Grid,
  SaveError,
  type Editable,
  type Command,
  type Draft,
  type Saved,
} from "./edits";
import { Plus } from "../src/icons";
import { Reflection } from "./Reflection";

const tabs = {
  Today: SunHorizon,
  "Daily Plan": CheckSquare,
  Goals: Target,
  Journal: BookOpen,
  More: SquaresFour,
};
const extra = { Progress: ChartBar, Stats: ChartLine, Settings: GearSix };
type Screen = keyof typeof tabs | keyof typeof extra | "Goal Grid";
type Location = {
  page: Screen;
  goal?: string;

  date?: string;
  routine?: string;
  scroll?: number;
};
type Props = {
  planner: Planner;
  visibility: AbortSignal;
  session: Session;
  signOut: () => void;
  expired: () => void;
  retry: () => Promise<void>;
  offline: boolean;
};

function useNavigation() {
  const [place, set] = useState<Location>({ page: "Today" });
  // Only an integer goes into browser history. IDs and selections live in RAM.
  const stack = useRef([place]);
  const position = useRef(0);
  useEffect(() => {
    history.replaceState(0, "");
    const previous = history.scrollRestoration;
    history.scrollRestoration = "manual";
    function pop(event: PopStateEvent) {
      if (event.state === position.current) return;
      stack.current[position.current].scroll = scrollY;
      position.current = stack.current[event.state] ? event.state : 0;
      set({ ...stack.current[position.current] });
    }
    addEventListener("popstate", pop);
    return () => {
      removeEventListener("popstate", pop);
      history.scrollRestoration = previous;
    };
  }, []);
  useLayoutEffect(() => {
    const heading = document.querySelector<HTMLElement>("#phone h1");
    heading?.focus({ preventScroll: true });
    scrollTo(0, place.scroll ?? 0);
  }, [place]);
  function go(page: Screen, options: Partial<Location> = {}) {
    stack.current[position.current].scroll = scrollY;
    const next = { ...place, page, scroll: 0, ...options };
    stack.current.splice(++position.current, Infinity, next);
    history.pushState(position.current, "");
    set(next);
  }
  return { place, go };
}

export function Phone({
  planner,
  visibility,
  session,
  signOut,
  expired,
  retry,
  offline,
}: Props) {
  const full = session.role === "full";
  const api = writer(session, expired);
  const [editing, edit] = useState<Editing>();
  const [drafts, recover] = useState<Draft[]>([]);
  const [notice, tell] = useState("");
  const [failed, unconfirmed] = useState<Command>();
  const [removed, undo] = useState<Saved & { kind: Editable; grid?: Grid }>();
  // Reusing a cleared slot or restoring on desktop supersedes the deletion.
  useEffect(() => {
    if (removed && planner.rows.some((row) => row.id === removed.id))
      undo(undefined);
  }, [removed, planner.rows]);
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const [logDay, pickDay] = useState("");
  const connected = full && !offline && !visibility.aborted;
  useEffect(() => {
    if (!connected || editing) return;
    let current = true;
    api
      .drafts()
      .then((items) => {
        if (current) recover(items);
      })
      .catch(() => {
        if (current) tell("Couldn’t check for recovered drafts.");
      });
    return () => {
      current = false;
    };
  }, [connected, visibility, editing]);
  function open(kind: Editable, row?: Row, linked?: string) {
    if (!connected || lock.current || failed) return;
    tell("");
    edit({
      draft: command(details(kind, planner, row, linked)),
      recovered: false,
    });
  }
  async function apply(request: Command, again = false) {
    if (!connected || lock.current || !navigator.onLine || (failed && !again))
      return;
    lock.current = true;
    setSaving(true);
    tell("Saving…");
    try {
      await api.save(request, retry, again);
      tell(
        planner.sync.phase === "local"
          ? "Saved on desktop"
          : "Saved on desktop · See Settings for sync",
      );
      if (request.change.type === "restore") undo(undefined);
      unconfirmed(undefined);
    } catch (e) {
      const error = e instanceof SaveError ? e : new SaveError("unavailable");
      tell(error.message);
      unconfirmed(error.reason === "unknown" ? request : undefined);
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }
  const disabled = !connected || saving || !!failed;
  function tick(row: Row, date: string, log?: Row) {
    if (row.kind === "routine") {
      void apply(
        command({
          type: "check",
          parent: row.heads[0],
          routine: row.id,
          date,
          expected: log?.heads[0] ?? null,
          done: !log || !done(log),
        }),
      );
    } else if (editable(row)) {
      void apply(
        command({
          type: "complete",
          grid: gridContext(planner, row),
          kind: row.kind,
          id: row.id,
          expected: row.heads[0],
          done: !done(row),
        }),
      );
    }
  }
  function add(kind: Editable, linked?: string) {
    return (
      <button
        key={kind}
        disabled={disabled}
        onClick={() => open(kind, undefined, linked)}
      >
        <Plus />
        New {kind === "milestone" ? "other goal" : kind}
      </button>
    );
  }
  const { place, go } = useNavigation();
  const { page } = place;
  const [palette, choose] = useState<Palette>("evergreen");
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.palette = palette;
    const system = matchMedia("(prefers-color-scheme: dark)");
    function apply() {
      root.dataset.theme = system.matches ? "dark" : "light";
    }
    apply();
    system.addEventListener("change", apply);
    return () => system.removeEventListener("change", apply);
  }, [palette]);
  const { day, rows, sync } = planner;
  const byKind = new Map<Kind, Row[]>();
  for (const row of rows) {
    if (!byKind.has(row.kind)) byKind.set(row.kind, []);
    byKind.get(row.kind)!.push(row);
  }
  const of = (kind: Kind) => byKind.get(kind) ?? [];
  const agenda = todayAgenda(of, day, place.goal ?? "");
  const plan = dailyPlan(of, day);
  const goal = of("goal").find((g) => g.id === place.goal);
  const checks = new Map(
    of("check")
      .filter((c) => c.fields.date === day)
      .map((c) => [c.fields.routine, c]),
  );
  const top = page === "Goal Grid" ? "Goals" : page in extra ? "More" : page;
  const openGrid = (goal: Row) => go("Goal Grid", { goal: goal.id });

  function list(title: string, items: Row[], empty?: string) {
    if (!items.length && !empty) return null;
    return (
      <section key={title}>
        <h2>
          {title}
          <small>{items.length}</small>
        </h2>
        {!items.length && <p>{empty}</p>}
        {items.map((r) => {
          const routine = r.kind === "routine";
          const log = routine ? checks.get(r.id) : r;
          const review = r.conflicts.length || log?.conflicts.length;
          const future = routine && !eligible(r, day, day);
          const finished = !review && !future && log && done(log);
          const date = future ? r.fields.start : r.fields.date;
          const parent = of("goal").find((g) => g.id === r.fields.goal);
          return (
            <div key={r.id} className={"line" + (finished ? " finished" : "")}>
              {full && editable(r) && !review && !future ? (
                <button
                  className="tick"
                  role="checkbox"
                  aria-label={r.fields.title}
                  aria-checked={!!finished}
                  disabled={disabled}
                  onClick={() => tick(r, day, log)}
                >
                  <span className={"mark" + (routine ? " round" : "")}>
                    {finished && <Check weight="bold" />}
                  </span>
                </button>
              ) : (
                <span
                  className={"mark" + (routine ? " round" : "")}
                  role="img"
                  aria-label={
                    review ? "Review" : finished ? "Complete" : "Open"
                  }
                >
                  {review ? (
                    <WarningCircle />
                  ) : finished ? (
                    <Check weight="bold" />
                  ) : null}
                </span>
              )}
              <div>
                {full && editable(r) && !r.conflicts.length ? (
                  <button
                    className="edit-name"
                    disabled={disabled}
                    onClick={() => open(r.kind, r)}
                  >
                    {r.fields.title}
                  </button>
                ) : (
                  <span>{r.fields.title}</span>
                )}
                {review ? <small>Review on desktop</small> : null}
                {parent && <small>{parent.fields.title}</small>}
                {r.fields.notes && <small>{r.fields.notes}</small>}
              </div>
              {date && (
                <small className={date < day && !finished ? "late" : ""}>
                  {future ? "Starts " : ""}
                  {date === day ? "Today" : format(date)}
                </small>
              )}
            </div>
          );
        })}
      </section>
    );
  }
  function goals(items: Row[]) {
    return (
      <section>
        <h2>
          Goal progress<small>{items.length}</small>
        </h2>
        {!items.length && <p>No active goals.</p>}
        {items.map((g) => {
          const { planned, count } = goalProgress(of, g);
          return (
            <div key={g.id}>
              {page === "Goals" ? (
                <GridShortcut
                  steps={of("step")}
                  goal={g}
                  active={g.id === agenda.activeGoal?.id}
                  open={() => openGrid(g)}
                />
              ) : (
                <button className="line" onClick={() => openGrid(g)}>
                  <div>
                    <strong>{g.fields.title}</strong>
                    <small>
                      {g.conflicts.length
                        ? "Review on desktop · "
                        : done(g)
                          ? "Completed · "
                          : ""}
                      {count} of {planned.length} actions
                      {g.fields.date ? " · " + format(g.fields.date) : ""}
                    </small>
                    <progress
                      aria-label={g.fields.title + " progress"}
                      max={planned.length || 1}
                      value={count}
                    />
                  </div>
                  <CaretRight />
                </button>
              )}
              {page === "Goals" && (
                <>
                  {g.conflicts.length > 0 && <small>Review on desktop</small>}
                  {g.fields.date && (
                    <small>Target · {format(g.fields.date)}</small>
                  )}
                  {g.fields.notes && <small>{g.fields.notes}</small>}
                  {full && !g.conflicts.length && (
                    <div className="goal-tools">
                      <button
                        disabled={disabled}
                        onClick={() => open("goal", g)}
                      >
                        Edit goal
                      </button>
                      <button disabled={disabled} onClick={() => tick(g, day)}>
                        {done(g) ? "Reopen goal" : "Complete goal"}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })}
      </section>
    );
  }
  function grid(g: Row) {
    const milestones = of("milestone")
      .filter((r) => r.fields.goal === g.id)
      .sort(byTargetDate);
    return (
      <>
        <GoalGrid
          key={g.id}
          goal={g}
          goals={of("goal")}
          areas={of("area")}
          steps={of("step")}
          progress={goalProgress(of, g)}
          select={openGrid}
          full={full}
          disabled={disabled}
          editing={!!editing}
          edit={(r) => {
            if (editable(r)) open(r.kind, r);
          }}
          tick={(r) => tick(r, day)}
        />
        {list("Other goals", milestones)}
        {full && !g.conflicts.length && (
          <div className="new-items">{add("milestone", g.id)}</div>
        )}
      </>
    );
  }
  function report() {
    const summary = progress(rows, day, 1, 0);
    if (page === "Progress")
      return (
        <>
          <h2>Last seven days</h2>
          {Object.entries({
            "Routine completion": percent(summary.score),
            "Tasks completed": summary.task,
            "Goal actions": summary.step,
            "Other goals": summary.milestone,
            Reflections: summary.reflections,
            "Average rating": summary.rating ?? "—",
          }).map(([label, value]) => (
            <div key={label} className="line">
              <div>{label}</div>
              <strong>{value}</strong>
            </div>
          ))}
          {goals(of("goal"))}
          {full && (
            <>
              <h2>Routine check-ins</h2>
              <label>
                Check-in date
                <input
                  type="date"
                  max={day}
                  value={logDay || day}
                  onChange={(e) => pickDay(e.target.value)}
                />
              </label>
              {of("routine")
                .filter((r) => eligible(r, logDay || day, day))
                .map((r) => {
                  const log = of("check").find(
                    (c) =>
                      c.fields.date === (logDay || day) &&
                      c.fields.routine === r.id,
                  );
                  const conflict = r.conflicts.length || log?.conflicts.length;
                  return (
                    <button
                      key={r.id}
                      className="line"
                      role="checkbox"
                      aria-checked={!!log && done(log)}
                      disabled={disabled || !!conflict}
                      onClick={() => tick(r, logDay || day, log)}
                    >
                      <span className="mark round">
                        {log && done(log) && <Check />}
                      </span>
                      {r.fields.title}
                      {conflict ? " · Review on desktop" : ""}
                    </button>
                  );
                })}
            </>
          )}
          <h2>Routines</h2>
          {summary.logs.map((log) => (
            <button
              className="line"
              key={log.routine.id}
              onClick={() => go("Stats", { routine: log.routine.id })}
            >
              <div>{log.routine.fields.title}</div>
              {percent(log)}
              <CaretRight />
            </button>
          ))}
        </>
      );
    const routines = of("routine");
    const routine = routines.find((r) => r.id === place.routine) ?? routines[0];
    if (!routine) return <p>No routines yet.</p>;
    const stats = routineStats(rows, routine, day);
    return (
      <>
        <label>
          Routine
          <select
            value={routine.id}
            onChange={(e) => go(page, { routine: e.target.value })}
          >
            {routines.map((r) => (
              <option key={r.id} value={r.id}>
                {r.fields.title}
              </option>
            ))}
          </select>
        </label>
        <h2>
          Year to date<small>{percent(stats.summary)}</small>
        </h2>
        <p>
          {stats.summary.hits} of {stats.summary.possible} eligible days
        </p>
        {stats
          .trend("Year", [Number(day.slice(0, 4))], 0)[0]
          .periods.map((m) => (
            <div key={m.first} className="line">
              {format(m.first).split(" ")[0]}
              <div>
                <progress
                  aria-label={format(m.first)}
                  value={m.hits}
                  max={m.possible || 1}
                />
              </div>
              {percent(m)}
            </div>
          ))}
      </>
    );
  }
  return (
    <>
      <main>
        <header>
          <SunHorizon size={25} />
          ByteDay
          <button onClick={() => go("Settings")}>
            <Desktop />
            {full ? "Full planner" : "Read only"}
          </button>
        </header>
        <h1 tabIndex={-1}>
          {page}
          <span>.</span>
        </h1>
        <small>{format(day, true)}</small>
        {full && (
          <>
            {(page === "Today" || page === "Daily Plan") && (
              <div className="new-items">
                {add("task")}
                {add("routine")}
                {page === "Daily Plan" && add("milestone")}
              </div>
            )}
            <div className="feedback" role="status">
              {notice}
              {failed && (
                <button disabled={saving} onClick={() => apply(failed, true)}>
                  Check and retry
                </button>
              )}
              {removed && (
                <button
                  disabled={disabled}
                  onClick={() =>
                    apply(
                      command({
                        type: "restore",
                        id: removed.id,
                        kind: removed.kind,
                        expected: removed.revision,
                        grid: removed.grid,
                      }),
                    )
                  }
                >
                  Undo deletion
                </button>
              )}
            </div>
            {!editing &&
              drafts.map((d) => (
                <button
                  className="line"
                  key={d.change.editor}
                  disabled={disabled}
                  onClick={() => edit({ draft: d, recovered: true })}
                >
                  Resume draft · {d.change.title || d.change.kind}
                </button>
              ))}
          </>
        )}
        {page === "Today" && (
          <>
            <div className="art" aria-hidden="true">
              <Landscape palette={palette} />
            </div>
            {agenda.activeGoal && (
              <GridShortcut
                goal={agenda.activeGoal}
                steps={of("step")}
                open={() => openGrid(agenda.activeGoal!)}
              />
            )}
            {list(
              "Today’s tasks",
              agenda.open,
              agenda.completed.length
                ? "All of today’s tasks are complete."
                : "No tasks due today.",
            )}
            {agenda.completed.length > 0 && (
              <details>
                <summary>Completed tasks · {agenda.completed.length}</summary>
                {list("Completed", agenda.completed)}
              </details>
            )}
            {list("Routines", agenda.routines, "No routines scheduled today.")}
            {goals(agenda.goals)}
          </>
        )}
        {page === "Daily Plan" && (
          <>
            {Object.entries(plan.groups).map(([name, items]) =>
              list(
                name,
                items,
                name === "Today" ? "No tasks due today." : undefined,
              ),
            )}
            {plan.completed.length > 0 && (
              <details>
                <summary>Completed tasks · {plan.completed.length}</summary>
                {list("Completed", plan.completed)}
              </details>
            )}
            {list("Routines", of("routine"))}
            {list("Other goals", of("milestone").sort(byTargetDate))}
          </>
        )}
        {page === "Goals" && (
          <>
            {full && (
              <div className="new-items">
                {add("goal")}
                {add("milestone")}
              </div>
            )}
            {goals(of("goal"))}
            {list("Other goals", of("milestone").sort(byTargetDate))}
          </>
        )}
        {page === "Goal Grid" &&
          (goal ? grid(goal) : <p>This goal is no longer available.</p>)}
        {(page === "Today" || page === "Journal") && (
          <Reflection
            api={full ? api : undefined}
            disabled={disabled}
            visibility={visibility}
            key={page}
            planner={planner}
            today={page === "Today"}
            date={page === "Today" ? day : place.date || day}
            select={(date) => go("Journal", { date })}
            expired={expired}
            retry={retry}
          />
        )}
        {page === "More" &&
          Object.entries(extra).map(([name, Icon]) => (
            <button
              key={name}
              className="line"
              onClick={() => go(name as Screen)}
            >
              <Icon />
              <div>{name}</div>
              <CaretRight />
            </button>
          ))}
        {(page === "Progress" || page === "Stats") && report()}
        {page === "Settings" && (
          <>
            <label>
              Palette
              <select
                value={palette}
                onChange={(e) => choose(e.target.value as Palette)}
              >
                {Object.entries(palettes).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <h2>Desktop sync</h2>
            <p>
              {sync.phase === "local"
                ? "Local planner"
                : sync.phase + " · " + sync.pending + " pending"}
              {sync.compact ? " · Compact sync " + sync.compact : ""}
            </p>
            <h2>Browser access</h2>
            <p>
              {session.role === "full" ? "Full planner" : "View only"} access
              expires {new Date(session.expires * 1000).toLocaleString()} or
              when the host stops.{" "}
              {full
                ? "You can edit tasks, routines, check-ins, goals, grid actions, other goals, journal entries and photos."
                : "This browser has read-only access."}
            </p>
            <button className="primary" onClick={signOut}>
              Sign out
            </button>
          </>
        )}
      </main>
      {editing && full && (
        <PlanEditor
          editing={editing}
          api={api}
          planner={planner}
          visibility={visibility}
          offline={offline}
          refresh={retry}
          finish={(result) => {
            if (result) {
              const { grid, kind } = editing.draft.change;
              undo({
                ...result,
                kind,
                grid: grid && { ...grid, reuse: false },
              });
              tell("Deleted on desktop");
            }
            edit(undefined);
            recover([]);
          }}
        />
      )}
      <nav aria-label="Planner">
        {Object.entries(tabs).map(([name, Icon]) => (
          <button
            key={name}
            aria-current={top === name ? "page" : undefined}
            onClick={() => go(name as Screen)}
          >
            <Icon size={23} weight={top === name ? "fill" : "regular"} />
            {name}
          </button>
        ))}
      </nav>
    </>
  );
}
