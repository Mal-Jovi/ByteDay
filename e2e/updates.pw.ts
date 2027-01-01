import { expect, test, type Page } from "@playwright/test";

async function desktop(page: Page, development = false, decorated = true) {
  await page.addInitScript(
    ({ development, decorated }) => {
      Object.assign(window, {
        isTauri: true,
        __TAURI_INTERNALS__: {
          metadata: { currentWindow: { label: "main" } },
          transformCallback: () => 1,
          async invoke(
            command: string,
            args: { version?: string; port?: number },
          ) {
            if (command === "set_dock_icon") {
              sessionStorage.dockIcon = JSON.stringify(args);
              return;
            }
            if (command === "plugin:window|is_decorated") return decorated;
            if (command === "plugin:window|is_maximized")
              return sessionStorage.maximized === "yes";
            if (command === "plugin:window|toggle_maximize") {
              sessionStorage.maximized =
                sessionStorage.maximized === "yes" ? "no" : "yes";
              window.dispatchEvent(new Event("resize"));
            }
            if (
              command === "plugin:window|minimize" ||
              command === "plugin:window|close"
            )
              sessionStorage.windowCommand = command;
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
                ...JSON.parse(sessionStorage.syncState || "{}"),
              };
            if (command.startsWith("companion_")) {
              if (command === "companion_start") {
                sessionStorage.listener = String(args.port);
              }
              if (command === "companion_stop") delete sessionStorage.listener;
              return {
                port: Number(sessionStorage.listener || 49381),
                listening: !!sessionStorage.listener,
                error: null,
              };
            }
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
    },
    { development, decorated },
  );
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
  await expect(
    page.getByRole("group", { name: "Window controls" }),
  ).toHaveCount(0);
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

test("custom Windows controls operate across dialogs and sync icons align in both themes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 840, height: 620 });
  await desktop(page, true, false);
  const control = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await control("Maximize window").click();
  await control("Restore window").press("Enter");
  await expect(control("Maximize window")).toBeVisible();
  for (let i = 0; i < 2; i++) {
    const syncIcon = await page
      .locator("footer .sync-status svg")
      .boundingBox();
    const themeIcon = await control("Switch theme")
      .locator("svg")
      .boundingBox();
    expect(syncIcon).not.toBeNull();
    expect(themeIcon).not.toBeNull();
    expect(
      Math.abs(
        syncIcon!.y +
          syncIcon!.height / 2 -
          themeIcon!.y -
          themeIcon!.height / 2,
      ),
    ).toBeLessThan(1);
    await control("Switch theme").click();
  }
  await control("New task").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Minimize window" })
    .click();
  expect(await page.evaluate(() => sessionStorage.windowCommand)).toBe(
    "plugin:window|minimize",
  );
  await page.keyboard.press("Escape");
  await control("Close window").click();
  expect(await page.evaluate(() => sessionStorage.windowCommand)).toBe(
    "plugin:window|close",
  );
});

test("sync indicator crossfades and holds successful completion for half a second", async ({
  page,
}) => {
  const phase = async (phase: string, error = "", pending = 0) => {
    await page.evaluate(
      ({ phase, error, pending }) => {
        sessionStorage.syncState = JSON.stringify({
          folder: "/sample",
          last: "2026-12-01",
          phase,
          error,
          pending,
        });
        window.dispatchEvent(new Event("focus"));
      },
      { phase, error, pending },
    );
  };
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.install({ time: new Date("2026-12-01T12:00:00Z") });
  await page.clock.pauseAt(new Date("2026-12-01T12:00:01Z"));
  await desktop(page, true);
  const status = page.locator("footer .sync-status");
  await expect(status).toHaveAccessibleName(/Local only/);
  await phase("synced");
  await expect(status).toHaveAccessibleName(/Synced/);
  await phase("checking");
  await expect(status).toHaveAccessibleName(/Syncing/);
  await expect(status.locator(".sync-label .sync-active")).toHaveCSS(
    "transition-duration",
    "0.25s",
  );
  await phase("synced");
  await page.clock.runFor(499);
  await expect(status).toHaveAccessibleName(/Syncing/);
  await phase("importing");
  await phase("publishing");
  await page.clock.runFor(1000);
  await expect(status).toHaveAccessibleName(/Syncing/);
  await expect(status.locator(".sync-cloud")).toHaveCSS(
    "filter",
    /drop-shadow/,
  );
  await phase("synced");
  await page.clock.runFor(499);
  await expect(status).toHaveAccessibleName(/Syncing/);
  await page.clock.runFor(1);
  await expect(status).toHaveAccessibleName(/Synced/);
  await phase("checking");
  await expect(status).toHaveAccessibleName(/Syncing/);
  await phase("synced");
  await phase("offline", "Folder unavailable");
  await expect(status).toHaveAccessibleName(/Changes pending/);
  await expect(status).toHaveAccessibleDescription("Folder offline");
  await page.clock.runFor(600);
  await expect(status).toHaveAccessibleName(/Changes pending/);
  await expect(status).toHaveAccessibleDescription("Folder offline");
  // The worker can briefly report unsent changes before the scan starts.
  await phase("synced");
  await expect(status).toHaveAccessibleName(/Synced/);
  await phase("synced", "", 1);
  await expect(status).toHaveAccessibleName(/Syncing/);
  await expect(status.locator(".sync-cloud")).toBeVisible();
  await page.clock.runFor(2000);
  await phase("queued");
  await expect(status).toHaveAccessibleName(/Syncing/);
  await phase("publishing");
  await page.clock.runFor(2999);
  await expect(status).toHaveAccessibleName(/Syncing/);
  await page.clock.runFor(1);
  await expect(status).toHaveAccessibleName(/Changes pending/);
  await expect(status.locator(".sync-cloud")).toHaveCount(0);
  await phase("synced");
  await expect(status).toHaveAccessibleName(/Synced/);
  await phase("pending");
  await expect(status).toHaveAccessibleName(/Syncing/);
  await page.clock.runFor(50);
  await phase("failed", "Could not publish");
  await expect(status).toHaveAccessibleName(/Changes pending/);
  await expect(status).toHaveAccessibleDescription("Sync failed");
});

test("Mac Dock icon follows the palette and respects saved appearance overrides", async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "platform", {
      value: "MacIntel",
      configurable: true,
    }),
  );
  await page.emulateMedia({ colorScheme: "light" });
  await desktop(page);
  const icon = () =>
    page.evaluate(() => JSON.parse(sessionStorage.dockIcon || "null"));
  await expect.poll(icon).toEqual({ palette: "evergreen", dark: false });
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await settings.click();
  await page.getByRole("radio", { name: "Lavender" }).check();
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(icon).toEqual({ palette: "lavender", dark: true });
  const match = page.getByRole("switch", {
    name: "Match light and dark appearance",
  });
  const original = page.getByRole("switch", {
    name: "Use default ByteDay icon",
  });
  await match.uncheck();
  await expect.poll(icon).toEqual({ palette: "lavender", dark: false });
  await original.check();
  await expect(match).toBeDisabled();
  await page.getByRole("radio", { name: "Lunar" }).check();
  await page.reload();
  await settings.click();
  await expect(original).toBeChecked();
  await expect(match).not.toBeChecked();
  await expect.poll(icon).toEqual({ palette: null, dark: false });
  await original.uncheck();
  await expect.poll(icon).toEqual({ palette: "monochrome", dark: false });
  await match.check();
  await expect.poll(icon).toEqual({ palette: "monochrome", dark: true });
});

test("Web Companion is opt-in and stays independent of compact sync status", async ({
  page,
}) => {
  await page.setViewportSize({ width: 840, height: 680 });
  await desktop(page, true);
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  const panel = page.getByRole("region", { name: "Web Companion" });
  await settings.click();
  await expect(panel).toHaveCount(0);
  await page.evaluate(() => {
    sessionStorage.syncState = JSON.stringify({
      companion: true,
      folder: "Sample",
      compact: "1/2",
      phase: "synced",
    });
  });
  await page.reload();
  await settings.click();
  const port = panel.getByLabel("Port");
  await expect(port).toHaveValue("49381");
  await port.fill("50123");
  await port.press("Enter");
  await expect(panel.getByLabel("Local address")).toHaveValue(
    "http://127.0.0.1:50123/",
  );
  await expect(page.getByText(/1\/2 devices verified/)).toBeVisible();
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await settings.click();
  await panel.getByRole("button", { name: "Stop preview" }).press("Enter");
  await expect(panel.getByRole("status")).toHaveText("Off");
});
