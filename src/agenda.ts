import { done, type Row, type Kind } from "./model";
import { eligible } from "./history";
type Records = (kind: Kind) => Row[];
export function activeGridGoal(goals: Row[], selected: string) {
  return (
    goals.find((g) => g.id === selected && !done(g)) ??
    goals.find((g) => !done(g))
  );
}

function byDate(a: Row, b: Row) {
  return (a.fields.date || "").localeCompare(b.fields.date || "");
}
export function byTargetDate(a: Row, b: Row) {
  if (!a.fields.date || !b.fields.date)
    return Number(!a.fields.date) - Number(!b.fields.date);
  return byDate(a, b);
}
export const prompts = [
  ["wins", "What went well"],
  ["notes", "What got in the way"],
  ["next", "For tomorrow"],
] as const;
export function todayAgenda(of: Records, today: string, goal: string) {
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
  return { goals, activeGoal, open, completed, routines };
}
export function dailyPlan(of: Records, today: string) {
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
  return { groups, completed, tasks };
}
export function goalProgress(of: Records, g: Row) {
  const planned = of("step").filter(
    (s) => s.fields.goal === g.id && !s.conflicts.length,
  );
  const count = planned.filter(done).length;
  return { planned, count };
}
