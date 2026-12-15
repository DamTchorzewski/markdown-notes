import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { entry, openDemoVault } from "./helpers";

async function expectNoViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations).toEqual([]);
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`welcome screen: no WCAG 2.2 AA violations (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expectNoViolations(page);
  });

  test(`open note: no WCAG 2.2 AA violations (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await openDemoVault(page);
    await entry(page, "Welcome").click();
    await expect(page.getByRole("textbox", { name: "Text of Welcome" })).toBeVisible();
    await expectNoViolations(page);
  });

  test(`settings, trash and map: no WCAG 2.2 AA violations (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await openDemoVault(page);
    await page.getByRole("button", { name: "Settings" }).click();
    await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
    await expectNoViolations(page);
    await page.keyboard.press("Escape");
    await page.getByRole("tab", { name: "Trash" }).click();
    await page.getByRole("button", { name: "Map", exact: true }).click();
    await expect(page.getByRole("region", { name: "Map of links" })).toBeVisible();
    await expectNoViolations(page);
  });

  test(`board, sync dialog, ask panel and local graph: no WCAG 2.2 AA violations (${colorScheme})`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await openDemoVault(page);
    await entry(page, "Plan").click();
    await page.getByRole("button", { name: "Board", exact: true }).click();
    await expect(page.getByRole("region", { name: "Board of Plan" })).toBeVisible();
    await page.getByRole("tab", { name: "Ask" }).click();
    await expect(page.getByRole("heading", { name: "Semantic search is off" })).toBeVisible();
    await expectNoViolations(page);
    await page.getByRole("tab", { name: "Graph" }).click();
    await expect(page.getByRole("list", { name: /^Plan and / })).toBeVisible();
    await expectNoViolations(page);
    await page.getByRole("button", { name: "Sync off" }).click();
    await expect(page.getByRole("dialog", { name: "Sync through your Git repository" })).toBeVisible();
    await expectNoViolations(page);
  });
}
