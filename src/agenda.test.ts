import { it, expect } from "vitest";
import { todayAgenda, dailyPlan, goalProgress } from "./agenda";
import { fresh, type Kind } from "./model";
import { loadPlanner } from "../companion/client";

it("counts overdue work completed on the host day, conflicts, and only eligible routines", () => {
  const today = "2026-03-08";
  const old = "2026-03-07";
  const goal = fresh("goal");
  const due = fresh("task", { date: today });
  const complete = fresh("task", { date: old, done: "yes", completed: today });
  const disputed = {
    ...fresh("task", { date: old, done: "yes" }),
    conflicts: ["review"],
  };
  const undated = fresh("task");
  const routine = fresh("routine", { start: today });
  const rows = [
    goal,
    due,
    complete,
    disputed,
    undated,
    routine,
    fresh("routine", { start: "2026-03-09" }),
    fresh("task", { date: old, done: "yes", completed: old }),
    fresh("step", { goal: goal.id, done: "yes" }),
    { ...fresh("step", { goal: goal.id }), conflicts: ["review"] },
  ];
  const of = (k: Kind) => rows.filter((r) => r.kind === k);
  const agenda = todayAgenda(of, today, "missing");
  expect(agenda.activeGoal).toBe(goal);
  expect(agenda.open).toEqual([disputed, due]);
  expect(agenda.completed).toEqual([complete]);
  expect(agenda.routines).toEqual([routine]);
  expect(dailyPlan(of, today).groups.Unscheduled).toEqual([undated]);
  expect(goalProgress(of, goal).planned).toHaveLength(1);
});

it("publishes whole snapshots only and rejects an inconsistent continuation", async () => {
  const one = { ...fresh("task"), conflict: false, revision: "new" };
  const two = { ...fresh("routine"), conflict: true, revision: "other" };
  const first = {
    day: "2026-11-01",
    role: "view",
    cursor: "a",
    reset: true,
    next: 1,
    changes: [one],
  };
  const last = { ...first, next: null, changes: [two] };
  const pages =
    (...responses: unknown[]) =>
    async <T>() =>
      responses.shift() as T;
  await expect(
    loadPlanner(pages(first, { ...last, cursor: "b" })),
  ).rejects.toBe(409);
  const all = await loadPlanner(pages(first, last));
  expect(all.rows).toHaveLength(2);
  const delta = await loadPlanner(
    pages({
      ...last,
      reset: false,
      changes: [{ removed: one.id }],
      day: "2026-11-02",
    }),
    all,
  );
  expect(delta.rows).toHaveLength(1);
  expect(delta.rows[0].conflicts).toHaveLength(1);
  expect(delta.day).toBe("2026-11-02");
  expect(
    (await loadPlanner(pages({ ...last, changes: [] }), delta)).rows,
  ).toEqual([]);
  expect(all.rows).toHaveLength(2);
});
