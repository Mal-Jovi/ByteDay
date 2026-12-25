import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { confirmAction } from "./confirm";
import { X } from "./icons";

const dismissedKey = "byteday:dismissed-update";

function useUpdates(enabled: boolean) {
  const [version, setVersion] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(dismissedKey);
    } catch {
      return null;
    }
  });
  const [busy, setBusy] = useState<"checking" | "installing" | null>(null);
  const [message, setMessage] = useState("");
  const [installError, setInstallError] = useState("");

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setBusy("checking");
    invoke<string | null>("check_update")
      .then((next) => {
        if (active) setVersion(next);
      })
      .catch(() => {}) // An offline launch still opens the planner normally.
      .finally(() => {
        if (active) setBusy(null);
      });
    return () => {
      active = false;
    };
  }, [enabled]);

  function dismiss() {
    setDismissed(version);
    if (version) {
      try {
        localStorage.setItem(dismissedKey, version);
      } catch {
        /* Dismiss for this session. */
      }
    }
  }

  async function install(next: string) {
    setBusy("installing");
    setInstallError("");
    setMessage("Downloading and verifying the update…");
    try {
      await invoke("install_update", { version: next });
    } catch (error) {
      setInstallError(String(error));
      setMessage(String(error));
    } finally {
      setBusy(null);
    }
  }

  async function check() {
    setBusy("checking");
    setInstallError("");
    setMessage("Checking for updates…");
    try {
      const next = await invoke<string | null>("check_update");
      setVersion(next);
      setMessage(
        next ? `ByteDay ${next} is available.` : "ByteDay is up to date.",
      );
      if (
        next &&
        (await confirmAction(
          `Install ByteDay ${next} and restart the app?`,
          "Install and restart",
        ))
      ) {
        await install(next);
      }
    } catch (error) {
      setMessage(String(error));
    } finally {
      setBusy(null);
    }
  }
  return {
    version,
    dismissed,
    busy,
    message,
    installError,
    dismiss,
    install,
    check,
  };
}

const UpdateContext = createContext<ReturnType<typeof useUpdates> | null>(null);

export function UpdateProvider({
  enabled,
  children,
}: {
  enabled: boolean;
  children: ReactNode;
}) {
  const updates = useUpdates(enabled);
  return (
    <UpdateContext.Provider value={updates}>{children}</UpdateContext.Provider>
  );
}

export function UpdateNotice() {
  const updates = useContext(UpdateContext);
  if (!updates?.version || updates.dismissed === updates.version) return null;
  const version = updates.version;
  return (
    <section className="update-notice" aria-label="App update">
      <div className="update-heading">
        <strong>Update available</strong>
        <button
          aria-label="Dismiss update notification"
          disabled={!!updates.busy}
          onClick={updates.dismiss}
        >
          <X />
        </button>
      </div>
      <small>ByteDay {version}</small>
      <button
        className="outline install-update"
        disabled={!!updates.busy}
        onClick={() => updates.install(version)}
      >
        {updates.busy === "installing" ? "Installing…" : "Install and relaunch"}
      </button>
      {updates.installError && (
        <small role="alert">{updates.installError}</small>
      )}
    </section>
  );
}

export function Updates() {
  const updates = useContext(UpdateContext);
  if (!updates) return null;
  return (
    <>
      <div className="line">
        <h2>App updates</h2>
        <button
          className="outline"
          disabled={!!updates.busy}
          onClick={updates.check}
        >
          Check for updates
        </button>
      </div>
      <p role="status">{updates.message}</p>
    </>
  );
}
