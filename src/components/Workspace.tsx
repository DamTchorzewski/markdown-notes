import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { describeError } from "../lib/errors";
import {
  applyTemplate,
  createFolder,
  createNote,
  listTemplates,
  resolveLink,
  rebuildIndex,
  moveEntry,
  renameEntry,
  trashEntry,
  VAULT_CHANGED,
  vaultTree,
  type TreeNode,
  type VaultInfo,
} from "../lib/ipc";
import { isWithin, nameOf, noteTitle, parentOf, rebase } from "../lib/paths";
import { CommandPalette, type PaletteCommand } from "./CommandPalette";
import { FileTree } from "./FileTree";
import { LanguageSelect } from "./LanguageSelect";
import { NoteEditor, type EditorMode } from "./NoteEditor";
import { NotePanel } from "./NotePanel";
import { SearchPanel } from "./SearchPanel";
import { TagPane } from "./TagPane";

type SideView = "files" | "search" | "tags";

const MODES: EditorMode[] = ["live", "split", "source"];
const MODE_KEY = "markdown-notes.editor-mode";

function savedMode(): EditorMode {
  const value = localStorage.getItem(MODE_KEY);
  return MODES.includes(value as EditorMode) ? (value as EditorMode) : "live";
}

function folderPaths(node: TreeNode): string[] {
  return (node.children ?? []).filter((c) => c.kind === "folder").flatMap((c) => [c.path, ...folderPaths(c)]);
}

interface Props {
  vault: VaultInfo;
  onClose: () => void;
}

