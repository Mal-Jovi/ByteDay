import { useEffect, useState } from "react";
import { ArrowsClockwise, Cloud, HardDrives, WarningCircle } from "./icons";
import type { Snapshot } from "./model";
import { syncLabel, syncPhase } from "./syncStatus";

type Props = {
  data: Snapshot;
  preview: boolean;
  conflicts: number;
  version: string;
  onClick: () => void;
};

export function SyncStatusButton({
  data,
  preview,
  conflicts,
  version,
  onClick,
}: Props) {
  const phase = syncPhase(data);
  const inProgress =
    !preview &&
    ["queued", "pending", "checking", "importing", "publishing"].includes(
      phase,
    );
  const failed = !preview && (phase === "failed" || phase === "offline");
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!inProgress) return;
    const timer = window.setTimeout(() => setSlow(true), 5000);
    return () => window.clearTimeout(timer);
  }, [inProgress, data.folder]);

  const pending = failed || (inProgress && slow);
  const active = inProgress && !slow;
  const status = preview
    ? "Browser preview"
    : pending
      ? "Changes pending"
      : syncLabel(data);
  const [lastIdleLabel, setLastIdleLabel] = useState(
    active ? "Synced" : status,
  );
  const [holdSyncing, setHoldSyncing] = useState(active);

  useEffect(() => {
    if (active) {
      setHoldSyncing(true);
      return;
    }
    setLastIdleLabel(status);
    if (holdSyncing && status === "Synced") {
      const timer = window.setTimeout(() => setHoldSyncing(false), 500);
      return () => window.clearTimeout(timer);
    }
    setHoldSyncing(false);
  }, [active, status, holdSyncing]);

  const syncing = active || (holdSyncing && status === "Synced");
  const warning = conflicts > 0 && !pending;
  const cloud = !warning && (syncing || status === "Synced");
  const OtherIcon = warning
    ? WarningCircle
    : data.folder
      ? ArrowsClockwise
      : HardDrives;

  return (
    <button
      className="sync-status"
      data-syncing={syncing}
      onClick={onClick}
      title={failed ? syncLabel(data) : undefined}
      aria-description={failed ? syncLabel(data) : undefined}
    >
      {cloud ? (
        <Cloud className="sync-cloud" aria-hidden="true">
          <g
            fill="none"
            stroke="currentColor"
            strokeWidth="16"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path className="sync-idle" d="m120 136 24 24 48-48" />
            <path className="sync-active" d="m129 153 48-48m-48 0h48v48" />
          </g>
        </Cloud>
      ) : (
        <OtherIcon aria-hidden="true" />
      )}
      <span>
        <span className="sync-label">
          <span className="sync-idle" aria-hidden={syncing}>
            {active ? lastIdleLabel : status}
          </span>
          <span className="sync-active" aria-hidden={!syncing}>
            Syncing
          </span>
        </span>
        {conflicts > 0 && (
          <small>
            {conflicts} {conflicts === 1 ? "conflict" : "conflicts"}
          </small>
        )}
        {version && <small className="app-version">v{version}</small>}
      </span>
    </button>
  );
}
