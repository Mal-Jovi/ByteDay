import { useState } from "react";
import { confirmAction } from "./confirm";
import { useApp, Row, Fields, titles } from "./store";
// These fields determine the stable record ID. They remain visible in the
// comparison but must never be reassigned through a manual merge.
function identity(row: Row, key: string) {
  if (row.kind === "journal") return key === "date";
  if (row.kind === "check") return key === "date" || key === "routine";
  if (row.kind === "area" || row.kind === "step")
    return key === "goal" || key === "slot";
  return false;
}

export function SavedMerge({ row }: { row: Row }) {
  const { merges, updateMerge, mergeError } = useApp();
  const saved = merges[row.id];
  if (!saved) return null;
  return (
    <article className="conflict">
      <h3>
        Saved merge draft · {row.fields.title || row.fields.date || row.id}
      </h3>
      <p>
        The conflict was resolved elsewhere. Copy any edits you still want to
        keep.
      </p>
      {Object.entries(saved.changes).map(([key, value]) => (
        <div key={key}>
          <small>{key}</small>
          <p>{value || "Cleared"}</p>
        </div>
      ))}
      {mergeError && <p role="alert">{mergeError}</p>}
      <button
        className="outline"
        onClick={async () => {
          if (await confirmAction("Discard this local merge draft?", "Discard"))
            updateMerge(row.id, undefined, saved);
        }}
      >
        Discard merge draft
      </button>
    </article>
  );
}

export function Conflict({
  row,
  draft,
  onResolved,
  onSaving,
}: {
  row: Row;
  draft?: Fields;
  onResolved?: () => void;
  onSaving?: (active: boolean) => void;
}) {
  const { save, merges, updateMerge, mergeError } = useApp();
  const saved = merges[row.id];
  const stale = !!saved && saved.heads.join() !== row.heads.join();
  const editable = (fields: Fields) =>
    Object.fromEntries(
      Object.entries(fields).filter(([key]) => !identity(row, key)),
    );
  const changes = editable(saved?.changes || {});
  const merged = { ...row.fields, ...changes };
  function update(patch: Fields) {
    updateMerge(row.id, {
      heads: saved?.heads ?? row.heads,
      changes: { ...changes, ...editable(patch) },
    });
  }
  const [showAll, setShowAll] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function choose(fields: Fields, deleted = false) {
    if (saving || stale) return;
    setSaving(true);
    onSaving?.(true);
    try {
      await save(row, fields, deleted, true);
      if (saved) updateMerge(row.id, undefined, saved);
      onResolved?.();
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
      onSaving?.(false);
    }
  }
  const keys = Array.from(
    new Set(row.versions.flatMap((v) => Object.keys(v.fields))),
  );
  const different = keys.filter((k) =>
    row.versions.some(
      (v) => (v.fields[k] ?? "") !== (row.versions[0].fields[k] ?? ""),
    ),
  );
  const same = keys.filter((k) => !different.includes(k));
  const visible =
    different.length && !showAll ? different : [...different, ...same];
  const mergeKeys = Array.from(
    new Set([...keys, ...Object.keys(merged), ...Object.keys(draft ?? {})]),
  ).filter((key) => !identity(row, key));
  function versionFields(fields: Fields) {
    return Object.fromEntries(
      keys.map((k) => [k, identity(row, k) ? row.fields[k] : fields[k] || ""]),
    );
  }
  return (
    <article className="conflict">
      <h3>
        {titles[row.kind]} · {row.fields.title || row.fields.date || row.id}
      </h3>
      <p>
        Different versions changed {row.conflicts.join(", ")}. Choose one or
        combine the fields below.
      </p>
      {row.deleted && (
        <p>
          All versions were deleted. Choose which content to keep deleted, or
          explicitly restore a version.
        </p>
      )}
      {stale && (
        <section>
          <p role="alert">
            New versions arrived. Your edits are still in the merge. Review the
            updated comparison before saving.
          </p>
          <button
            className="outline"
            disabled={saving}
            onClick={() => updateMerge(row.id, { heads: row.heads, changes })}
          >
            Reviewed new versions
          </button>
        </section>
      )}
      {mergeError && <p role="alert">{mergeError}</p>}
      {error && (
        <p className="accent" role="alert">
          {error}
        </p>
      )}
      {draft && (
        <section>
          <strong>Unsaved draft</strong>
          <p>
            Choosing a version replaces this draft. To include it, open Merge
            manually.
          </p>
          {Object.entries(draft).map(
            ([key, value]) =>
              value && (
                <div key={key}>
                  <small>{key}</small>
                  <p>{value}</p>
                </div>
              ),
          )}
        </section>
      )}
      {different.length > 0 && (
        <>
          <p className="helper-text">
            Copy individual values into the merge, then review and save. Keeping
            a whole version replaces the merge.
          </p>
          {same.length > 0 && (
            <button
              className="comparison-toggle"
              aria-expanded={showAll}
              onClick={() => setShowAll(!showAll)}
            >
              {showAll ? "Hide matching fields" : "Show matching fields"} (
              {same.length})
            </button>
          )}
        </>
      )}
      <div className="versions">
        {row.versions.map((v, i) => (
          <section key={v.id}>
            <strong>
              Version {i + 1} {v.deleted ? "· Deleted" : ""}
            </strong>
            <small>
              {v.device.slice(0, 8)} · {new Date(v.modified).toLocaleString()}
            </small>
            {visible.map((k) => (
              <div key={k} className="compare-field">
                <strong className={row.conflicts.includes(k) ? "accent" : ""}>
                  {k}
                </strong>
                <p>{v.fields[k] || "Empty"}</p>
                {different.includes(k) && !identity(row, k) && (
                  <button
                    className="pick-value"
                    aria-label={
                      "Use " +
                      k +
                      " from version " +
                      (i + 1) +
                      (changes[k] === (v.fields[k] || "") ? " · In merge" : "")
                    }
                    disabled={saving || stale}
                    onClick={() => update({ [k]: v.fields[k] || "" })}
                  >
                    Use {k}
                    {changes[k] === (v.fields[k] || "") ? " ✓" : ""}
                  </button>
                )}
              </div>
            ))}
            <button
              className="outline"
              disabled={saving || stale}
              onClick={() => choose(versionFields(v.fields), v.deleted)}
            >
              Keep version {i + 1}
            </button>
            {row.deleted && (
              <button
                className="outline"
                disabled={saving || stale}
                onClick={() => choose(versionFields(v.fields))}
              >
                Restore version {i + 1}
              </button>
            )}
          </section>
        ))}
      </div>
      <details open={!!saved}>
        <summary>Merge manually</summary>
        {draft && (
          <button
            className="outline"
            disabled={saving}
            onClick={() => update(draft)}
          >
            Use draft in merge
          </button>
        )}
        {mergeKeys.map((k) => (
          <label key={k}>
            {k}
            <textarea
              disabled={saving}
              value={merged[k] || ""}
              onChange={(e) => update({ [k]: e.target.value })}
            />
          </label>
        ))}
        <button
          className="primary"
          disabled={saving || stale}
          onClick={() => choose(merged)}
        >
          {row.deleted ? "Restore merged record" : "Save merged record"}
        </button>
      </details>
    </article>
  );
}
