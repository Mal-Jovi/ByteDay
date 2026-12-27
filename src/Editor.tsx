import { useState } from "react";
import { JournalPhotos } from "./JournalPhotos";
import { Dropdown } from "./Dropdown";
import { useModal } from "./useModal";
import { Conflict, SavedMerge } from "./Conflict";
import { Trash, X } from "./icons";
import { Row, titles, useApp, format } from "./store";
import { useEditor } from "./useEditor";
export function Editor({ row }: { row: Row }) {
  const [photoBusy, setPhotoBusy] = useState(false);
  const { of, today, droppedPhotos } = useApp();
  const dialog = useModal();
  const {
    fields,
    change,
    savePhotos,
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
    dirty,
    canDelete,
  } = useEditor(row);
  const k = row.kind,
    journal = k === "journal";
  function notes(key: string, text: string) {
    return (
      <label>
        {text}
        <textarea
          data-first-field={key === "wins" ? true : undefined}
          rows={3}
          value={fields[key] || ""}
          onChange={(e) => change({ [key]: e.target.value })}
        />
      </label>
    );
  }
  return (
    <dialog
      ref={dialog}
      className={
        conflict ? "review" : journal ? "reflection-editor" : undefined
      }
      aria-labelledby="editor-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!photoBusy) close();
      }}
    >
      <div className="line">
        <div className="eyebrow" id="editor-title">
          {conflict
            ? "Review conflict"
            : journal
              ? "Daily reflection · " + format(fields.date, true)
              : (row.heads.length && !row.deleted ? "Edit " : "New ") +
                titles[k]}
        </div>
        <button
          aria-label="Close"
          disabled={deleting || resolving || photoBusy}
          onClick={close}
        >
          <X />
        </button>
      </div>
      {conflict ? (
        writing || deleting ? (
          <p>Finishing save…</p>
        ) : resolvedElsewhere ? (
          <section>
            <p>
              This conflict has been resolved. Reopen the record to see the
              current version.
            </p>
            {dirty && <p>{Object.values(fields).join("\n")}</p>}
            <SavedMerge row={live} />
          </section>
        ) : (
          <Conflict
            key={live.id}
            row={live}
            draft={dirty ? fields : undefined}
            onSaving={setResolving}
            onResolved={finish}
          />
        )
      ) : (
        <>
          <div className="editor-scroll">
            <fieldset className="editor-form" disabled={deleting}>
              {journal ? (
                <div className="reflection-prompts">
                  <h2>Daily reflection</h2>
                  {notes("wins", "What went well?")}
                  {notes("notes", "Where did you struggle?")}
                  {notes("next", "What will you do differently tomorrow?")}
                  <div className="rating-row">
                    <label htmlFor="reflection-rating">Self-assessment</label>
                    <input
                      id="reflection-rating"
                      type="range"
                      min={1}
                      max={5}
                      step={1}
                      value={fields.rating || 1}
                      aria-valuetext={
                        fields.rating ? fields.rating + " of 5" : "Not rated"
                      }
                      onChange={(e) =>
                        change({ rating: e.currentTarget.value })
                      }
                      onClick={(e) => {
                        // Clicking the initial stop must also work on an unrated day.
                        if (!fields.rating)
                          change({ rating: e.currentTarget.value });
                      }}
                      onKeyDown={(e) => {
                        if (
                          !fields.rating &&
                          ["Home", "ArrowLeft", "ArrowDown"].includes(e.key)
                        ) {
                          e.preventDefault();
                          change({ rating: "1" });
                        }
                      }}
                    />
                    <small aria-hidden="true">
                      {fields.rating ? fields.rating + " of 5" : "Not rated"}
                    </small>
                    <div className="rating-scale" aria-hidden="true">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <span
                          key={n}
                          data-selected={fields.rating === String(n)}
                        >
                          {n}
                        </span>
                      ))}
                    </div>
                  </div>
                  <JournalPhotos
                    key={row.id}
                    journal={row.id}
                    incoming={droppedPhotos}
                    save={savePhotos}
                    onBusy={setPhotoBusy}
                  />
                </div>
              ) : (
                <>
                  <label>
                    Title
                    <input
                      data-first-field
                      value={fields.title || ""}
                      onChange={(e) => change({ title: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                          // The dialog can close and restore focus before the
                          // browser activates the newly focused opener.
                          e.preventDefault();
                          close();
                        }
                      }}
                    />
                  </label>
                  {["goal", "task", "milestone", "step"].includes(k) && (
                    <label>
                      Target date
                      <input
                        type="date"
                        value={fields.date || ""}
                        onChange={(e) => change({ date: e.target.value })}
                      />
                    </label>
                  )}
                  {["routine", "milestone", "task"].includes(k) && (
                    <label>
                      Goal
                      <Dropdown
                        label="Goal"
                        value={fields.goal || ""}
                        onChange={(goal) => change({ goal })}
                        options={[
                          { value: "", label: "No goal" },
                          ...of("goal").map((g) => ({
                            value: g.id,
                            label: g.fields.title,
                          })),
                        ]}
                      />
                    </label>
                  )}
                  {notes(
                    "notes",
                    k === "goal" ? "Why does this matter?" : "Notes",
                  )}
                  {!["routine", "area"].includes(k) && (
                    <label className="inline">
                      <input
                        type="checkbox"
                        checked={fields.done === "yes"}
                        onChange={(e) =>
                          change({
                            done: e.target.checked ? "yes" : "no",
                            completed: e.target.checked ? today : "",
                          })
                        }
                      />
                      Completed
                    </label>
                  )}
                </>
              )}
            </fieldset>
          </div>
          <fieldset
            className="editor-form editor-footer"
            disabled={deleting || photoBusy}
          >
            {failure && (
              <p className="accent" role="alert">
                {failure}
              </p>
            )}
            <div className="actions">
              {canDelete && (
                <button className="accent" onClick={remove}>
                  <Trash />
                  Delete
                </button>
              )}
              {failure && !writing && (
                <button onClick={discard}>Discard changes</button>
              )}
              <small role="status" style={{ marginLeft: "auto" }}>
                {status}
              </small>
              <button className="primary" onClick={close}>
                Done
              </button>
            </div>
          </fieldset>
        </>
      )}
    </dialog>
  );
}
