import { getCurrentWindow } from "@tauri-apps/api/window";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { describeError } from "../lib/errors";
import { quickCapture } from "../lib/ipc";

/** The small always-on-top window of the global shortcut: type, Ctrl+Enter saves to the inbox, Esc closes. */
export function QuickCapture() {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [status, setStatus] = useState<{ text: string; error: boolean } | null>(null);

  const close = () => {
    void getCurrentWindow()
      .close()
      .catch(() => undefined);
  };
  const save = async () => {
    if (!text.trim()) return;
    try {
      const inbox = await quickCapture(text);
      setText("");
      setStatus({ text: t("capture.saved", { inbox }), error: false });
      window.setTimeout(close, 700);
    } catch (error) {
      setStatus({ text: describeError(t, error), error: true });
    }
  };

  return (
    <main className="capture">
      <label htmlFor="capture-text">{t("capture.title")}</label>
      <textarea
        id="capture-text"
        autoFocus
        value={text}
        placeholder={t("capture.placeholder")}
        onChange={(e) => {
          setText(e.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            void save();
          } else if (event.key === "Escape") close();
        }}
      />
      <div className="actions">
        {status && (
          <span role={status.error ? "alert" : "status"} className={status.error ? "error" : "muted"}>
            {status.text}
          </span>
        )}
        <button type="button" onClick={close}>
          {t("common.cancel")}
        </button>
        <button type="button" className="primary" onClick={() => void save()}>
          {t("capture.save")}
        </button>
      </div>
    </main>
  );
}
