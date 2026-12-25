import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { confirmAction } from "./confirm";

export function Updates() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function check() {
    setBusy(true);
    setMessage("Checking for updates…");
    try {
      const version = await invoke<string | null>("check_update");
      if (!version) {
        setMessage("ByteDay is up to date.");
        return;
      }
      setMessage(`ByteDay ${version} is available.`);
      if (
        await confirmAction(
          `Install ByteDay ${version} and restart the app?`,
          "Install and restart",
        )
      ) {
        setMessage("Downloading and verifying the update…");
        await invoke("install_update", { version });
      }
    } catch (error) {
      setMessage(String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="line">
        <h2>App updates</h2>
        <button className="outline" disabled={busy} onClick={check}>
          Check for updates
        </button>
      </div>
      <p role="status">{message}</p>
    </>
  );
}
