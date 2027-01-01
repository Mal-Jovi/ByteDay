import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

async function audit(page: Page) {
  const report = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(
    report.violations.map((v) => ({
      rule: v.id,
      nodes: v.nodes.map((n) => [n.target, n.failureSummary]),
    })),
  ).toEqual([]);
}
test("keyboard entry, chart progress, modal focus and rating selection", async ({
  page,
}) => {
  await page.goto("/");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await expect(
    page.getByText(/database and drafts|Browser preview/),
  ).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: /Start on this device/ }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await button("Goals").press("Enter");
  await button("New goal").press("Enter");
  const title = page.getByRole("textbox", { name: "Title" });
  await expect(page.getByRole("dialog", { name: "New goal" })).toBeVisible();
  await expect(title).toBeFocused();
  await page.keyboard.type("Evening walk");
  await page.keyboard.press("Enter");
  await expect(button("New goal")).toBeFocused();
  const preview = page.getByTitle("Open goal grid for Evening walk");
  await expect(preview).toContainText("No actions planned");
  await preview.press("Enter");
  await expect(
    page.getByRole("group", { name: "Planning tree" }).getByRole("button"),
  ).toHaveCount(81);
  await button("Today").click();
  await button("New task").click();
  await title.fill("Walk home");
  const editorGoal = page.getByRole("combobox", { name: "Goal", exact: true });
  await editorGoal.click();
  await page.getByRole("option", { name: "Evening walk" }).click();
  await expect(editorGoal).toHaveText("Evening walk");
  await editorGoal.click();
  await page.getByRole("option", { name: "No goal" }).click();
  await expect(editorGoal).toHaveText("No goal");
  await button("Done").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await button("Journal").click();
  await button("Write reflection").press("Enter");
  await expect(
    page.getByRole("dialog", { name: /Daily reflection/ }),
  ).toBeVisible();
  await expect(page.getByLabel("What went well?")).toBeFocused();
  for (let i = 0; i < 3; i++) await page.keyboard.press("Tab");
  const slider = page.getByRole("slider", { name: "Self-assessment" });
  await expect(slider).toBeFocused();
  await expect(slider).toHaveAttribute("aria-valuetext", "Not rated");
  await page.keyboard.press("ArrowRight");
  await expect(slider).toHaveValue("2");
  await audit(page);
  await page.keyboard.press("Escape");
  await expect(button("Edit reflection")).toBeFocused();
  await button("Edit reflection").press("Enter");
  await expect(slider).toHaveValue("2");
  await slider.scrollIntoViewIfNeeded();
  const track = (await slider.boundingBox())!;
  const y = track.y + track.height / 2;
  await page.mouse.move(track.x + track.width / 4, y);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width - 2, y, { steps: 8 });
  await page.mouse.up();
  await expect(slider).toHaveValue("5");
  await button("Done").click();
  await expect(page.getByText("Self-assessment · 5 / 5")).toBeVisible();
});
test("accessible launch, navigation and settings in both themes", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Take it Day ByteDay", exact: true }),
  ).toBeVisible();
  await audit(page);
  await page.getByRole("button", { name: /Start on this device/ }).click();
  const nav = page.getByRole("navigation");
  for (const name of [
    "Today",
    "Goals",
    "Goal Grid",
    "Daily Plan",
    "Journal",
    "Progress",
    "Stats",
    "Settings",
  ]) {
    await nav.getByRole("button", { name, exact: true }).click();
    await audit(page);
  }
  await page.getByRole("button", { name: "Switch theme" }).first().click();
  await audit(page);
});

