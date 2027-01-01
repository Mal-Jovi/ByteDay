import { useEffect, useRef, useState } from "react";
import { prompts } from "../src/agenda";
import { format } from "../src/model";
import { photoLimit, type JournalPhoto } from "../src/journalPhoto";
import { useModal } from "../src/useModal";
import { PhotoViewer } from "../src/PhotoViewer";
import {
  command,
  SaveError,
  type Writer,
  type Command,
  type JournalChange,
} from "./edits";
import type { Contents } from "./Reflection";
import { prepare } from "./camera";

type Props = {
  initial: Contents;
  latest: Contents | null;
  api: Writer;
  visibility: AbortSignal;
  refresh: () => Promise<void>;
  close: (removed?: JournalChange) => void;
};
export function JournalEditor({
  initial,
  latest,
  api,
  visibility,
  refresh,
  close,
}: Props) {
  const dialog = useModal();
  const date = initial.date;
  const fields = initial.entry?.fields;
  const [value, set] = useState({
    wins: fields?.wins ?? "",
    notes: fields?.notes ?? "",
    next: fields?.next ?? "",
    rating: fields?.rating ?? "",
    photos: initial.photos,
  });
  const [view, show] = useState<number>();
  const [status, tell] = useState("");
  const [busy, lock] = useState(false);
  const [error, fail] = useState<SaveError>();
  const [dirty, mark] = useState(false);
  const [localError, warn] = useState("");
  const active = useRef(false);
  const pending = useRef<Command<JournalChange> | undefined>(undefined);
  const controller = useRef<AbortController | null>(null);
  const base = useRef({
    revision: initial.entry?.revision ?? null,
    ids: initial.photos.map((p) => p.id),
  });
  const update = (patch: Partial<typeof value>) => {
    set({ ...value, ...patch });
    mark(true);
    tell("Unsaved");
  };
  async function save(end = false, remove = false) {
    if (active.current || visibility.aborted) return;
    if (!dirty && !remove && !pending.current) {
      if (end) close();
      return;
    }
    if (
      remove &&
      !confirm(
        "Delete this reflection? You can restore it with its attached photos.",
      )
    )
      return;
    const { revision, ids } = base.current;
    const { photos, ...text } = value;
    const same =
      photos.length === ids.length && photos.every((p, i) => p.id === ids[i]);
    const request =
      pending.current ??
      command<JournalChange>({
        type: "journal",
        entry: {
          ...text,
          date,
          expected: revision,
          expectedPhotos: ids,
          photos:
            same || remove
              ? null
              : photos.map((p) => (ids.includes(p.id) ? p.id : p)),
          delete: remove,
          restore: false,
        },
      });
    active.current = true;
    lock(true);
    tell("Saving…");
    try {
      const retry = !!pending.current;
      pending.current = request;
      const result = await api.save(request, refresh, retry);
      pending.current = undefined;
      if (request.change.entry.delete) {
        close({
          type: "journal",
          entry: {
            ...request.change.entry,
            expected: result.revision,
            delete: false,
            restore: true,
          },
        });
        return;
      }
      base.current = {
        revision: result.revision,
        ids: photos.map((p) => p.id),
      };
      mark(false);
      fail(undefined);
      tell("Saved on desktop");
      if (end) close();
    } catch (e) {
      const problem = e instanceof SaveError ? e : new SaveError("unknown");
      if (problem.reason !== "unknown") pending.current = undefined;
      fail(problem);
      tell("Unsaved");
    } finally {
      active.current = false;
      lock(false);
    }
  }
  const finish = useRef(() => {});
  finish.current = () => {
    if (!error) void save(true);
  };
  useEffect(() => {
    if (!dirty || busy || error) return;
    const timer = setTimeout(() => void save(), 900);
    return () => clearTimeout(timer);
  }, [dirty, busy, value, error, visibility]);
  useEffect(() => {
    const el = dialog.current!;
    if (!el.open && !visibility.aborted) el.showModal();
    const hide = () => {
      show(undefined);
      el.close();
    };
    visibility.addEventListener("abort", hide);
    return () => visibility.removeEventListener("abort", hide);
  }, [visibility]);
  useEffect(() => {
    function back(e: PopStateEvent) {
      e.stopImmediatePropagation();
      history.pushState("editing", "");
      finish.current();
    }
    history.pushState("editing", "");
    addEventListener("popstate", back, true);
    return () => {
      controller.current?.abort();
      removeEventListener("popstate", back, true);
      if (history.state === "editing") history.back();
    };
  }, []);
  async function choose(files: File[], index?: number) {
    if (!files.length || active.current) return;
    if (
      index === undefined &&
      files.length > photoLimit - value.photos.length
    ) {
      warn("A reflection can hold three photos. Choose fewer files.");
      return;
    }
    const task = new AbortController();
    controller.current = task;
    active.current = true;
    lock(true);
    warn("");
    try {
      const photos = [...value.photos];
      for (const [i, file] of files.entries()) {
        tell("Preparing photo " + (i + 1) + " of " + files.length);
        const photo = await prepare(file, task.signal);
        if (task.signal.aborted) return;
        photos[index ?? photos.length] = photo;
      }
      update({ photos });
    } catch (e) {
      if (!task.signal.aborted)
        warn(e instanceof Error ? e.message : "Choose another image.");
    } finally {
      controller.current = null;
      active.current = false;
      lock(false);
      tell("");
    }
  }
  function picker(label: string, index?: number, camera = false) {
    return (
      <label className="file-choice">
        {label}
        <input
          type="file"
          accept="image/jpeg,image/webp,image/png,image/heic,image/heif,.heic,.heif"
          capture={camera ? "environment" : undefined}
          multiple={!camera && index === undefined}
          onChange={(e) => {
            void choose(Array.from(e.target.files ?? []), index);
            e.target.value = "";
          }}
        />
      </label>
    );
  }
  const stale = error?.reason === "stale";
  return (
    <dialog
      className="plan-editor reflection-editor"
      ref={dialog}
      aria-label="Reflection"
      onCancel={(e) => {
        e.preventDefault();
        finish.current();
      }}
    >
      <header>
        <h2>{format(date, true)}</h2>
        <button
          className="primary"
          disabled={busy || !!error}
          onClick={() => save(true)}
        >
          Done
        </button>
      </header>
      <small role="status">{status}</small>
      {busy && controller.current && (
        <button onClick={() => controller.current?.abort()}>
          Cancel import
        </button>
      )}
      <fieldset disabled={busy || !!pending.current}>
        {prompts.map(([key, label]) => (
          <label key={key}>
            {label}
            <textarea
              rows={3}
              value={value[key]}
              onChange={(e) => update({ [key]: e.target.value })}
            />
          </label>
        ))}
        <label>
          Self-assessment
          <select
            value={value.rating}
            onChange={(e) => update({ rating: e.target.value })}
          >
            {["", "1", "2", "3", "4", "5"].map((n) => (
              <option key={n} value={n}>
                {n || "Not rated"}
              </option>
            ))}
          </select>
        </label>
        <small>
          Stored on your ByteDay computer · {value.photos.length} of 3 photos
        </small>
        <div className="strip">
          {value.photos.map((photo, i) => (
            <div key={photo.id}>
              <button onClick={() => show(i)}>
                <img
                  src={"data:" + photo.mime + ";base64," + photo.data}
                  alt={"Reflection photo " + (i + 1)}
                />
              </button>
              {picker("Replace " + (i + 1), i)}
              <button
                onClick={() => {
                  if (confirm("Permanently remove this photo?"))
                    update({ photos: value.photos.filter((p) => p !== photo) });
                }}
              >
                Remove {i + 1}
              </button>
            </div>
          ))}
        </div>
        {value.photos.length < 3 && (
          <div className="dates">
            {picker("Take photo", undefined, true)}
            {picker("Choose photos")}
          </div>
        )}
        {localError && <small role="alert">{localError}</small>}
        {base.current.revision && !error && (
          <button onClick={() => save(false, true)}>Delete reflection</button>
        )}
      </fieldset>
      {error && <p role="alert">{error.message}</p>}
      {stale &&
        latest?.entry &&
        !latest.entry.conflict &&
        latest.date === date && (
          <section>
            <h3>Current desktop reflection</h3>
            <p>
              {prompts.map(([key]) => latest.entry?.fields[key]).join("\n")} ·{" "}
              {latest.entry.fields.rating || "Not rated"}
            </p>
            <div className="strip">
              {latest.photos.map((p, i) => (
                <img
                  key={p.id}
                  alt={"Current photo " + (i + 1)}
                  src={"data:" + p.mime + ";base64," + p.data}
                />
              ))}
            </div>
            <button
              onClick={() => {
                base.current = {
                  revision: latest.entry!.revision,
                  ids: latest.photos.map((p) => p.id),
                };
                update({ photos: latest.photos });
                fail(undefined);
              }}
            >
              Apply my text and rating with the current photos
            </button>
          </section>
        )}
      {error && !stale && error.reason !== "conflict" && (
        <button disabled={busy} onClick={() => save()}>
          Check and retry
        </button>
      )}
      <button
        disabled={busy}
        onClick={() => {
          if (
            !dirty ||
            confirm("Discard unsaved edits? Saved changes will remain.")
          )
            close();
        }}
      >
        Discard edits
      </button>
      {view !== undefined && value.photos[view] && (
        <PhotoViewer
          photos={value.photos}
          initialIndex={view}
          close={() => show(undefined)}
        />
      )}
    </dialog>
  );
}
