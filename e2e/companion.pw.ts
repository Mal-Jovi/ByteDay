import { expect, test } from "@playwright/test";
import { readFileSync, readdirSync } from "node:fs";

test.use({ timezoneId: "Pacific/Auckland" });

// Exercise the isolated phone UI over an intercepted HTTPS origin. Rust tests
// cover the wire protocol and native-only approval against a real listener.
test("phone pairing survives reload and clears the browser view after revocation", async ({
  page,
}) => {
  const origin = "https://companion.test";
  const assets = companionAssets();
  let state = "new";
  const session = { role: "view", expires: 2000000000, csrf: "test-only" };
  await page.setViewportSize({ width: 320, height: 680 });
  await page.route(origin + "/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const asset = assets.get(path);
    if (asset)
      return route.fulfill({
        body: readFileSync(asset[0]),
        contentType: asset[1],
      });
    if (!path.startsWith("/api/")) return route.fulfill({ status: 404 });
    expect(request.headers()["x-byteday"]).toBe("1");
    if (path === "/api/v1/pair" && request.method() === "POST") {
      state = "waiting";
      return route.fulfill({ json: { code: "012345" } });
    }
    if (path === "/api/v1/pair" && state === "waiting") {
      return route.fulfill({ json: { code: "012345", approved: true } });
    }
    if (
      path === "/api/v1/exchange" &&
      request.method() === "POST" &&
      state === "waiting"
    ) {
      state = "allowed";
      return route.fulfill({ json: session });
    }
    if (path === "/api/v1/planner" && state === "allowed")
      return route.fulfill({ json: fixture });
    if (path === "/api/v1/journal" && state === "allowed")
      return route.fulfill({
        json: {
          id: "journal",
          fields: { wins: "Private reflection" },
          count: 0,
        },
      });
    if (path === "/api/v1/session" && state === "allowed")
      return route.fulfill({ json: session });
    return route.fulfill({ status: 401 });
  });
  await page.goto(origin);
  await page.getByRole("button", { name: "Request access" }).click();
  await expect(page.getByText("012345")).toBeVisible();
  await expect(page.getByText("Private reflection")).toBeVisible({
    timeout: 8000,
  });
  await page.reload();
  await expect(page.getByText("Private reflection")).toBeVisible();
  state = "revoked";
  await expect(page.getByText(/Access ended/)).toBeVisible({ timeout: 16000 });
  await expect(page.getByText("Private reflection")).toHaveCount(0);
  expect(
    await page.evaluate(() => localStorage.length + sessionStorage.length),
  ).toBe(0);
});
function companionAssets() {
  const assets = new Map([["/", ["companion/dist/index.html", "text/html"]]]);
  for (const file of readdirSync("companion/dist/assets")) {
    assets.set("/assets/" + file, [
      "companion/dist/assets/" + file,
      file.endsWith(".css") ? "text/css" : "text/javascript",
    ]);
  }
  return assets;
}
const day = "2026-03-08";
const base = {
  day,
  role: "view",
  sync: { phase: "local", pending: 0 },
  cursor: "first",
  reset: true,
  next: null,
};
const fixture = {
  ...base,
  changes: [
    ["goal", "Run my first half marathon", {}],
    ["task", "Book the train", { date: "2026-03-06" }],
    ["task", "Pick up race kit", { date: day, goal: "0" }],
    ["task", "Pack shoes", { date: "2026-03-05", completed: day, done: "yes" }],
    ["task", "Later", { date: "2026-03-09" }],
    ["routine", "Morning walk", { start: "2026-03-01" }],
    ["routine", "Long run", { start: "2026-03-09" }],
    ["step", "Start training", { goal: "0", slot: "0-1", done: "yes" }],
    ["area", "Fitness", { goal: "0", slot: "0" }],
    ["check", "", { routine: "5", date: day, done: "yes" }],
    ["journal", "", { date: day, rating: "5" }],
  ].map(([kind, title, fields], i) => ({
    kind,
    id: String(i),
    created: i,
    revision: "one",
    fields: { title, ...(fields as object) },
    conflict: i === 2,
  })),
};
test("read-only phone shares the host day, reports, photos and navigation with only presentation preferences stored", async ({
  page,
}) => {
  const assets = companionAssets();
  const origin = "https://companion.test";
  const session = { role: "view", expires: 2000000000, csrf: "test" };
  let historyReads = 0;
  let updated = false;
  let failed = false;
  await page.setViewportSize({ width: 390, height: 820 });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route(origin + "/**", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const asset = assets.get(url.pathname);
    if (asset)
      return route.fulfill({
        body: readFileSync(asset[0]),
        contentType: asset[1],
      });
    if (!url.pathname.startsWith("/api/"))
      return route.fulfill({ status: 404 });
    expect(request.method()).toBe("GET");
    expect(request.headers()["x-byteday"]).toBe("1");
    const entry = {
      fields: { wins: "Morning sunshine", date: day },
      count: 1,
      id: "10",
    };
    if (url.pathname.endsWith("/session"))
      return route.fulfill({ json: session });
    if (url.pathname.endsWith("/journal") && !url.searchParams.has("date")) {
      historyReads++;
      if (url.searchParams.get("before") === day)
        return route.fulfill({
          json: {
            entries: [
              {
                id: "11",
                fields: { wins: "Yesterday’s walk", date: "2026-03-07" },
                count: 0,
              },
            ],
            next: null,
          },
        });
      return route.fulfill({ json: { entries: [entry], next: day } });
    }
    if (url.pathname.endsWith("/journal"))
      return route.fulfill({
        json: entry,
      });
    if (url.pathname.endsWith("/photo")) {
      expect(request.headers()["x-photo-id"]).toBe("1");
      return route.fulfill({
        contentType: "image/png",
        body: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          "base64",
        ),
      });
    }
    if (url.pathname.endsWith("/photos"))
      return route.fulfill({
        json: [
          {
            id: "1",
            mime: "image/png",
            data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          },
        ],
      });
    if (failed) return route.fulfill({ status: 503 });
    if (updated && url.searchParams.has("since"))
      return route.fulfill({
        json: {
          ...base,
          cursor: "second",
          day: "2026-03-09",
          reset: false,
          changes: [{ removed: "1" }],
        },
      });
    return route.fulfill({ json: fixture });
  });
  await page.goto(origin);
  await expect(page.getByText("Morning sunshine")).toBeVisible();
  await expect(page.getByText("Sunday, March 8, 2026")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await expect(page.getByAltText("Reflection photo 1")).toBeVisible();
  await page.locator("summary").click();
  await expect(page.getByText("Pack shoes")).toBeVisible();
  await expect(page.getByText("Review on desktop")).toBeVisible();
  await expect(page.getByText("Later")).toHaveCount(0);
  await expect(page.getByText("Long run")).toHaveCount(0);
  await page.getByText("Active grid").click();
  await expect(page.getByText("Start training")).toBeVisible();
  await page.goBack();
  await expect(page.getByText("Active grid")).toBeVisible();
  await page.getByText("Daily Plan", { exact: true }).click();
  await expect(page.getByText("Later")).toBeVisible();
  await page.getByText("Journal", { exact: true }).click();
  await expect(page.getByText("Past reflections")).toBeVisible();
  await page.getByText("Show earlier entries").click();
  await expect(page.getByText("Yesterday’s walk")).toBeVisible();
  expect(historyReads).toBe(2);
  await page.getByText("More", { exact: true }).click();
  await page.getByText("Progress", { exact: true }).click();
  await page
    .getByRole("button", { name: "Stats for Morning walk", exact: true })
    .click();
  await expect(page.getByText("Year to date")).toBeVisible();
  await page.getByText("Read only").click();
  await page.getByLabel("Palette").selectOption("arctic");
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(page.locator(".illustrated-landscape")).toBeVisible();
  updated = true;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText("Long run")).toBeVisible();
  await expect(page.getByText("Book the train")).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await expect(page.getByText("Long run")).toBeHidden();
  failed = true;
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(page.getByText("Connection lost")).toBeVisible();
  await expect(page.getByText("Morning sunshine")).toHaveCount(0);
  failed = false;
  await page.getByText("Reconnect").click();
  await expect(page.getByText("Book the train")).toBeVisible();
  expect(
    await page.evaluate(() => [
      Object.entries(localStorage),
      sessionStorage.length,
      location.href,
    ]),
  ).toEqual([[["byteday:palette", "arctic"]], 0, origin + "/"]);
  expect(errors).toEqual([]);
});

