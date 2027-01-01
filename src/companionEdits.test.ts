import { afterEach, expect, it, vi } from "vitest";
import { checked, fresh } from "./model";
import { writer, details, command } from "../companion/edits";

const day = "2026-03-08";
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
  expect(details("task", day).date).toBe(day);
  expect(details("task", day, fresh("task")).date).toBe("");
  expect(details("routine", day).date).toBe("");
});
it("checks the receipt and refreshes before the same operation can retry", async () => {
  const edit = command(details("task", day));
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
  const draft = command(details("task", day));
  await expect(
    writer({ ...session, role: "view" }, expired).remember(draft),
  ).rejects.toMatchObject({ reason: "access" });
  expect(fetch).not.toHaveBeenCalled();
  await expect(writer(session, expired).remember(draft)).rejects.toMatchObject({
    reason: "access",
  });
  expect(expired).toHaveBeenCalledTimes(1);
});
