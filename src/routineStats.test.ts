import { expect, it } from "vitest";
import { checked, fresh, type Row } from "./model";
import { history } from "./history";
import { percentChange, rate, routineStats } from "./routineStats";

function mark(routine: Row, day: string) {
  const row = checked(routine, day);
  row.fields.done = "yes";
  return row;
}

it("uses the same 12 trailing weeks and eligibility as Progress", () => {
  const routine = fresh("routine", { start: "2026-03-01" });
  const other = fresh("routine", { start: "2025-01-01" });
  const rows = [
    routine,
    other,
    mark(other, "2026-03-11"),
    mark(routine, "2026-02-28"),
    mark(routine, "2026-03-01"),
    mark(routine, "2026-03-08"),
    mark(routine, "2026-03-14"),
    mark(routine, "2026-03-15"),
    { ...mark(routine, "2026-03-09"), deleted: true },
    { ...mark(routine, "2026-03-10"), conflicts: ["done"] },
    { ...mark(routine, "2026-03-12"), deleted: true, conflicts: ["deletion"] },
    checked(routine, "2026-03-13"),
  ];
  const today = "2026-03-14";
  const stats = routineStats(rows, routine, today);
  const weeks = Array.from(
    { length: 12 },
    (_, i) => stats.trend("Week", [2026], 11 - i)[0].current,
  );
  expect(stats.trend("Week", [2026], 0)[0].previous).toEqual(weeks[10]);
  const progress = history(rows, today, 12, 0).logs[0].results;
  expect(weeks).toHaveLength(12);
  weeks.forEach(({ hits, possible }, i) => {
    expect(progress[i]).toMatchObject({ hits, possible });
  });
  expect(stats.summary).toMatchObject({ hits: 3, possible: 12 });
  expect(weeks[11]).toEqual({
    first: "2026-03-08",
    last: today,
    hits: 2,
    possible: 5,
  });
  expect(percentChange(weeks[11], weeks[10])).toBe(180);
  expect(percentChange(weeks[10], weeks[11])).toBe(-64.3);
  expect(percentChange(weeks[10], weeks[9])).toBeNull();
});

it("weights the daily rate by eligible days and includes empty and partial months", () => {
  const routine = fresh("routine", { start: "2026-01-30" });
  const rows = [
    routine,
    mark(routine, "2026-01-30"),
    mark(routine, "2026-03-02"),
  ];
  const { summary, hasPriorYear, monthlyAverage, trend } = routineStats(
    rows,
    routine,
    "2026-03-02",
  );
  const [{ current, previous: previousMonth }] = trend("Month", [2026], 0);
  expect(rate(summary)).toBe(6.25);
  expect(monthlyAverage).toBe(2 / 3);
  expect(previousMonth).toEqual({
    first: "2026-02-01",
    last: "2026-02-02",
    hits: 0,
    possible: 2,
  });
  expect(percentChange(current, previousMonth!)).toBe("from-zero");
  expect(hasPriorYear).toBe(false);
});

it("distinguishes a zero completion rate from a period before tracking", () => {
  const routine = fresh("routine", { start: "2026-03-31" });
  const { summary, trend, monthlyAverage } = routineStats(
    [routine],
    routine,
    "2026-03-31",
  );
  const previousMonth = trend("Month", [2026], 0)[0].previous!;
  expect(previousMonth.last).toBe("2026-02-28");
  expect(rate(previousMonth)).toBeNull();
  expect(rate(summary)).toBe(0);
  expect(monthlyAverage).toBe(0);
  const upcoming = routineStats([routine], routine, "2026-03-30");
  expect(upcoming.monthlyAverage).toBeNull();
  expect(rate(upcoming.summary)).toBeNull();
});

it("compares January with December and waits for more than a year of tracking", () => {
  const r = fresh("routine", { start: "2025-01-03" });
  const rows = [
    r,
    mark(r, "2025-01-03"),
    mark(r, "2025-01-05"),
    mark(r, "2025-12-04"),
  ];
  expect(routineStats(rows, r, "2026-01-03").hasPriorYear).toBe(false);
  const { trend } = routineStats(rows, r, "2026-01-04");
  const previousMonth = trend("Month", [2026], 0)[0].previous;
  const [{ current, previous }] = trend("Year", [2026], 0);
  expect(previousMonth).toEqual({
    first: "2025-12-01",
    last: "2025-12-04",
    hits: 1,
    possible: 4,
  });
  expect(previous).toEqual({
    first: "2025-01-01",
    last: "2025-01-04",
    hits: 1,
    possible: 2,
  });
  expect(percentChange(current, previous!)).toBe(-100);
});

it("stops at February 28 in a non-leap year and counts leap days in completed months", () => {
  const r = fresh("routine", { start: "2020-01-01" });
  const rows = [r, mark(r, "2024-02-29"), mark(r, "2023-03-01")];
  const [{ current, previous }] = routineStats(rows, r, "2024-02-29").trend(
    "Year",
    [2024],
    0,
  );
  expect(current).toMatchObject({ possible: 60, hits: 1 });
  expect(previous).toMatchObject({
    last: "2023-02-28",
    possible: 59,
    hits: 0,
  });
  expect(
    routineStats(rows, r, "2025-03-01").trend("Year", [2025], 0)[0].previous,
  ).toMatchObject({
    possible: 61,
    hits: 1,
  });
});

