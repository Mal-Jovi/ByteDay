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
test("read-only phone shares the host day, reports, photos and navigation without browser storage", async ({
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
  await page.getByText("Morning walk").click();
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
      localStorage.length,
      sessionStorage.length,
      location.href,
    ]),
  ).toEqual([0, 0, origin + "/"]);
  expect(errors).toEqual([]);
});