test("full planner serializes edits, checks uncertain saves and recovers session drafts", async ({
  page,
}) => {
  const assets = companionAssets();
  const origin = "https://companion.test";
  const receipts = new Map<string, { id: string; revision: string }>();
  let draft: any;
  let task: any;
  let reachable = true;
  let responseLost = true;
  let stale = false;
  const written: string[] = [];
  await page.setViewportSize({ width: 390, height: 760 });
  await page.route(origin + "/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const asset = assets.get(path);
    if (asset)
      return route.fulfill({
        body: readFileSync(asset[0]),
        contentType: asset[1],
      });
    if (!reachable) return route.fulfill({ status: 503 });
    if (path.endsWith("/session"))
      return route.fulfill({
        json: { role: "full", csrf: "test", expires: 2000000000 },
      });
    if (path.endsWith("/planner"))
      return route.fulfill({
        json: {
          ...base,
          role: "full",
          cursor: String(receipts.size),
          changes: task ? [task] : [],
        },
      });
    if (path.endsWith("/journal"))
      return route.fulfill({ body: "null", contentType: "application/json" });
    if (req.method() !== "POST") return route.fulfill({ status: 404 });
    expect(req.headers()["x-csrf-token"]).toBe("test");
    expect(req.headers()["x-byteday"]).toBe("1");
    const data = req.postDataJSON();
    if (path.endsWith("/drafts")) {
      if (data.discard) draft = undefined;
      return route.fulfill({ json: { drafts: draft ? [draft] : [] } });
    }
    if (path.endsWith("/draft")) {
      draft = data;
      return route.fulfill({ json: {} });
    }
    if (path.endsWith("/receipt"))
      return route.fulfill({
        body: JSON.stringify(receipts.get(data.operation) ?? null),
        contentType: "application/json",
      });
    expect(path).toBe("/api/v1/mutate");
    const edit = data.change;
    if (stale) {
      stale = false;
      task = {
        ...task,
        revision: "external",
        fields: { ...task.fields, title: "Desktop change" },
      };
      return route.fulfill({ status: 409, json: { error: "stale" } });
    }
    expect(edit.expected).toBe(task?.revision ?? null);
    expect(receipts.has(data.operation)).toBe(false);
    const revision = String(receipts.size + 1);
    task = {
      id: edit.id,
      kind: edit.kind,
      created: 1,
      conflict: false,
      revision,
      fields: { title: edit.title, notes: edit.notes, date: edit.date },
    };
    written.push(edit.title);
    receipts.set(data.operation, { id: edit.id, revision });
    draft = undefined;
    if (responseLost) {
      responseLost = false;
      await new Promise((resolve) => setTimeout(resolve, 400));
      return route.abort();
    }
    return route.fulfill({ json: { id: edit.id, revision } });
  });
  await page.goto(origin);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("New task").click();
  const dialog = page.getByRole("dialog");
  const title = dialog.getByLabel("Title");
  await expect(dialog.getByLabel("Target date")).toHaveValue(day);
  await title.fill("First");
  await expect.poll(() => written.length).toBe(1);
  await title.fill("Latest");
  await button("Done").click();
  await expect(dialog).toHaveCount(0);
  await expect(button("Latest")).toBeVisible();
  expect(written).toEqual(["First", "Latest"]);
  await button("Latest").click();
  await title.fill("My change");
  stale = true;
  await button("Done").click();
  await expect(dialog.getByText("Desktop change")).toBeVisible();
  await expect(title).toHaveValue("My change");
  await button("Apply my edits to this version").click();
  await expect(dialog.getByText("Saved on desktop")).toBeVisible();
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await button("New task").click();
  reachable = false;
  await dialog.getByLabel("Notes").fill("Unacknowledged");
  await expect(dialog.getByRole("alert")).toContainText("desktop connection");
  await page.evaluate(() => {
    window.dispatchEvent(new Event("pagehide"));
    window.dispatchEvent(new Event("pageshow"));
  });
  await expect(dialog).toBeHidden();
  await expect(button("Reconnect")).toBeVisible();
  reachable = true;
  await button("Reconnect").click();
  await expect(dialog.getByLabel("Notes")).toHaveValue("Unacknowledged");
  await dialog.getByLabel("Notes").fill("Keep me");
  await expect(dialog.getByRole("alert")).toHaveText("Enter a title to save.");
  await page.reload();
  await button("Resume draft · task").click();
  await expect(dialog.getByLabel("Notes")).toHaveValue("Keep me");
  page.once("dialog", (d) => d.accept());
  await button("Discard edits").click();
  await expect(dialog).toHaveCount(0);
  expect(written).toEqual(["First", "Latest", "My change"]);
  expect(
    await page.evaluate(() => localStorage.length + sessionStorage.length),
  ).toBe(0);
});

