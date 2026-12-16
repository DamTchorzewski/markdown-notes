import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { describeError } from "../lib/errors";
import { noteToHtml, preparePrint } from "../lib/exportHtml";
import {
  applyTemplate,
  backupVault,
  checkUpdate,
  chooseVaultFolder,
  createFolder,
  createFromTemplate,
  createNote,
  decryptNote,
  encryptNote,
  encryptVault,
  exportFile,
  exportMarkdown,
  getSettings,
  importZip,
  installUpdate,
  listTemplates,
  lockNow,
  lockState,
  moveEntry,
  openDailyNote,
  openVaultWindow,
  printWindow,
  readNote,
  rebuildIndex,
  syncNow,
  syncStatus,
  renameEntry,
  resolveLink,
  toggleFavourite,
  trashEntry,
  unlockVault,
  VAULT_CHANGED,
  VAULT_LOCKED,
  vaultPrefs,
  vaultTree,
  writeNote,
  type SyncStatus,
  type TreeNode,
  type UpdateInfo,
  type VaultInfo,
  type VaultPrefs,
} from "../lib/ipc";
import { isEncryptedNote, isWithin, nameOf, noteTitle, parentOf, rebase } from "../lib/paths";
import { PRODUCT_NAME } from "../lib/product";
import { BoardView } from "./BoardView";
import { CommandPalette, type PaletteCommand } from "./CommandPalette";
import { FileTree } from "./FileTree";
import { GraphView } from "./GraphView";
import { HistoryDialog } from "./HistoryDialog";
import { NewNoteDialog } from "./NewNoteDialog";
import { NoteEditor, type EditorMode } from "./NoteEditor";
import { PassphraseDialog } from "./PassphraseDialog";
import { RightPanel } from "./RightPanel";
import { SearchPanel } from "./SearchPanel";
import { SettingsDialog } from "./SettingsDialog";
import { SyncDialog } from "./SyncDialog";
import { TagPane } from "./TagPane";
import { TrashPane } from "./TrashPane";

type SideView = "files" | "search" | "tags" | "trash";
type Dialog = "settings" | "newNote" | "history" | "encryptNote" | "encryptVault" | "sync" | null;
/** How often an unlocked sync runs on its own. */
const AUTO_SYNC_MS = 5 * 60_000;

const MODES: EditorMode[] = ["live", "split", "source"];
const MODE_KEY = "markdown-notes.editor-mode";

function savedMode(): EditorMode {
  const value = localStorage.getItem(MODE_KEY);
  return MODES.includes(value as EditorMode) ? (value as EditorMode) : "live";
}

