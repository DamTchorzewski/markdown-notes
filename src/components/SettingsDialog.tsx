import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { getSettings, setAppPrefs, setVaultPrefs, vaultPrefs, type AppPrefs, type VaultPrefs } from "../lib/ipc";
import { LanguageSelect } from "./LanguageSelect";
import { Modal } from "./Modal";

interface Props {
  onClose: () => void;
  onSaved: () => void;
  onError: (error: unknown) => void;
}

/** Settings of this vault (daily notes, templates, inbox) and of the app (auto-lock, shortcut, updates). */
export function SettingsDialog({ onClose, onSaved, onError }: Props) {
  const { t } = useTranslation();
  const [vault, setVault] = useState<VaultPrefs | null>(null);
  const [app, setApp] = useState<AppPrefs | null>(null);

  useEffect(() => {
    Promise.all([vaultPrefs(), getSettings()]).then(([v, s]) => {
      setVault(v);
      setApp(s.app);
    }, onError);
  }, [onError]);

  const text = (key: keyof VaultPrefs, label: string, hint?: string) =>
    vault && (
      <label>
        {label}
        <input
          value={(vault[key] as string | null) ?? ""}
          onChange={(e) => {
            setVault({ ...vault, [key]: key === "dailyTemplate" && !e.target.value ? null : e.target.value });
          }}
        />
        {hint && <span className="muted small">{hint}</span>}
      </label>
    );

  return (
    <Modal title={t("settings.title")} onClose={onClose} wide>
      {vault && app && (
        <form
          className="stack settings"
          onSubmit={(event) => {
            event.preventDefault();
            Promise.all([setVaultPrefs(vault), setAppPrefs(app)]).then(() => {
              onSaved();
              onClose();
            }, onError);
          }}
        >
          <fieldset>
            <legend>{t("settings.vault")}</legend>
            {text("dailyFolder", t("settings.dailyFolder"))}
            {text("dailyFormat", t("settings.dailyFormat"), t("settings.dailyFormatHint"))}
            {text("dailyTemplate", t("settings.dailyTemplate"), t("settings.dailyTemplateHint"))}
            {text("templatesFolder", t("settings.templatesFolder"))}
            {text("inbox", t("settings.inbox"))}
          </fieldset>
          <fieldset>
            <legend>{t("settings.app")}</legend>
            <label>
              {t("settings.autoLock")}
              <input
                type="number"
                min={0}
                max={1440}
                value={app.autoLockMinutes}
                onChange={(e) => {
                  setApp({ ...app, autoLockMinutes: Math.max(0, Number(e.target.value) || 0) });
                }}
              />
              <span className="muted small">{t("settings.autoLockHint")}</span>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={app.lockOnSleep}
                onChange={(e) => {
                  setApp({ ...app, lockOnSleep: e.target.checked });
                }}
              />
              {t("settings.lockOnSleep")}
            </label>
            <label>
              {t("settings.shortcut")}
              <input
                value={app.quickCaptureShortcut}
                onChange={(e) => {
                  setApp({ ...app, quickCaptureShortcut: e.target.value });
                }}
              />
              <span className="muted small">{t("settings.shortcutHint")}</span>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={app.checkUpdates}
                onChange={(e) => {
                  setApp({ ...app, checkUpdates: e.target.checked });
                }}
              />
              {t("settings.checkUpdates")}
            </label>
            <LanguageSelect />
          </fieldset>
          <fieldset>
            <legend>{t("settings.semantic")}</legend>
            <label className="check">
              <input
                type="checkbox"
                checked={app.semanticEnabled}
                onChange={(e) => {
                  setApp({ ...app, semanticEnabled: e.target.checked });
                }}
              />
              {t("settings.semanticEnabled")}
            </label>
            <span className="muted small">{t("settings.semanticHint")}</span>
            <label>
              {t("settings.semanticModel")}
              <input
                value={app.semanticModel}
                disabled={!app.semanticEnabled}
                spellCheck={false}
                onChange={(e) => {
                  setApp({ ...app, semanticModel: e.target.value.trim() || "nomic-embed-text" });
                }}
              />
            </label>
            <label>
              {t("settings.ollamaPort")}
              <input
                type="number"
                min={1}
                max={65535}
                value={app.ollamaPort}
                disabled={!app.semanticEnabled}
                onChange={(e) => {
                  setApp({ ...app, ollamaPort: Math.min(65535, Math.max(1, Number(e.target.value) || 11434)) });
                }}
              />
            </label>
          </fieldset>
          <div className="actions">
            <button type="button" onClick={onClose}>
              {t("common.cancel")}
            </button>
            <button type="submit" className="primary">
              {t("common.save")}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
