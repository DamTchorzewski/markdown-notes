import { expect, test } from "@playwright/test";

import { blockExternalRequests, openDemoVault, trackErrors } from "./helpers";

test("the welcome screen shows the app and its version", async ({ page }) => {
  const errors = trackErrors(page);
  const network = blockExternalRequests(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Notewright" })).toBeVisible();
  await expect(page.getByText("Version 0.1.0")).toBeVisible();
  await openDemoVault(page);
  errors.check();
  network.check();
});

test("the language switch changes the UI and is remembered", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Language").selectOption("pl");
  await expect(page.getByText("Wersja 0.1.0")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "pl");
  await page.reload();
  await expect(page.getByLabel("Język")).toHaveValue("pl");
});

test("an opened vault is listed as recent after closing it", async ({ page }) => {
  await openDemoVault(page);
  await page.getByRole("button", { name: "Close vault" }).click();
  await expect(page.getByRole("heading", { name: "Recent vaults" })).toBeVisible();
  await page.getByRole("button", { name: "/demo/Notes", exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Notes", exact: true })).toBeVisible();
});
