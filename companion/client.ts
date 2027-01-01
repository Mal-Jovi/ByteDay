import type { Fields, Row, Snapshot } from "../src/model";
import type { JournalPhoto } from "../src/journalPhoto";

export type Session = { role: "view" | "full"; expires: number; csrf: string };
export type Entry = {
  id: string;
  fields: Fields;
  count: number;
  revision: string;
  conflict: boolean;
};
type Change =
  | (Pick<Row, "id" | "created" | "kind" | "fields"> & {
      revision: string;
      conflict: boolean;
    })
  | { removed: string; slotRevision?: string };
type Page = {
  platform?: string;
  day: string;
  role: Session["role"];
  sync: Pick<Snapshot, "phase" | "pending" | "compact">;
  cursor: string;
  next: number | null;
  reset: boolean;
  changes: Change[];
};
export type Planner = Omit<Page, "next" | "reset" | "changes"> & {
  refreshed?: number;
  rows: Row[];
  cleared: Map<string, string>;
};
type Read = <T>(endpoint: string) => Promise<T>;
export function client(signal: AbortSignal) {
  const read: Read = async (endpoint) => {
    const res = await fetch("/api/v1/" + endpoint, {
      signal,
      cache: "no-store",
      redirect: "error",
      headers: { "X-ByteDay": "1" },
    });
    if (!res.ok) throw res.status;
    return res.json();
  };
  return {
    planner: (previous?: Planner) => loadPlanner(read, previous),
    journal: (date: string, at: string) =>
      read<Entry | null>("journal?date=" + date + "&at=" + at),
    history: (at: string, before?: string) =>
      read<{ entries: Entry[]; next: string | null }>(
        "journal?at=" + at + (before ? "&before=" + before : ""),
      ),
    photo: async (date: string, at: string, id: string) => {
      const r = await fetch("/api/v1/photo", {
        signal,
        cache: "no-store",
        redirect: "error",
        headers: {
          "X-ByteDay": "1",
          "X-Journal-Date": date,
          "X-Photo-Id": id,
          "X-Planner-Cursor": at,
        },
      });
      if (!r.ok) throw r.status;
      return r.blob();
    },
    photos: (date: string, at: string) =>
      read<Omit<JournalPhoto, "data">[] | null>(
        "photos?date=" + date + "&at=" + at,
      ),
  };
}

// Do not publish any part of a paged result until every page agrees.
export async function loadPlanner(
  read: Read,
  previous?: Planner,
): Promise<Planner> {
  const since = previous ? "since=" + previous.cursor : "";
  let page = await read<Page>("planner" + (since ? "?" + since : ""));
  const { reset, cursor, role } = page;
  if (previous && !reset && !page.changes.length && page.next === null)
    return {
      ...previous,
      refreshed: Date.now(),
      cursor,
      role,
      sync: page.sync,
      day: page.day,
    };
  const records = new Map(
    (reset ? [] : (previous?.rows ?? [])).map((row) => [row.id, row]),
  );
  const cleared = new Map(reset ? [] : previous?.cleared);
  let offset = 0;
  for (;;) {
    if (page.cursor !== cursor || page.role !== role || page.reset !== reset)
      throw 409;
    for (const change of page.changes) {
      if ("removed" in change) {
        records.delete(change.removed);
        if (change.slotRevision)
          cleared.set(change.removed, change.slotRevision);
        else cleared.delete(change.removed);
      } else {
        const { conflict, revision, ...row } = change;
        cleared.delete(row.id);
        records.set(row.id, {
          ...row,
          heads: [revision],
          conflicts: conflict ? ["review"] : [],
          deleted: false,
          versions: [],
        });
      }
    }
    if (page.next === null) break;
    if (page.next <= offset) throw 409;
    offset = page.next;
    page = await read<Page>(
      "planner?at=" + cursor + "&offset=" + offset + (since ? "&" + since : ""),
    );
  }
  const rows = [...records.values()].sort(
    (a, b) => a.created - b.created || a.id.localeCompare(b.id),
  );
  return {
    refreshed: Date.now(),
    platform: page.platform,
    day: page.day,
    role,
    cursor,
    sync: page.sync,
    rows,
    cleared,
  };
}
