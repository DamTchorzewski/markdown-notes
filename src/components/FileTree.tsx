import { useState, type DragEvent } from "react";
import { useTranslation } from "react-i18next";

import type { TreeNode } from "../lib/ipc";
import { isWithin, noteTitle, parentOf } from "../lib/paths";
import { NameForm } from "./NameForm";

export interface TreeActions {
  onOpen: (path: string) => void;
  onRename: (path: string, name: string) => void;
  onMove: (path: string, folder: string) => void;
  onTrash: (path: string) => void;
  onCreateFolder: (parent: string, name: string) => void;
}

interface Props extends TreeActions {
  tree: TreeNode;
  selected: string | null;
  /** The folder in which "New folder" asked for a name, or null. */
  newFolderIn: string | null;
  onCancelNewFolder: () => void;
}

const DRAG_TYPE = "application/x-markdown-notes-path";

export function FileTree(props: Props) {
  const { t } = useTranslation();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const toggle = (path: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const dropHandlers = (folder: string) => ({
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
      event.preventDefault();
      setDropTarget(folder);
    },
    onDragLeave: () => {
      setDropTarget((current) => (current === folder ? null : current));
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      event.stopPropagation();
      setDropTarget(null);
      const path = event.dataTransfer.getData(DRAG_TYPE);
      if (path && parentOf(path) !== folder && !isWithin(folder, path)) props.onMove(path, folder);
    },
  });

  const renderNode = (node: TreeNode, depth: number) => {
    const isFolder = node.kind === "folder";
    const open = isFolder && !collapsed.has(node.path);
    const label = node.kind === "note" || node.kind === "encrypted" ? noteTitle(node.name) : node.name;
    return (
      <li key={node.path}>
        {renaming === node.path ? (
          <NameForm
            label={t("tree.newName", { name: label })}
            initial={label}
            onSubmit={(name) => {
              setRenaming(null);
              props.onRename(node.path, name);
            }}
            onCancel={() => {
              setRenaming(null);
            }}
          />
        ) : (
          <div
            className={`row${props.selected === node.path ? " selected" : ""}${dropTarget === node.path ? " drop" : ""}`}
            style={{ paddingInlineStart: `${depth * 0.875 + 0.5}rem` }}
            draggable
            onDragStart={(event) => {
              event.dataTransfer.setData(DRAG_TYPE, node.path);
              event.dataTransfer.effectAllowed = "move";
            }}
            {...(isFolder ? dropHandlers(node.path) : {})}
          >
            <button
              type="button"
              className={`entry ${node.kind}`}
              aria-expanded={isFolder ? open : undefined}
              aria-current={props.selected === node.path ? "page" : undefined}
              disabled={node.kind === "file"}
              onClick={() => {
                if (isFolder) toggle(node.path);
                else props.onOpen(node.path);
              }}
              onKeyDown={(event) => {
                if (event.key === "F2") setRenaming(node.path);
                if (event.key === "Delete") props.onTrash(node.path);
              }}
            >
              <span aria-hidden="true" className="glyph">
                {isFolder ? (open ? "▾" : "▸") : node.kind === "note" ? "📝" : node.kind === "encrypted" ? "🔒" : "📎"}
              </span>
              {label}
            </button>
            <span className="row-actions">
              <button
                type="button"
                className="icon"
                aria-label={t("tree.rename", { name: label })}
                title={t("tree.rename", { name: label })}
                onClick={() => {
                  setRenaming(node.path);
                }}
              >
                ✎
              </button>
              <button
                type="button"
                className="icon"
                aria-label={t("tree.trash", { name: label })}
                title={t("tree.trash", { name: label })}
                onClick={() => {
                  props.onTrash(node.path);
                }}
              >
                🗑
              </button>
            </span>
          </div>
        )}
        {isFolder && open && (
          <ul>
            {props.newFolderIn === node.path && newFolderForm(node.path)}
            {node.children?.map((child) => renderNode(child, depth + 1))}
          </ul>
        )}
      </li>
    );
  };

  const newFolderForm = (parent: string) => (
    <li key="new-folder">
      <NameForm
        label={t("tree.newFolderName")}
        initial=""
        onSubmit={(name) => {
          props.onCreateFolder(parent, name);
        }}
        onCancel={props.onCancelNewFolder}
      />
    </li>
  );

  return (
    <nav aria-label={t("tree.label")} className="tree" {...dropHandlers("")}>
      <ul className={dropTarget === "" ? "drop" : undefined}>
        {props.newFolderIn === "" && newFolderForm("")}
        {props.tree.children?.map((child) => renderNode(child, 0))}
      </ul>
      {!props.tree.children?.length && props.newFolderIn === null && <p className="muted empty">{t("tree.empty")}</p>}
    </nav>
  );
}
