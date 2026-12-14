import { expect, type Page } from "@playwright/test";

/** Fails the test on any console error or uncaught exception. */
export function trackErrors(page: Page): { check: () => void } {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return {
    check: () => {
      expect(errors, "console errors").toEqual([]);
    },
  };
}

/** Fails the test when the page asks any host other than its own (the local-first promise). */
export function blockExternalRequests(page: Page): { check: () => void } {
  const external: string[] = [];
  void page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "localhost" || url.protocol === "data:" || url.protocol === "blob:") {
      return route.continue();
    }
    external.push(url.href);
    return route.abort();
  });
  return {
    check: () => {
      expect(external, "requests to other hosts").toEqual([]);
    },
  };
}

/** Opens the in-memory demo vault of src/dev/fake-backend.ts through the welcome screen. */
export async function openDemoVault(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: "Open a folder as a vault" }).click();
  await expect(page.getByRole("navigation", { name: "Notes and folders" })).toBeVisible();
}

export function tree(page: Page) {
  return page.getByRole("navigation", { name: "Notes and folders" });
}

/** The tree button of a note or folder, by its shown name. */
export function entry(page: Page, name: string) {
  return tree(page).getByRole("button", { name, exact: true });
}
