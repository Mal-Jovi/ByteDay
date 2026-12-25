import { expect, test } from "@playwright/test";

test("shows the launch offer above Settings and dismisses only that version", async ({
  page,
}) => {
  await page.setViewportSize({ width: 840, height: 680 });
  await page.addInitScript(() => {
    Object.assign(window, {
      isTauri: true,
      __TAURI_INTERNALS__: {
        transformCallback: () => 1,
        async invoke(command: string, args: { version?: string }) {
          if (command === "plugin:app|version") return "1.0.0-test.1";
          if (command === "state")
            return {
              ready: true,
              development: false,
              reset: true,
              rows: [],
              cursor: 0,
              encrypted: false,
              folder: "",
              pending: 0,
              phase: "local",
              last: "",
              error: "",
            };
          if (command === "check_update") {
            sessionStorage.checks = String(
              Number(sessionStorage.checks || 0) + 1,
            );
            if (sessionStorage.offer === "offline") throw Error("Offline");
            return sessionStorage.offer || "1.0.1";
          }
          if (command === "install_update") {
            sessionStorage.install = args.version;
            throw Error("Test download interrupted");
          }
        },
      },
    });
  });
  await page.goto("/");
  const notice = page.getByRole("region", { name: "App update" });
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await expect(notice).toContainText("ByteDay 1.0.1");
  await expect(page.locator("footer .app-version")).toHaveText("v1.0.0-test.1");
  const tile = (await notice.boundingBox())!;
  const row = (await settings.boundingBox())!;
  expect(tile.y + tile.height).toBeLessThanOrEqual(row.y);
  await settings.click();
  expect(await page.evaluate(() => sessionStorage.checks)).toBe("1");
  await notice
    .getByRole("button", { name: "Dismiss update notification" })
    .click();
  await page.reload();
  await expect(settings).toBeVisible();
  await expect(notice).toHaveCount(0);
  await settings.click();
  await page.getByRole("button", { name: "Check for updates" }).click();
  await expect(page.getByRole("dialog")).toContainText("Install ByteDay 1.0.1");
  await page.getByRole("button", { name: "Cancel" }).click();

  await page.evaluate(() => {
    sessionStorage.offer = "1.0.2";
  });
  await page.reload();
  await expect(notice).toContainText("ByteDay 1.0.2");
  await notice.getByRole("button", { name: "Install and relaunch" }).click();
  await expect(notice.getByRole("alert")).toContainText(
    "Test download interrupted",
  );
  expect(await page.evaluate(() => sessionStorage.install)).toBe("1.0.2");
  await expect(
    notice.getByRole("button", { name: "Install and relaunch" }),
  ).toBeEnabled();

  await page.evaluate(() => {
    sessionStorage.offer = "offline";
  });
  await page.reload();
  await expect(settings).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
});
