// An in-memory stand-in for the Rust commands, used in a plain browser: `pnpm dev` and the Playwright tests.
// main.tsx loads it only outside Tauri, so the desktop app never runs it.
import { mockIPC } from "@tauri-apps/api/mocks";

import type { AppInfo } from "../lib/ipc";

export function installFakeBackend(): void {
  (window as unknown as Record<string, unknown>).__MARKDOWN_NOTES_FAKE__ = true;
  mockIPC((command) => {
    switch (command) {
      case "app_info":
        return { name: "Markdown Notes", version: "0.1.0", coreVersion: "0.1.0" } satisfies AppInfo;
      default:
        throw new Error(`fake backend: unknown command ${command}`);
    }
  });
}
