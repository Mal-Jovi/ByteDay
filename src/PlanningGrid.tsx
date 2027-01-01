import type { KeyboardEvent, RefObject } from "react";
import { done, type Row } from "./model";
import { cells, displayNumber, slotAt, position } from "./gridLayout";

export function PlanningGrid({
  tree,
  active,
  setActive,
  areaRows,
  cell,
  edit,
  viewOnly = false,
}: {
  tree: RefObject<HTMLDivElement | null>;
  active: number;
  setActive: (index: number) => void;
  areaRows: Row[];
  cell: (kind: "step", slot: string) => Row;
  edit: (row: Row) => void;
  viewOnly?: boolean;
}) {
  const selected = slotAt(active);
  function focus(index: number) {
    tree.current
      ?.querySelector<HTMLButtonElement>('[data-position="' + index + '"]')
      ?.focus();
  }
  function navigate(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (e.altKey || e.shiftKey) return;
    const col = index % 9;
    const whole = e.metaKey || e.ctrlKey;
    const keys: Record<string, number> = {
      ArrowLeft: col > 0 ? index - 1 : index,
      ArrowRight: col < 8 ? index + 1 : index,
      ArrowUp: index >= 9 ? index - 9 : index,
      ArrowDown: index < 72 ? index + 9 : index,
      Home: whole ? 0 : index - col,
      End: whole ? 80 : index - col + 8,
      Escape: 40,
    };
    if (Object.hasOwn(keys, e.key)) {
      e.preventDefault();
      focus(keys[e.key]);
    }
  }
  return (
    <div className="chart" ref={tree} role="group" aria-label="Planning tree">
      {cells.map((i) => (
        <div
          key={i}
          className={i === 4 ? "core" : i === selected ? "related" : ""}
        >
          {cells.map((j) => {
            const middle = i === 4 && j === 4;
            const area = i === 4 || j === 4;
            const slot = i === 4 ? j : i;
            const index = position(i, j);
            const row = area ? areaRows[slot] : cell("step", i + "-" + j);
            const title = !row.deleted && row.fields.title;
            const complete = !row.conflicts.length && done(row);
            const role = middle
              ? "Goal"
              : area
                ? "Area " +
                  displayNumber(slot) +
                  (i === 4 ? "" : " · Outer square")
                : "Area " + displayNumber(i) + ", action " + displayNumber(j);
            const label =
              role +
              " · " +
              (title || (viewOnly ? "Empty" : "Add")) +
              (row.conflicts.length
                ? " · Review conflict"
                : complete
                  ? " · Completed"
                  : "");
            return (
              <button
                key={j}
                data-position={index}
                tabIndex={active === index ? 0 : -1}
                className={[
                  middle ? "center" : area ? "area" : "",
                  complete ? "complete" : "",
                  area && !middle && slot === selected ? "matched" : "",
                ].join(" ")}
                title={label}
                aria-label={label}
                onKeyDown={(e) => navigate(e, index)}
                onFocus={() => setActive(index)}
                onClick={() => {
                  setActive(index);
                  edit(row);
                }}
              >
                <span>
                  {row.conflicts.length ? "! " : complete && "✓ "}
                  {title || (area ? "Area " + displayNumber(slot) : "+")}
                </span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
