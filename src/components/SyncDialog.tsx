import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { describeError } from "../lib/errors";
import { syncConfigure, syncNow, syncStatus, syncUnlock, type SyncReport, type SyncStatus } from "../lib/ipc";
import { Modal } from "./Modal";

interface Props {
  onClose: () => void;
  /** The status changed (remote set, unlocked, synced): the status pill follows. */
  onStatus: (status: SyncStatus) => void;
  /** A sync wrote files into the vault. */
  onSynced: (report: SyncReport) => void;
}

/** Sync through the user's own Git repository, end-to-end encrypted (docs/adr/0009-encrypted-git-sync.md). */
export function SyncDialog({ onClose, onStatus, onSynced }: Props) {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [remote, setRemote] = useState("");
  const [branch, setBranch] = useState("main");
  const [passphrase, setPassphrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<SyncReport | null>(null);

  useEffect(() => {
    syncStatus().then(
      (s) => {
        setStatus(s);
        setRemote(s.remote ?? "");
        setBranch(s.branch);
      },
      (e: unknown) => {
        setError(describeError(t, e));
      },
    );
  }, [t]);

  const act = async (action: () => Promise<SyncStatus | null>) => {
    setBusy(true);
    setError(null);
    try {
      const next = await action();
      if (next) {
        setStatus(next);
        onStatus(next);
      }
    } catch (e) {
      setError(describeError(t, e));
    } finally {
      setBusy(false);
    }
  };

  const runSync = () =>
    act(async () => {
      const done = await syncNow();
      setReport(done);
      onSynced(done);
      return syncStatus();
    });

  const time = (ms: number) => new Date(ms).toLocaleTimeString(i18n.language, { hour: "2-digit", minute: "2-digit" });

  return (
    <Modal title={t("sync.title")} onClose={onClose} wide>
      <div className="stack sync">
        <p className="muted">{t("sync.intro")}</p>
        {status && !status.gitAvailable && (
          <p role="alert" className="error">
            {t("sync.noGit")}
          </p>
        )}
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void act(() => syncConfigure(remote.trim() || null, branch));
          }}
        >
          <label>
            {t("sync.remote")}
            <input
              value={remote}
              placeholder="git@github.com:you/notes-sync.git"
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => {
                setRemote(e.target.value);
              }}
            />
            <span className="muted small">{t("sync.remoteHint")}</span>
          </label>
          <label>
            {t("sync.branch")}
            <input
              value={branch}
              spellCheck={false}
              onChange={(e) => {
                setBranch(e.target.value);
              }}
            />
          </label>
          <div className="actions">
            {status?.remote && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setRemote("");
                  void act(() => syncConfigure(null, branch));
                }}
              >
                {t("sync.turnOff")}
              </button>
            )}
            <button type="submit" disabled={busy}>
              {t("sync.saveRemote")}
            </button>
          </div>
        </form>
        {status?.remote && !status.unlocked && (
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              void act(async () => {
                const next = await syncUnlock(passphrase);
                setPassphrase("");
                return next;
              }).then(() => runSync());
            }}
          >
            <label>
              {t("sync.passphrase")}
              <input
                type="password"
                autoComplete="new-password"
                value={passphrase}
                onChange={(e) => {
                  setPassphrase(e.target.value);
                }}
              />
              <span className="muted small">{t("sync.passphraseHint")}</span>
            </label>
            <div className="actions">
              <button type="submit" className="primary" disabled={busy || passphrase.length < 8}>
                {t("sync.unlockAndSync")}
              </button>
            </div>
          </form>
        )}
        {status?.remote && status.unlocked && (
          <div className="actions">
            <span className="muted">
              {status.lastSync ? t("sync.lastSync", { time: time(status.lastSync) }) : t("sync.never")}
            </span>
            <button type="button" className="primary" disabled={busy} onClick={() => void runSync()}>
              {busy ? t("sync.running") : t("sync.now")}
            </button>
          </div>
        )}
        {report && (
          <p role="status" className="notice">
            {t("sync.report", { pulled: report.pulled, pushed: report.pushed })}
            {report.conflicts.length > 0 && ` ${t("sync.conflicts", { count: report.conflicts.length })}`}
            {report.skipped.length > 0 && ` ${t("sync.skipped", { count: report.skipped.length })}`}
          </p>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <p className="muted small">{t("sync.later")}</p>
      </div>
    </Modal>
  );
}
