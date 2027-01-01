import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { titles, type Row } from "../src/model";
import {
  command,
  SaveError,
  type Command,
  type Details,
  type Draft,
  type Writer,
  type Saved,
} from "./edits";
import type { Planner } from "./client";
import { Trash } from "../src/icons";

export type Editing = { draft: Draft; recovered: boolean };
type Props = {
  editing: Editing;
  api: Writer;
  planner: Planner;
  visibility: AbortSignal;
  offline: boolean;
  refresh: () => Promise<void>;
  finish: (removed?: Saved) => void;
};

// Serialize recovery updates and writes. Only the submitted snapshot becomes
// the saved base. Input typed during the request stays in latest.current.
export function PlanEditor({
  editing,
  api,
  planner,
  visibility,
  offline,
  refresh,
  finish,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [fields, set] = useState(editing.draft.change);
  const [status, message] = useState(
    editing.recovered ? "Recovered draft" : "",
  );
  const [error, fail] = useState<SaveError>();
  const [locked, lock] = useState(false);
  const latest = useRef(editing.draft);
  const saved = useRef<Details | undefined>(
    editing.recovered ? undefined : fields,
  );
  const pending = useRef<Draft | undefined>(undefined);
  const deleting = useRef<Command | undefined>(undefined);
  const blocked = useRef(editing.recovered);
  const chain = useRef(Promise.resolve(true));
  const timer = useRef(0);
  const closeTimer = useRef(0);
  const busy = useRef(false);
  const live = planner.rows.find((r) => r.id === fields.id);
  const state = useRef({ visibility, offline, refresh });
  state.current = { visibility, offline, refresh };
  const available = () =>
    !state.current.offline &&
    !state.current.visibility.aborted &&
    navigator.onLine;
  function clear() {
    clearTimeout(timer.current);
    clearTimeout(closeTimer.current);
  }
  function report(e: unknown) {
    blocked.current = true;
    clear();
    fail(e instanceof SaveError ? e : new SaveError("unavailable"));
    message("Unsaved");
  }
  function enqueue(save: boolean, explicit = false) {
    chain.current = chain.current.then(async () => {
      if (blocked.current && !explicit) return false;
      if (!available()) {
        report(new SaveError("unavailable"));
        return false;
      }
      if (explicit) {
        blocked.current = false;
        fail(undefined);
      }
      try {
        do {
          const retry = pending.current;
          const draft = retry ?? latest.current;
          if (!retry && saved.current === draft.change) return true;
          if (!retry) {
            await api.remember(draft);
            if (!save) {
              if (draft === latest.current) message("Draft held on desktop");
              return true;
            }
          }
          if (!draft.change.title.trim()) {
            pending.current = undefined;
            throw new SaveError("title");
          }
          if (!available()) throw new SaveError("unavailable");
          message("Saving…");
          pending.current = draft;
          const result = await api.save(
            draft,
            () => state.current.refresh(),
            !!retry,
          );
          pending.current = undefined;
          const grid = draft.change.grid && {
            ...draft.change.grid,
            reuse: false,
          };
          const base = { ...draft.change, grid, expected: result.revision };
          saved.current = base;
          const next =
            draft === latest.current
              ? base
              : { ...latest.current.change, grid, expected: result.revision };
          latest.current = command(next);
          set(next);
          fail(undefined);
          message(
            planner.sync.phase === "local"
              ? "Saved on desktop"
              : "Saved on desktop · See Settings for sync",
          );
        } while (save && latest.current.change !== saved.current);
        return true;
      } catch (e) {
        if (e instanceof SaveError && e.reason !== "unknown")
          pending.current = undefined;
        report(e);
        return false;
      }
    });
    return chain.current;
  }
  function change(patch: Partial<Details>) {
    if (deleting.current) return;
    const next = { ...latest.current.change, ...patch };
    latest.current = command(next);
    set(next);
    clear();
    message("Unsaved");
    if (
      // A missed draft can resume on fresh input. An uncertain write still needs a receipt.
      (error?.reason === "unavailable" && !pending.current && available()) ||
      error?.reason === "title" ||
      error?.reason === "goal" ||
      error?.reason === "invalid" ||
      error?.reason === "large"
    ) {
      blocked.current = false;
      fail(undefined);
    }
    if (blocked.current) return;
    timer.current = window.setTimeout(() => enqueue(false), 190);
    closeTimer.current = window.setTimeout(() => enqueue(true), 650);
  }
  function reapply(current: Row) {
    latest.current = command({
      ...latest.current.change,
      expected: current.heads[0],
      grid: fields.grid && { ...fields.grid, reuse: false },
    });
    set(latest.current.change);
    void enqueue(true, true);
  }
  async function remove() {
    const previous = deleting.current;
    const { kind, id, expected, editor, grid } = latest.current.change;
    if (!expected) return;
    const request =
      previous ??
      command({ type: "delete", kind, id, expected, editor, grid } as const);
    deleting.current = request;
    try {
      const result = await api.save(request, refresh, !!previous);
      finish(result);
    } catch (error) {
      if (error instanceof SaveError && error.reason !== "unknown")
        deleting.current = undefined;
      throw error;
    }
  }
  async function end(action: "close" | "discard" | "delete") {
    if (busy.current) return;
    if (
      action === "discard" &&
      !confirm("Discard unsaved edits? Previously saved changes will remain.")
    )
      return;
    if (
      action === "delete" &&
      !deleting.current &&
      !confirm(
        fields.kind === "goal"
          ? "Delete this goal and hide its grid? Linked tasks, routines and other goals will remain."
          : fields.kind === "area"
            ? "Clear this area’s name and notes? Its actions will remain."
            : "Delete this " + titles[fields.kind] + "?",
      )
    )
      return;
    busy.current = true;
    lock(true);
    clear();
    try {
      if (action === "close") {
        if (!deleting.current && (await enqueue(true))) finish();
        return;
      }
      await chain.current;
      if (!available()) throw new SaveError("unavailable");
      if (action === "discard") {
        await api.drafts(fields.editor);
        finish();
        return;
      }
      if ((!deleting.current && blocked.current) || pending.current) return;
      await remove();
    } catch (e) {
      report(e);
    } finally {
      busy.current = false;
      lock(false);
    }
  }
  const close = useRef(() => end("close"));
  close.current = () => end("close");
  useLayoutEffect(() => {
    const el = dialog.current!;
    const hide = () => el.close();
    if (!offline && !visibility.aborted) el.showModal();
    visibility.addEventListener("abort", hide);
    return () => {
      visibility.removeEventListener("abort", hide);
      hide();
    };
  }, [visibility, offline]);
  useEffect(() => {
    function back(event: PopStateEvent) {
      event.stopImmediatePropagation();
      history.pushState("editing", "");
      void close.current();
    }
    history.pushState("editing", "");
    addEventListener("popstate", back, true);
    return () => {
      clear();
      removeEventListener("popstate", back, true);
      if (history.state === "editing") history.back();
    };
  }, []);
  const stale = error?.reason === "stale";
  const disputed = error?.reason === "conflict";
  return (
    <dialog
      className="plan-editor"
      ref={dialog}
      aria-labelledby="edit-title"
      onCancel={(e) => {
        e.preventDefault();
        void end("close");
      }}
    >
      <header>
        <h2 id="edit-title">
          {fields.expected && !fields.grid?.reuse ? "Edit" : "New"}{" "}
          {titles[fields.kind]}
        </h2>
        <button
          className="primary"
          disabled={locked || !!error || (editing.recovered && blocked.current)}
          onClick={() => end("close")}
        >
          Done
        </button>
      </header>
      <div role="status">{status}</div>
      <fieldset disabled={locked || offline}>
        <label>
          Title
          <input
            autoFocus
            value={fields.title}
            onChange={(e) => change({ title: e.target.value })}
          />
        </label>
        {fields.kind !== "routine" && fields.kind !== "area" && (
          <>
            <label>
              Target date
              <input
                type="date"
                value={fields.date}
                onChange={(e) => change({ date: e.target.value })}
              />
            </label>
            <div className="dates">
              <button onClick={() => change({ date: planner.day })}>
                Today
              </button>
              <button onClick={() => change({ date: "" })}>Clear date</button>
            </div>
          </>
        )}
        {!fields.grid && fields.kind !== "goal" && (
          <label>
            Linked goal
            <select
              value={fields.goal ?? ""}
              onChange={(e) => change({ goal: e.target.value || null })}
            >
              <option value="">No goal</option>
              {fields.goal &&
                !planner.rows.some(
                  (r) => r.kind === "goal" && r.id === fields.goal,
                ) && (
                  <option disabled value={fields.goal}>
                    Unavailable goal
                  </option>
                )}
              {planner.rows
                .filter((r) => r.kind === "goal")
                .map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.fields.title}
                  </option>
                ))}
            </select>
          </label>
        )}
        <label>
          Notes
          <textarea
            rows={4}
            value={fields.notes}
            onChange={(e) => change({ notes: e.target.value })}
          />
        </label>
        {error && <p role="alert">{error.message}</p>}
        {stale &&
          live &&
          !live.conflicts.length &&
          live.kind === fields.kind && (
            <section>
              <h3>Current desktop version</h3>
              <p>
                {[
                  live.fields.title,
                  live.fields.date,
                  planner.rows.find((g) => g.id === live.fields.goal)?.fields
                    .title,
                  live.fields.notes,
                ]
                  .filter(Boolean)
                  .join("\n")}
              </p>
              <button onClick={() => reapply(live)}>
                Apply my edits to this version
              </button>
            </section>
          )}
        {deleting.current && (
          <button onClick={() => end("delete")}>
            Check and retry deletion
          </button>
        )}
        {!deleting.current &&
          (error || (editing.recovered && blocked.current)) &&
          !stale &&
          !disputed &&
          error?.reason !== "parent" && (
            <button onClick={() => enqueue(true, true)}>
              {error ? "Retry save" : "Save recovered draft"}
            </button>
          )}
        <small>
          Draft recovery ends when this session ends. Only drafts received by
          the desktop can be recovered.
        </small>
        <div className="dates">
          <button onClick={() => end("discard")}>Discard edits</button>
          {fields.expected &&
            !fields.grid?.reuse &&
            !error &&
            !blocked.current && (
              <button onClick={() => end("delete")}>
                <Trash />
                Delete
              </button>
            )}
        </div>
      </fieldset>
    </dialog>
  );
}
