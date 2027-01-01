import { useEffect, useState, useRef } from "react";
import { client, type Planner, type Entry } from "./client";
import { prompts } from "../src/agenda";
import { dataUrl, type JournalPhoto } from "../src/journalPhoto";
import { format } from "../src/model";
import { CaretRight } from "../src/icons";

import { PhotoViewer } from "../src/PhotoViewer";
import { JournalEditor } from "./JournalEditor";
import { command, type Writer, type JournalChange } from "./edits";
type Props = {
  resolve: (id: string) => void;
  api?: Writer;
  disabled: boolean;
  planner: Planner;
  visibility: AbortSignal;
  today: boolean;
  date: string;
  select: (day: string) => void;
  expired: () => void;
  retry: () => Promise<void>;
};
export type Contents = {
  date: string;
  cursor: string;
  entry: Entry | null;
  photos: JournalPhoto[];
  entries: Entry[];
  next: string | null;
};
export function Reflection({
  resolve,
  api,
  disabled,
  planner,
  visibility,
  today,
  date,
  select,
  expired,
  retry,
}: Props) {
  const [editing, edit] = useState<Contents>();
  const [removed, undo] = useState<JournalChange>();
  const [notice, tell] = useState("");
  const [view, show] = useState<number>();
  useEffect(() => {
    show(undefined);
    tell("");
  }, [date, visibility, planner.cursor]);
  const [contents, set] = useState<Contents>();
  const [error, fail] = useState(false);
  const [limit, more] = useState(1);
  const cached = useRef<
    (Contents & { pages: number; visibility: AbortSignal }) | null
  >(null);
  const [attempt, again] = useState(0);
  const { cursor } = planner;
  const callbacks = useRef({ expired, retry });
  callbacks.current = { expired, retry };
  useEffect(() => {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    if (visibility.aborted) return;
    visibility.addEventListener("abort", cancel);
    const api = client(controller.signal);
    fail(false);
    async function load() {
      const saved = cached.current;
      const previous =
        saved?.cursor === cursor && saved.visibility === visibility
          ? saved
          : null;
      const same = previous?.date === date;
      const entry = same ? previous.entry : await api.journal(date, cursor);
      const photos: JournalPhoto[] = same ? previous.photos : [];
      if (!same && entry?.count) {
        const metadata = await api.photos(date, cursor);
        if (!metadata || metadata.length !== entry.count) throw Error();
        for (const photo of metadata) {
          const blob = await api.photo(date, cursor, photo.id);
          if (blob.type !== photo.mime || !blob.size) throw Error();
          photos.push({ ...photo, data: (await dataUrl(blob)).split(",")[1] });
        }
      }
      const entries = previous?.entries.slice() ?? [];
      let pages = previous?.pages ?? 0;
      let next: string | null = previous?.next ?? null;
      while (!today && pages < limit && (pages === 0 || next)) {
        const page = await api.history(cursor, next ?? undefined);
        entries.push(...page.entries);
        next = page.next;
        pages++;
      }
      if (!controller.signal.aborted) {
        const value = {
          date,
          cursor,
          entry,
          photos,
          entries,
          next,
        };
        cached.current = { ...value, pages, visibility };
        set(value);
      }
    }
    load().catch((e) => {
      if (controller.signal.aborted) return;
      if (e === 401 || e === 403) callbacks.current.expired();
      else if (e === 409) callbacks.current.retry();
      else fail(true);
    });
    return () => {
      cancel();
      visibility.removeEventListener("abort", cancel);
    };
  }, [cursor, today, date, limit, attempt, visibility]);
  const data =
    contents?.date === date && contents.cursor === cursor ? contents : null;
  const entry = data?.entry;
  return (
    <section>
      {today ? (
        <button className="line" onClick={() => select(date)}>
          <h2>Today’s reflection</h2>
          <CaretRight />
        </button>
      ) : (
        <label>
          Reflection date
          <input
            type="date"
            value={date}
            onChange={(e) => e.target.value && select(e.target.value)}
          />
        </label>
      )}
      {error ? (
        <button onClick={() => again(attempt + 1)}>Retry journal</button>
      ) : !data ? (
        <p role="status">Loading reflection…</p>
      ) : (
        <>
          {entry?.conflict &&
            (api ? (
              <button onClick={() => resolve(entry.id)}>Review conflict</button>
            ) : (
              <p>Review this reflection on desktop.</p>
            ))}
          {!entry ? (
            <p>
              {today ? "What went well today?" : "No reflection for this date."}
            </p>
          ) : (
            <>
              {entry.fields.rating && <p>Rating · {entry.fields.rating} / 5</p>}
              {prompts.map(
                ([key, label]) =>
                  entry.fields[key] && (
                    <div key={key}>
                      <strong>{label}</strong>
                      <p>{entry.fields[key]}</p>
                    </div>
                  ),
              )}
              <div className="strip">
                {data.photos.map((photo, i) => (
                  <button key={photo.id} onClick={() => show(i)}>
                    <img
                      src={"data:" + photo.mime + ";base64," + photo.data}
                      alt={"Reflection photo " + (i + 1)}
                    />
                  </button>
                ))}
              </div>
            </>
          )}
          {view !== undefined && data.photos[view] && (
            <PhotoViewer
              photos={data.photos}
              initialIndex={view}
              close={() => show(undefined)}
            />
          )}
          {api && !entry?.conflict && (
            <div className="goal-tools">
              {!entry && removed?.entry.date === date ? (
                <button
                  disabled={disabled}
                  onClick={async () => {
                    try {
                      await api.save(command(removed), retry);
                      undo(undefined);
                    } catch {
                      tell("Couldn’t restore. Refresh and review this date.");
                    }
                  }}
                >
                  Undo reflection deletion
                </button>
              ) : (
                <button disabled={disabled} onClick={() => edit(data)}>
                  {entry ? "Edit reflection" : "New reflection"}
                </button>
              )}
            </div>
          )}
          {notice && <p role="status">{notice}</p>}
          {!today && (
            <>
              <h2>Past reflections</h2>
              {data.entries.map((r) => (
                <button
                  key={r.id}
                  className="line"
                  onClick={() => select(r.fields.date)}
                >
                  <div>
                    {format(r.fields.date, true)}
                    <small>
                      {r.count
                        ? r.count + (r.count === 1 ? " photo · " : " photos · ")
                        : ""}
                      {r.fields.wins || r.fields.notes || r.fields.next}
                    </small>
                  </div>
                  <CaretRight />
                </button>
              ))}
              {data.next && (
                <button onClick={() => more(limit + 1)}>
                  Show earlier entries
                </button>
              )}
            </>
          )}
        </>
      )}
      {api && editing && (
        <JournalEditor
          initial={editing}
          latest={data}
          visibility={visibility}
          api={api}
          refresh={retry}
          close={(deleted) => {
            undo(deleted);
            edit(undefined);
          }}
        />
      )}
    </section>
  );
}
