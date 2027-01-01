import fixture from "./gridSlots.fixture.json";
import { gridCell, areas, cells, position, slotAt } from "./gridLayout";
import { loadPlanner } from "../companion/client";
import { afterEach, expect, it, vi } from "vitest";
import { checked, fresh } from "./model";
import { writer, details, command } from "../companion/edits";

const day = "2026-03-08";
const planner = { day, rows: [], cleared: new Map<string, string>() };
const session = { role: "full", csrf: "fake", expires: 2000000000 } as const;
afterEach(() => {
  vi.unstubAllGlobals();
});
it("matches the native check key and keeps dates in the host calendar", () => {
  const routine = {
    ...fresh("routine"),
    id: "3f4d4072-bd6c-4963-bd03-3578e0486a11",
  };
  expect(checked(routine, day).id).toBe("af2f68f2-07cb-5ea8-b42d-f2500f8f42b3");
  expect(details("task", planner).date).toBe(day);
  expect(details("task", planner, fresh("task")).date).toBe("");
  expect(details("routine", planner).date).toBe("");
});
it("checks the receipt and refreshes before the same operation can retry", async () => {
  const edit = command(details("task", planner));
  const calls: string[] = [];
  const fetch = vi.fn(async (url: string, req: RequestInit) => {
    expect(JSON.parse(String(req.body))).toEqual(edit);
    calls.push(url.split("/").at(-1)!);
    if (url.endsWith("receipt")) return new Response("null");
    if (calls.length === 1) throw Error("offline");
    return new Response(JSON.stringify({ id: edit.change.id, revision: "v2" }));
  });
  vi.stubGlobal("fetch", fetch);
  const refresh = async () => {
    calls.push("refresh");
  };
  const api = writer(session, vi.fn());
  await expect(api.save(edit, refresh)).rejects.toMatchObject({
    reason: "unknown",
  });
  await expect(api.save(edit, refresh, true)).resolves.toMatchObject({
    revision: "v2",
  });
  expect(calls).toEqual([
    "mutate",
    "receipt",
    "refresh",
    "receipt",
    "refresh",
    "mutate",
    "refresh",
  ]);
});
it("refuses to dispatch a view-only edit and drops a revoked full session", async () => {
  const fetch = vi.fn(async () => new Response("", { status: 401 }));
  vi.stubGlobal("fetch", fetch);
  const expired = vi.fn();
  const draft = command(details("task", planner));
  await expect(
    writer({ ...session, role: "view" }, expired).remember(draft),
  ).rejects.toMatchObject({ reason: "access" });
  expect(fetch).not.toHaveBeenCalled();
  await expect(writer(session, expired).remember(draft)).rejects.toMatchObject({
    reason: "access",
  });
  expect(expired).toHaveBeenCalledTimes(1);
});

it("maps 81 positions to one goal, eight mirrored areas and 64 distinct actions", () => {
  const ids = new Set<string>();
  const positions = new Set<number>();
  for (const block of cells)
    for (const index of cells) {
      const pos = position(block, index);
      positions.add(pos);
      const area = slotAt(pos);
      expect(area).toBe(block === 4 ? index : block);
      if (area === 4) continue;
      const label = block === 4 || index === 4;
      const key = label ? String(area) : area + "-" + index;
      const row = gridCell(fixture.goal, label ? "area" : "step", key);
      expect(row.id).toBe(fixture.ids[key as keyof typeof fixture.ids]);
      ids.add(row.id);
    }
  expect(positions.size).toBe(81);
  expect(ids.size).toBe(areas.length * 9);
});
it("retains cleared area and action revisions across pages and resets reuse on replacement", async () => {
  const step = gridCell(fixture.goal, "step", "0-1");
  const area = gridCell(fixture.goal, "area", "0");
  const goal = {
    ...fresh("goal"),
    id: fixture.goal,
    revision: "goal1",
    conflict: false,
  };
  const pages = [
    {
      reset: true,
      cursor: "a",
      next: 1,
      changes: [goal, { removed: area.id, slotRevision: "area1" }],
    },
    {
      reset: true,
      cursor: "a",
      next: null,
      changes: [{ removed: step.id, slotRevision: "step1" }],
    },
    {
      reset: false,
      cursor: "b",
      next: null,
      changes: [{ ...step, revision: "step2", conflict: false }],
    },
  ];
  const read = async <T>() => pages.shift() as T;
  const initial = await loadPlanner(read);
  expect(details("step", initial, step)).toMatchObject({
    expected: "step1",
    grid: { parent: "goal1", area: "area1", reuse: true },
  });
  const current = await loadPlanner(read, initial);
  expect(current.cleared.has(step.id)).toBe(false);
  expect(
    details(
      "step",
      current,
      current.rows.find((r) => r.id === step.id),
    ),
  ).toMatchObject({ expected: "step2", grid: { area: "area1", reuse: false } });
});
