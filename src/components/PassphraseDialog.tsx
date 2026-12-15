import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Modal } from "./Modal";

/** The shortest passphrase the Rust side accepts (crates/vault-core/src/crypto.rs). */
export const MIN_PASSPHRASE = 8;

interface Props {
  title: string;
  description?: string;
  /** Ask twice and check the length: for a new passphrase, not for unlocking. */
  create?: boolean;
  submitLabel: string;
  error?: string | null;
  onSubmit: (passphrase: string) => void;
  onClose: () => void;
}

export function PassphraseDialog({ title, description, create, submitLabel, error, onSubmit, onClose }: Props) {
  const { t } = useTranslation();
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <Modal title={title} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (create && first.length < MIN_PASSPHRASE) setProblem(t("crypto.tooShort", { count: MIN_PASSPHRASE }));
          else if (create && first !== second) setProblem(t("crypto.mismatch"));
          else onSubmit(first);
        }}
      >
        {description && <p className="muted">{description}</p>}
        <label>
          {t("crypto.passphrase")}
          <input
            type="password"
            autoFocus
            autoComplete={create ? "new-password" : "current-password"}
            value={first}
            onChange={(e) => {
              setFirst(e.target.value);
            }}
          />
        </label>
        {create && (
          <label>
            {t("crypto.repeat")}
            <input
              type="password"
              autoComplete="new-password"
              value={second}
              onChange={(e) => {
                setSecond(e.target.value);
              }}
            />
          </label>
        )}
        {create && <p className="muted small">{t("crypto.warning")}</p>}
        {(problem ?? error) && (
          <p role="alert" className="error">
            {problem ?? error}
          </p>
        )}
        <div className="actions">
          <button type="button" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="primary">
            {submitLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}
