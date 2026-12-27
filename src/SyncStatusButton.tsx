import { useEffect, useState } from "react";
import { ArrowsClockwise, Cloud, HardDrives, WarningCircle } from "./icons";
import type { Snapshot } from "./model";
import { syncLabel } from "./syncStatus";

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
  const status = preview ? "Browser preview" : syncLabel(data);
  const active =
    !preview &&
    !!data.folder &&
    !data.error &&
    ["checking", "importing", "publishing"].includes(data.phase);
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
  const warning = conflicts > 0 || !!data.error;
  const cloud = !warning && (syncing || status === "Synced");
  const OtherIcon = warning
    ? WarningCircle
    : data.folder
      ? ArrowsClockwise
      : HardDrives;

  return (
    <button className="sync-status" data-syncing={syncing} onClick={onClick}>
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
