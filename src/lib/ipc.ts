// Typed wrappers around the Rust commands (src-tauri/src/commands.rs). The UI calls Rust only through here.
import { invoke } from "@tauri-apps/api/core";

export interface AppInfo {
  name: string;
  version: string;
  coreVersion: string;
}

export function appInfo(): Promise<AppInfo> {
  return invoke<AppInfo>("app_info");
}

/** True inside the Tauri window; false in a plain browser (`pnpm dev`, Playwright), where the fake backend answers. */
export function isTauri(): boolean {
  return "__TAURI_INTERNALS__" in window && !("__MARKDOWN_NOTES_FAKE__" in window);
}