export function Workspace({ vault, onClose }: Props) {
  const { t } = useTranslation();
  const [tree, setTree] = useState<TreeNode | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [newFolderIn, setNewFolderIn] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [view, setView] = useState<SideView>("files");
  const [query, setQuery] = useState({ text: "", n: 0 });
  /** Bumped after every change, so the panels read the index again. */
  const [revision, setRevision] = useState(0);
  /** Bumped when the open note changed on disk outside the app. */
  const [outside, setOutside] = useState(0);
  const [jump, setJump] = useState<{ line: number; n: number } | null>(null);
  const [mode, setModeState] = useState<EditorMode>(savedMode);
  const [focus, setFocus] = useState(false);
  const [palette, setPalette] = useState<"notes" | "commands" | null>(null);
  const setMode = useCallback((next: EditorMode) => {
    localStorage.setItem(MODE_KEY, next);
    setModeState(next);
  }, []);
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
  }, [open]);

  const showError = useCallback(
    (error: unknown) => {
      setMessage({ text: describeError(t, error), error: true });
    },
    [t],
  );

  const refresh = useCallback(async () => {
    try {
      setTree(await vaultTree());
      setRevision((n) => n + 1);
    } catch (error) {
      showError(error);
    }
  }, [showError]);

  useEffect(() => {
    const stop = listen<string[]>(VAULT_CHANGED, (event) => {
      void refresh();
      if (openRef.current && event.payload.includes(openRef.current)) setOutside((n) => n + 1);
    });
    return () => {
      void stop.then((unlisten) => {
        unlisten();
      });
    };
  }, [refresh]);

  const folders = useMemo(() => (tree ? folderPaths(tree) : []), [tree]);

  const openAt = useCallback((path: string, line?: number) => {
    setOpen(path);
    setJump(line ? { line, n: Date.now() } : null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    vaultTree().then((loaded) => {
      if (!cancelled) setTree(loaded);
    }, showError);
    return () => {
      cancelled = true;
    };
  }, [showError]);

  /** New entries go into the folder of the open note, or the root. */
  const targetFolder = open ? parentOf(open) : "";

  const run = async (action: () => Promise<void>) => {
    setMessage(null);
    try {
      await action();
    } catch (error) {
      showError(error);
    }
    await refresh();
  };

  const newNote = () =>
    run(async () => {
      setOpen(await createNote(targetFolder, null));
    });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === "n" && !event.shiftKey) {
        event.preventDefault();
        document.getElementById("new-note")?.click();
      } else if (key === "f" && event.shiftKey) {
        event.preventDefault();
        setFocus(false);
        setView("search");
      } else if (key === "p") {
        event.preventDefault();
        setPalette(event.shiftKey ? "commands" : "notes");
      } else if (key === "o" && !event.shiftKey) {
        event.preventDefault();
        setPalette("notes");
      } else if (key === "e" && !event.shiftKey) {
        event.preventDefault();
        setModeState((current) => {
          const next = MODES[(MODES.indexOf(current) + 1) % MODES.length] ?? "live";
          localStorage.setItem(MODE_KEY, next);
          return next;
        });
      } else if (key === ".") {
        event.preventDefault();
        setFocus((f) => !f);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const follow = useCallback(
    async (target: string) => {
      try {
        let path = await resolveLink(target);
        if (!path) {
          const slash = target.lastIndexOf("/");
          const folder = slash >= 0 ? target.slice(0, slash) : openRef.current ? parentOf(openRef.current) : "";
          path = await createNote(folder, slash >= 0 ? target.slice(slash + 1) : target);
          await refresh();
        }
        openAt(path);
      } catch (error) {
        showError(error);
      }
    },
    [openAt, refresh, showError],
  );

  const templates = useMemo(
    () => async () =>
      (await listTemplates()).map((name) => ({
        name: noteTitle(name),
        apply: () => applyTemplate(name, openRef.current ? noteTitle(openRef.current) : ""),
      })),
    [],
  );

  const commands: PaletteCommand[] = [
    { id: "new-note", label: t("tree.newNote"), shortcut: "Ctrl+N", run: () => void newNote() },
    {
      id: "new-folder",
      label: t("tree.newFolder"),
      run: () => {
        setView("files");
        setNewFolderIn(targetFolder);
      },
    },
    {
      id: "search",
      label: t("side.search"),
      shortcut: "Ctrl+Shift+F",
      run: () => {
        setFocus(false);
        setView("search");
      },
    },
    {
      id: "tags",
      label: t("side.tags"),
      run: () => {
        setFocus(false);
        setView("tags");
      },
    },
    ...MODES.map((m) => ({
      id: `mode-${m}`,
      label: t("palette.mode", { mode: t(`editor.mode.${m}`) }),
      shortcut: "Ctrl+E",
      run: () => {
        setMode(m);
      },
    })),
    {
      id: "focus",
      label: t("editor.focus"),
      shortcut: "Ctrl+.",
      run: () => {
        setFocus((f) => !f);
      },
    },
    {
      id: "rebuild",
      label: t("palette.rebuild"),
      run: () =>
        void run(async () => {
          await rebuildIndex();
        }),
    },
    { id: "close", label: t("vault.close"), run: onClose },
  ];

  return (
    <div className={`workspace${focus ? " focus" : ""}`}>
      {palette && (
        <CommandPalette
          start={palette}
          commands={commands}
          onOpenNote={(path) => {
            openAt(path);
          }}
          onClose={() => {
            setPalette(null);
          }}
        />
      )}
      <aside className="sidebar" hidden={focus}>
        <header>
          <h2 title={vault.path}>{vault.name}</h2>
          <button type="button" className="link" onClick={onClose}>
            {t("vault.close")}
          </button>
        </header>
        <div className="toolbar">
          <button type="button" id="new-note" onClick={() => void newNote()}>
            {t("tree.newNote")}
          </button>
          <button
            type="button"
            onClick={() => {
              setNewFolderIn(targetFolder);
            }}
          >
            {t("tree.newFolder")}
          </button>
        </div>
        <div className="side-tabs" role="tablist" aria-label={t("side.label")}>
          {(["files", "search", "tags"] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={view === v}
              className={view === v ? "active" : ""}
              onClick={() => {
                setView(v);
              }}
            >
              {t(`side.${v}`)}
            </button>
          ))}
        </div>
        {view === "search" && (
          <SearchPanel
            key={query.n}
            initial={query.text}
            folders={folders}
            revision={revision}
            onOpen={openAt}
            onError={showError}
          />
        )}
        {view === "tags" && (
          <TagPane
            revision={revision}
            onPick={(tag) => {
              setQuery((q) => ({ text: `tag:${tag}`, n: q.n + 1 }));
              setView("search");
            }}
            onError={showError}
          />
        )}
        {view === "files" && tree && (
          <FileTree
            tree={tree}
            selected={open}
            newFolderIn={newFolderIn}
            onCancelNewFolder={() => {
              setNewFolderIn(null);
            }}
            onOpen={(path) => {
              openAt(path);
            }}
            onCreateFolder={(parent, name) => {
              setNewFolderIn(null);
              void run(async () => {
                await createFolder(parent, name);
              });
            }}
            onRename={(path, name) =>
              void run(async () => {
                const to = await renameEntry(path, name);
                setOpen((current) => current && rebase(current, path, to));
              })
            }
            onMove={(path, folder) =>
              void run(async () => {
                const to = await moveEntry(path, folder);
                setOpen((current) => current && rebase(current, path, to));
              })
            }
            onTrash={(path) =>
              void run(async () => {
                await trashEntry(path);
                setOpen((current) => (current && isWithin(current, path) ? null : current));
                setMessage({ text: t("tree.trashed", { name: nameOf(path) }), error: false });
              })
            }
          />
        )}
        <footer>
          <LanguageSelect />
        </footer>
      </aside>
      <main className="main">
        {message && (
          <p role={message.error ? "alert" : "status"} className={message.error ? "error" : "notice"}>
            {message.text}
          </p>
        )}
        {open && (
          <div className="editor-toolbar">
            <div className="segmented" role="group" aria-label={t("editor.modeLabel")}>
              {MODES.map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={mode === m}
                  onClick={() => {
                    setMode(m);
                  }}
                >
                  {t(`editor.mode.${m}`)}
                </button>
              ))}
            </div>
            <button
              type="button"
              aria-pressed={focus}
              onClick={() => {
                setFocus((f) => !f);
              }}
            >
              {t("editor.focus")}
            </button>
            <button
              type="button"
              onClick={() => {
                setPalette("notes");
              }}
            >
              {t("palette.open")}
            </button>
          </div>
        )}
        {open ? (
          <NoteEditor
            key={open}
            path={open}
            mode={mode}
            templates={templates}
            onFollow={(target) => void follow(target)}
            outside={outside}
            jump={jump}
            onSaved={() => {
              setRevision((n) => n + 1);
            }}
            onError={showError}
          />
        ) : (
          <div className="placeholder">
            <h1>{vault.name}</h1>
            <p className="muted">{t("vault.pickNote")}</p>
            <button type="button" className="primary" onClick={() => void newNote()}>
              {t("tree.newNote")}
            </button>
          </div>
        )}
      </main>
      {open && !focus && (
        <NotePanel
          path={open}
          revision={revision}
          onOpen={openAt}
          onJump={(line) => {
            setJump({ line, n: Date.now() });
          }}
          onError={showError}
        />
      )}
    </div>
  );
}
