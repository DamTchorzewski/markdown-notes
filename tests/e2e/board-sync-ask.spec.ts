import { expect, test } from "@playwright/test";

import { blockExternalRequests, entry, openDemoVault, trackErrors } from "./helpers";

test("the board shows a note's tasks by heading and writes moves back to the note", async ({ page }) => {
  const errors = trackErrors(page);
  await openDemoVault(page);
  await entry(page, "Plan").click();
  await page.getByRole("button", { name: "Board", exact: true }).click();
  const board = page.getByRole("region", { name: "Board of Plan" });
  await expect(board.getByRole("heading", { level: 2 })).toHaveText(["Goals", "Doing", "Done"]);
  await board.getByRole("button", { name: "Move “Write the first note” to Doing" }).click();
  await expect(board.getByRole("region", { name: "Doing" }).getByText("Write the first note")).toBeVisible();
  await board.getByRole("region", { name: "Goals" }).getByRole("checkbox", { name: "Say welcome back" }).check();

  // Back in the editor and on the board again: the board is read from the file, so the changes were written.
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Text of Plan" })).toContainText("- [x] Say welcome back");
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await expect(board.getByRole("region", { name: "Doing" }).getByText("Write the first note")).toBeVisible();
  await board.getByRole("button", { name: "Add a task" }).last().click();
  await page.getByRole("textbox", { name: "New task in Done" }).fill("Ship the board");
  await page.keyboard.press("Enter");
  await expect(board.getByRole("region", { name: "Done" }).getByText("Ship the board")).toBeVisible();
  errors.check();
});

test("a note without tasks explains how to make a board", async ({ page }) => {
  await openDemoVault(page);
  await entry(page, "Welcome").click();
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await expect(page.getByRole("heading", { name: "No tasks in this note" })).toBeVisible();
});

test("sync refuses an address with a token and syncs after the passphrase", async ({ page }) => {
  const errors = trackErrors(page);
  await openDemoVault(page);
  await page.getByRole("button", { name: "Sync off" }).click();
  const dialog = page.getByRole("dialog", { name: "Sync through your Git repository" });
  await dialog.getByLabel("Repository address").fill("https://me:ghp_secret@github.com/me/notes.git");
  await dialog.getByRole("button", { name: "Save address" }).click();
  await expect(dialog.getByRole("alert")).toContainText("password or token");

  await dialog.getByLabel("Repository address").fill("git@github.com:me/notes-sync.git");
  await dialog.getByRole("button", { name: "Save address" }).click();
  await dialog.getByLabel("Sync passphrase").fill("correct horse battery");
  await dialog.getByRole("button", { name: "Unlock and sync" }).click();
  await expect(dialog.getByRole("status")).toContainText("Synced:");
  await expect(dialog.getByRole("button", { name: "Sync now" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /^Synced / })).toBeVisible();
  errors.check();
});

test("semantic search is off by default and explains a missing Ollama", async ({ page }) => {
  const external = blockExternalRequests(page);
  await openDemoVault(page);
  await page.getByRole("tab", { name: "Ask" }).click();
  await expect(page.getByRole("heading", { name: "Semantic search is off" })).toBeVisible();
  await page.getByRole("button", { name: "Turn on in Settings" }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByLabel("Find notes by meaning with Ollama on this computer").check();
  await settings.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: "Ollama is not running" })).toBeVisible();
  await expect(page.getByText("ollama pull nomic-embed-text")).toBeVisible();
  external.check();
});

test("the right panel shows the local graph of the open note", async ({ page }) => {
  await openDemoVault(page);
  await entry(page, "Welcome").click();
  await page.getByRole("tab", { name: "Graph" }).click();
  const neighbours = page.getByRole("list", { name: "Welcome and 1 linked note" });
  await neighbours.getByRole("button", { name: "Plan" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Plan" })).toBeVisible();
});
