import type { Snapshot } from "./model";

export type SyncPhase =
  | "local"
  | "queued"
  | "checking"
  | "importing"
  | "publishing"
  | "offline"
  | "failed"
  | "pending"
  | "synced";

const labels: Record<SyncPhase, string> = {
  local: "Local only",
  queued: "Sync queued",
  checking: "Checking folder…",
  importing: "Importing…",
  publishing: "Publishing…",
  offline: "Folder offline",
  failed: "Sync failed",
  pending: "Changes pending",
  synced: "Synced",
};

export function syncLabel(data: Snapshot): string {
  if (!data.folder) return labels.local;
  if (data.phase === "offline") return labels.offline;
  if (data.error) return labels.failed;
  if (data.phase !== "synced") return labels[data.phase];
  if (data.pending) return labels.pending;
  return data.last ? labels.synced : labels.queued;
}
