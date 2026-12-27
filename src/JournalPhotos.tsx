import { useEffect, useRef, useState, type ReactNode } from "react";
import { CaretLeft, CaretRight, Plus, X } from "./icons";
import {
  compressPhoto,
  photoLimit,
  type JournalPhoto,
  type PhotoChange,
} from "./journalPhoto";
import { readJournalPhotos } from "./persistence";
import { useModal } from "./useModal";

const src = (photo: JournalPhoto) =>
  "data:" + photo.mime + ";base64," + photo.data;

function PhotoViewer({
  photos,
  initialIndex,
  close,
}: {
  photos: JournalPhoto[];
  initialIndex: number;
  close: () => void;
}) {
  const dialog = useModal();
  const [index, setIndex] = useState(initialIndex);
  const multiple = photos.length > 1;
  function step(direction: number) {
    setIndex(
      (current) => (current + direction + photos.length) % photos.length,
    );
  }
  return (
    <dialog
      ref={dialog}
      className="journal-photo-viewer"
      aria-label="Journal photo"
      onKeyDown={(event) => {
        if (
          !multiple ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey
        )
          return;
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        event.stopPropagation();
        step(event.key === "ArrowRight" ? 1 : -1);
      }}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
    >
      <div className="photo-viewer-tools">
        {multiple && (
          <small role="status">
            {index + 1} of {photos.length}
          </small>
        )}
        <button data-first-field aria-label="Close photo" onClick={close}>
          <X aria-hidden="true" />
        </button>
      </div>
      <div className={multiple ? "photo-stage has-navigation" : "photo-stage"}>
        {multiple && (
          <button aria-label="Previous photo" onClick={() => step(-1)}>
            <CaretLeft aria-hidden="true" />
          </button>
        )}
        <img
          src={src(photos[index])}
          alt={`Journal photo ${index + 1} of ${photos.length}`}
        />
        {multiple && (
          <button aria-label="Next photo" onClick={() => step(1)}>
            <CaretRight aria-hidden="true" />
          </button>
        )}
      </div>
    </dialog>
  );
}

type Props = {
  journal: string | null;
  leadingTile?: ReactNode;
  incoming?: File[];
  save?: (change: PhotoChange) => Promise<boolean>;
  onBusy?: (busy: boolean) => void;
};

export function JournalPhotos({
  journal,
  save,
  onBusy,
  incoming,
  leadingTile,
}: Props) {
  const [photos, setPhotos] = useState<JournalPhoto[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [view, setView] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const root = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const replaceId = useRef<string | null>(null);
  const locked = useRef(false);
  useEffect(() => {
    if (!journal) return;
    let current = true;
    readJournalPhotos(journal)
      .then((items) => {
        if (current) {
          setPhotos(items);
          setReady(true);
        }
      })
      .catch(() => {
        if (current)
          setError("Could not load photos. Reopen this reflection to retry.");
      });
    return () => {
      current = false;
    };
  }, [journal]);

  async function modify(makePhotos: () => Promise<JournalPhoto[]>) {
    if (!save || !ready || locked.current) return;
    locked.current = true;
    setBusy(true);
    onBusy?.(true);
    setError("");
    try {
      const next = await makePhotos();
      if (await save({ expected: photos.map((p) => p.id), photos: next }))
        setPhotos(next);
      else setError("Photos were not saved. Try again.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      locked.current = false;
      setBusy(false);
      onBusy?.(false);
    }
  }

  function add(files: File[], replace: string | null) {
    if (!files.length) return;
    void modify(async () => {
      if (
        replace ? files.length !== 1 : photos.length + files.length > photoLimit
      )
        throw Error(
          replace
            ? "Choose one replacement image."
            : "A reflection can hold three photos. Remove or replace one to make room.",
        );
      const copies: JournalPhoto[] = [];
      for (const file of files) copies.push(await compressPhoto(file));
      return replace
        ? photos.map((p) => (p.id === replace ? copies[0] : p))
        : [...photos, ...copies];
    });
  }
  const received = useRef<File[] | undefined>(undefined);
  useEffect(() => {
    if (ready && incoming?.length && incoming !== received.current) {
      received.current = incoming;
      add(incoming, null);
    }
  });
  // Accept a Finder or Explorer drop anywhere inside the reflection editor.
  useEffect(() => {
    if (!save) return;
    const dialog = root.current?.closest("dialog");
    if (!dialog) return;
    const drag = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = busy ? "none" : "copy";
      setDragging(true);
    };
    const leave = (e: DragEvent) => {
      if (!(
        e.relatedTarget instanceof Node && dialog.contains(e.relatedTarget)
      ))
        setDragging(false);
    };
    const drop = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      setDragging(false);
      add(Array.from(e.dataTransfer.files), null);
    };
    dialog.addEventListener("dragover", drag);
    dialog.addEventListener("dragleave", leave);
    dialog.addEventListener("drop", drop);
    return () => {
      dialog.removeEventListener("dragover", drag);
      dialog.removeEventListener("dragleave", leave);
      dialog.removeEventListener("drop", drop);
    };
  });

  function pick(id: string | null) {
    if (!input.current) return;
    replaceId.current = id;
    input.current.multiple = !id;
    input.current.click();
  }
  if (!leadingTile && !save && !photos.length && !error) return null;
  return (
    <section
      ref={root}
      aria-label={leadingTile ? "Today’s reflection" : "Journal photos"}
      className={
        "journal-photos" +
        (leadingTile ? " today-reflection" : "") +
        (dragging ? " is-dragging" : "")
      }
    >
      {save && (
        <div className="photo-heading">
          <strong>Photos</strong>
          <small>
            {photos.length} of {photoLimit}
          </small>
        </div>
      )}
      {(leadingTile || photos.length > 0) && (
        <div className="photo-strip">
          {leadingTile}
          {photos.map((photo, i) => (
            <div key={photo.id}>
              <button
                className="photo-thumb"
                aria-label={"View photo " + (i + 1)}
                onClick={() => setView(i)}
              >
                <img src={src(photo)} alt="" />
              </button>
              {save && (
                <div className="photo-tools">
                  <button
                    disabled={busy}
                    aria-label={"Replace photo " + (i + 1)}
                    onClick={() => pick(photo.id)}
                  >
                    Replace
                  </button>
                  <button
                    disabled={busy}
                    aria-label={"Remove photo " + (i + 1)}
                    onClick={() =>
                      void modify(async () =>
                        photos.filter((p) => p.id !== photo.id),
                      )
                    }
                  >
                    <X />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {save && (
        <>
          <input
            type="file"
            ref={input}
            hidden
            accept="image/jpeg,image/png,image/webp"
            multiple
            aria-label="Choose journal images"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              add(files, replaceId.current);
            }}
          />
          {photos.length < photoLimit && (
            <button
              className="photo-drop"
              disabled={!ready || busy}
              onClick={() => pick(null)}
            >
              <Plus /> Add photos or drop them here
            </button>
          )}
          <small>
            {busy
              ? "Saving photos…"
              : "JPEG, PNG or WebP · 200 KB per photo · Stored on this device"}
          </small>
        </>
      )}
      {error && (
        <p className="accent" role="alert">
          {error}
        </p>
      )}
      {view !== null && photos[view] && (
        <PhotoViewer
          photos={photos}
          initialIndex={view}
          close={() => setView(null)}
        />
      )}
    </section>
  );
}
