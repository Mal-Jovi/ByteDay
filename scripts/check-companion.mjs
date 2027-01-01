// An isolated HTTPS reverse proxy. All state, keys and browser profiles are disposable.
import { chromium, webkit, expect } from "@playwright/test";
import { createServer } from "node:https";
import http from "node:http";
import { createHash, X509Certificate } from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  existsSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
const root = mkdtempSync(join(tmpdir(), "byteday-test-"));
const file = (name) => join(root, name);
let host, proxy, port, exit;
try {
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-keyout",
      file("key"),
      "-out",
      file("cert"),
    ],
    { stdio: "ignore" },
  );
  const cert = readFileSync(file("cert"));
  const pin = createHash("sha256")
    .update(
      new X509Certificate(cert).publicKey.export({
        format: "der",
        type: "spki",
      }),
    )
    .digest("base64");
  proxy = createServer(
    { key: readFileSync(file("key")), cert },
    (request, response) => {
      const forwarded = http.request(
        {
          host: "127.0.0.1",
          port,
          headers: request.headers,
          method: request.method,
          path: request.url,
        },
        (r) => {
          response.writeHead(r.statusCode, r.headers);
          r.pipe(response);
        },
      );
      forwarded.on("error", () => {
        response.writeHead(502);
        response.end();
      });
      request.pipe(forwarded);
    },
  );
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const tlsPort = String(proxy.address().port);
  host = spawn(
    "cargo",
    [
      "test",
      "--locked",
      "--release",
      "--manifest-path",
      "src-tauri/Cargo.toml",
      "--features",
      "web-companion",
      "isolated_browser_host",
      "--",
      "--ignored",
      "--nocapture",
    ],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        BYTEDAY_TEST_HOST: root,
        BYTEDAY_TEST_PORT: tlsPort,
      },
    },
  );
  exit = once(host, "exit");
  for (let i = 0; !existsSync(file("port")); i++) {
    if (i >= 12000 || host.exitCode !== null)
      throw Error("The isolated listener did not start");
    await wait(100);
  }
  port = Number(readFileSync(file("port"), "utf8"));
  const origin = "https://localhost:" + tlsPort;
  const engines = process.argv.slice(2);
  for (const engine of engines.length ? engines : ["chrome", "webkit"]) {
    const safari = engine === "webkit";
    const browser = safari
      ? await webkit.launch()
      : await chromium.launch({
          channel: "chrome",
          args: ["--ignore-certificate-errors-spki-list=" + pin],
        });
    try {
      const context = await browser.newContext({
        viewport: { width: 390, height: 780 },
        ignoreHTTPSErrors: safari,
        hasTouch: true,
      });
      const page = await context.newPage();
      await page.route("**/*", (route) =>
        new URL(route.request().url()).origin === origin
          ? route.continue()
          : route.abort(),
      );
      page.setDefaultTimeout(9000);
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.name));
      async function checkWidths(screen) {
        for (const [width, height] of [
          [320, 640],
          [430, 932],
          [844, 390],
          [390, 780],
        ]) {
          await page.setViewportSize({ width, height });
          await expect
            .poll(
              () =>
                page.evaluate(
                  () =>
                    document.documentElement.scrollWidth - window.innerWidth,
                ),
              {
                message:
                  screen +
                  " should fit " +
                  width +
                  "px without horizontal page scrolling",
              },
            )
            .toBeLessThanOrEqual(1);
        }
      }
      const button = (name) => page.getByRole("button", { name, exact: true });
      const dialog = page.getByRole("dialog", {
        name: "Reflection",
        exact: true,
      });
      await page.goto(origin);
      await button("Request access").click();
      await expect(page.locator("#code")).toHaveText(/^\d{6}$/);
      writeFileSync(file("approve"), await page.locator("#code").textContent());
      await button("Journal").click();
      await page
        .getByLabel("Reflection date")
        .fill(safari ? "2024-02-29" : "2025-01-02");
      await button("New reflection").click();
      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      );
      const upload = { name: "pixel.png", mimeType: "image/png", buffer: png };
      const heic = {
        name: "icon.heic",
        mimeType: "image/heic",
        buffer: readFileSync("e2e/fixtures/companion-icon.heic"),
      };
      await dialog
        .getByLabel("Choose photos")
        .setInputFiles([upload, heic, upload]);
      await expect(dialog.getByText(/3 of 3 photos/)).toBeVisible();
      await expect(dialog.getByText("Saved on desktop")).toBeVisible();
      await dialog.getByLabel("What went well").fill("First snow");
      await dialog.getByLabel("Self-assessment").selectOption("5");
      await button("Done").click();
      await expect(dialog).toHaveCount(0);
      await page.reload();
      await button("Journal").click();
      await page
        .getByLabel("Reflection date")
        .fill(safari ? "2024-02-29" : "2025-01-02");
      await page.getByAltText("Reflection photo 1").click();
      await button("Next photo").click();
      await expect(page.getByAltText("Journal photo 2 of 3")).toBeVisible();
      await button("Close photo").click();
      await checkWidths("Journal");
      await button("Edit reflection").click();
      await expect(dialog.getByLabel("What went well")).toHaveValue(
        "First snow",
      );
      await dialog
        .getByLabel("Replace 1", { exact: true })
        .setInputFiles(upload);
      await expect(dialog.getByText("Saved on desktop")).toBeVisible();
      page.once("dialog", (d) => d.accept());
      await button("Remove 2").click();
      await expect(dialog.getByText(/2 of 3 photos/)).toBeVisible();
      await button("Done").click();
      await button("Edit reflection").click();
      page.once("dialog", (d) => d.accept());
      await button("Delete reflection").click();
      await button("Undo reflection deletion").click();
      await expect(page.getByAltText("Reflection photo 2")).toBeVisible();
      const routine = "Stretch " + engine;
      await button("Daily Plan").click();
      await button("New routine").click();
      await page.getByRole("dialog").getByLabel("Title").fill(routine);
      await button("Done").click();
      await button("More").click();
      await button("Progress").click();
      await page
        .getByRole("checkbox", { name: new RegExp("^" + routine + " on") })
        .click();
      await expect(
        page.getByRole("checkbox", { name: new RegExp("^" + routine + " on") }),
      ).toBeChecked();
      await button("View stats for " + routine).click();
      await expect(page.locator(".stats-summary dd").first()).toContainText(
        "1 of 1 days",
      );
      await page.getByRole("radio", { name: "Week", exact: true }).check();
      await expect(
        page.getByRole("radiogroup", { name: "Week chart" }),
      ).toBeVisible();
      await checkWidths("Stats");
      await page.goBack();
      await expect(
        page.getByRole("checkbox", { name: new RegExp("^" + routine + " on") }),
      ).toBeChecked();
      await checkWidths("Progress");
      console.log(engine, "Progress → Stats → Progress passed");
      await button("Full planner").click();
      await page
        .getByRole("combobox", { name: "Appearance" })
        .selectOption("dark");
      await page
        .getByRole("combobox", { name: "Palette" })
        .selectOption("arctic");
      await page.getByText("Request a desktop action", { exact: true }).click();
      await button("SQLite backup").click();
      await expect(page.getByText("SQLite backup · pending")).toBeVisible();
      await button("Cancel request").click();
      await expect(button("Cancel request")).toHaveCount(0);
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      await expect(page.locator("html")).toHaveAttribute(
        "data-palette",
        "arctic",
      );
      await button("Full planner").click();
      const conflict = page.getByRole("button", {
        name: new RegExp("^task · " + engine + " "),
      });
      await conflict.click();
      const title = page.locator(".recovery textarea").first();
      await checkWidths("Conflict review");
      await title.fill("Merged " + engine);
      await expect(page.getByText("Merge draft held on desktop")).toBeVisible();
      await page.reload();
      await button("Full planner").click();
      await conflict.click();
      await expect(title).toHaveValue("Merged " + engine);
      page.once("dialog", (d) => d.accept());
      await button("Save merged version").click();
      await expect(
        page.getByText("Saved on desktop", { exact: true }),
      ).toBeVisible();
      await page
        .locator("summary")
        .filter({ hasText: "Deleted records" })
        .click();
      page.once("dialog", (d) => d.accept());
      await button("Restore goal · Archived " + engine).click();
      await button("Daily Plan").click();
      await expect(button("Merged " + engine)).toBeVisible();
      await button("Goals").click();
      await expect(
        page.getByText("Archived " + engine, { exact: true }).first(),
      ).toBeVisible();
      await button("Full planner").click();
      console.log(
        engine,
        "private appearance, host cancellation, saved merge and restoration passed",
      );
      await checkWidths("Settings");
      await button("Sign out").click();
      await expect(page.getByText(/signed out/)).toBeVisible();
      expect(
        await page.evaluate(() => ({
          local: Object.keys(localStorage).sort(),
          session: sessionStorage.length,
          visibleCookies: document.cookie.length,
          plannerVisible: document.body.innerText.includes("First snow"),
        })),
      ).toEqual({
        local: ["byteday:palette", "byteday:theme"],
        session: 0,
        visibleCookies: 0,
        plannerVisible: false,
      });
      expect(errors).toEqual([]);
      console.log(
        engine,
        "portrait, landscape and signed-out storage checks passed",
      );
      console.log(
        engine,
        "paired HTTPS journal, photo, reload, restore and sign-out passed",
      );
    } finally {
      await browser.close();
    }
  }
} finally {
  proxy?.close();
  if (host && exit) {
    writeFileSync(file("stop"), "");
    const [status] = await exit;
    if (status !== 0) process.exitCode = 1;
  }
  rmSync(root, { recursive: true, force: true });
}
