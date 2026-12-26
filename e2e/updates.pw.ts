import { expect, test, type Page } from "@playwright/test";

async function desktop(page: Page, development = false) {
  await page.addInitScript((development) => {
    Object.assign(window, {
      isTauri: true,
      __TAURI_INTERNALS__: {
        transformCallback: () => 1,
        async invoke(command: string, args: { version?: string }) {
          if (command === "plugin:app|version") return "1.0.0-test.1";
          if (command === "state")
            return {
              ready: true,
              development,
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
            if (sessionStorage.offer === "current") return null;
            return sessionStorage.offer || "1.0.1";
          }
          if (command === "install_update") {
            sessionStorage.install = args.version;
            sessionStorage.attempts = String(
              Number(sessionStorage.attempts || 0) + 1,
            );
            if (sessionStorage.hold) {
              await new Promise<void>((resolve) =>
                window.addEventListener("finish-install", () => resolve(), {
                  once: true,
                }),
              );
              return;
            }
            throw Error("Test download interrupted");
          }
        },
      },
    });
  }, development);
  await page.goto("/");
}

test("shows the launch offer above Settings and dismisses only that version", async ({
  page,
}) => {
  await page.setViewportSize({ width: 840, height: 680 });
  await desktop(page);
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

  expect(await page.evaluate(() => sessionStorage.attempts)).toBeUndefined();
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

test("manual check recovers offline, reports current and installs only once after confirmation", async ({
  page,
}) => {
  await desktop(page);
  const notice = page.getByRole("region", { name: "App update" });
  await expect(notice).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const check = page.getByRole("button", { name: "Check for updates" });
  await page.evaluate(() => {
    sessionStorage.offer = "offline";
  });
  await check.click();
  await expect(page.getByText("Error: Offline", { exact: true })).toBeVisible();
  await page.evaluate(() => {
    sessionStorage.offer = "current";
  });
  await check.click();
  await expect(page.getByText("ByteDay is up to date.")).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.evaluate(() => {
    sessionStorage.offer = "1.0.3";
  });
  await check.click();
  const confirm = page.getByRole("button", { name: "Install and restart" });
  await confirm.click();
  await expect(notice.getByRole("alert")).toContainText("interrupted");
  await page.evaluate(() => {
    sessionStorage.hold = "yes";
  });
  await check.click();
  await confirm.click();
  await expect(check).toBeDisabled();
  await expect(
    notice.getByRole("button", { name: "Installing…" }),
  ).toBeDisabled();
  expect(
    await page.evaluate(() => [
      sessionStorage.install,
      sessionStorage.attempts,
    ]),
  ).toEqual(["1.0.3", "2"]);
  await page.evaluate(() => window.dispatchEvent(new Event("finish-install")));
  await expect(check).toBeEnabled();
  await expect(notice.getByRole("alert")).toHaveCount(0);
});

for (const mode of ["development", "browser"]) {
  test(`${mode} skips update checks and offers`, async ({ page }) => {
    if (mode === "development") await desktop(page, true);
    else {
      await page.goto("/");
      await page.getByRole("button", { name: /Start on this device/ }).click();
    }
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(
      page.getByRole("region", { name: "Workspace status" }),
    ).toBeVisible();
    await expect(page.getByRole("region", { name: "App update" })).toHaveCount(
      0,
    );
    await expect(
      page.getByRole("button", { name: "Check for updates" }),
    ).toHaveCount(0);
    expect(await page.evaluate(() => sessionStorage.checks)).toBeUndefined();
  });
}