const gridFixture = JSON.parse(
  readFileSync("src/gridSlots.fixture.json", "utf8"),
) as { goal: string; ids: Record<string, string> };
test("phone creates goals, edits mirrored areas, reuses slots and restores a linked grid", async ({
  page,
}) => {
  const assets = companionAssets();
  const origin = "https://companion.test";
  const records = new Map<string, any>();
  const changes: any[] = [];
  await page.setViewportSize({ width: 320, height: 680 });
  await page.route(origin + "/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const asset = assets.get(path);
    if (asset)
      return route.fulfill({
        body: readFileSync(asset[0]),
        contentType: asset[1],
      });
    if (path.endsWith("/session"))
      return route.fulfill({
        json: { role: "full", csrf: "test", expires: 2000000000 },
      });
    if (path.endsWith("/planner"))
      return route.fulfill({
        json: {
          ...base,
          role: "full",
          cursor: String(changes.length),
          changes: [...records.values()].map((r) =>
            r.deleted ? { removed: r.id, slotRevision: r.revision } : r,
          ),
        },
      });
    if (path.endsWith("/drafts"))
      return route.fulfill({ json: { drafts: [] } });
    if (!path.endsWith("/mutate"))
      return route.fulfill({ body: "null", contentType: "application/json" });
    const { change: c } = req.postDataJSON();
    const old = records.get(c.id);
    expect(c.expected).toBe(old?.revision ?? null);
    if (c.grid) {
      expect(c.grid.parent).toBe(records.get(c.grid.goal).revision);
      const area = [...records.values()].find(
        (r) =>
          r.kind === "area" &&
          r.fields.goal === c.grid.goal &&
          r.fields.slot === c.grid.slot.split("-")[0],
      );
      expect(c.grid.area).toBe(
        c.kind === "step" ? (area?.revision ?? null) : null,
      );
      expect(c.grid.reuse).toBe(!!old?.deleted && c.type === "save");
    }
    changes.push(c);
    const revision = "r" + changes.length;
    const fields = { ...old?.fields };
    if (c.type === "save")
      Object.assign(fields, {
        title: c.title,
        notes: c.notes,
        date: c.date,
        goal: c.grid?.goal ?? c.goal,
        slot: c.grid?.slot,
      });
    if (c.type === "complete" || c.grid?.reuse)
      Object.assign(fields, {
        done: c.done ? "yes" : "no",
        completed: c.done ? day : "",
      });
    records.set(c.id, {
      id: c.id,
      kind: c.kind,
      fields,
      created: old?.created ?? changes.length,
      revision,
      deleted: c.type === "delete",
      conflict: false,
    });
    return route.fulfill({ json: { id: c.id, revision } });
  });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  const title = dialog.getByLabel("Title");
  const save = async (name: string) => {
    await title.fill(name);
    await button("Done").click();
    await expect(dialog).toHaveCount(0);
  };
  const remove = async () => {
    page.once("dialog", (d) => d.accept());
    await button("Delete").click();
    await expect(dialog).toHaveCount(0);
  };
  await page.goto(origin);
  await button("Goals").click();
  await button("New goal").click();
  await dialog.getByLabel("Target date").fill("2027-07-01");
  await dialog.getByLabel("Notes").fill("Build endurance");
  await save("Run a marathon");
  const goal = changes.at(-1).id;
  await page.getByText("Run a marathon", { exact: true }).click();
  await button("New other goal").click();
  await expect(dialog.getByLabel("Linked goal")).toHaveValue(goal);
  await save("Choose a race");
  const milestone = changes.at(-1).id;
  await button("Name your first area").click();
  await save("Distance");
  const area = changes.at(-1).id;
  await button("Full grid").click();
  const pos = (n: number) => page.locator('[data-position="' + n + '"]');
  await expect(page.locator("[data-position]")).toHaveCount(81);
  await pos(30).click();
  await save("Long runs");
  expect(changes.at(-1).id).toBe(area);
  await expect(pos(30)).toBeFocused();
  await expect(pos(10)).toHaveText("Long runs");
  await pos(10).click();
  await save("Training");
  expect(changes.at(-1).id).toBe(area);
  await expect(pos(10)).toBeFocused();
  await pos(10).press("Escape");
  await expect(pos(40)).toBeFocused();
  await pos(40).press("Control+Home");
  await expect(pos(0)).toBeFocused();
  await pos(0).press("Enter");
  await dialog.getByLabel("Notes").fill("Before work");
  await dialog.getByLabel("Target date").fill(day);
  await save("First mile");
  const step = changes.at(-1).id;
  expect(changes.at(-1).grid.slot).toBe("0-0");
  await expect(pos(0)).toBeFocused();
  await button("Area detail").click();
  await button("First mile").click();
  await dialog.getByLabel("Target date").fill("2026-04-07");
  await save("First mile");
  await expect(page.getByText("Apr 7")).toBeVisible();
  await page.getByRole("checkbox", { name: "First mile" }).click();
  await expect(page.getByText("1 of 1 planned actions complete")).toBeVisible();
  await expect(page.getByText("1 / 64 grid slots complete")).toBeVisible();
  await button("First mile").click();
  await remove();
  await button("Add action").click();
  await save("Next mile");
  await expect(button("Undo deletion")).toHaveCount(0);
  expect(changes.at(-1)).toMatchObject({ id: step, grid: { reuse: true } });
  await expect(
    page.getByRole("checkbox", { name: "Next mile" }),
  ).not.toBeChecked();
  await button("Edit area").click();
  await remove();
  await expect(button("Next mile")).toBeVisible();
  await button("Undo deletion").click();
  await expect(button("Edit area")).toBeVisible();
  await button("Complete goal").click();
  await button("Reopen goal").click();
  await button("Edit goal").click();
  await remove();
  await expect(
    page.getByText("This goal is no longer available."),
  ).toBeVisible();
  await button("Undo deletion").click();
  await expect(button("Next mile")).toBeVisible();
  await expect(button("Choose a race")).toBeVisible();
  expect(records.get(milestone).fields.goal).toBe(goal);
  await button("Choose a race").click();
  await dialog.getByLabel("Linked goal").selectOption("");
  await button("Done").click();
  await expect(button("Choose a race")).toHaveCount(0);
  await button("Today").click();
  await page.getByText("Active grid").click();
  await expect(button("Next mile")).toBeVisible();
  await page.goBack();
  await expect(page.getByText("Active grid")).toBeVisible();
  await button("More").click();
  await button("Progress").click();
  await page.getByText("Run a marathon", { exact: true }).click();
  await expect(button("Next mile")).toBeVisible();
  await page.goBack();
  await expect(page.getByText("Last seven days")).toBeVisible();
});