test("the tree has one tab stop, navigates across squares and edits linked areas", async ({
  page,
}) => {
  await page.goto("/");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.getByRole("button", { name: /Start on this device/ }).click();
  await button("Goals").click();
  for (const name of ["First", "Second"]) {
    await button("New goal").click();
    await page.getByRole("textbox", { name: "Title" }).fill(name);
    await button("Done").click();
  }
  await page
    .getByTitle("Open goal grid for First", { exact: true })
    .locator(".grid-miniature")
    .click();
  const tree = page.getByRole("group", { name: "Planning tree" });
  const cell = (index: number) =>
    tree.locator('[data-position="' + index + '"]');
  await expect(tree.locator('[tabindex="0"]')).toHaveCount(1);
  const help = button("Goal Grid help");
  await expect(help).toHaveAttribute("aria-expanded", "false");
  await help.press("Enter");
  await expect(page.getByText(/Name an area around the goal/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(help).toBeFocused();
  await help.click();
  await page.getByRole("heading", { name: "Goal Grid" }).click();
  await expect(help).toHaveAttribute("aria-expanded", "false");
  await button("Name your first area").focus();
  await page.keyboard.press("Tab");
  await expect(cell(40)).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(cell(39)).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(cell(38)).toBeFocused();
  await page.keyboard.press("Home");
  await expect(cell(36)).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(cell(36)).toBeFocused();
  await page.keyboard.press("Control+End");
  await expect(cell(80)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(cell(80)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(cell(40)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowLeft");
  await expect(cell(30)).toBeFocused();
  await page.keyboard.press("Enter");
  const title = page.getByRole("textbox", { name: "Title" });
  await title.fill("Mobility");
  await title.press("Enter");
  await expect(cell(30)).toBeFocused();
  await expect(cell(10)).toHaveText("Mobility");
  await button("Center goal").click();
  await expect(
    page.getByRole("combobox", { name: "Jump to area" }),
  ).toHaveCount(0);
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await expect(cell(10)).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await title.fill("Morning walk");
  await page.getByLabel("Completed").check();
  await button("Done").click();
  await expect(cell(11)).toBeFocused();
  await expect(page.getByText("1 / 8 grid slots complete")).toBeVisible();
  await button("Area detail").click();
  await expect(page.getByRole("heading", { name: "Mobility" })).toBeFocused();
  await expect(page.getByText("1 of 1 planned actions complete")).toBeVisible();
  await button("Add action").click();
  await title.fill(
    "A longer action title that remains readable in a small window",
  );
  await button("Done").click();
  await expect(page.getByText("1 of 2 planned actions complete")).toBeVisible();
  await audit(page);
  await button("Full grid").click();
  await expect(cell(11)).toBeFocused();
  await audit(page);
  await page.getByRole("combobox", { name: "Goal", exact: true }).click();
  await page.getByRole("option", { name: "Second", exact: true }).click();
  await expect(cell(40)).toHaveAttribute("tabindex", "0");
  await expect(cell(10)).toHaveText("Area 1");
  await button("Goals").click();
  const grids = page.getByRole("list", { name: "Goal grids" });
  await expect(grids.getByRole("listitem")).toHaveCount(2);
  await expect(grids.getByTitle("Open goal grid for First")).toContainText(
    "Goal grid",
  );
  const second = grids.getByTitle("Open goal grid for Second");
  await expect(second).toContainText("Active grid");
  await second.getByText("Second", { exact: true }).click();
  await expect(cell(40)).toHaveText("Second");
  await button("Today").click();
  const preview = page.getByRole("button", { name: /Active grid/ });
  await expect(preview).toContainText("Second");
  await expect(preview).toContainText("No actions planned");
  await page.reload();
  await preview.click();
  await expect(cell(40)).toHaveText("Second");
  await page.getByLabel("Goal", { exact: true }).click();
  await page.getByRole("option", { name: "First", exact: true }).click();
  await button("Today").click();
  await expect(preview).toContainText("First");
  await expect(preview).toContainText("1 of 2 actions complete");
  await expect(preview.locator("[data-state]")).toHaveCount(81);
  await expect(preview.locator('[data-state="complete"]')).toHaveCount(1);
  await expect(
    preview.locator(".mini-block").first().locator("span").nth(5),
  ).toHaveAttribute("data-state", "complete");
  await preview.press("Enter");
  await cell(11).click();
  await page
    .getByRole("checkbox", { name: "Completed", exact: true })
    .uncheck();
  await button("Done").click();
  await button("Today").click();
  await expect(preview).toContainText("0 of 2 actions complete");
  await expect(preview.locator('[data-state="complete"]')).toHaveCount(0);
});

test("Goal previews keep editing separate and list goal actions by area and date", async ({
  page,
}) => {
  await page.goto("/");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const title = page.getByRole("textbox", { name: "Title" });
  const date = page.getByLabel("Target date");
  const save = async (name: string, value?: string) => {
    await title.fill(name);
    if (value) await date.fill(value);
    await button("Done").click();
  };
  await page.getByRole("button", { name: /Start on this device/ }).click();
  await button("Goals").click();
  await button("New goal").click();
  await save("Training");
  const shortcut = page.getByTitle("Open goal grid for Training");
  await expect(shortcut.locator("[data-state]")).toHaveCount(81);
  await shortcut.focus();
  await page.keyboard.press("Tab");
  const edit = button("Edit goal Training");
  await expect(edit).toBeFocused();
  await edit.press("Enter");
  await expect(
    page.getByRole("dialog", { name: "Edit goal", exact: true }),
  ).toBeVisible();
  await page.getByLabel("Why does this matter?").fill("Train for a race");
  await button("Done").click();
  await expect(page.getByText("Train for a race")).toHaveCount(0);
  await audit(page);
  await expect(
    page.getByRole("heading", { name: "Other goals" }),
  ).toBeVisible();
  await button("Add other goal").click();
  await expect(
    page.getByRole("dialog", { name: "New other goal" }),
  ).toBeVisible();
  await save("Plan a hike");
  await shortcut.getByText("Training", { exact: true }).click();
  await expect(
    page.getByRole("combobox", { name: "Goal", exact: true }),
  ).toHaveText("Training");

  await button("Area 1 · Add").click();
  await save("Strength");
  await button("Area 2 · Add").click();
  await save("balance");
  for (const [area, slot, action, target] of [
    [1, 1, "Stretch", ""],
    [1, 2, "Lift", "2027-01-10"],
    [1, 3, "Warm up", "2026-12-27"],
    [2, 1, "Practise", "2027-02-14"],
    [3, 1, "Walk", ""],
  ] as const) {
    await button(`Area ${area}, action ${slot} · Add`).click();
    await expect(
      page.getByRole("dialog", { name: "New goal action" }),
    ).toBeVisible();
    await save(action, target);
  }
  const actions = page.getByRole("region", { name: "Goal actions" });
  await expect(actions.getByRole("heading", { level: 3 })).toHaveText([
    "Area 3",
    "balance",
    "Strength",
  ]);
  const names = actions.getByRole("button");
  await expect(names).toHaveText([
    "Walk",
    "Practise",
    "Warm up",
    "Lift",
    "Stretch",
  ]);
  await button("Stretch").click();
  await expect(
    page.getByRole("dialog", { name: "Edit goal action" }),
  ).toBeVisible();
  await date.fill("2027-01-05");
  await button("Done").click();
  await expect(names).toHaveText([
    "Walk",
    "Practise",
    "Warm up",
    "Stretch",
    "Lift",
  ]);
  await actions.getByRole("checkbox", { name: "Warm up" }).click();
  await expect(actions.getByText("1 / 5")).toBeVisible();
  await button("Area 1 · Strength").focus();
  await button("Area detail").click();
  await expect(page.locator(".area-detail .name")).toHaveText([
    "Warm up",
    "Stretch",
    "Lift",
  ]);
  await button("Goals").click();
  await expect(shortcut).toContainText("1 of 5 actions complete");
  await expect(shortcut.locator('[data-state="complete"]')).toHaveCount(1);
  await expect(shortcut.locator('[data-state="planned"]')).toHaveCount(4);
  await button("Daily Plan").click();
  await expect(
    page.getByRole("heading", { name: "Other goals" }),
  ).toBeVisible();
  await button("Progress").click();
  await expect(page.locator(".summary")).toContainText("Goal actions");
  await expect(page.locator(".summary")).toContainText("Other goals");
});

test("Other goals sort by target date across Goals, Goal Grid and Daily Plan", async ({
  page,
}) => {
  await page.goto("/");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.getByRole("button", { name: /Start on this device/ }).click();
  await button("Goals").click();
  await button("New goal").click();
  const title = page.getByRole("textbox", { name: "Title" });
  const date = page.getByLabel("Target date");
  await title.fill("Training");
  await button("Done").click();
  await page.getByTitle("Open goal grid for Training").click();
  for (const [name, target] of [
    ["Choose a route", ""],
    ["Race", "2027-01-10"],
    ["Register", "2026-12-20"],
    ["Buy shoes", "2026-12-20"],
  ]) {
    await button("Add other goal").click();
    await title.fill(name);
    if (target) await date.fill(target);
    await button("Done").click();
  }
  const goals = page
    .getByRole("heading", { name: "Other goals" })
    .locator("../..")
    .locator(".name");
  await expect(goals).toHaveText([
    "Register",
    "Buy shoes",
    "Race",
    "Choose a route",
  ]);
  await button("Goals").click();
  await expect(goals).toHaveText([
    "Register",
    "Buy shoes",
    "Race",
    "Choose a route",
  ]);
  await button("Choose a route").click();
  await date.fill("2026-12-01");
  await button("Done").click();
  const reordered = ["Choose a route", "Register", "Buy shoes", "Race"];
  await expect(goals).toHaveText(reordered);
  await button("Daily Plan").click();
  await expect(goals).toHaveText(reordered);
  await button("Goal Grid").click();
  await expect(goals).toHaveText(reordered);
});

test("weekly history excludes pre-start days and drills down from a longer period", async ({
  page,
}) => {
  await page.setViewportSize({ width: 840, height: 620 });
  await page.goto("/");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.getByRole("button", { name: /Start on this device/ }).click();
  await button("Daily Plan").click();
  await button("Add routine").click();
  await page.getByRole("textbox", { name: "Title" }).fill("Read");
  await button("Done").click();
  await button("Progress").click();
  const panel = await page.locator(".scroll").boundingBox();
  expect(panel?.width).toBeGreaterThan(600);
  expect(panel?.y).toBe(0);
  const log = page.getByRole("button", { name: /^Read \d{4}-/ });
  await expect(log).toHaveCount(1);
  await expect(page.getByText("0/1")).toBeVisible();
  await expect(page.getByRole("columnheader", { name: /Today/ })).toBeVisible();
  await expect(
    page.getByText("0 of 1 routine check-in", { exact: true }),
  ).toBeVisible();
  await log.click();
  await expect(page.getByText("1/1", { exact: true })).toBeVisible();
  await expect(page.getByText("100%")).toBeVisible();
  await button("Previous week").click();
  await expect(log).toHaveCount(0);
  await expect(page.getByText("No eligible check-ins")).toBeVisible();
  await button("Next week").click();
  const period = page.getByRole("combobox", { name: "Reporting period" });
  const trigger = await period.boundingBox();
  await period.press("Enter");
  await expect(page.getByRole("option")).toHaveText([
    "Week",
    "Month",
    "Quarter",
  ]);
  const menu = await page.getByRole("listbox").boundingBox();
  expect(menu!.y).toBeGreaterThanOrEqual(trigger!.y + trigger!.height);
  await expect(
    page.getByRole("option", { name: "Week", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("End");
  await expect(
    page.getByRole("option", { name: "Quarter", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  const week = page.getByRole("button", { name: /Review week ending/ });
  await expect(week).toHaveCount(12);
  await audit(page);
  await week.first().click();
  await expect(page.getByText("No eligible check-ins")).toBeVisible();
  await button("Return to today").click();
  await expect(log).toHaveAttribute("aria-pressed", "true");
  await log.click();
  await expect(page.getByText("0/1")).toBeVisible();
  await button("Switch theme").click();
  await audit(page);
});

test("conflict review combines fields without committing until save", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const task = {
      kind: "task",
      id: "test-task",
      created: 1,
      deleted: false,
      fields: { title: "Morning", notes: "Run" },
      heads: ["a", "b"],
      conflicts: ["title", "notes"],
      versions: ["a", "b"].map((id, i) => ({
        id,
        modified: 1,
        device: id,
        deleted: false,
        fields: { title: i ? "Evening" : "Morning", notes: i ? "Read" : "Run" },
      })),
    };
    localStorage.setItem(
      "byteday:preview",
      JSON.stringify({ rows: [task], ready: true }),
    );
  });
  await page.goto("/");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Daily Plan").click();
  await button("Morning").click();
  await button("Use title from version 2").click();
  await button("Use notes from version 1").click();
  await expect(
    page.getByRole("textbox", { name: "title", exact: true }),
  ).toHaveValue("Evening");
  await expect(
    page.getByRole("textbox", { name: "notes", exact: true }),
  ).toHaveValue("Run");
  await audit(page);
  await button("Save merged record").click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await button("Evening").click();
  await expect(
    page.getByRole("textbox", { name: "Notes", exact: true }),
  ).toHaveValue("Run");
});

test("daily plan excludes future routines and sends disputed logs to review", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const row = {
      kind: "routine",
      id: "future",
      fields: { title: "Future walk", start: "2999-01-01" },
      heads: ["a"],
      deleted: false,
      created: 1,
      versions: [],
      conflicts: [],
    };
    const disputed = {
      ...row,
      id: "review",
      fields: { title: "Stretch", start: "2000-01-01" },
      heads: ["a", "b"],
      conflicts: ["title"],
      versions: ["a", "b"].map((id) => ({
        id,
        device: id,
        modified: 1,
        fields: { title: id },
        deleted: false,
      })),
    };
    localStorage.setItem(
      "byteday:preview",
      JSON.stringify({ ready: true, rows: [row, disputed] }),
    );
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Daily Plan", exact: true }).click();
  await expect(
    page.getByRole("checkbox", { name: "Future walk" }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Review Stretch" }).click();
  await expect(
    page.getByRole("dialog", { name: "Review conflict" }),
  ).toBeVisible();
});

test("Today prioritizes due work and Daily plan keeps every date group reachable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 840, height: 620 });
  await page.addInitScript(() => {
    const now = new Date();
    const date = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, "0"),
      String(now.getDate()).padStart(2, "0"),
    ].join("-");
    const rows = [
      ["Buy paper", ""],
      ["Deliver print", "2999-01-01"],
      ["Sketch park", date],
      ["Return book", "2001-01-01"],
    ].map(([title, date], i) => ({
      kind: "task",
      id: "t" + i,
      created: i,
      fields: { title, date },
      heads: ["v" + i],
      deleted: false,
      conflicts: [],
      versions: [],
    }));
    localStorage.setItem(
      "byteday:preview",
      JSON.stringify({ ready: true, rows }),
    );
  });
  await page.goto("/");
  const check = (name: string) => page.getByRole("checkbox", { name });
  await expect(check("Return book")).toBeInViewport();
  await expect(page.getByText("Overdue · Jan 1")).toBeVisible();
  await expect(check("Buy paper")).toHaveCount(0);
  await expect(check("Deliver print")).toHaveCount(0);
  await check("Return book").click();
  await page.getByText("Completed tasks · 1").click();
  await expect(check("Return book")).toBeChecked();
  await check("Return book").click();
  await page.getByRole("button", { name: "Daily Plan", exact: true }).click();
  for (const name of ["Overdue", "Today", "Upcoming", "Unscheduled"])
    await expect(
      page.getByRole("heading", { name, exact: true }),
    ).toBeVisible();
  await expect(check("Buy paper")).toBeVisible();
  await expect(check("Deliver print")).toBeVisible();
});

test("Journal shows the selected reflection and keeps Done visible as prompts scroll", async ({
  page,
}) => {
  await page.setViewportSize({ width: 840, height: 620 });
  await page.goto("/");
  await page.getByRole("button", { name: "Start on this device" }).click();
  await page.getByRole("button", { name: "Journal", exact: true }).click();
  const date = page.getByLabel("Reflection date");
  await date.fill("2024-05-06");
  await page.getByRole("button", { name: "Write reflection" }).click();
  await page.getByLabel("What went well?").fill("Drafted a route");
  await page.getByLabel("Where did you struggle?").fill("Lost the trail");
  const done = page.getByRole("button", { name: "Done", exact: true });
  await expect(done).toBeInViewport({ ratio: 1 });
  await page
    .getByLabel("What will you do differently tomorrow?")
    .fill("Bring the map");
  await expect(page.getByRole("status")).toHaveText("Saved");
  await expect(page.getByRole("status")).toBeInViewport({ ratio: 1 });
  await expect(done).toBeInViewport({ ratio: 1 });
  await done.click();
  await expect(
    page.getByRole("region", { name: "Selected day" }),
  ).toContainText("Lost the trail");
  await date.fill("2024-05-07");
  await expect(page.getByText("No reflection for this day yet.")).toBeVisible();
  const preview = page.getByRole("button", { name: /May 6.*Drafted a route/ });
  await expect(preview).not.toContainText("Lost the trail");
  await preview.click();
  await expect(page.getByLabel("Where did you struggle?")).toHaveValue(
    "Lost the trail",
  );
  await page.keyboard.press("Escape");
  await expect(preview).toBeFocused();
});

test("appearance follows System, persists overrides and fades for 750 ms", async ({
  page,
}) => {
  await page.emulateMedia({
    colorScheme: "light",
    reducedMotion: "no-preference",
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Start on this device" }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const root = page.locator("html");
  await expect(page.getByRole("radio", { name: "System" })).toBeChecked();
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root).toHaveAttribute("data-theme", "dark");
  await expect(root).toHaveCSS("transition-duration", "0.75s");
  await expect(root).not.toHaveClass(/theme-fade/);
  await page.getByText("Light", { exact: true }).click();
  await expect(root).toHaveAttribute("data-theme", "light");
  await expect(root).toHaveCSS("transition-duration", "0.75s");
  await page.reload();
  await expect(root).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("radio", { name: "Light" })).toBeChecked();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByText("System", { exact: true }).click();
  await expect(root).toHaveAttribute("data-theme", "dark");
  await expect(root).not.toHaveClass(/theme-fade/);
  await expect(
    page.getByRole("button", { name: "Restore history" }),
  ).toBeHidden();
  await page.getByText("Recovery", { exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Restore history" }),
  ).toBeVisible();
});

test("calendar pill shows weekdays, four week buckets and actual month lengths", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(2026, 5, 16, 12));
  await page.goto("/");
  await page.getByRole("button", { name: /Start on this device/ }).click();
  for (const [day, week, month, values] of [
    ["2/7", "3/4", "6/12", [2026, 5, 16]],
    ["1/7", "4/4", "8/12", [2020, 7, 31]],
    ["4/7", "4/4", "2/12", [2024, 1, 29]],
    ["2/7", "4/4", "6/12", [2026, 5, 30]],
    ["1/7", "1/4", "2/12", [2021, 1, 1]],
  ] as const) {
    await page.clock.setFixedTime(
      new Date(values[0], values[1], values[2], 12),
    );
    await page.reload();
    for (const [label, fraction] of [
      ["Day", day],
      ["Week", week],
      ["Month", month],
    ]) {
      const meter = page.getByRole("meter", { name: label, exact: true });
      const [current, total] = fraction.split("/");
      await expect(meter).toHaveAttribute("aria-valuenow", current);
      await expect(meter.locator("i")).toHaveCount(Number(total));
      await expect(meter.locator(".elapsed")).toHaveCount(Number(current));
    }
    const expand = page.getByRole("button", { name: "Expand calendar" });
    await expand.press("Enter");
    const detail = page.locator("#calendar-detail");
    await expect(detail.locator(".weekday-squares span")).toHaveCount(7);
    await expect(detail.locator(".month-day")).toHaveCount(
      new Date(values[0], values[1] + 1, 0).getDate(),
    );
    await expect(detail.locator(".year-row")).toHaveCount(12);
    await expect(detail.locator(".year-row").nth(1).locator("i")).toHaveCount(
      new Date(values[0], 2, 0).getDate(),
    );
    await expect(detail.locator(".month-day[aria-current=date]")).toHaveText(
      String(values[2]),
    );
    await detail.locator("h2").first().click();
    await expect(expand).toHaveCount(0);
    await page.getByRole("heading", { name: "Today." }).click();
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    await expand.press("Enter");
    await page.keyboard.press("Escape");
    await expect(expand).toHaveAttribute("aria-expanded", "false");
  }
});

test("switching goal grids preserves the Windows frame and scroll position", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 580 });
  await page.goto("/");
  await page.getByRole("button", { name: "Start on this device" }).click();
  await page.evaluate(() =>
    document.documentElement.classList.add("windows-frame"),
  );
  await page.getByRole("button", { name: "Goals", exact: true }).click();
  for (const name of ["First grid", "Second grid"]) {
    await page.getByRole("button", { name: "New goal" }).click();
    await page.getByRole("textbox", { name: "Title" }).fill(name);
    await page.getByRole("button", { name: "Done", exact: true }).click();
  }
  await page.getByTitle("Open goal grid for First grid").click();
  const pane = page.locator(".scroll");
  const position = () =>
    pane.evaluate((el) => ({
      top: el.getBoundingClientRect().top,
      scroll: el.scrollTop,
      windowScroll: window.scrollY,
    }));
  await pane.evaluate((el) => {
    el.scrollTop = 12;
  });
  const before = await position();
  expect(before.scroll).toBeGreaterThan(0);
  const trigger = page.getByRole("combobox", { name: "Goal", exact: true });
  await trigger.click();
  const second = page.getByRole("option", { name: "Second grid" });
  await expect(second).toBeVisible();
  expect(await position()).toEqual(before);
  await second.click();
  await expect(trigger).toHaveText("Second grid");
  expect(await position()).toEqual(before);
});

test("Stats compares like periods, switches routines and exposes chart values by keyboard", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(2026, 2, 7, 12));
  await page.addInitScript(() => {
    const row = {
      created: 1,
      conflicts: [],
      deleted: false,
      versions: [],
      heads: [],
    };
    const rows = [
      {
        ...row,
        id: "walk",
        kind: "routine",
        fields: { title: "Evening walk", start: "2024-11-01" },
      },
      {
        ...row,
        id: "read",
        kind: "routine",
        fields: { title: "Read", start: "2026-03-07" },
      },
      {
        ...row,
        id: "future",
        kind: "routine",
        fields: { title: "Stretch", start: "2026-04-01" },
      },
      ...[
        "2025-03-02",
        "2025-03-08",
        "2026-02-01",
        "2026-03-03",
        "2026-03-07",
      ].map((date) => ({
        ...row,
        id: date,
        kind: "check",
        fields: { routine: "walk", date, done: "yes" },
      })),
    ];
    localStorage.setItem(
      "byteday:preview",
      JSON.stringify({ ready: true, rows }),
    );
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Stats" }).press("Enter");
  const summary = page.locator(".stats-summary dd");
  await expect(summary).toHaveText(["3 of 66 days", "4.5%", "1.0 check-ins"]);
  const headers = (unit: string) =>
    expect(page.getByRole("columnheader")).toHaveText([
      "Comparison",
      "",
      "Selected " + unit,
      "Previous " + unit,
    ]);
  const values = (year: string) =>
    page
      .getByRole("rowheader", { name: year, exact: true })
      .locator("..")
      .getByRole("cell");
  const change = values("2026").first();
  await headers("year");
  await expect(page.getByRole("columnheader").nth(1)).toHaveAccessibleName(
    "Change",
  );
  await expect(change).toHaveText("+200%");
  const cell = (await change.boundingBox())!;
  const delta = (await change.locator(".stats-delta").boundingBox())!;
  const selected = (await values("2026").nth(1).boundingBox())!;
  const gap = selected.x - delta.x - delta.width;
  expect(Math.abs(gap - (selected.x - cell.x - delta.width) / 2)).toBeLessThan(
    1,
  );
  await expect(values("2025").first()).toHaveText("—");
  const months = page.getByRole("radiogroup", { name: "Year chart" });
  await expect(months.getByRole("radio")).toHaveCount(3);
  const march = months.getByRole("radio", {
    name: /Mar 1 .*2026.*2\/7.*2025.*1\/7/,
  });
  await expect(march).toBeChecked();
  await march.press("ArrowLeft");
  await expect(months.getByRole("radio", { name: /^Feb/ })).toBeChecked();
  await expect(page.locator(".trend-reading")).toContainText("3.6% (1/28)");
  await audit(page);
  await expect(change.locator('[data-direction="up"] svg')).toBeVisible();
  const year = (year: string) =>
    page.getByRole("button", { name: year, exact: true });
  await expect(year("2024")).toHaveAttribute("aria-pressed", "false");
  await year("2024").click();
  await expect(months.getByRole("radio").last()).toHaveAccessibleName(
    /2024.*No data/,
  );
  await year("2026").click();
  await expect(months.getByRole("radio")).toHaveCount(12);
  await year("2025").click();
  await expect(year("2024")).toBeDisabled();
  await expect(page.getByRole("rowheader")).toHaveText(["2024"]);
  await expect(values("2024").nth(1)).toContainText("Jan 1 – Dec 31, 2024");
  await expect(months.getByRole("radio").last()).toHaveAccessibleName(
    /^Dec 1 .*2024.*0\/31/,
  );
  await year("2026").click();
  await year("2024").click();
  const mode = (name: string) => page.getByRole("radio", { name, exact: true });
  const chart = (range: string) =>
    page.getByRole("radiogroup", { name: range + " chart" }).getByRole("radio");
  await mode("Year").press("ArrowLeft");
  await expect(chart("Quarter")).toHaveCount(10);
  await headers("quarter");
  await expect(values("2026").nth(1)).toContainText("Jan 1 – Mar 7, 2026");
  await expect(values("2026").last()).toContainText("Oct 1 – Dec 7, 2025");
  await expect(change).toHaveText("+4.5%");
  await mode("Quarter").press("ArrowLeft");
  await expect(chart("Month")).toHaveCount(7);
  await headers("month");
  await expect(change).toHaveText("+100%");
  await page.getByRole("button", { name: "Previous month" }).click();
  await expect(chart("Month")).toHaveCount(28);
  await expect(values("2026").nth(1)).toContainText("Feb 1 – Feb 28, 2026");
  await expect(values("2026").last()).toContainText("Jan 1 – Jan 31, 2026");
  await expect(chart("Month").first()).toHaveAccessibleName(
    /Feb 1, 2026.*1\/1/,
  );
  await page.getByRole("button", { name: "Next month" }).click();
  await mode("Month").press("ArrowLeft");
  await expect(chart("Week")).toHaveCount(7);
  await expect(chart("Week").last()).toBeChecked();
  await expect(page.locator(".trend-stage [inert]")).toHaveCount(0);
  await headers("week");
  await expect(change).toHaveText("+28.6%");
  await expect(change.locator('[data-direction="up"] svg')).toBeVisible();
  await expect(values("2026").last()).toContainText("Feb 22 – Feb 28, 2026");
  await page.getByRole("button", { name: "Previous week" }).click();
  await expect(values("2026").nth(1)).toContainText("Feb 22 – Feb 28, 2026");
  await expect(change).toHaveText("No change");
  await expect(summary).toHaveText(["3 of 66 days", "4.5%", "1.0 check-ins"]);
  await page.getByRole("button", { name: "Switch theme" }).click();
  await page.setViewportSize({ width: 840, height: 620 });
  await audit(page);
  const routine = page.getByRole("button", { name: /^Routines,/ });
  const choice = (name: string) =>
    page.getByRole("checkbox", { name, exact: true });
  await routine.press("Enter");
  await expect(choice("Evening walk")).toBeDisabled();
  await choice("Read").press("Space");
  await expect(routine).toHaveText("2 routines");
  await expect(page.locator(".trend-lines path")).toHaveCount(2);
  await expect(chart("Week").last()).toHaveAccessibleName(
    /Evening walk.*Read.*No data/,
  );
  await expect(
    page
      .getByRole("table", { name: "Year-to-date averages" })
      .getByRole("rowheader"),
  ).toHaveText(["Evening walk", "Read"]);
  await audit(page);
  await choice("Evening walk").click();
  await choice("Read").press("Escape");
  await expect(routine).toBeFocused();
  await expect(routine).toHaveAttribute("aria-expanded", "false");
  await expect(summary).toHaveText(["0 of 1 days", "0.0%", "0.0 check-ins"]);
  await expect(page.getByRole("rowheader")).toHaveText(["2026"]);
  await expect(year("2024")).toHaveCount(0);
  await expect(change).toHaveText("—");
  await routine.click();
  await choice("Stretch").click();
  await choice("Read").click();
  await routine.click();
  await expect(page.getByText(/Tracking starts on .*April 1/)).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
});

test("Stats compares routines on shared dates and keeps missing days separate from zero", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(2026, 2, 7, 12));
  await page.addInitScript(() => {
    const row = {
      created: 1,
      conflicts: [],
      deleted: false,
      versions: [],
      heads: [],
    };
    const rows = [
      {
        ...row,
        id: "run",
        kind: "routine",
        fields: { title: "Run", start: "2024-01-01" },
      },
      {
        ...row,
        id: "read",
        kind: "routine",
        fields: { title: "Read", start: "2026-03-05" },
      },
      {
        ...row,
        id: "one",
        kind: "check",
        fields: { routine: "run", date: "2026-03-06", done: "yes" },
      },
      {
        ...row,
        id: "two",
        kind: "check",
        fields: { routine: "read", date: "2026-03-07", done: "yes" },
      },
      {
        ...row,
        id: "issue",
        kind: "check",
        fields: { routine: "read", date: "2026-03-06", done: "yes" },
        conflicts: ["done"],
      },
    ];
    localStorage.setItem(
      "byteday:preview",
      JSON.stringify({ ready: true, rows }),
    );
  });
  await page.goto("/");
  const stats = page.getByRole("button", { name: "Stats", exact: true });
  await stats.click();
  const picker = page.getByRole("button", { name: /^Routines,/ });
  await picker.click();
  await page.getByRole("checkbox", { name: "Read" }).click();
  await page.getByRole("heading", { name: "Consistency" }).click();
  await expect(picker).toHaveAttribute("aria-expanded", "false");
  const changes = page.getByRole("table", {
    name: "Changes in routine consistency",
  });
  await expect(changes.getByRole("rowheader")).toHaveText([
    "Run · 2026",
    "Run · 2025",
    "Read · 2026",
  ]);
  const paths = page.locator(".trend-lines path");
  await expect(paths).toHaveCount(3);
  await expect(paths.nth(1)).toHaveAttribute("stroke-dasharray", /.+/);
  await page.getByRole("button", { name: "2025" }).click();
  await page.getByRole("radio", { name: "Week", exact: true }).press("Space");
  await expect(paths).toHaveCount(2);
  await expect(paths.last()).toHaveAttribute("d", /^M[^L]+M[^L]+$/);
  await expect(page.locator(".trend-dot")).toHaveCount(9);
  await expect(changes.getByRole("row").last()).toContainText("50.0% (1/2)");
  const week = page.getByRole("radiogroup", { name: "Week chart" });
  await expect(week.getByRole("radio").last()).toHaveAccessibleName(
    /Run.*0.0%.*Read.*100.0%/,
  );
  await page.getByRole("radio", { name: "Line chart" }).press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Bar chart" })).toBeChecked();
  await expect(paths).toHaveCount(0);
  await expect(week.locator(".routine-bar")).toHaveCount(9);
  await page.getByRole("button", { name: "Progress", exact: true }).click();
  await stats.click();
  await expect(picker).toHaveText("2 routines");
  await expect(page.getByRole("radio", { name: "Line chart" })).toBeChecked();
  await page.getByRole("button", { name: "Progress", exact: true }).click();
  await page.getByRole("button", { name: "View stats for Read" }).click();
  await expect(picker).toHaveText("Read");
  await expect(paths).toHaveCount(1);
});

