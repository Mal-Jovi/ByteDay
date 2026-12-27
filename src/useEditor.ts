import type { PhotoChange } from "./journalPhoto";
import { confirmAction } from "./confirm";
import { useEffect, useRef, useState } from "react";
import { Row, Fields, titles, useApp } from "./store";
function journalDate(r: Row) {
  return r.kind === "journal" ? r.fields.date : "";
}
export function useEditor(row: Row) {
  const { edit, save, find, draftKey } = useApp();
  const live = find(row);
  const [hasReviewed, setHasReviewed] = useState(row.conflicts.length > 0);
  const resolvedElsewhere = hasReviewed && live.conflicts.length === 0;
  const conflict = live.conflicts.length > 0 || resolvedElsewhere;
  const reviewing = useRef(conflict);
  const closing = useRef(false);
  const [writing, setWriting] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [fields, set] = useState(
    row.draft ??
      (row.deleted
        ? {
            ...row.fields,
            title: "",
            notes: "",
            wins: "",
            next: "",
            rating: "",
            date: journalDate(row),
            done: "no",
            completed: "",
          }
        : row.fields),
  );
  const [status, message] = useState("");
  const [failure, fail] = useState("");

  const current = useRef(row),
    latest = useRef(fields),
    saved = useRef(row.draft ? row.fields : fields);
  const timer = useRef<number>(0),
    chain = useRef(Promise.resolve(true));
  const k = row.kind,
    journal = k === "journal";
  useEffect(() => {
    if (row.draft) message("Recovered draft");
    return () => clearTimeout(timer.current);
  }, []);
  useEffect(() => {
    reviewing.current = conflict;
    if (conflict) {
      setHasReviewed(true);
      clearTimeout(timer.current);
    }
  }, [conflict]);
  function flush(photos?: PhotoChange) {
    clearTimeout(timer.current);
    chain.current = chain.current.then(async () => {
      const next = latest.current;
      if (next === saved.current && !photos) return true;
      if (reviewing.current) return false;
      if (!journal && !next.title?.trim()) {
        fail("Enter a title to save");
        message("Unsaved");
        return false;
      }
      try {
        setWriting(true);
        const id = await save(current.current, next, false, false, photos);
        current.current = { ...current.current, heads: [id], deleted: false };
        saved.current = next;
        if (next === latest.current) localStorage.removeItem(draftKey);
        else remember();
        fail("");
        if (next === latest.current) message("Saved");
        return true;
      } catch (e) {
        fail(String(e));
        message("Unsaved");
        return false;
      } finally {
        setWriting(false);
      }
    });
    return chain.current;
  }
  function remember() {
    try {
      localStorage.setItem(
        draftKey,
        JSON.stringify({ ...current.current, draft: latest.current }),
      );
    } catch {
      fail("Draft recovery unavailable. Wait for the save to finish.");
    }
  }
  function change(patch: Fields) {
    latest.current = { ...latest.current, ...patch };
    set(latest.current);
    remember();
    message("Saving…");
    clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 550);
  }
  function finish() {
    clearTimeout(timer.current);
    localStorage.removeItem(draftKey);
    edit(null);
  }
  async function discard() {
    if (
      await confirmAction(
        "Discard unsaved edits? Previously saved changes will remain.",
        "Discard",
      )
    )
      finish();
  }
  async function close() {
    if (closing.current || deleting || resolving) return;
    closing.current = true;
    try {
      if (reviewing.current) {
        if (writing) return;
        if (latest.current !== saved.current) await discard();
        else finish();
        return;
      }
      // A save includes a snapshot refresh. Input can change during either await.
      // Drain the queue until the exact last draft is committed.
      do {
        if (!(await flush())) return;
      } while (latest.current !== saved.current);
      finish();
    } finally {
      closing.current = false;
    }
  }
  async function remove() {
    if (closing.current || deleting) return;
    if (
      !(await confirmAction(
        "Delete this " +
          titles[k] +
          "?" +
          (k === "goal"
            ? " Its chart will be hidden. Linked tasks and routines will remain."
            : ""),
        "Delete",
      ))
    )
      return;
    setDeleting(true);
    clearTimeout(timer.current);
    try {
      await chain.current;
      if (!reviewing.current) {
        await save(current.current, {}, true);
        finish();
      }
    } catch (e) {
      fail(String(e));
    } finally {
      setDeleting(false);
    }
  }
  return {
    fields,
    savePhotos: flush,
    change,
    writing,
    deleting,
    resolving,
    setResolving,
    status,
    failure,
    close,
    discard,
    remove,
    conflict,
    resolvedElsewhere,
    live,
    finish,
    dirty: latest.current !== saved.current,
    canDelete: current.current.heads.length > 0 && !current.current.deleted,
  };
}
