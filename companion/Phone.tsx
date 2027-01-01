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
import { areas } from "../src/gridLayout";
import type { Planner, Session } from "./client";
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
  area?: number;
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
  retry: () => void;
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
}: Props) {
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
  const openGrid = (goal: Row) =>
    go("Goal Grid", { goal: goal.id, area: undefined });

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
              <span
                className={"mark" + (routine ? " round" : "")}
                role="img"
                aria-label={review ? "Review" : finished ? "Complete" : "Open"}
              >
                {review ? (
                  <WarningCircle />
                ) : finished ? (
                  <Check weight="bold" />
                ) : null}
              </span>
              <div>
                <span>{r.fields.title}</span>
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
            <button key={g.id} className="line" onClick={() => openGrid(g)}>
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
          );
        })}
      </section>
    );
  }
  function grid(g: Row) {
    const blocks = of("area").filter((r) => r.fields.goal === g.id);
    const steps = of("step").filter((r) => r.fields.goal === g.id);
    const name = (n: number) =>
      blocks.find((r) => r.fields.slot === String(n))?.fields.title ||
      "Area " + (areas.indexOf(n) + 1);
    const actions = (n: number) =>
      steps.filter((s) => s.fields.slot.startsWith(n + "-")).sort(byTargetDate);
    const selected = place.area ?? areas.find((n) => actions(n).length) ?? 0;
    return (
      <>
        <h2>{g.fields.title}</h2>
        <p>{g.fields.notes}</p>
        <div className="areas">
          {Array.from({ length: 9 }, (_, n) =>
            n === 4 ? (
              <strong key={n}>{g.fields.title}</strong>
            ) : (
              <button
                key={n}
                aria-pressed={selected === n}
                onClick={() => go(page, { area: n, scroll: scrollY })}
              >
                {name(n)}
                <small>{actions(n).length} actions</small>
              </button>
            ),
          )}
        </div>
        {list(name(selected), actions(selected), "No actions in this area.")}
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
            Read only
          </button>
        </header>
        <h1 tabIndex={-1}>
          {page}
          <span>.</span>
        </h1>
        <small>{format(day, true)}</small>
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
            {list("Completed tasks", agenda.completed)}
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
            {list("Completed tasks", plan.completed)}
            {list("Routines", of("routine"))}
            {list("Other goals", of("milestone").sort(byTargetDate))}
          </>
        )}
        {page === "Goals" && (
          <>
            {goals(of("goal"))}
            {list("Other goals", of("milestone").sort(byTargetDate))}
          </>
        )}
        {page === "Goal Grid" &&
          (goal ? grid(goal) : <p>This goal is no longer available.</p>)}
        {(page === "Today" || page === "Journal") && (
          <Reflection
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
              when the host stops. Editing is unavailable in this preview.
            </p>
            <button className="primary" onClick={signOut}>
              Sign out
            </button>
          </>
        )}
      </main>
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
