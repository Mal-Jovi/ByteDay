import { expect, test } from "@playwright/test";

test("dropped and picked photos are compressed, capped, and saved to a photo-only reflection", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start on this device" }).click();
  const journal = page.getByRole("button", { name: "Journal", exact: true });
  const today = page.getByRole("button", { name: "Today", exact: true });
  const tiles = page.getByRole("region", { name: "Today’s reflection" });
  await expect(
    tiles.getByRole("button", { name: "Write today’s reflection" }),
  ).toBeVisible();
  await expect(tiles.locator(".photo-thumb")).toHaveCount(0);
  await journal.click();
  const transfer = await page.evaluateHandle(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 1900;
    canvas.height = 1200;
    const ctx = canvas.getContext("2d")!;
    // A patch of noise keeps the PNG over 200 KB while leaving the rest
    // compressible. The full canvas still exercises the 1600 px resize.
    const noise = ctx.createImageData(512, 384);
    let seed = 7;
    for (let i = 0; i < noise.data.length; i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      noise.data.set(
        [seed >>> 24, (seed >>> 16) & 255, (seed >>> 8) & 255, 255],
        i,
      );
    }
    ctx.putImageData(noise, 0, 0);
    const blob = await new Promise<Blob>((resolve) =>
      canvas.toBlob((value) => resolve(value!), "image/png"),
    );
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], "sample.png", { type: "image/png" }));
    return transfer;
  });
  expect(await transfer.evaluate((d) => d.files[0].size)).toBeGreaterThan(
    200_000,
  );
  const day = page.getByRole("region", { name: "Selected day" });
  await day.dispatchEvent("drop", { dataTransfer: transfer });
  const editor = page.getByRole("dialog", { name: /Daily reflection/ });
  const thumbs = editor.locator(".photo-thumb img");
  const photoSave = expect.configure({ timeout: 30_000 });
  await photoSave(thumbs).toHaveCount(1);
  await editor.getByRole("button", { name: "View photo 1" }).click();
  const viewer = page.getByRole("dialog", {
    name: "Journal photo",
    exact: true,
  });
  await expect(viewer).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Next photo" })).toHaveCount(
    0,
  );
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(
    editor.getByRole("button", { name: "View photo 1" }),
  ).toBeFocused();
  const first = await thumbs.first().getAttribute("src");
  expect(
    Buffer.from(first!.split(",")[1], "base64").length,
  ).toBeLessThanOrEqual(200_000);
  await editor.dispatchEvent("drop", { dataTransfer: transfer });
  await photoSave(thumbs).toHaveCount(2);
  const tiny = {
    name: "pixel.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      await page.evaluate(
        () => document.createElement("canvas").toDataURL().split(",")[1],
      ),
      "base64",
    ),
  };
  await editor.locator("input[type=file]").setInputFiles(tiny);
  await expect(thumbs).toHaveCount(3);
  await editor.dispatchEvent("drop", { dataTransfer: transfer });
  await expect(editor.getByRole("alert")).toContainText("three photos");
  await expect(thumbs).toHaveCount(3);
  const thirdSrc = await thumbs.nth(2).getAttribute("src");
  await editor.getByRole("button", { name: "View photo 3" }).click();
  await expect(viewer.getByRole("img")).toHaveAttribute("src", thirdSrc!);
  await viewer.getByRole("button", { name: "Next photo" }).click();
  await expect(viewer.getByRole("img")).toHaveAttribute("src", first!);
  await page.keyboard.press("ArrowLeft");
  await expect(viewer.getByRole("status")).toHaveText("3 of 3");
  await viewer.getByRole("button", { name: "Previous photo" }).click();
  await expect(viewer.getByRole("status")).toHaveText("2 of 3");
  await page.keyboard.press("Escape");
  await expect(
    editor.getByRole("button", { name: "View photo 3" }),
  ).toBeFocused();
  await editor.getByRole("button", { name: "Done", exact: true }).click();
  await today.click();
  await expect(tiles.locator(".photo-thumb")).toHaveCount(3);
  const boxes = await tiles.getByRole("button").evaluateAll((buttons) =>
    buttons.map((button) => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return { x, y, width, height };
    }),
  );
  for (const [index, box] of boxes.entries()) {
    expect(Math.abs(box.width - box.height)).toBeLessThan(1);
    expect(Math.abs(box.width - boxes[0].width)).toBeLessThan(1);
    expect(box.y).toBeCloseTo(boxes[0].y);
    if (index > 0) expect(box.x).toBeGreaterThan(boxes[index - 1].x);
  }
  await tiles.getByRole("button", { name: "View photo 3" }).click();
  await expect(viewer.getByRole("img")).toHaveAttribute("src", thirdSrc!);
  await page.keyboard.press("ArrowRight");
  await expect(viewer.getByRole("img")).toHaveAttribute("src", first!);
  await page.keyboard.press("Escape");
  await expect(
    tiles.getByRole("button", { name: "View photo 3" }),
  ).toBeFocused();
  await tiles
    .getByRole("button", { name: "Review today’s reflection" })
    .click();
  const chooser = page.waitForEvent("filechooser");
  await editor.getByRole("button", { name: "Replace photo 1" }).click();
  await (await chooser).setFiles(tiny);
  await expect(thumbs.first()).not.toHaveAttribute("src", first!);
  await editor.getByRole("button", { name: "Remove photo 2" }).click();
  await expect(thumbs).toHaveCount(2);
  await editor.getByRole("button", { name: "Done", exact: true }).click();
  await expect(tiles.locator(".photo-thumb")).toHaveCount(2);
  await journal.click();
  await expect(day.locator(".photo-thumb")).toHaveCount(2);
  await page.reload();
  await journal.click();
  await expect(day.locator(".photo-thumb")).toHaveCount(2);
  await day.getByRole("button", { name: "View photo 1" }).click();
  await expect(
    page.getByRole("dialog", { name: "Journal photo" }),
  ).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(viewer.getByRole("status")).toHaveText("2 of 2");
  await page.keyboard.press("Escape");
  await expect(day.getByRole("button", { name: "View photo 1" })).toBeFocused();
  await page.getByLabel("Reflection date").fill("2020-01-01");
  await expect(day.locator(".photo-thumb")).toHaveCount(0);
  await expect(page.getByText("2 photos", { exact: true })).toBeVisible();
});
