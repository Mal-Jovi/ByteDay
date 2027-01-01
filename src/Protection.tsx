import { useModal } from "./useModal";
import { useEffect, useState } from "react";
import { storage } from "./persistence";
import { native, useApp } from "./store";

const titles = {
  new: "Create a workspace",
  connect: "Connect to a workspace",
  seal: "Encrypted backup",
  restore: "Restore history",
};
export type ProtectionMode = keyof typeof titles;

export function Protection({
  mode,
  close,
}: {
  mode: ProtectionMode;
  close: (completed?: boolean) => void;
}) {
  const { action, error, report, data } = useApp();
  const dialog = useModal();
  const [encrypted, setEncrypted] = useState(mode !== "restore");
  const [key, setKey] = useState("");
  const [entered, setEntered] = useState("");
  const [busy, setBusy] = useState(false);
  const creating = mode === "new" || mode === "seal";
  const workspace = mode === "new" || mode === "connect";
  useEffect(() => {
    let active = true;
    if (creating && native) {
      void storage
        .recoveryKey()
        .then((value) => {
          if (active) setKey(value);
        })
        .catch((e) => {
          if (active) report(String(e));
        });
    }
    return () => {
      active = false;
    };
  }, [creating, report]);
  const supplied = entered.trim();
  const ready =
    !encrypted ||
    (creating
      ? !!key && supplied === key
      : (mode === "connect" && !supplied) ||
        /^byteday1-[A-Za-z0-9_-]{43}$/.test(supplied));
  function cancel() {
    if (busy) return;
    report("");
    close();
  }
  async function proceed() {
    if (busy || !ready) return;
    setBusy(true);
    report("");
    const operation = encrypted
      ? { new: "secure", connect: "unlock", seal: "seal", restore: "recover" }[
          mode
        ]
      : mode;
    const completed = await action(operation, encrypted ? supplied : undefined);
    setBusy(false);
    if (completed) close(true);
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="protection-title"
      className="protection"
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
    >
      <h2 id="protection-title">{titles[mode]}</h2>
      {workspace && (
        <p>
          All local and selected history will merge, including journal entries
          and deleted records. This device keeps a readable local copy.
        </p>
      )}
      {mode === "restore" && (
        <p>
          Restore merges missing revisions with your planner.{" "}
          {data.folder &&
            "Restored history will sync to your connected folder."}
        </p>
      )}
      {mode !== "seal" && (
        <fieldset className="editor-form">
          <legend>
            {mode === "new"
              ? "Folder protection"
              : "Choose the existing format"}
          </legend>
          <div className="actions">
            {[true, false].map((choice) => (
              <label key={String(choice)} className="inline">
                <input
                  type="radio"
                  name="protection"
                  disabled={busy}
                  checked={choice === encrypted}
                  onChange={() => {
                    setEncrypted(choice);
                    setEntered("");
                    report("");
                  }}
                />
                {choice
                  ? "Encrypted"
                  : mode === "restore"
                    ? "SQLite or plain JSON"
                    : "Plain JSON"}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {encrypted ? (
        <>
          {creating && (
            <>
              <p>
                Save this recovery key in a password manager, separate from the{" "}
                {workspace ? "folder" : "backup"}. You’ll need it to recover
                your history. ByteDay cannot replace a lost key.
              </p>
              <label>
                Recovery key
                <input
                  className="recovery-key"
                  autoComplete="off"
                  spellCheck={false}
                  readOnly
                  value={key}
                  onFocus={(e) => e.currentTarget.select()}
                />
              </label>
            </>
          )}
          <label>
            {creating ? "Confirm your saved key" : "Recovery key"}
            <input
              type="password"
              value={entered}
              disabled={busy}
              autoComplete="off"
              spellCheck={false}
              aria-describedby="key-hint"
              onChange={(e) => setEntered(e.target.value)}
            />
          </label>
          <small id="key-hint">
            {creating
              ? supplied && !ready
                ? "The keys don’t match."
                : "Paste your saved copy to confirm."
              : mode === "connect"
                ? "Leave blank only if this device already has the workspace key."
                : "Use the key saved when this backup was created."}
          </small>
          {workspace && (
            <p>
              The system credential store will remember this key. All devices
              must support encrypted workspaces.
            </p>
          )}
        </>
      ) : (
        workspace && (
          <p>
            Anyone with folder access can read the entire history. Only connect
            to a trusted private folder.
          </p>
        )
      )}
      {error && (
        <p role="alert" className="accent">
          {error}
        </p>
      )}
      <div className="actions">
        <button disabled={busy} className="outline" onClick={cancel}>
          Cancel
        </button>
        <button className="primary" disabled={!ready || busy} onClick={proceed}>
          {workspace
            ? "Choose folder"
            : mode === "seal"
              ? "Save backup"
              : "Choose backup"}
        </button>
      </div>
    </dialog>
  );
}
