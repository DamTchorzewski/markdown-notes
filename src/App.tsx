import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { QuickCapture } from "./components/QuickCapture";
import { Welcome } from "./components/Welcome";
import { Workspace } from "./components/Workspace";
import { describeError } from "./lib/errors";
import {
  appInfo,
  chooseVaultFolder,
  closeVault,
  forgetVault,
  getSettings,
  openVault,
  type AppInfo,
  type VaultInfo,
} from "./lib/ipc";

const params = new URLSearchParams(window.location.search);
/** A window opened by `open_vault_window` names its vault in the URL. */
const windowVault = params.get("vault");

export function App() {
  return params.get("capture") === "1" ? <QuickCapture /> : <Main />;
}

function Main() {
  const { t } = useTranslation();
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const [vault, setVault] = useState<VaultInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const open = async (path: string) => {
    setError(null);
    try {
      setVault(await openVault(path));
    } catch (e) {
      setError(describeError(t, e));
      setRecent((await getSettings()).recentVaults);
    }
  };

  useEffect(() => {
    void (async () => {
      setInfo(await appInfo());
      const settings = await getSettings();
      setRecent(settings.recentVaults);
      const start = windowVault ?? settings.lastVault;
      if (start) {
        try {
          setVault(await openVault(start));
        } catch {
          setRecent((await getSettings()).recentVaults);
        }
      }
      setReady(true);
    })();
  }, []);

  if (!ready) return null;

  if (vault) {
    return (
      <Workspace
        key={vault.path}
        vault={vault}
        onClose={() => {
          void (async () => {
            await closeVault();
            setVault(null);
            setRecent((await getSettings()).recentVaults);
          })();
        }}
      />
    );
  }

  return (
    <Welcome
      info={info}
      recent={recent}
      error={error}
      onChoose={() => {
        void (async () => {
          const path = await chooseVaultFolder();
          if (path) await open(path);
        })();
      }}
      onOpen={(path) => void open(path)}
      onForget={(path) => {
        void forgetVault(path).then((settings) => {
          setRecent(settings.recentVaults);
        });
      }}
    />
  );
}
