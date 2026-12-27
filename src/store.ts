import type { PhotoChange } from "./journalPhoto";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { storage, empty, native, type StateUpdate } from "./persistence";
import {
  checked,
  date,
  done,
  type Kind,
  type Row,
  type Snapshot,
  type Fields,
} from "./model";
import { eligible } from "./history";
export * from "./model";
export { native } from "./persistence";
type MergeDraft = { heads: string[]; changes: Fields };

function applyUpdate(previous: Snapshot, update: StateUpdate): Snapshot {
  const { reset, rows, ...summary } = update;
  if (reset) return { ...summary, rows };
  if (!rows.length) return { ...summary, rows: previous.rows };
  const records = new Map(previous.rows.map((row) => [row.id, row]));
  for (const row of rows) records.set(row.id, row);
  return {
    ...summary,
    rows: [...records.values()].sort(
      (a, b) => a.created - b.created || a.id.localeCompare(b.id),
    ),
  };
}
function draftStorageKey(snapshot: Snapshot) {
  if (!native) return "byteday:preview:draft";
  return snapshot.development ? "byteday:dev:draft" : "byteday:draft";
}
export function usePlanner() {
  const initialized = useRef(false);
  const [droppedPhotos, setDroppedPhotos] = useState<File[]>([]);
  const [merges, setMerges] = useState<Record<string, MergeDraft>>({});
  const latestMerges = useRef(merges);
  const [mergeError, setMergeError] = useState("");
  const [data, set] = useState<Snapshot>(empty),
    [loaded, load] = useState(false),
    [error, report] = useState(""),
    [editing, edit] = useState<Row | null>(null),
    [notice, tell] = useState("");
  const cursor = useRef<number | null>(null);
  const reading = useRef<Promise<void> | null>(null);
  const queued = useRef(false);
  const deadline = useRef(Date.now() + 2200);
  // Serialize reads so a delayed response cannot roll back a newer cursor.
  // A burst of notifications during one read needs just one follow-up.
  function refresh(): Promise<void> {
    if (reading.current) {
      queued.current = true;
      return reading.current;
    }
    reading.current = drain();
    return reading.current;
  }
  async function drain() {
    try {
      do {
        queued.current = false;
        await readUpdate();
      } while (queued.current);
    } finally {
      reading.current = null;
    }
  }
  async function readUpdate() {
    try {
      const next = await storage.read(cursor.current);
      cursor.current = next.cursor;
      set((previous) => applyUpdate(previous, next));
      const syncing = [
        "queued",
        "checking",
        "importing",
        "publishing",
      ].includes(next.phase);
      if (!initialized.current && syncing && Date.now() < deadline.current)
        return;
      load(true);
      // Wait until the native profile is known before touching a saved draft.
      if (!initialized.current) {
        initialized.current = true;
        const key = draftStorageKey(next);
        const draft = localStorage.getItem(key);
        if (draft) edit(JSON.parse(draft));
        const stored = localStorage.getItem(key + ":merges");
        if (stored) {
          latestMerges.current = JSON.parse(stored);
          setMerges(latestMerges.current);
        }
      }
    } catch (e) {
      report(String(e));
    }
  }
  useEffect(() => {
    if (!storage.subscribe) {
      void refresh();
      return;
    }
    let active = true;
    let unsubscribe: (() => void) | undefined;
    const refreshIfMounted = () => {
      if (active) void refresh();
    };
    // Subscribe before the first read so a completed initial import can't fall
    // between reading the database and installing the listener.
    void storage
      .subscribe(refreshIfMounted)
      .then((stop) => {
        if (active) unsubscribe = stop;
        else stop();
      })
      .catch(() => {
        /* Focus and the fallback timer still reconcile state. */
      })
      .finally(refreshIfMounted);
    const startup = window.setTimeout(() => {
      if (!initialized.current) refreshIfMounted();
    }, 2200);
    const fallback = window.setInterval(refreshIfMounted, 30_000);
    window.addEventListener("focus", refreshIfMounted);
    return () => {
      active = false;
      unsubscribe?.();
      window.clearTimeout(startup);
      window.clearInterval(fallback);
      window.removeEventListener("focus", refreshIfMounted);
    };
  }, []);
  useEffect(() => {
    if (notice) {
      const timer = setTimeout(() => tell(""), 3500);
      return () => clearTimeout(timer);
    }
  }, [notice]);
  async function action(mode: string, recovery?: string) {
    try {
      if (!(await storage.action(mode, recovery))) return false;
      if (["backup", "export", "restore", "seal", "recover"].includes(mode))
        tell(
          mode === "restore" || mode === "recover"
            ? "History restored"
            : "File saved",
        );
      if (mode === "sync") tell("Sync requested");
      await refresh();
      return true;
    } catch (e) {
      report(String(e));
      return false;
    }
  }
  async function save(
    r: Row,
    fields: Fields,
    deleted = false,
    resolve = false,
    photos?: PhotoChange,
  ) {
    const id = await storage.save(r, fields, deleted, resolve, photos);
    await refresh();
    return id;
  }
  // Keep manual edits separate from the ordinary editor's autosave draft.
  // Only changed fields travel forward when a fresh snapshot arrives.
  function updateMerge(id: string, value?: MergeDraft, expected?: MergeDraft) {
    // Another review may have been edited while a resolution was in flight.
    if (expected && latestMerges.current[id] !== expected) return;
    const next = { ...latestMerges.current };
    if (value) next[id] = value;
    else delete next[id];
    latestMerges.current = next;
    setMerges(next);
    try {
      const key = draftStorageKey(data) + ":merges";
      if (Object.keys(next).length)
        localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
      setMergeError("");
    } catch {
      setMergeError(
        "Merge draft storage is unavailable. Copy your changes before quitting.",
      );
    }
  }
  const rows = useMemo(() => data.rows.filter((r) => !r.deleted), [data.rows]);
  const byId = useMemo(
    () => new Map(data.rows.map((r) => [r.id, r])),
    [data.rows],
  );
  const find = (r: Row) => byId.get(r.id) ?? r;
  const of = (kind: Kind) => rows.filter((r) => r.kind === kind);
  const [today, setToday] = useState(() => date());
  useEffect(() => {
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    const updateDay = () => setToday(date());
    const timer = window.setTimeout(updateDay, midnight.getTime() - Date.now());
    window.addEventListener("focus", updateDay);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", updateDay);
    };
  }, [today]);
  function toggle(r: Row, day = today) {
    if (r.conflicts.length) return edit(r);
    if (r.kind === "routine" && !eligible(r, day, today)) return;
    const item = r.kind === "routine" ? find(checked(r, day)) : r;
    if (item.conflicts.length) {
      edit(item);
      return;
    }
    save(item, {
      ...item.fields,
      done: done(item) ? "no" : "yes",
      completed: done(item) ? "" : day,
    }).catch((e) => report(String(e)));
  }
  return {
    data,
    draftKey: draftStorageKey(data),
    rows,
    of,
    loaded,
    error,
    report,
    action,
    save,
    editing,
    droppedPhotos,
    edit: (row: Row | null, files: File[] = []) => {
      setDroppedPhotos(files);
      edit(row);
    },
    toggle,
    today,
    find,
    notice,
    issues: data.rows.filter((r) => r.conflicts.length),
    merges,
    updateMerge,
    mergeError,
  };
}
export const Context = createContext<ReturnType<typeof usePlanner>>(null!);
export const useApp = () => useContext(Context);
