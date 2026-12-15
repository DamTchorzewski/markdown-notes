import { expect, test } from "@playwright/test";

import { entry, openDemoVault, trackErrors, tree } from "./helpers";

test("today's note is created once and opened again", async ({ page }) => {
  const errors = trackErrors(page);
  await openDemoVault(page);
  await page.keyboard.press("Control+Shift+d");
  const today = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const name = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(entry(page, "Daily")).toBeVisible();
  await page.getByRole("button", { name: "Daily note" }).click();
  await expect(tree(page).getByRole("button", { name, exact: true })).toHaveCount(1);
  errors.check();
});

test("a trashed note comes back from the trash", async ({ page }) => {
  await openDemoVault(page);
  await tree(page).getByRole("button", { name: "Move Welcome to the trash" }).click();
  await expect(entry(page, "Welcome")).toHaveCount(0);
  await page.getByRole("tab", { name: "Trash" }).click();
  await page.getByRole("button", { name: "Restore" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Restored to Welcome.md" })).toBeVisible();
  await page.getByRole("tab", { name: "Files" }).click();
  await expect(entry(page, "Welcome")).toBeVisible();
});

test("deleting from the trash for good asks first", async ({ page }) => {
  await openDemoVault(page);
  await tree(page).getByRole("button", { name: "Move Welcome to the trash" }).click();
  await page.getByRole("tab", { name: "Trash" }).click();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Empty the trash" }).click();
  await expect(page.getByText("The trash is empty.")).toBeVisible();
});

test("a note is locked with a password and unlocked again", async ({ page }) => {
  await openDemoVault(page);
  await entry(page, "Welcome").click();
  await page.getByRole("button", { name: "Lock this note with a password" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Password", { exact: true }).fill("correct horse");
  await dialog.getByLabel("Repeat the password").fill("correct horse");
  await dialog.getByRole("button", { name: "Lock with password" }).click();
  await expect(page.getByRole("button", { name: "Remove the password" })).toBeVisible();
  await page.keyboard.press("Control+Shift+p");
  await page.keyboard.type("Lock now");
  await page.keyboard.press("Enter");
  await expect(page.getByText("This note is locked with a password.")).toBeVisible();
  await page.getByLabel("Password", { exact: true }).fill("wrong one");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("alert")).toContainText("That password is not right");
  await page.getByLabel("Password", { exact: true }).fill("correct horse");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("textbox", { name: "Text of Welcome" })).toContainText("demo vault");
});

test("a short password is refused before anything is locked", async ({ page }) => {
  await openDemoVault(page);
  await entry(page, "Welcome").click();
  await page.getByRole("button", { name: "Lock this note with a password" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Password", { exact: true }).fill("short");
  await dialog.getByLabel("Repeat the password").fill("short");
  await dialog.getByRole("button", { name: "Lock with password" }).click();
  await expect(dialog.getByRole("alert")).toContainText("at least 8 characters");
});

test("a note becomes a favourite and the map of links opens it", async ({ page }) => {
  await openDemoVault(page);
  await entry(page, "Plan").click();
  await page.getByRole("button", { name: "Favourites" }).click();
  const favourites = page.getByRole("navigation", { name: "Favourites" });
  await expect(favourites.getByRole("button", { name: "★ Plan" })).toBeVisible();
  await page.getByRole("button", { name: "Map", exact: true }).click();
  await page.getByRole("link", { name: "Welcome" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Welcome" })).toBeVisible();
});

test("a new note is made from a template", async ({ page }) => {
  await openDemoVault(page);
  await page.getByRole("button", { name: "New folder" }).click();
  const input = page.getByRole("textbox", { name: "Name of the new folder" });
  await input.fill("Templates");
  await input.press("Enter");
  await page.keyboard.press("Control+Shift+p");
  await page.keyboard.type("New note from a template");
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Title").fill("Meeting");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Meeting" })).toBeVisible();
});

test("the quick capture window adds a note to the inbox", async ({ page }) => {
  await page.goto("/?capture=1");
  await page.getByLabel("Quick note to the inbox").fill("Buy milk");
  await page.keyboard.press("Control+Enter");
  await expect(page.getByRole("status")).toContainText("Saved to Inbox.md");
});

test("the map of links filters by tag and shows the local graph", async ({ page }) => {
  await openDemoVault(page);
  await entry(page, "Plan").click();
  await page.getByRole("button", { name: "Map", exact: true }).click();
  const map = page.getByRole("region", { name: "Map of links" });
  await map.getByLabel("Tag").selectOption("work");
  await expect(map.getByRole("link")).toHaveText(["Plan"]);
  await map.getByLabel("Tag").selectOption("");
  await map.getByLabel("Only the open note and its links").check();
  await expect(map.getByRole("link")).toHaveCount(2);
});
