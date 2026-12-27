import { expect, test } from "@playwright/test";

test("color palette and appearance are independent and persist on reload", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await page.getByRole("button", { name: "Start on this device" }).click();
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  const root = page.locator("html");
  await settings.click();
  const palettes = page.getByRole("group", { name: "Color palette" });
  await expect(palettes.getByRole("radio", { name: "Classic" })).toBeChecked();
  await expect(palettes.locator(".palette-swatches i")).toHaveCount(8);
  await palettes.getByRole("radio", { name: "Evergreen" }).check();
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
  await palettes.getByRole("radio", { name: "Evergreen" }).press("ArrowLeft");
  await expect(palettes.getByRole("radio", { name: "Classic" })).toBeChecked();
  await expect(root).toHaveCSS("background-color", "rgb(251, 250, 246)");
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect.poll(sun).toBeLessThan(-50);
});