test("all grid positions and progress remain accessible in a filled grid", async ({
  page,
}) => {
  const assets = companionAssets();
  const { goal, ids } = gridFixture;
  const records = [
    { kind: "goal", id: goal, fields: { title: "Summer" } },
    { kind: "goal", id: "second", fields: { title: "Winter" } },
    ...Object.entries(ids).map(([slot, id]) => ({
      id,
      kind: slot.includes("-") ? "step" : "area",
      fields: {
        title: "Training" + slot + "x".repeat(65),
        goal,
        slot,
        done: slot.endsWith("-0") ? "yes" : "no",
      },
    })),
  ];
  let conflict = false;
  await page.route("https://companion.test/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const asset = assets.get(path);
    if (asset)
      return route.fulfill({
        body: readFileSync(asset[0]),
        contentType: asset[1],
      });
    if (path.endsWith("/session"))
      return route.fulfill({
        json: { role: "full", csrf: "test", expires: 2000000000 },
      });
    if (path.endsWith("/planner"))
      return route.fulfill({
        json: {
          ...base,
          role: "full",
          cursor: conflict ? "next" : "a",
          changes: records.map((r, i) => ({
            ...r,
            created: i,
            revision: "a",
            conflict: conflict && r.id === ids["8-0"],
          })),
        },
      });
    if (path.endsWith("/drafts"))
      return route.fulfill({ json: { drafts: [] } });
    return route.fulfill({ body: "null", contentType: "application/json" });
  });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.setViewportSize({ width: 320, height: 680 });
  await page.goto("https://companion.test/");
  await page.getByText("Active grid").click();
  await expect(
    page.getByText("8 of 64 planned actions complete"),
  ).toBeVisible();
  await expect(button("Add action")).toBeDisabled();
  await expect(
    page.getByText("All eight action slots are in use."),
  ).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(8);
  await page
    .getByRole("combobox", { name: "Goal", exact: true })
    .selectOption("second");
  await expect(page.getByText("0 of 0 planned actions complete")).toBeVisible();
  await page.goBack();
  await expect(page.getByText("8 / 64 grid slots complete")).toBeVisible();
  await button("Full grid").click();
  const positions = page.locator("[data-position]");
  expect(
    await positions.evaluateAll((els) =>
      els
        .map((e) => Number(e.getAttribute("data-position")))
        .sort((a, b) => a - b),
    ),
  ).toEqual(Array.from({ length: 81 }, (_, i) => i));
  await page.keyboard.press("Control+Home");
  for (let row = 0; row < 9; row++) {
    for (let col = 0; col < 9; col++) {
      const i = row * 9 + (row % 2 ? 8 - col : col);
      await expect(page.locator('[data-position="' + i + '"]')).toBeFocused();
      if (col < 8)
        await page.keyboard.press(row % 2 ? "ArrowLeft" : "ArrowRight");
    }
    await page.keyboard.press("ArrowDown");
  }
  for (const [width, height] of [
    [320, 680],
    [780, 360],
  ]) {
    await page.setViewportSize({ width, height });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  conflict = true;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(
    page.getByText("7 of 63 planned actions complete"),
  ).toBeVisible();
  const review = page.getByRole("button", { name: /Review conflict/ });
  await review.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Progress corrections and Stats use the host day and preserve the reporting window", async ({
  page,
}) => {
  const assets = companionAssets();
  const changes: any[] = fixture.changes.map((r) => ({
    ...r,
    fields: { ...r.fields },
  }));
  changes[5].fields.start = "2024-01-01";
  changes.push({
    ...changes[5],
    id: "12",
    fields: { title: "Read", start: "2025-03-01" },
  });
  let writes = 0;
  await page.route("https://companion.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const asset = assets.get(path);
    if (asset)
      return route.fulfill({
        body: readFileSync(asset[0]),
        contentType: asset[1],
      });
    if (path.endsWith("/session"))
      return route.fulfill({
        json: { role: "full", expires: 2000000000, csrf: "test" },
      });
    if (path.endsWith("/drafts"))
      return route.fulfill({ json: { drafts: [] } });
    if (path.endsWith("/planner"))
      return route.fulfill({
        json: { ...base, role: "full", cursor: "s" + writes, changes },
      });
    if (path.endsWith("/mutate")) {
      const { change } = route.request().postDataJSON();
      expect(change).toMatchObject({
        type: "check",
        routine: "5",
        date: "2026-03-01",
        expected: null,
        done: true,
      });
      writes++;
      changes.push({
        kind: "check",
        id: "check",
        created: 13,
        fields: { date: change.date, routine: change.routine, done: "yes" },
        revision: "v2",
      });
      return route.fulfill({ json: { id: "check", revision: "v2" } });
    }
    return route.fulfill({ body: "null", contentType: "application/json" });
  });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.setViewportSize({ width: 320, height: 680 });
  await page.goto("https://companion.test/");
  await button("More").click();
  await button("Progress").click();
  const period = page.getByLabel("Reporting period");
  await period.selectOption("12");
  await expect(
    page.getByRole("button", { name: /Review week ending/ }),
  ).toHaveCount(12);
  await period.selectOption("4");
  await button("Review week ending Mar 1, 2026").click();
  await button("Morning walk 2026-03-01").click();
  await expect(button("Morning walk 2026-03-01")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(button("Long run 2026-03-01")).toHaveCount(0);
  await button("View stats for Morning walk").click();
  await expect(page.getByText("Check-ins in 2026")).toBeVisible();
  await expect(page.locator(".stats-summary dd").first()).toContainText(
    "2 of 67 days",
  );
  for (const range of ["Week", "Month", "Quarter", "Year"]) {
    await page.getByRole("radio", { name: range, exact: true }).check();
    const point = page.getByLabel("Chart point");
    await point.selectOption("0");
    await expect(
      page
        .getByRole("radiogroup", { name: range + " chart" })
        .getByRole("radio")
        .first(),
    ).toBeChecked();
    if (
      range !== "Year" &&
      (await button("Previous " + range.toLowerCase()).isEnabled())
    ) {
      await button("Previous " + range.toLowerCase()).click();
      await button("Next " + range.toLowerCase()).click();
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page.getByRole("radio", { name: "Bar chart" }).check();
  await button("2025").click();
  await expect(button("2026")).toHaveAttribute("aria-disabled", "true");
  await button("Routines, Morning walk").click();
  await page.getByRole("checkbox", { name: "Read" }).check();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("table", { name: "Year-to-date averages" }),
  ).toContainText("Read");
  await page.goBack();
  await expect(period).toHaveValue("1");
  await expect(button("Morning walk 2026-03-01")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await button("Return to today").click();
  await expect(button("Next period")).toBeDisabled();
  expect(writes).toBe(1);
});
