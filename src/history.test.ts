import { describe, expect, it } from "vitest";
import { checked, fresh, type Row } from "./model";
import { eligible, history, percent, routineStart } from "./history";

const today = "2026-03-10";
function mark(r: Row, day: string) {
  const log = checked(r, day);
  log.fields.done = "yes";
  return log;
}
describe("eligible routine days", () => {
  it("scores a new routine only today and has no rate in earlier weeks", () => {
    const r = fresh("routine", { start: today });
    const rows = [r, mark(r, today), mark(r, "2026-03-09")];
    const week = history(rows, today, 1, 0);
    expect(week.score).toEqual({ hits: 1, possible: 1 });
    expect(week.logs[0].results[0].days).toEqual([
      ...Array(6).fill("before"),
      "yes",
    ]);
    const previous = history(rows, today, 1, 1);
    expect(previous.score).toEqual({ hits: 0, possible: 0 });
    expect(percent(previous.score)).toBe("—");
    expect(eligible(r, "2026-03-09", today)).toBe(false);
    expect(eligible(r, "2026-03-11", today)).toBe(false);
  });
  it("uses the local creation date for missing and impossible legacy start dates", () => {
    const r = {
      ...fresh("routine"),
      created: new Date(2026, 2, 8, 23, 59).getTime(),
    };
    expect(routineStart(r)).toBe("2026-03-08");
    r.fields.start = "2026-02-29";
    expect(history([r], today, 1, 0).score.possible).toBe(3);
    r.fields.start = "2026-03-12";
    expect(history([r], today, 1, 0).score.possible).toBe(0);
  });
  it("weights different lengths by day and separates conflicts from misses", () => {
    const a = fresh("routine", { start: "2026-02-11" });
    const b = fresh("routine", { start: today });
    const rows = [
      a,
      b,
      mark(a, "2026-02-11"),
      mark(b, today),
      { ...mark(a, "2026-03-01"), deleted: true },
      { ...mark(a, today), conflicts: ["deletion"] },
      { ...fresh("routine", { start: today }), deleted: true },
      { ...fresh("routine", { start: today }), conflicts: ["start"] },
    ];
    const result = history(rows, today, 4, 0);
    expect(result.score).toEqual({ hits: 2, possible: 28 });
    expect(percent(result.score)).toBe("7%");
    expect(result.logs[0].results[3].days.at(-1)).toBe("review");
    expect(result.periods[0].days[0]).toBe("2026-02-11");
    expect(result.periods[3].days.at(-1)).toBe(today);
    expect(new Set(result.periods.flatMap((p) => p.days)).size).toBe(28);
  });
});
it("uses consecutive local calendar days across leap years and year boundaries", () => {
  expect(history([], "2024-03-03", 1, 0).periods[0].days[3]).toBe("2024-02-29");
  const report = history([], "2026-01-01", 12, 1);
  expect(report.periods.length).toBe(12);
  expect(report.periods.at(-1)?.days.at(-1)).toBe("2025-12-25");
  expect(new Set(report.periods.flatMap((p) => p.days)).size).toBe(84);
});
it("counts current dated completions and ratings within the exact selected interval", () => {
  const complete = { done: "yes", completed: today };
  const rows = [
    fresh("task", complete),
    fresh("step", { ...complete, completed: "2026-03-04" }),
    fresh("milestone", complete),
    fresh("task", { ...complete, done: "no" }),
    fresh("task", { ...complete, completed: "2026-03-03" }),
    { ...fresh("step", complete), deleted: true },
    { ...fresh("milestone", complete), conflicts: ["done"] },
    fresh("journal", { date: today, rating: "5" }),
    fresh("journal", { date: "2026-03-09", rating: "2" }),
    fresh("journal", { date: "2026-03-08", rating: "7" }),
    fresh("journal", { date: "2026-03-03", rating: "4" }),
  ];
  expect(history(rows, today, 1, 0)).toMatchObject({
    task: 1,
    step: 1,
    milestone: 1,
    reflections: 3,
    rating: "3.5",
  });
  expect(history(rows, today, 1, 1)).toMatchObject({
    task: 1,
    step: 0,
    milestone: 0,
    reflections: 1,
    rating: "4.0",
  });
  expect(history(rows, today, 1, 2).rating).toBeNull();
});
