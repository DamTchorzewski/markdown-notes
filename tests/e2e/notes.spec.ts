import { expect, test } from "@playwright/test";

import { entry, openDemoVault, trackErrors, tree } from "./helpers";

test("a note is edited and saved automatically", async ({ page }) => {
  const errors = trackErrors(page);
  await openDemoVault(page);
  await entry(page, "Welcome").click();
  const editor = page.getByRole("textbox", { name: "Text of Welcome" });
  await expect(editor).toContainText("demo vault");
  await editor.click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("# Welcome\n\nEdited in the test.");
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  await entry(page, "Projects").click();
  await entry(page, "Projects").click();
  await entry(page, "Plan").click();
  await entry(page, "Welcome").click();
  await expect(page.getByRole("textbox", { name: "Text of Welcome" })).toContainText("Edited in the test");
  errors.check();
});

test("a new note gets a free name and can be renamed", async ({ page }) => {
  await openDemoVault(page);
  await page.getByRole("button", { name: "New note" }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Untitled" })).toBeVisible();
  await page.keyboard.press("Control+n");
  await expect(page.getByRole("heading", { level: 1, name: "Untitled 1" })).toBeVisible();
  await tree(page).getByRole("button", { name: "Rename Untitled 1" }).click();
  const input = page.getByRole("textbox", { name: "New name for Untitled 1" });
  await input.fill("Today");
  await input.press("Enter");
  await expect(entry(page, "Today")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
});

test("an invalid name is refused with an explanation", async ({ page }) => {
  await openDemoVault(page);
  await page.getByRole("button", { name: "New folder" }).click();
  const input = page.getByRole("textbox", { name: "Name of the new folder" });
  await input.fill("a/b");
  await input.press("Enter");
  await expect(page.getByRole("alert")).toContainText("This name cannot be used");
});

test("a folder is created and a note is dragged into it", async ({ page }) => {
  await openDemoVault(page);
  await page.getByRole("button", { name: "New folder" }).click();
  const input = page.getByRole("textbox", { name: "Name of the new folder" });
  await input.fill("Journal");
  await input.press("Enter");
  const folder = entry(page, "Journal");
  await expect(folder).toBeVisible();
  await entry(page, "Welcome").dragTo(folder);
  const journal = tree(page)
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: "Journal", exact: true }) });
  await expect(journal.getByRole("button", { name: "Welcome", exact: true })).toBeVisible();
});

test("a note moved to the trash leaves the tree", async ({ page }) => {
  await openDemoVault(page);
  await entry(page, "Welcome").click();
  await tree(page).getByRole("button", { name: "Move Welcome to the trash" }).click();
  await expect(page.getByRole("status").filter({ hasText: "moved to the .trash folder" })).toBeVisible();
  await expect(entry(page, "Welcome")).toHaveCount(0);
  await expect(page.getByText("Pick a note on the left")).toBeVisible();
});
