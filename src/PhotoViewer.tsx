import { useRef, useState } from "react";
import { CaretLeft, CaretRight, X } from "./icons";
import type { JournalPhoto } from "./journalPhoto";
import { useModal } from "./useModal";

const src = (photo: JournalPhoto) =>
  "data:" + photo.mime + ";base64," + photo.data;

export function PhotoViewer({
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
  const touch = useRef(0);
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
          onTouchStart={(e) => (touch.current = e.touches[0].clientX)}
          onTouchEnd={(e) => {
            const delta = touch.current - e.changedTouches[0].clientX;
            if (multiple && Math.abs(delta) > 55) step(Math.sign(delta));
          }}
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
