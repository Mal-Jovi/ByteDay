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

export const labels: Record<SyncPhase, string> = {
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

export function syncPhase(data: Snapshot): SyncPhase {
  if (!data.folder) return "local";
  if (data.phase === "offline") return "offline";
  if (data.error) return "failed";
  if (data.phase !== "synced") return data.phase;
  if (data.pending) return "pending";
  return data.last ? "synced" : "queued";
}

export function syncLabel(data: Snapshot): string {
  return labels[syncPhase(data)];
}
