import { afterEach, it, expect, vi } from "vitest";
import { fresh } from "./model";
import { preview } from "./persistence";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});
it("rejects malformed preview data without replacing it", async () => {
  for (const raw of ["broken", '{"rows":false}']) {
    localStorage.setItem("byteday:preview", raw);
    await expect(preview.read(null)).rejects.toThrow();
    await expect(preview.action("local")).rejects.toThrow();
    expect(localStorage.getItem("byteday:preview")).toBe(raw);
  }
});
it("keeps the last successful preview after a failed write", async () => {
  await preview.action("local");
  const r = fresh("goal");
  const id = await preview.save(r, { title: "Saved" }, false, false);
  const write = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(() => {
      throw Error("Quota");
    });
  await expect(
    preview.save(r, { title: "Failed" }, false, false),
  ).rejects.toThrow("Quota");
  write.mockRestore();
  expect(await preview.read(null)).toMatchObject({
    ready: true,
    reset: true,
    rows: [{ heads: [id], fields: { title: "Saved" } }],
  });
});
it("prevents browser preview from invoking native-only operations", async () => {
  await expect(preview.action("restore")).rejects.toThrow(/desktop app/);
  await expect(preview.recoveryKey()).rejects.toThrow(/desktop app/);
});