it("offers every tracked year and opens full historical years when this year is hidden", () => {
  const r = fresh("routine", { start: "2023-10-16" });
  const rows = [
    r,
    mark(r, "2023-10-16"),
    mark(r, "2025-12-31"),
    mark(r, "2026-03-08"),
  ];
  const stats = routineStats(rows, r, "2026-03-07");
  expect(stats.years).toEqual([2026, 2025, 2024, 2023]);
  const [current, prior] = stats.trend("Year", [2026, 2025], 0);
  expect(current.current).toEqual(stats.summary);
  expect(prior.current).toEqual(current.previous);
  const [last, first] = stats.trend("Year", [2025, 2023], 0);
  expect(last.periods[11]).toMatchObject({ hits: 1, last: "2025-12-31" });
  expect(first.periods[8].possible).toBe(0);
  expect(first.periods[9]).toMatchObject({ hits: 1, possible: 16 });
});

it("charts trailing weeks across New Year and daily check-ins in leap and ordinary months", () => {
  const r = fresh("routine", { start: "2023-01-01" });
  const rows = [r, mark(r, "2024-02-29")];
  const january = routineStats(rows, r, "2026-01-03");
  const days = january.trend("Week", [2026], 0)[0].periods;
  expect(days).toHaveLength(7);
  expect(days[0].first).toBe("2025-12-28");
  expect(days[6].last).toBe("2026-01-03");
  const march = routineStats(rows, r, "2026-03-11");
  const [current, leap] = march.trend("Month", [2026, 2024], 1);
  expect(current.periods).toHaveLength(28);
  expect(leap.periods[28]).toMatchObject({
    first: "2024-02-29",
    hits: 1,
    possible: 1,
  });
  expect(march.trend("Month", [2026], 0)[0].periods).toHaveLength(11);
  expect(march.trend("Week", [2026], 1)[0].periods.at(-1)?.last).toBe(
    "2026-03-04",
  );
});

it("splits quarters into non-overlapping weeks and caps the last one at the cutoff", () => {
  const r = fresh("routine", { start: "2022-01-01" });
  const stats = routineStats([r], r, "2026-10-03");
  const [current] = stats.trend("Quarter", [2026], 0);
  expect(current.periods).toEqual([
    { first: "2026-10-01", last: "2026-10-03", hits: 0, possible: 3 },
  ]);
  const [summer] = stats.trend("Quarter", [2026], 1);
  expect(summer.periods[0].first).toBe("2026-07-01");
  expect(summer.periods.at(-1)).toMatchObject({
    last: "2026-09-30",
    possible: 1,
  });
  const winter = stats.trend("Quarter", [2026, 2024], 3);
  expect(
    winter.map((s) => s.periods.reduce((n, p) => n + p.possible, 0)),
  ).toEqual([90, 91]);
});

it("compares rates relative to the previous rate and handles zero baselines", () => {
  const before = { hits: 4, possible: 10 };
  const after = { hits: 3, possible: 5 };
  const zero = { hits: 0, possible: 7 };
  expect(percentChange(after, before)).toBe(50);
  expect(percentChange(before, after)).toBe(-33.3);
  expect(percentChange(zero, before)).toBe(-100);
  expect(percentChange(after, zero)).toBe("from-zero");
  expect(percentChange(zero, zero)).toBe(0);
  expect(percentChange(before, { hits: 2, possible: 5 })).toBe(0);
  expect(percentChange({ hits: 0, possible: 0 }, before)).toBeNull();
});

it("matches previous calendar quarters across year boundaries, paging and short months", () => {
  const r = fresh("routine", { start: "2021-01-01" });
  const stats = routineStats(
    [r, mark(r, "2025-11-30"), mark(r, "2025-12-01")],
    r,
    "2026-02-18",
  );
  const [q1] = stats.trend("Quarter", [2026], 0);
  expect(q1.current).toMatchObject({ first: "2026-01-01", last: "2026-02-18" });
  expect(q1.previous).toMatchObject({
    first: "2025-10-01",
    last: "2025-11-18",
    hits: 0,
  });
  const [q4] = stats.trend("Quarter", [2025], 0);
  expect(q4.current).toMatchObject({
    first: "2025-10-01",
    last: "2025-12-31",
    hits: 2,
  });
  expect(q4.previous).toMatchObject({
    first: "2025-07-01",
    last: "2025-09-30",
  });
  expect(stats.trend("Quarter", [2025], 1)[0].current).toEqual(q4.previous);
  const [q3] = routineStats([r], r, "2026-07-31").trend("Quarter", [2026], 0);
  expect(q3.previous?.last).toBe("2026-04-30");
});

import { loadPlanner } from "../companion/client";
it("matches the desktop for projected host days across leap day, midnight, missing checks and a conflict", async () => {
  const r = fresh("routine", { title: "Stretch", start: "2023-10-17" });
  const rows = [
    r,
    ...["2023-12-31", "2024-01-01", "2024-02-29", "2024-03-02"].map((d) =>
      mark(r, d),
    ),
    { ...mark(r, "2024-02-28"), conflicts: ["done"] },
  ];
  for (const today of [
    "2024-01-01",
    "2024-02-29",
    "2024-03-02",
    "2025-01-01",
  ]) {
    const data = await loadPlanner(
      async <T>() =>
        ({
          day: today,
          role: "full",
          cursor: today,
          next: null,
          reset: true,
          changes: rows.map((row) => ({
            ...row,
            revision: "a",
            conflict: !!row.conflicts.length,
          })),
        }) as T,
    );
    const native = routineStats(rows, r, today),
      phone = routineStats(
        data.rows,
        data.rows.find((row) => row.id === r.id)!,
        data.day,
      );
    expect(phone.summary).toEqual(native.summary);
    expect(phone.monthlyAverage).toEqual(native.monthlyAverage);
    for (const range of ["Week", "Month", "Quarter", "Year"] as const) {
      expect(phone.trend(range, native.years, 0)).toEqual(
        native.trend(range, native.years, 0),
      );
    }
  }
});
