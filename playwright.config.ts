import { defineConfig, devices } from "@playwright/test";

// The UI is tested in Chromium with the in-memory fake backend (src/dev/fake-backend.ts); the Rust side has its own
// tests (cargo test). The desktop window is a fixed size, so there is no phone project.
const PORT = 4193;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1200, height: 800 } } }],
  webServer: {
    command: "pnpm build && pnpm preview",
    port: PORT,
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
  },
});
