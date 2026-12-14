import { expect, test } from "@playwright/test";

import { entry, openDemoVault, trackErrors, tree } from "./helpers";

test("search finds notes with highlighted words and filters by tag", async ({ page }) => {
  const errors = trackErrors(page);
  await openDemoVault(page);
  await page.keyboard.press("Control+Shift+F");
  const box = page.getByRole("searchbox", { name: "Search notes" });
  await box.fill("welc");
  const results = page.getByRole("region", { name: "Search notes" }).getByRole("listitem");
  await expect(results).toHaveCount(2);
  await expect(results.first().locator("mark").first()).toHaveText(/^Welc/i);

  await page.getByRole("tab", { name: "Tags" }).click();
  await page.getByRole("button", { name: /#work/ }).click();
  await expect(box).toHaveValue("tag:work");
  await expect(results).toHaveCount(1);
  await results.first().getByRole("button").click();
  await expect(page.getByRole("heading", { level: 1, name: "Plan" })).toBeVisible();
  errors.check();
});

test("the note panel shows the outline, backlinks and mentions", async ({ page }) => {
  await openDemoVault(page);
  await entry(page, "Plan").click();
  const panel = page.getByRole("complementary", { name: "About this note" });
  await expect(panel.getByRole("button", { name: "Goals" })).toBeVisible();
  await expect(panel.getByRole("heading", { name: "1 link here" })).toBeVisible();
  await panel.getByRole("button", { name: /Welcome/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Welcome" })).toBeVisible();
  await expect(
    panel.getByRole("heading", { name: "No note links here yet." }).or(panel.getByText("No note links here yet.")),
  ).toBeVisible();
  await expect(panel.getByRole("heading", { name: "1 mention without a link" })).toBeVisible();
});

test("renaming a note rewrites the links to it", async ({ page }) => {
  await openDemoVault(page);
  await tree(page).getByRole("button", { name: "Rename Plan" }).click();
  const input = page.getByRole("textbox", { name: "New name for Plan" });
  await input.fill("Roadmap");
  await input.press("Enter");
  await entry(page, "Welcome").click();
  await expect(page.getByRole("textbox", { name: "Text of Welcome" })).toHaveValue(/Start with the \[\[Roadmap\]\]/);
});
