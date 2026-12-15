import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { listTemplates } from "../lib/ipc";
import { noteTitle } from "../lib/paths";
import { Modal } from "./Modal";

interface Props {
  onCreate: (title: string, template: string | null) => void;
  onClose: () => void;
}

/** A new note with a title, from a template in the templates folder ({{title}}, {{date}} and {{time}} filled). */
export function NewNoteDialog({ onCreate, onClose }: Props) {
  const { t } = useTranslation();
  const [title, setTitle] = useState("");
  const [templates, setTemplates] = useState<string[]>([]);
  const [template, setTemplate] = useState("");

  useEffect(() => {
    listTemplates().then(
      (found) => {
        setTemplates(found);
        setTemplate(found[0] ?? "");
      },
      () => {
        setTemplates([]);
      },
    );
  }, []);

  return (
    <Modal title={t("templates.newNote")} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (title.trim()) onCreate(title.trim(), template || null);
        }}
      >
        <label>
          {t("templates.noteTitle")}
          <input
            autoFocus
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
            }}
          />
        </label>
        <label>
          {t("templates.template")}
          <select
            value={template}
            onChange={(e) => {
              setTemplate(e.target.value);
            }}
          >
            <option value="">{t("templates.none")}</option>
            {templates.map((path) => (
              <option key={path} value={path}>
                {noteTitle(path)}
              </option>
            ))}
          </select>
        </label>
        {templates.length === 0 && <p className="muted small">{t("templates.hint")}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="primary">
            {t("common.create")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
