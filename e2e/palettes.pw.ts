import { expect, test } from "@playwright/test";

test("color palette and appearance are independent and persist on reload", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Take it Day ByteDay", exact: true }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute(
    "data-palette",
    "evergreen",
  );
  await page.getByRole("button", { name: "Start on this device" }).click();
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  const root = page.locator("html");
  await settings.click();
  const palettes = page.getByRole("group", { name: "Color palette" });
  await expect(
    palettes.getByRole("radio", { name: "Evergreen" }),
  ).toBeChecked();
  await expect(palettes.locator(".palette-swatches i")).toHaveCount(28);
  await expect(root).toHaveCSS("background-color", "rgb(248, 250, 255)");
  await expect(page.locator(".brand svg")).toHaveCSS(
    "color",
    "rgb(25, 132, 88)",
  );
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root).toHaveCSS("background-color", "rgb(0, 0, 0)");
  await expect(page.locator("aside")).toHaveCSS(
    "background-color",
    "rgb(25, 25, 25)",
  );
  await page.getByRole("button", { name: "Switch theme" }).click();
  await expect(root).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(root).toHaveAttribute("data-palette", "evergreen");
  await expect(root).toHaveAttribute("data-theme", "light");
  const sun = () =>
    page
      .locator(".panorama canvas")
      .first()
      .evaluate((el: HTMLCanvasElement) => {
        const ctx = el.getContext("2d")!;
        const [r, g] = ctx.getImageData(
          Math.floor(el.width * 0.75),
          Math.floor(el.height * 0.38),
          1,
          1,
        ).data;
        return g - r;
      });
  await expect.poll(sun).toBeGreaterThan(40);
  await settings.click();
  await palettes.getByRole("radio", { name: "Evergreen" }).press("ArrowRight");
  await expect(palettes.getByRole("radio", { name: "Clay" })).toBeChecked();
  await expect(root).toHaveCSS("background-color", "rgb(251, 250, 246)");
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect.poll(sun).toBeLessThan(-50);
  await page.reload();
  await settings.click();
  await expect(palettes.getByRole("radio", { name: "Clay" })).toBeChecked();
});

test("Lavender and Lunar apply to Today in both appearances", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start on this device" }).click();
  for (const [name, palette, lightPaper, darkPaper] of [
    ["Lavender", "lavender", "rgb(250, 247, 252)", "rgb(32, 27, 37)"],
    ["Lunar", "monochrome", "rgb(250, 250, 250)", "rgb(24, 24, 24)"],
  ]) {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("radio", { name, exact: true }).check();
    await page.getByRole("radio", { name: "Light", exact: true }).check();
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-palette", palette);
    await expect(page.locator("html")).toHaveCSS(
      "background-color",
      lightPaper,
    );
    for (const mode of ["light", "dark"]) {
      if (mode === "dark") {
        await page.getByRole("button", { name: "Switch theme" }).click();
        await expect(page.locator("html")).toHaveCSS(
          "background-color",
          darkPaper,
        );
      }
      const art = page.locator(
        mode === "dark"
          ? ".panorama .landscape-dark"
          : ".panorama canvas:first-child",
      );
      // Count hue and tonal variation to distinguish a rendered grayscale scene from an empty canvas.
      await expect
        .poll(() =>
          art.evaluate((el: HTMLCanvasElement) => {
            const pixels = el
              .getContext("2d")!
              .getImageData(0, 0, el.width, el.height).data;
            let purple = 0,
              minimum = 255,
              maximum = 0;
            for (let i = 0; i < pixels.length; i += 32) {
              if (pixels[i + 3] !== 255) continue;
              if (
                pixels[i + 2] > pixels[i + 1] + 10 &&
                pixels[i] > pixels[i + 1] + 5
              )
                purple++;
              minimum = Math.min(minimum, pixels[i]);
              maximum = Math.max(maximum, pixels[i]);
              if (pixels[i] !== pixels[i + 1] || pixels[i] !== pixels[i + 2]) {
                if (document.documentElement.dataset.palette === "monochrome")
                  return "colored";
              }
            }
            if (maximum - minimum < 60) return "empty";
            return purple > 50 ? "Lavender" : "Lunar";
          }),
        )
        .toBe(name);
    }
  }
});

test("illustrated palettes restore after reload and follow system appearance", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start on this device" }).click();
  for (const [name, light, dark] of [
    ["Arctic", "#245cca", "#82adff"],
    ["Croft", "#843847", "#e19aa3"],
    ["Bishop", "#a65648", "#f2b76a"],
  ]) {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("radio", { name, exact: true }).check();
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute(
      "data-palette",
      name.toLowerCase(),
    );
    const scene = page.locator(".panorama .illustrated-landscape");
    await expect(scene).toBeVisible();
    for (const mode of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: mode });
      await expect
        .poll(() =>
          scene.evaluate((el) =>
            getComputedStyle(el).getPropertyValue("--accent").trim(),
          ),
        )
        .toBe(mode === "light" ? light : dark);
    }
  }
});