test("Stats crossfades chart changes and settles after rapid switches", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.setFixedTime(new Date(2026, 2, 14, 12));
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !m.text().includes("404"))
      errors.push(m.text());
  });
  await page.addInitScript(() => {
    const base = {
      created: 1,
      conflicts: [],
      deleted: false,
      versions: [],
      heads: [],
    };
    const rows = [
      {
        ...base,
        id: "r",
        kind: "routine",
        fields: { title: "Walk", start: "2024-01-01" },
      },
      {
        ...base,
        id: "c",
        kind: "check",
        fields: { routine: "r", date: "2026-03-07", done: "yes" },
      },
    ];
    localStorage.setItem(
      "byteday:preview",
      JSON.stringify({ ready: true, rows }),
    );
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Stats" }).click();
  const stage = page.locator(".trend-stage");
  await expect(page.getByRole("radio", { name: "Line chart" })).toBeChecked();
  await expect(stage.locator(".trend-lines path")).toHaveCount(2);
  const names = await stage.evaluate((el) => {
    const controls = document.querySelectorAll<HTMLInputElement>(
      '[name="trend-period"]',
    );
    controls[0].click();
    return el
      .getAnimations({ subtree: true })
      .map((a) => (a as CSSAnimation).animationName)
      .sort();
  });
  expect(names).toEqual(["plot-in", "plot-out"]);
  await expect(
    page.locator('[data-direction="down"] svg').first(),
  ).toBeVisible();
  await page.locator(".trend-years").evaluate((el) => {
    const year = el.querySelector("button")!;
    year.click();
    year.click();
  });
  await expect(stage.getByRole("radiogroup")).toHaveCount(1);
  await expect(stage.locator("[inert]")).toHaveCount(0);
  await expect(
    stage.getByRole("radiogroup", { name: "Week chart" }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test("weekly Progress shortcuts open the exact routine without changing the active goal", async ({
  page,
}) => {
  await page.setViewportSize({ width: 840, height: 620 });
  await page.clock.setFixedTime(new Date(2026, 2, 7, 12));
  await page.addInitScript(() => {
    const row = {
      created: 1,
      conflicts: [],
      deleted: false,
      versions: [],
      heads: [],
    };
    const rows = [
      {
        ...row,
        id: "walk",
        kind: "routine",
        fields: { title: "Evening walk", start: "2026-01-01" },
      },
      {
        ...row,
        id: "read",
        kind: "routine",
        fields: { title: "Read", start: "2026-03-06" },
      },
      {
        ...row,
        id: "long",
        kind: "routine",
        fields: {
          title: "Read a chapter of a novel before bed every evening",
          start: "2026-03-07",
        },
      },
      {
        ...row,
        id: "checked",
        kind: "check",
        fields: { routine: "read", date: "2026-03-06", done: "yes" },
      },
      { ...row, id: "goal", kind: "goal", fields: { title: "Learn to draw" } },
    ];
    localStorage.setItem(
      "byteday:preview",
      JSON.stringify({ ready: true, rows }),
    );
    localStorage.setItem("byteday:preview:draft:selected-goal", "goal");
  });
  await page.goto("/");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Progress").click();
  const table = page.getByRole("table", { name: "Weekly routine check-ins" });
  await expect(table.getByRole("columnheader").last()).toHaveText("Stats");
  await expect(
    table.getByRole("button", { name: /View stats for/ }),
  ).toHaveCount(3);
  const shortcut = button("View stats for Read");
  await expect(shortcut).toBeInViewport();
  await shortcut.press("Enter");
  const picker = page.getByRole("button", { name: /^Routines,/ });
  await expect(picker).toHaveText("Read");
  await expect(page.locator(".stats-summary dd").first()).toHaveText(
    "1 of 2 days",
  );
  await expect(button("Stats")).toHaveAttribute("aria-current", "page");
  await button("Progress").click();
  await button("View stats for Evening walk").click();
  await expect(picker).toHaveText("Evening walk");
  await picker.click();
  await page.getByRole("checkbox", { name: /Read a chapter/ }).click();
  await page.getByRole("checkbox", { name: "Evening walk" }).click();
  await expect(picker).toContainText("Read a chapter");
  expect((await picker.boundingBox())!.width).toBeLessThan(240);
  expect(
    await page.evaluate(() =>
      localStorage.getItem("byteday:preview:draft:selected-goal"),
    ),
  ).toBe("goal");
});
