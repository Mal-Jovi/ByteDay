import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

// Exercise the isolated phone UI over an intercepted HTTPS origin. Rust tests
// cover the wire protocol and native-only approval against a real listener.
test("phone pairing survives reload and clears the browser view after revocation", async ({
  page,
}) => {
  const origin = "https://companion.test";
  const assets = new Map([
    ["/", ["companion/index.html", "text/html"]],
    ["/style.css", ["companion/style.css", "text/css"]],
    ["/pair.js", ["companion/pair.js", "text/javascript"]],
  ]);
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
    if (path === "/api/v1/session" && state === "allowed")
      return route.fulfill({ json: session });
    return route.fulfill({ status: 401 });
  });
  await page.goto(origin);
  await page.getByRole("button", { name: "Request access" }).click();
  await expect(page.getByText("012345")).toBeVisible();
  await expect(page.getByText(/View only access expires/)).toBeVisible({
    timeout: 8000,
  });
  await page.reload();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  state = "revoked";
  await expect(page.getByText(/Access ended/)).toBeVisible({ timeout: 10000 });
  await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(0);
  expect(
    await page.evaluate(() => localStorage.length + sessionStorage.length),
  ).toBe(0);
});