function countNotes(node: TreeNode): number {
  return (node.children ?? []).reduce(
    (n, c) => n + (c.kind === "folder" ? countNotes(c) : c.kind === "note" || c.kind === "encrypted" ? 1 : 0),
    0,
  );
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
  const [graph, setGraph] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<VaultPrefs | null>(null);
  /** The whole vault is encrypted and its key is not in memory: show the unlock screen. */
  const [vaultLocked, setVaultLocked] = useState(vault.encrypted);
  const [hasKey, setHasKey] = useState(vault.encrypted);
  /** Bumped to load the open note again from scratch (after a restore, a lock or an unlock). */
  const [epoch, setEpoch] = useState(0);
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  /** The open note shown as a Kanban board of its tasks instead of the editor. */
  const [board, setBoard] = useState(false);
  const [sync, setSync] = useState<SyncStatus | null>(null);
  const [syncing, setSyncing] = useState(false);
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

  useEffect(() => {
    vaultPrefs().then(setPrefs, showError);
    syncStatus().then(setSync, () => {
      setSync(null);
    });
    lockState().then((state) => {
      setHasKey(state.hasVaultKey);
      setVaultLocked(state.hasVaultKey && !state.unlocked);
    }, showError);
    void getSettings().then((settings) => {
      setRecent(settings.recentVaults.filter((path) => path !== vault.path));
      if (settings.app.checkUpdates) void checkUpdate().then(setUpdate);
    });
    const stop = listen(VAULT_LOCKED, () => {
      void lockState().then((state) => {
        setVaultLocked(state.hasVaultKey);
        setEpoch((n) => n + 1);
      });
    });
    return () => {
      void stop.then((unlisten) => {
        unlisten();
      });
    };
  }, [showError, vault.path]);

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
  const noteCount = useMemo(() => (tree ? countNotes(tree) : 0), [tree]);

  const runSync = useCallback(
    async (quiet: boolean) => {
      setSyncing(true);
      try {
        const report = await syncNow();
        setSync(await syncStatus());
        if (report.pulled > 0 || report.conflicts.length > 0) {
          await refresh();
          setOutside((n) => n + 1);
        }
        if (report.conflicts.length > 0) {
          setMessage({ text: t("sync.conflicts", { count: report.conflicts.length }), error: false });
        } else if (!quiet) {
          setMessage({ text: t("sync.report", { pulled: report.pulled, pushed: report.pushed }), error: false });
        }
      } catch (error) {
        showError(error);
      } finally {
        setSyncing(false);
      }
    },
    [refresh, showError, t],
  );

  // While the sync key is unlocked, sync every few minutes on its own.
  const autoSync = Boolean(sync?.remote && sync.unlocked);
  useEffect(() => {
    if (!autoSync) return;
    const timer = window.setInterval(() => void runSync(true), AUTO_SYNC_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [autoSync, runSync]);

  const openAt = useCallback((path: string, line?: number) => {
    setGraph(false);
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
      openAt(await createNote(targetFolder, null));
    });

  const dailyNote = () =>
    run(async () => {
      openAt(await openDailyNote());
    });

  const say = (text: string) => {
    setMessage({ text, error: false });
  };

  const exportAs = (kind: "md" | "html" | "pdf") => {
    const path = openRef.current;
    if (!path) return;
    void run(async () => {
      const text = await readNote(path);
      const title = noteTitle(path);
      if (kind === "pdf") {
        await preparePrint(path, title, text);
        await printWindow();
        return;
      }
      if (kind === "md") {
        const done = await exportMarkdown(path, title, text);
        if (done) say(t(done[1] > 0 ? "export.savedWithFiles" : "export.saved", { path: done[0], count: done[1] }));
        return;
      }
      const saved = await exportFile(title, kind, await noteToHtml(path, title, text));
      if (saved) say(t("export.saved", { path: saved }));
    });
  };

  const backup = () =>
    void run(async () => {
      const done = await backupVault(false);
      if (done) say(t("export.backedUp", { path: done[0], count: done[1] }));
    });

  const restoreZip = () =>
    void run(async () => {
      const count = await importZip(targetFolder);
      if (count !== null) say(t("export.imported", { count }));
    });

  const lock = () =>
    void run(async () => {
      await lockNow();
      const state = await lockState();
      setVaultLocked(state.hasVaultKey);
      setEpoch((n) => n + 1);
    });

  const openOtherVault = () =>
    void run(async () => {
      const path = await chooseVaultFolder();
      if (path) await openVaultWindow(path);
    });

  const favourite = (path: string) =>
    void run(async () => {
      setPrefs(await toggleFavourite(path));
    });

  const encryptOpen = (passphrase: string | null) => {
    const path = openRef.current;
    if (!path) return;
    encryptNote(path, passphrase).then(
      async (to) => {
        setDialog(null);
        setOpen(to);
        await refresh();
      },
      (error: unknown) => {
        setDialogError(describeError(t, error));
      },
    );
  };

  const decryptOpen = () => {
    const path = openRef.current;
    if (!path) return;
    if (!window.confirm(t("crypto.confirmDecrypt", { title: noteTitle(path) }))) return;
    void run(async () => {
      setOpen(await decryptNote(path));
    });
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector("dialog[open]")) {
        setFocus(false);
        return;
      }
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === "n" && !event.shiftKey) {
        event.preventDefault();
        document.getElementById("new-note")?.click();
      } else if (key === "d" && event.shiftKey) {
        event.preventDefault();
        document.getElementById("daily-note")?.click();
      } else if (key === "f" && event.shiftKey) {
        event.preventDefault();
        setFocus(false);
        setView("search");
      } else if (key === "p") {
        event.preventDefault();
        setPalette(event.shiftKey ? "commands" : "notes");
      } else if (key === "k" && !event.shiftKey && !event.defaultPrevented) {
        // With a selection the editor made it a link (and prevented the default); otherwise the palette opens.
        event.preventDefault();
        setPalette("commands");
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
    { id: "daily", label: t("daily.open"), shortcut: "Ctrl+Shift+D", run: () => void dailyNote() },
    {
      id: "new-from-template",
      label: t("templates.newNote"),
      run: () => {
        setDialog("newNote");
      },
    },
    {
      id: "graph",
      label: t("graph.title"),
      run: () => {
        setGraph(true);
      },
    },
    {
      id: "sync",
      label: t("sync.title"),
      run: () => {
        setDialog("sync");
      },
    },
    ...(sync?.remote && sync.unlocked
      ? [{ id: "sync-now", label: t("sync.now"), run: () => void runSync(false) }]
      : []),
    {
      id: "ask",
      label: t("ask.title"),
      run: () => {
        setFocus(false);
        window.setTimeout(() => {
          document.getElementById("ask-input")?.focus();
        }, 0);
      },
    },
    {
      id: "trash",
      label: t("side.trash"),
      run: () => {
        setFocus(false);
        setView("trash");
      },
    },
    ...(open
      ? [
          {
            id: "favourite",
            label: prefs?.favourites.includes(open) ? t("favourites.remove") : t("favourites.add"),
            run: () => {
              favourite(open);
            },
          },
          {
            id: "board",
            label: board ? t("board.close") : t("board.open"),
            run: () => {
              setGraph(false);
              setBoard((b) => !b);
            },
          },
          {
            id: "history",
            label: t("history.open"),
            run: () => {
              setDialog("history");
            },
          },
          {
            id: "export-md",
            label: t("export.md"),
            run: () => {
              exportAs("md");
            },
          },
          {
            id: "export-html",
            label: t("export.html"),
            run: () => {
              exportAs("html");
            },
          },
          {
            id: "export-pdf",
            label: t("export.pdf"),
            run: () => {
              exportAs("pdf");
            },
          },
          isEncryptedNote(open)
            ? { id: "decrypt", label: t("crypto.decryptNote"), run: decryptOpen }
            : {
                id: "encrypt",
                label: t("crypto.encryptNote"),
                run: () => {
                  setDialogError(null);
                  setDialog("encryptNote");
                },
              },
        ]
      : []),
    { id: "backup", label: t("export.backup"), run: backup },
    { id: "import", label: t("export.import"), run: restoreZip },
    {
      id: "encrypt-vault",
      label: t("crypto.encryptVault"),
      run: () => {
        setDialogError(null);
        setDialog("encryptVault");
      },
    },
    { id: "lock", label: t("crypto.lockNow"), run: lock },
    {
      id: "settings",
      label: t("settings.title"),
      run: () => {
        setDialog("settings");
      },
    },
    { id: "other-vault", label: t("vault.openWindow"), run: openOtherVault },
    ...recent.map((path) => ({
      id: `vault-${path}`,
      label: t("vault.openRecentWindow", { name: nameOf(path) }),
      run: () =>
        void run(async () => {
          await openVaultWindow(path);
        }),
    })),
    {
      id: "check-update",
      label: t("update.check"),
      run: () =>
        void run(async () => {
          const found = await checkUpdate();
          setUpdate(found);
          if (!found) say(t("update.none"));
        }),
    },
    { id: "close", label: t("vault.close"), run: onClose },
  ];

  const syncText = !sync?.remote
    ? t("sync.pillOff")
    : syncing
      ? t("sync.running")
      : !sync.unlocked
        ? t("sync.pillLocked")
        : sync.lastSync
          ? t("sync.pillSynced", {
              time: new Date(sync.lastSync).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
            })
          : t("sync.pillReady");
  const syncTone = !sync?.remote ? "" : sync.unlocked ? " ok" : " warn";

  if (vaultLocked) {
    return (
      <div className="locked-vault">
        <PassphraseDialog
          title={t("crypto.vaultLocked", { name: vault.name })}
          description={t("crypto.vaultLockedHint")}
          submitLabel={t("crypto.unlock")}
          error={dialogError}
          onSubmit={(passphrase) => {
            unlockVault(passphrase).then(
              () => {
                setDialogError(null);
                setVaultLocked(false);
                setEpoch((n) => n + 1);
                void refresh();
              },
              (error: unknown) => {
                setDialogError(describeError(t, error));
              },
            );
          }}
          onClose={onClose}
        />
      </div>
    );
  }

  return (
    <div className={`workspace${focus ? " focus" : ""}`}>
      <header className="appbar" hidden={focus}>
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <span className="brand-name">{PRODUCT_NAME}</span>
          <span className="vault-name" title={vault.path}>
            <span className="vault-label">{t("appbar.vault")}:</span> {vault.name}
          </span>
        </div>
        <button
          type="button"
          className="omnibox"
          onClick={() => {
            setPalette("commands");
          }}
        >
          <span aria-hidden="true">⌕</span> {t("appbar.search")}
          <kbd>Ctrl+K</kbd>
        </button>
        <div className="pills">
          <button
            type="button"
            className={`pill${syncTone}`}
            onClick={() => {
              setDialog("sync");
            }}
          >
            <span className="dot" aria-hidden="true" />
            {syncText}
          </button>
          {hasKey && (
            <button type="button" className="pill lock" onClick={lock}>
              <span aria-hidden="true">🔒</span> {t("appbar.encrypted")}
            </button>
          )}
        </div>
      </header>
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
      {dialog === "settings" && (
        <SettingsDialog
          onClose={() => {
            setDialog(null);
          }}
          onSaved={() => {
            vaultPrefs().then(setPrefs, showError);
            setRevision((n) => n + 1);
          }}
          onError={showError}
        />
      )}
      {dialog === "newNote" && (
        <NewNoteDialog
          onClose={() => {
            setDialog(null);
          }}
          onCreate={(title, template) => {
            setDialog(null);
            void run(async () => {
              openAt(await createFromTemplate(targetFolder, title, template));
            });
          }}
        />
      )}
      {dialog === "history" && open && (
        <HistoryDialog
          path={open}
          onClose={() => {
            setDialog(null);
          }}
          onRestore={(text) => {
            setDialog(null);
            void run(async () => {
              await writeNote(open, text);
              setEpoch((n) => n + 1);
              say(t("history.restored"));
            });
          }}
          onError={showError}
        />
      )}
      {dialog === "sync" && (
        <SyncDialog
          onClose={() => {
            setDialog(null);
          }}
          onStatus={setSync}
          onSynced={(report) => {
            if (report.pulled > 0 || report.conflicts.length > 0) {
              void refresh();
              setOutside((n) => n + 1);
            }
          }}
        />
      )}
      {(dialog === "encryptNote" || dialog === "encryptVault") && (
        <PassphraseDialog
          create
          title={dialog === "encryptNote" ? t("crypto.encryptNote") : t("crypto.encryptVault")}
          description={dialog === "encryptNote" ? t("crypto.encryptNoteHint") : t("crypto.encryptVaultHint")}
          submitLabel={t("crypto.encrypt")}
          error={dialogError}
          onClose={() => {
            setDialog(null);
          }}
          onSubmit={(passphrase) => {
            if (dialog === "encryptNote") {
              encryptOpen(passphrase);
              return;
            }
            encryptVault(passphrase).then(
              async (count) => {
                setDialog(null);
                setOpen(null);
                setHasKey(true);
                say(t("crypto.vaultEncrypted", { count }));
                await refresh();
              },
              (error: unknown) => {
                setDialogError(describeError(t, error));
              },
            );
          }}
        />
      )}
      <aside className="sidebar" hidden={focus}>
        <header className="vault-card">
          <span className="vault-icon" aria-hidden="true">
            ▤
          </span>
          <div className="vault-card-text">
            <h2 title={vault.path}>{vault.name}</h2>
            <span className="muted small">{t("vault.notes", { count: noteCount })}</span>
          </div>
          <button
            type="button"
            className="icon"
            aria-label={t("settings.title")}
            title={t("settings.title")}
            onClick={() => {
              setDialog("settings");
            }}
          >
            ⚙
          </button>
          <button
            type="button"
            className="icon"
            aria-label={t("vault.close")}
            title={t("vault.close")}
            onClick={onClose}
          >
            ⏏
          </button>
        </header>
        <div className="toolbar main-actions">
          <button type="button" id="new-note" className="action" onClick={() => void newNote()}>
            <span aria-hidden="true">＋</span> {t("tree.newNote")}
          </button>
          <button
            type="button"
            id="daily-note"
            className="action"
            title="Ctrl+Shift+D"
            onClick={() => void dailyNote()}
          >
            <span aria-hidden="true">▦</span> {t("daily.button")}
          </button>
        </div>
        <div className="toolbar small-actions">
          <button
            type="button"
            onClick={() => {
              setNewFolderIn(targetFolder);
            }}
          >
            {t("tree.newFolder")}
          </button>
          <button
            type="button"
            aria-pressed={graph}
            onClick={() => {
              setGraph((g) => !g);
            }}
          >
            {t("graph.short")}
          </button>
        </div>
        <div className="side-tabs" role="tablist" aria-label={t("side.label")}>
          {(["files", "search", "tags", "trash"] as const).map((v) => (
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
        {view === "trash" && (
          <TrashPane
            revision={revision}
            onRestored={(path) => {
              say(t("trash.restored", { path }));
            }}
            onChanged={() => void refresh()}
            onError={showError}
          />
        )}
        {view === "files" && prefs && prefs.favourites.length > 0 && (
          <nav className="panel favourites" aria-label={t("favourites.title")}>
            <h3>{t("favourites.title")}</h3>
            <ul>
              {prefs.favourites.map((path) => (
                <li key={path}>
                  <button
                    type="button"
                    className="entry"
                    aria-current={open === path ? "page" : undefined}
                    onClick={() => {
                      openAt(path);
                    }}
                  >
                    ★ {noteTitle(path)}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        )}
        {view === "files" && <h3 className="section-title">{t("side.folders")}</h3>}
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
                const moved = await renameEntry(path, name);
                setOpen((current) => current && rebase(current, path, moved.path));
                if (moved.waiting > 0)
                  setMessage({ text: t("tree.linksWaiting", { count: moved.waiting }), error: false });
              })
            }
            onMove={(path, folder) =>
              void run(async () => {
                const moved = await moveEntry(path, folder);
                setOpen((current) => current && rebase(current, path, moved.path));
                if (moved.waiting > 0)
                  setMessage({ text: t("tree.linksWaiting", { count: moved.waiting }), error: false });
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
        {view === "files" && (
          <div className="side-tags">
            <h3 className="section-title">{t("side.tags")}</h3>
            <TagPane
              revision={revision}
              onPick={(tag) => {
                setQuery((q) => ({ text: `tag:${tag}`, n: q.n + 1 }));
                setView("search");
              }}
              onError={showError}
            />
          </div>
        )}
        <footer>
          <section className={`security-card${hasKey ? " locked" : ""}`} aria-label={t("security.label")}>
            <div>
              <strong>{hasKey ? t("security.encrypted") : t("security.plain")}</strong>
              <span className="muted small">{hasKey ? t("security.encryptedHint") : t("security.plainHint")}</span>
            </div>
            {hasKey ? (
              <button type="button" onClick={lock}>
                <span aria-hidden="true">🔒</span> {t("crypto.lockNow")}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setDialogError(null);
                  setDialog("encryptVault");
                }}
              >
                {t("security.lockAll")}
              </button>
            )}
          </section>
          <button type="button" className="link small" onClick={openOtherVault}>
            {t("vault.openWindow")}
          </button>
        </footer>
      </aside>
      <main className="main">
        {update && (
          <p role="status" className="notice update">
            {t("update.available", { version: update.version })}{" "}
            <button
              type="button"
              className="primary"
              onClick={() =>
                void run(async () => {
                  await installUpdate();
                })
              }
            >
              {t("update.install")}
            </button>
            <button
              type="button"
              className="link"
              onClick={() => {
                setUpdate(null);
              }}
            >
              {t("common.later")}
            </button>
          </p>
        )}
        {message && (
          <p role={message.error ? "alert" : "status"} className={message.error ? "error" : "notice"}>
            {message.text}
          </p>
        )}
        {graph && (
          <GraphView folders={folders} current={open} revision={revision} onOpen={openAt} onError={showError} />
        )}
        {open && !graph && (
          <div className="editor-toolbar">
            <div className="segmented" role="group" aria-label={t("editor.modeLabel")}>
              {MODES.map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={!board && mode === m}
                  onClick={() => {
                    setBoard(false);
                    setMode(m);
                  }}
                >
                  {t(`editor.mode.${m}`)}
                </button>
              ))}
              {!isEncryptedNote(open) && (
                <button
                  type="button"
                  aria-pressed={board}
                  onClick={() => {
                    setBoard(true);
                  }}
                >
                  {t("board.mode")}
                </button>
              )}
            </div>
            <span className="toolbar-gap" />
            <button
              type="button"
              className="icon"
              aria-pressed={focus}
              aria-label={t("editor.focus")}
              title={`${t("editor.focus")} (Ctrl+.)`}
              onClick={() => {
                setFocus((f) => !f);
              }}
            >
              ◎
            </button>
            <button
              type="button"
              className="icon"
              aria-label={t("palette.open")}
              title={`${t("palette.open")} (Ctrl+P)`}
              onClick={() => {
                setPalette("notes");
              }}
            >
              ⇥
            </button>
            <button
              type="button"
              className="icon"
              aria-pressed={prefs?.favourites.includes(open) ?? false}
              aria-label={t("favourites.title")}
              title={t("favourites.title")}
              onClick={() => {
                favourite(open);
              }}
            >
              {prefs?.favourites.includes(open) ? "★" : "☆"}
            </button>
            <button
              type="button"
              className="icon"
              aria-label={t("history.open")}
              title={t("history.open")}
              onClick={() => {
                setDialog("history");
              }}
            >
              ↺
            </button>
            <select
              aria-label={t("export.label")}
              value=""
              onChange={(e) => {
                const kind = e.target.value as "md" | "html" | "pdf" | "";
                if (kind) exportAs(kind);
              }}
            >
              <option value="">{t("export.label")}</option>
              <option value="md">{t("export.md")}</option>
              <option value="html">{t("export.html")}</option>
              <option value="pdf">{t("export.pdf")}</option>
            </select>
            {isEncryptedNote(open) ? (
              <button
                type="button"
                className="icon"
                aria-label={t("crypto.decryptNote")}
                title={t("crypto.decryptNote")}
                onClick={decryptOpen}
              >
                🔓
              </button>
            ) : (
              <button
                type="button"
                className="icon"
                aria-label={t("crypto.encryptNote")}
                title={t("crypto.encryptNote")}
                onClick={() => {
                  setDialogError(null);
                  if (hasKey) encryptOpen(null);
                  else setDialog("encryptNote");
                }}
              >
                🔒
              </button>
            )}
          </div>
        )}
        {graph ? null : open && board && !isEncryptedNote(open) ? (
          <BoardView
            key={`${open}#${epoch}`}
            path={open}
            outside={outside}
            onSaved={() => {
              setRevision((n) => n + 1);
            }}
            onError={showError}
          />
        ) : open ? (
          <NoteEditor
            key={`${open}#${epoch}`}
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
      {!focus && !graph && (
        <RightPanel
          path={open && !isEncryptedNote(open) ? open : null}
          revision={revision}
          onOpen={openAt}
          onJump={(line) => {
            setBoard(false);
            setJump({ line, n: Date.now() });
          }}
          onSettings={() => {
            setDialog("settings");
          }}
          onError={showError}
        />
      )}
    </div>
  );
}
