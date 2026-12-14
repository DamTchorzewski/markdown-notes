import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { describeError } from "../lib/errors";
import {
  createFolder,
  createNote,
  moveEntry,
  renameEntry,
  trashEntry,
  vaultTree,
  type TreeNode,
  type VaultInfo,
} from "../lib/ipc";
import { isWithin, nameOf, parentOf, rebase } from "../lib/paths";
import { FileTree } from "./FileTree";
import { LanguageSelect } from "./LanguageSelect";
import { NoteEditor } from "./NoteEditor";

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

  const showError = useCallback(
    (error: unknown) => {
      setMessage({ text: describeError(t, error), error: true });
    },
    [t],
  );

  const refresh = useCallback(async () => {
    try {
      setTree(await vaultTree());
    } catch (error) {
      showError(error);
    }
  }, [showError]);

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
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "n") {
        event.preventDefault();
        document.getElementById("new-note")?.click();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  return (
    <div className="workspace">
      <aside className="sidebar">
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
        {tree && (
          <FileTree
            tree={tree}
            selected={open}
            newFolderIn={newFolderIn}
            onCancelNewFolder={() => {
              setNewFolderIn(null);
            }}
            onOpen={setOpen}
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
        {open ? (
          <NoteEditor key={open} path={open} onError={showError} />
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
    </div>
  );
}
