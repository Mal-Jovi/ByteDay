import { useState } from "react";
import { native, useApp } from "./store";
import { useModal } from "./useModal";

export function SyncUpgrade() {
  const { data, editing } = useApp();
  if (
    !native ||
    editing ||
    !data.folder ||
    data.compact !== "offer" ||
    data.phase !== "synced" ||
    data.pending ||
    data.error
  )
    return null;
  return <UpgradeDialog />;
}

function UpgradeDialog() {
  const { action, report, error } = useApp();
  const dialog = useModal();
  const [busy, setBusy] = useState(false);

  async function choose(mode: "compact" | "skip_compact") {
    if (busy) return;
    report("");
    setBusy(true);
    await action(mode);
    setBusy(false);
  }

  return (
    <dialog
      ref={dialog}
      className="protection"
      aria-labelledby="upgrade-title"
      onCancel={(event) => {
        event.preventDefault();
        void choose("skip_compact");
      }}
    >
      <h2 id="upgrade-title">Sync with fewer files</h2>
      <p>
        ByteDay can group your edits into a few files and keep your full
        history. Each computer saves a local backup before switching.
      </p>
      <p>
        <strong>Update ByteDay on every computer first.</strong> Older versions
        can’t sync the new format. Start on one computer only. The others will
        switch automatically when the snapshot arrives.
      </p>
      <p>
        The original files stay in place until every computer that contributed
        to the snapshot has verified it.
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button
          className="outline"
          disabled={busy}
          onClick={() => choose("skip_compact")}
        >
          Keep current format
        </button>
        <button
          className="primary"
          disabled={busy}
          onClick={() => choose("compact")}
        >
          Upgrade sync
        </button>
      </div>
    </dialog>
  );
}
