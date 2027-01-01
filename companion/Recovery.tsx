import { useEffect, useRef, useState } from "react";
import { operations, type Operation, type Ticket } from "../src/hostRequests";
import { titles, type Fields, type Kind } from "../src/model";
import type { Planner } from "./client";
import {
  command,
  SaveError,
  type Writer,
  type Command,
  type Draft,
} from "./edits";

type Issue = {
  id: string;
  kind: Kind;
  title: string | null;
  revision: string;
  conflict: boolean;
  deleted: boolean;
  draft: boolean;
};
type Snapshot = { fields: Fields; deleted: boolean };
type Detail = Snapshot & {
  revision: string;
  conflicts: string[];
  versions: Snapshot[];
  draft?: { expected: string; fields: Fields } | null;
};
type Props = {
  api: Writer;
  planner: Planner;
  disabled: boolean;
  refresh: () => Promise<void>;
  issue?: string;
  drafts: Draft[];
};
function fixed(kind: Kind, key: string) {
  return (
    (kind === "journal" && key === "date") ||
    (kind === "check" && ["routine", "date"].includes(key)) ||
    (["area", "step"].includes(kind) && ["slot", "goal"].includes(key))
  );
}
const label = (r: Issue) => titles[r.kind] + " · " + (r.title || r.kind);
function DesktopActions({ api, disabled }: Pick<Props, "api" | "disabled">) {
  const [ticket, set] = useState<Ticket | null>();
  const [notice, tell] = useState("");
  const [busy, lock] = useState(false);
  const seq = useRef(0);
  const active = ticket?.state === "pending" || ticket?.state === "opened";
  async function query(action: string, operation?: Operation) {
    const request = ++seq.current;
    if (action !== "status") lock(true);
    try {
      const current = await api.recovery<Ticket | null>({ action, operation });
      if (request === seq.current) {
        set(current);
        tell(!current && active ? "Request expired or cancelled." : "");
      }
    } catch {
      if (request === seq.current)
        tell(
          "Couldn’t confirm the desktop request. Check Settings on the computer.",
        );
    } finally {
      if (request === seq.current) lock(false);
    }
  }
  useEffect(() => {
    if (disabled || busy) return;
    if (ticket === undefined) void query("status");
    if (!active) return;
    const timer = setInterval(() => void query("status"), 5000);
    return () => clearInterval(timer);
  }, [disabled, busy, active, ticket === undefined]);
  return (
    <section>
      <h2>On the host computer</h2>
      <p>
        Open Settings → Web Companion on the computer running ByteDay to approve
        a request. Pick files and enter recovery keys there. Switching
        workspaces or restoring history ends sharing. Start the host and pair
        again afterwards.
      </p>
      <p>
        SQLite includes history and local journal photos. Encrypted backup and
        readable JSON include history without photos. Readable files include
        deleted entries and private journals.
      </p>
      {ticket && (
        <p role="status">
          {operations[ticket.operation]} · {ticket.state}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {ticket?.state === "pending" && (
        <button
          disabled={busy || disabled}
          onClick={() => void query("cancel")}
        >
          Cancel request
        </button>
      )}
      <details>
        <summary>Request a desktop action</summary>
        {(Object.keys(operations) as Operation[]).map((op) => (
          <button
            className="line"
            key={op}
            disabled={busy || disabled || active}
            onClick={() => void query("request", op)}
          >
            {operations[op]}
          </button>
        ))}
      </details>
    </section>
  );
}

export function Recovery({
  api,
  planner,
  disabled,
  refresh,
  issue,
  drafts,
}: Props) {
  const [items, list] = useState<Issue[]>([]);
  const [selected, open] = useState(issue);
  const [info, show] = useState<Detail>();
  const [changes, update] = useState<Fields>();
  const [base, review] = useState("");
  const [notice, tell] = useState("");
  const [attempt, reload] = useState(0);
  const [busy, lock] = useState(false);
  const [failed, uncertain] = useState<Command>();
  const queue = useRef(Promise.resolve());
  const current = items.find((r) => r.id === selected);
  const blocked = disabled || busy || !!failed;
  const stale = !!info && !!base && info.revision !== base;
  const draft = drafts.find((d) => d.change.id === selected)?.change;
  useEffect(() => {
    let live = true;
    if (disabled) return;
    (async () => {
      const rows = await api.recovery<Issue[]>({ action: "list" });
      if (!live) return;
      list(rows);
      if (!selected) return;
      const entry = rows.find((r) => r.id === selected);
      if (!entry?.draft && !entry?.conflict) {
        tell(
          "This conflict was resolved elsewhere. Refresh to see the result.",
        );
        show(undefined);
        return;
      }
      const next = await api.recovery<Detail>({
        action: "detail",
        id: selected,
      });
      if (!live) return;
      show(next);
      update((old) => old ?? next.draft?.fields);
      review((old) => old || next.draft?.expected || next.revision);
    })().catch(() => {
      if (live) tell("Couldn’t load recovery details. Refresh and try again.");
    });
    return () => {
      live = false;
    };
  }, [selected, planner.cursor, disabled, attempt]);
  function select(id?: string) {
    show(undefined);
    update(undefined);
    review("");
    open(id);
    tell("");
    reload((n) => n + 1);
  }
  function remember(fields: Fields, expected = base) {
    update(fields);
    review(expected);
    tell("Saving merge draft…");
    const task = queue.current.then(() =>
      api.recovery({
        action: "remember",
        id: selected,
        draft: { expected, fields },
      }),
    );
    const next = task.then(
      () => {
        if (queue.current === next) tell("Merge draft held on desktop");
      },
      () => {
        if (queue.current === next)
          tell(
            "Merge draft is only on this page. Review the current versions before leaving.",
          );
      },
    );
    queue.current = next;
  }
  async function run(fn: () => Promise<void>) {
    lock(true);
    try {
      await queue.current;
      await fn();
    } catch (e) {
      tell(
        e instanceof SaveError
          ? e.message
          : "Desktop unavailable. Refresh and try again.",
      );
    } finally {
      lock(false);
    }
  }
  function save(cmd: Command, retry = false) {
    void run(async () => {
      try {
        await api.save(cmd, refresh, retry);
      } catch (e) {
        uncertain(
          e instanceof SaveError && e.reason === "unknown" ? cmd : undefined,
        );
        reload((n) => n + 1);
        throw e;
      }
      uncertain(undefined);
      select();
      tell("Saved on desktop");
    });
  }
  function resolve(fields: Fields, deleted: boolean) {
    if (
      !info ||
      !selected ||
      stale ||
      !current?.conflict ||
      !confirm(
        deleted
          ? "Resolve and keep this record deleted?"
          : "Save this resolution for all devices?",
      )
    )
      return;
    save(
      command({
        type: "resolve",
        id: selected,
        expected: base,
        fields,
        deleted,
      }),
    );
  }
  const keys = info
    ? [
        ...new Set([
          ...Object.keys(info.fields),
          ...info.versions.flatMap((v) => Object.keys(v.fields)),
        ]),
      ]
    : [];
  const differs = (key: string) =>
    info?.versions.some((v) => v.fields[key] !== info.versions[0].fields[key]);
  const merged = { ...info?.fields, ...changes };
  const active = items.filter((r) => r.conflict || r.draft);
  const deleted = items.filter((r) => r.deleted && !r.conflict);
  return (
    <>
      {planner.sync.phase !== "local" && (
        <button
          disabled={blocked}
          onClick={() =>
            void run(async () => {
              await api.recovery({ action: "sync" });
              tell("Sync requested. Check Desktop sync for the result.");
              await refresh();
            })
          }
        >
          Sync now
        </button>
      )}
      <section className="recovery">
        <h2>
          Conflict review{" "}
          <small>{items.filter((r) => r.conflict).length}</small>
        </h2>
        <button
          disabled={blocked}
          onClick={() => {
            void refresh();
            reload((n) => n + 1);
          }}
        >
          Refresh issues
        </button>
        <p role="status">{notice}</p>
        {failed && (
          <button
            disabled={busy || disabled}
            onClick={() => save(failed, true)}
          >
            Check and retry
          </button>
        )}
        {!selected &&
          active.map((r) => (
            <button
              className="line"
              disabled={blocked}
              key={r.id}
              onClick={() => select(r.id)}
            >
              {label(r)}
              {r.draft ? " · Saved merge" : ""}
            </button>
          ))}
        {selected && (
          <button disabled={blocked} onClick={() => select()}>
            All issues
          </button>
        )}
        {current && info && (
          <>
            <h3>{label(current)}</h3>
            {!current.conflict && (
              <p>
                Resolved elsewhere. Compare your draft below with the saved
                result.
              </p>
            )}
            {current.conflict && stale && (
              <>
                <p>New versions arrived. Your edits are preserved.</p>
                <button
                  disabled={blocked}
                  onClick={() => remember(merged, info.revision)}
                >
                  Reviewed new versions
                </button>
              </>
            )}
            {(current.conflict ? info.versions : [info]).map((v, i) => {
              const values = Object.fromEntries(
                keys.map((k) => [
                  k,
                  fixed(current.kind, k) ? info.fields[k] : (v.fields[k] ?? ""),
                ]),
              );
              function field(k: string) {
                return (
                  <div key={k}>
                    <strong>{k}</strong>
                    <p>{v.fields[k] || "Empty"}</p>
                    {current?.conflict && !fixed(current.kind, k) && (
                      <button
                        disabled={blocked || stale}
                        onClick={() => remember({ ...merged, [k]: values[k] })}
                      >
                        Use {k}
                      </button>
                    )}
                  </div>
                );
              }
              return (
                <article key={i}>
                  <h3>
                    {current.conflict ? "Version " + (i + 1) : "Saved result"}
                    {v.deleted ? " · Deleted" : ""}
                  </h3>
                  {keys.filter(differs).map(field)}
                  <details open={!current.conflict}>
                    <summary>Matching fields</summary>
                    {keys.filter((k) => !differs(k)).map(field)}
                  </details>
                  {current.conflict && (
                    <button
                      disabled={blocked || stale}
                      onClick={() => resolve(values, v.deleted)}
                    >
                      Choose version {i + 1}
                    </button>
                  )}
                </article>
              );
            })}
            <h3>Your merge</h3>
            {draft && current.conflict && (
              <button
                disabled={blocked || stale}
                onClick={() =>
                  remember({
                    ...merged,
                    title: draft.title,
                    notes: draft.notes,
                    ...(draft.kind !== "routine" && draft.kind !== "area"
                      ? { date: draft.date }
                      : {}),
                  })
                }
              >
                Include unsaved edits
              </button>
            )}
            {keys
              .filter((k) => !fixed(current.kind, k))
              .map((k) => (
                <label key={k}>
                  {k}
                  <textarea
                    disabled={
                      blocked || stale || !current.conflict || k === "goal"
                    }
                    value={merged[k] ?? ""}
                    onChange={(e) =>
                      remember({ ...merged, [k]: e.target.value })
                    }
                  />
                </label>
              ))}
            {current.conflict && (
              <>
                <button
                  className="primary"
                  disabled={blocked || stale}
                  onClick={() => resolve(merged, false)}
                >
                  Save merged version
                </button>
                <button
                  disabled={blocked || stale}
                  onClick={() => resolve(merged, true)}
                >
                  Keep deleted
                </button>
              </>
            )}
            {(changes || current.draft) && (
              <button
                disabled={blocked}
                onClick={() => {
                  if (confirm("Discard this merge draft?"))
                    void run(async () => {
                      await api.recovery({ action: "forget", id: selected });
                      select();
                    });
                }}
              >
                Discard merge draft
              </button>
            )}
          </>
        )}
        {!selected && (
          <details>
            <summary>Deleted records · {deleted.length}</summary>
            {deleted.map((r) => (
              <button
                className="line"
                key={r.id}
                disabled={blocked}
                onClick={() => {
                  if (confirm("Restore " + label(r) + " on the desktop?"))
                    save(
                      command({
                        type: "recover",
                        id: r.id,
                        expected: r.revision,
                      }),
                    );
                }}
              >
                Restore {label(r)}
              </button>
            ))}
          </details>
        )}
      </section>
      <DesktopActions api={api} disabled={disabled} />
    </>
  );
}
