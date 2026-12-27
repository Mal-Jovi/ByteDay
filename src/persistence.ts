import type { JournalPhoto, PhotoChange } from "./journalPhoto";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Row, Fields, Snapshot } from "./model";
export const empty: Snapshot = {
  development: false,
  encrypted: false,
  rows: [],
  ready: false,
  folder: "",
  pending: 0,
  cursor: 0,
  phase: "local",
  error: "",
  last: "",
};
export const native = isTauri();
export type StateUpdate = Snapshot & { reset: boolean };
interface StorageAdapter {
  read(since: number | null): Promise<StateUpdate>;
  subscribe?: (refresh: () => void) => Promise<() => void>;
  action(mode: string, recovery?: string): Promise<boolean>;
  save(
    row: Row,
    fields: Fields,
    deleted: boolean,
    resolve: boolean,
    photos?: PhotoChange,
  ): Promise<string>;
  recoveryKey(): Promise<string>;
}

const desktop: StorageAdapter = {
  read: (since) => invoke("state", { since }),
  subscribe: (refresh) => listen("planner-changed", refresh),
  action: (mode, recovery) => invoke("action", { mode, recovery }),
  save: ({ id, kind, heads }, fields, deleted, resolve, photos) =>
    invoke("save", {
      input: { id, kind, heads, fields, deleted, resolve },
      photos,
    }),
  recoveryKey: () => invoke("recovery_key"),
};

// Never read browser preview data during a desktop launch. Read through on
// every operation so a rejected storage write cannot change the next snapshot.
function readPreview(): Snapshot & {
  previewPhotos?: Record<string, JournalPhoto[]>;
} {
  const raw = localStorage.getItem("byteday:preview");
  if (raw === null) return empty;
  const data = JSON.parse(raw);
  if (!Array.isArray(data?.rows)) throw Error("Invalid browser preview data.");
  return { ...empty, ...data };
}
function desktopOnly(): never {
  throw Error("Open the desktop app for native folders and backups.");
}
export const preview: StorageAdapter = {
  async read() {
    return { ...readPreview(), reset: true };
  },
  async action(mode) {
    if (mode !== "local") desktopOnly();
    localStorage.setItem(
      "byteday:preview",
      JSON.stringify({ ...readPreview(), ready: true }),
    );
    return true;
  },
  async recoveryKey() {
    return desktopOnly();
  },
  async save(row, fields, deleted, resolve, photos) {
    const data = readPreview();
    if (photos) {
      const current = data.previewPhotos?.[row.id] ?? [];
      if (
        JSON.stringify(current.map((p) => p.id)) !==
        JSON.stringify(photos.expected)
      )
        throw Error("Photos changed. Reopen this reflection.");
      data.previewPhotos = { ...data.previewPhotos, [row.id]: photos.photos };
    }
    const id = crypto.randomUUID();
    const rows = data.rows.filter((x) => x.id !== row.id);
    rows.push({
      ...row,
      draft: undefined,
      fields: { ...row.fields, ...fields },
      heads: [id],
      deleted,
      ...(resolve ? { conflicts: [], versions: [] } : {}),
    });
    rows.sort((a, b) => a.created - b.created);
    localStorage.setItem("byteday:preview", JSON.stringify({ ...data, rows }));
    return id;
  },
};
export const storage = native ? desktop : preview;

export async function readJournalPhotos(
  journal: string,
): Promise<JournalPhoto[]> {
  return native
    ? invoke("journal_photos", { journal })
    : (readPreview().previewPhotos?.[journal] ?? []);
}

export async function readJournalPhotoCounts(): Promise<
  Record<string, number>
> {
  if (native) return invoke("journal_photo_counts");
  return Object.fromEntries(
    Object.entries(readPreview().previewPhotos ?? {}).map(([id, photos]) => [
      id,
      photos.length,
    ]),
  );
}
