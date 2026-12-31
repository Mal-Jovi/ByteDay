import { useEffect, useId, useRef, useState } from "react";
import { CaretRight } from "./icons";
import type { Row } from "./model";

export function RoutinePicker({
  routines,
  selected,
  onSelect,
}: {
  routines: Row[];
  selected: Row[];
  onSelect: (ids: string[]) => void;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const ids = selected.map((r) => r.id);
  const caption =
    selected.length === 1
      ? selected[0].fields.title
      : selected.length + " routines";

  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);

  return (
    <div
      className="routine-picker"
      ref={root}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        className="dropdown-trigger"
        aria-label={"Routines, " + caption}
        aria-controls={id}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span>{caption}</span>
        <CaretRight />
      </button>
      <div
        id={id}
        role="group"
        aria-label="Routines on chart"
        hidden={!open}
        className="dropdown-menu"
      >
        {routines.map(({ id, fields }) => {
          const checked = ids.includes(id);
          const last = checked && ids.length === 1;
          return (
            <label className="inline dropdown-option" key={id}>
              <input
                type="checkbox"
                checked={checked}
                aria-disabled={last}
                onChange={() => {
                  if (!last)
                    onSelect(
                      checked ? ids.filter((i) => i !== id) : [...ids, id],
                    );
                }}
              />
              {fields.title}
            </label>
          );
        })}
      </div>
    </div>
  );
}
