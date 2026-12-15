import { describe, expect, it } from "vitest";

import { createFakeBackend, DEMO_VAULT } from "./fake-backend";

function opened() {
  const backend = createFakeBackend();
  backend.open_vault({ path: DEMO_VAULT });
  return backend;
}

describe("fake backend", () => {
  it("refuses vault commands before a vault is open", () => {
    expect(() => createFakeBackend().vault_tree()).toThrow();
  });

  it("creates untitled notes with free names and keeps .md on rename", () => {
    const backend = opened();
    expect(backend.create_note({ folder: "", title: null })).toBe("Untitled.md");
    expect(backend.create_note({ folder: "", title: null })).toBe("Untitled 1.md");
    expect(backend.rename_entry({ path: "Untitled.md", newName: "Today" }).path).toBe("Today.md");
  });

  it("moves folders with their content and refuses a move into itself", () => {
    const backend = opened();
    expect(() => backend.move_entry({ path: "Projects", folder: "Projects/Archive" })).toThrow();
    backend.create_folder({ parent: "", name: "Later" });
    expect(backend.move_entry({ path: "Projects", folder: "Later" }).path).toBe("Later/Projects");
    expect(backend.read_note({ path: "Later/Projects/Plan.md" })).toContain("# Plan");
  });

  it("rejects with the same error shape as Rust", () => {
    const backend = opened();
    try {
      backend.create_folder({ parent: "", name: "a/b" });
      expect.unreachable();
    } catch (error) {
      expect(error).toEqual({ kind: "invalidName", message: "a/b" });
    }
  });

  it("hides the trash from the tree", () => {
    const backend = opened();
    expect(backend.trash_entry({ path: "Welcome.md" })).toBe(".trash/Welcome.md");
    expect(backend.vault_tree().children?.map((c) => c.name)).toEqual(["Projects"]);
  });
});
